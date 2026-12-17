// -----------------------------------------------------------------------------
// Tests of the HTTP endpoints with a fake OIDC provider. No network is used.
//
// The config is read once per test run. The tests follow OIDC_CLIENT_SECRET,
// AUTO_RETURN_TO_APP and GUEST_ON_LOGIN_FAILURE, so a second run covers the
// other branch:
//
//   OIDC_CLIENT_SECRET=s AUTO_RETURN_TO_APP=true GUEST_ON_LOGIN_FAILURE=true \
//     deno test --allow-env tests/
// -----------------------------------------------------------------------------
import assert from "node:assert/strict";
import { decodeBase64Url } from "jsr:@std/encoding@^1.0.10/base64url";
import {
  AUTO_RETURN_TO_APP,
  GUEST_ON_LOGIN_FAILURE,
  JWT_ALG,
  JWT_APP_ID,
  JWT_APP_SECRET,
  JWT_EXP_SECOND,
  OIDC_CLIENT_ID,
  OIDC_CLIENT_SECRET,
  OIDC_ISSUER_URL,
  OIDC_SCOPES,
} from "../src/config.ts";
import { escapeHtml, handler, setCryptoKey } from "../src/adapter.ts";

const HOST = "meet.example.com";
const IDP = "https://idp.example.com";
const DISCOVERY_URL = `${OIDC_ISSUER_URL}/.well-known/openid-configuration`;
const STATE = JSON.stringify({
  room: "room",
  tenant: "team",
  "config.startWithAudioMuted": true,
});
const GUEST_URI =
  `https://${HOST}/team/room#adapter=true&config.startWithAudioMuted=true`;

// -----------------------------------------------------------------------------
// Fake OIDC provider
// -----------------------------------------------------------------------------
interface Call {
  url: string;
  init?: RequestInit;
}

const idp = {
  discoveryOk: true,
  discoveryPartial: false,
  tokenTimeout: false,
  token: { access_token: "access-token" } as Record<string, unknown>,
  userInfo: { sub: "u1", name: "Jane" } as Record<string, unknown>,
};
let calls: Call[] = [];

function resetIdp() {
  idp.discoveryOk = true;
  idp.discoveryPartial = false;
  idp.tokenTimeout = false;
  idp.token = { access_token: "access-token" };
  idp.userInfo = { sub: "u1", name: "Jane" };
  calls = [];
}

globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  calls.push({ url, init });

  if (url === DISCOVERY_URL) {
    if (!idp.discoveryOk) {
      return Promise.resolve(new Response(null, { status: 500 }));
    }
    return Promise.resolve(Response.json({
      authorization_endpoint: `${IDP}/auth`,
      token_endpoint: `${IDP}/token`,
      userinfo_endpoint: idp.discoveryPartial ? undefined : `${IDP}/userinfo`,
    }));
  }
  if (url === `${IDP}/token`) {
    if (idp.tokenTimeout) {
      return Promise.reject(new DOMException("timeout", "TimeoutError"));
    }
    return Promise.resolve(Response.json(idp.token));
  }
  if (url === `${IDP}/userinfo`) {
    return Promise.resolve(Response.json(idp.userInfo));
  }

  return Promise.resolve(new Response(null, { status: 404 }));
}) as typeof fetch;

// The adapter logs the endpoints and each failure. Keep the test output clean.
console.log = () => {};
console.error = () => {};

await setCryptoKey();

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------
function get(path: string, params: Record<string, string> = {}) {
  const url = new URL(`http://localhost${path}`);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }

  return handler(new Request(url, { headers: { host: HOST } }));
}

function findCall(url: string): Call {
  const call = calls.find((c) => c.url === url);
  assert.ok(call, `no request to ${url}`);

  return call;
}

// Split the jwt out of the meeting URI, check its header and signature and
// return its payload.
async function verifyJwt(uri: string): Promise<Record<string, unknown>> {
  const match = uri.match(/&jwt=%22([^%]+)%22/);
  assert.ok(match, `no jwt in ${uri}`);

  const [header, payload, signature] = match[1].split(".");
  assert.deepEqual(
    JSON.parse(new TextDecoder().decode(decodeBase64Url(header))),
    { typ: "JWT", alg: JWT_ALG },
  );
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(JWT_APP_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    decodeBase64Url(signature),
    new TextEncoder().encode(`${header}.${payload}`),
  );
  assert.ok(valid, "invalid jwt signature");

  return JSON.parse(new TextDecoder().decode(decodeBase64Url(payload)));
}

// A failed silent login returns the user to the meeting as a guest at once.
function assertGuest(res: Response) {
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), GUEST_URI);
}

// A failed interactive login shows a page with a link to the meeting, without
// any automatic redirect. With GUEST_ON_LOGIN_FAILURE, it returns as a guest.
async function assertLoginFailed(res: Response) {
  if (GUEST_ON_LOGIN_FAILURE) return assertGuest(res);

  const body = await res.text();
  const href = body.match(/<a href="([^"]*)">/)?.[1];

  assert.equal(res.status, 401);
  assert.equal(res.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(res.headers.get("location"), null);
  assert.equal(res.headers.get("refresh"), null);
  assert.equal(href, GUEST_URI.replaceAll("&", "&amp;"));
}

// -----------------------------------------------------------------------------
// /oidc/auth
// Keep the discovery failure first. The endpoints are cached once found.
// -----------------------------------------------------------------------------
Deno.test("auth: discovery fails", async (t) => {
  await t.step("silent login returns as a guest", async () => {
    resetIdp();
    idp.discoveryOk = false;
    const res = await get("/oidc/auth", { state: STATE, prompt: "none" });
    assertGuest(res);
  });

  await t.step("interactive login shows the failed page", async () => {
    resetIdp();
    idp.discoveryOk = false;
    const res = await get("/oidc/auth", { state: STATE });
    await assertLoginFailed(res);
  });

  await t.step("a missing endpoint fails and caches nothing", async () => {
    resetIdp();
    idp.discoveryPartial = true;
    const res = await get("/oidc/auth", { state: STATE });
    await assertLoginFailed(res);
  });
});

Deno.test("auth: redirect to the OIDC auth page", async () => {
  resetIdp();

  const res = await get("/oidc/auth", { state: STATE });
  const location = new URL(res.headers.get("location") ?? "");
  const params = Object.fromEntries(location.searchParams);

  assert.equal(res.status, 302);
  assert.equal(`${location.origin}${location.pathname}`, `${IDP}/auth`);
  assert.deepEqual(params, {
    client_id: OIDC_CLIENT_ID,
    response_type: "code",
    scope: OIDC_SCOPES,
    redirect_uri: `https://${HOST}/oidc/tokenize`,
    state: STATE,
  });
});

Deno.test("auth: prompt is none or not sent", async () => {
  resetIdp();

  const prompt = async (value: string) => {
    const res = await get("/oidc/auth", { state: STATE, prompt: value });
    return new URL(res.headers.get("location") ?? "").searchParams.get(
      "prompt",
    );
  };

  assert.equal(await prompt("none"), "none");
  assert.equal(await prompt("login"), null);
  assert.equal(await prompt("consent"), null);
});

Deno.test("auth: unauthorized without a state", async () => {
  resetIdp();

  const res = await get("/oidc/auth");

  assert.equal(res.status, 401);
});

// -----------------------------------------------------------------------------
// /oidc/tokenize
// -----------------------------------------------------------------------------
Deno.test("tokenize: browser gets the meeting with a token", async () => {
  resetIdp();

  const res = await get("/oidc/tokenize", { code: "c1", state: STATE });
  const location = res.headers.get("location") ?? "";

  assert.equal(res.status, 302);
  assert.ok(location.startsWith(`${GUEST_URI}&jwt=`));

  const payload = await verifyJwt(location);
  assert.equal(payload.aud, JWT_APP_ID);
  assert.equal(payload.iss, JWT_APP_ID);
  assert.equal(payload.sub, "team");
  assert.equal(payload.room, "room");
  assert.equal(Number(payload.exp) - Number(payload.iat), JWT_EXP_SECOND);
  assert.equal(payload.nbf, undefined);
  assert.deepEqual(payload.context, {
    user: {
      id: "u1",
      name: "Jane",
      email: "",
      avatar: "",
      lobby_bypass: true,
      security_bypass: true,
    },
  });
});

Deno.test("tokenize: sub is the host without a tenant", async () => {
  resetIdp();

  const state = JSON.stringify({ room: "room" });
  const res = await get("/oidc/tokenize", { code: "c1", state });
  const payload = await verifyJwt(res.headers.get("location") ?? "");

  assert.equal(payload.sub, HOST);
});

Deno.test("tokenize: room claim from roomSafe", async () => {
  resetIdp();

  const state = JSON.stringify({
    room: "Besprechung-\u00DCbung",
    roomSafe: "besprechung-%c3%bcbung",
  });
  const res = await get("/oidc/tokenize", { code: "c1", state });
  const location = res.headers.get("location") ?? "";
  const payload = await verifyJwt(location);

  assert.ok(location.startsWith(`https://${HOST}/Besprechung-%C3%9Cbung#`));
  assert.equal(payload.room, "besprechung-%c3%bcbung");
});

Deno.test("tokenize: room claim without roomSafe", async () => {
  resetIdp();

  // The state the silent login script sends for /Team/Besprechung-%C3%9Cbung.
  const state = JSON.stringify({
    room: "Besprechung-%C3%9Cbung",
    tenant: "Team",
  });
  const res = await get("/oidc/tokenize", { code: "c1", state });
  const location = res.headers.get("location") ?? "";
  const payload = await verifyJwt(location);

  assert.ok(
    location.startsWith(`https://${HOST}/Team/Besprechung-%C3%9Cbung#`),
  );
  assert.equal(payload.room, "besprechung-%c3%bcbung");
  assert.equal(payload.sub, "team");
});

Deno.test("tokenize: requests sent to the OIDC provider", async () => {
  resetIdp();

  await get("/oidc/tokenize", { code: "c1", state: STATE });

  const token = findCall(`${IDP}/token`);
  const headers = new Headers(token.init?.headers);
  const body = new URLSearchParams(String(token.init?.body));
  assert.equal(token.init?.method, "POST");
  assert.ok(token.init?.signal instanceof AbortSignal);
  assert.equal(body.get("grant_type"), "authorization_code");
  assert.equal(body.get("code"), "c1");
  assert.equal(body.get("redirect_uri"), `https://${HOST}/oidc/tokenize`);
  assert.equal(body.get("state"), STATE);

  if (OIDC_CLIENT_SECRET) {
    assert.equal(
      headers.get("authorization"),
      `Basic ${btoa(`${OIDC_CLIENT_ID}:${OIDC_CLIENT_SECRET}`)}`,
    );
    assert.equal(body.get("client_id"), null);
  } else {
    assert.equal(headers.get("authorization"), null);
    assert.equal(body.get("client_id"), OIDC_CLIENT_ID);
  }

  const userInfo = findCall(`${IDP}/userinfo`);
  const userInfoHeaders = new Headers(userInfo.init?.headers);
  assert.ok(userInfo.init?.signal instanceof AbortSignal);
  assert.equal(userInfoHeaders.get("authorization"), "Bearer access-token");
});

Deno.test("tokenize: app gets a page with the meeting link", async () => {
  resetIdp();

  const state = JSON.stringify({ room: "room", electron: true });
  const res = await get("/oidc/tokenize", { code: "c1", state });
  const body = await res.text();
  const href = body.match(/<a href="([^"]*)">/)?.[1] ?? "";
  const uri = href.replaceAll("&amp;", "&");

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "text/html");
  assert.ok(uri.startsWith(`jitsi-meet://${HOST}/room#adapter=true&jwt=`));
  await verifyJwt(uri);

  const refresh = AUTO_RETURN_TO_APP ? `0; url=${uri}` : null;
  assert.equal(res.headers.get("refresh"), refresh);
});

Deno.test("tokenize: app gets a page for a non-ASCII room", async () => {
  resetIdp();

  const state = JSON.stringify({ room: "\u015Fehir", ios: true });
  const res = await get("/oidc/tokenize", { code: "c1", state });
  const body = await res.text();
  const uri = `org.jitsi.meet://${HOST}/%C5%9Fehir#adapter=true&jwt=`;

  assert.equal(res.status, 200);
  assert.ok(body.includes(`<a href="${uri.replace("&", "&amp;")}`));
  if (AUTO_RETURN_TO_APP) {
    assert.ok(res.headers.get("refresh")?.startsWith(`0; url=${uri}`));
  }
});

Deno.test("tokenize: guest after a silent login error", async (t) => {
  const errors = [
    "login_required",
    "interaction_required",
    "consent_required",
    "account_selection_required",
  ];

  for (const error of errors) {
    await t.step(error, async () => {
      resetIdp();
      assertGuest(await get("/oidc/tokenize", { state: STATE, error }));
    });
  }
});

Deno.test("tokenize: failed page for other failures", async (t) => {
  const failures: [string, () => void, Record<string, string>][] = [
    ["other error from the provider", () => {}, { error: "access_denied" }],
    ["no code", () => {}, {}],
    ["no access token", () => {
      idp.token = { error: "invalid_grant" };
    }, { code: "c1" }],
    ["no sub in the user info", () => {
      idp.userInfo = { name: "Jane" };
    }, { code: "c1" }],
    ["timeout", () => {
      idp.tokenTimeout = true;
    }, { code: "c1" }],
  ];

  for (const [name, setup, params] of failures) {
    await t.step(name, async () => {
      resetIdp();
      setup();
      const res = await get("/oidc/tokenize", { state: STATE, ...params });
      await assertLoginFailed(res);
    });
  }
});

Deno.test("tokenize: app goes back to the app after a failure", async (t) => {
  const apps: [string, string][] = [
    ["ios", `org.jitsi.meet://${HOST}/room#adapter=true`],
    ["electron", `jitsi-meet://${HOST}/room#adapter=true`],
    [
      "android",
      `intent://${HOST}/room#adapter=true` +
      "#Intent;scheme=org.jitsi.meet;package=org.jitsi.meet;end",
    ],
  ];

  for (const [app, uri] of apps) {
    await t.step(app, async () => {
      resetIdp();

      const state = JSON.stringify({ room: "room", [app]: true });
      const params = { state, error: "access_denied" };
      const res = await get("/oidc/tokenize", params);
      const body = await res.text();
      const href = body.match(/<a href="([^"]*)">/)?.[1];
      const autoReturn = GUEST_ON_LOGIN_FAILURE && AUTO_RETURN_TO_APP;

      assert.equal(res.status, GUEST_ON_LOGIN_FAILURE ? 200 : 401);
      assert.equal(href, escapeHtml(uri));
      assert.equal(
        res.headers.get("refresh"),
        autoReturn ? `0; url=${uri}` : null,
      );
    });
  }
});

Deno.test("tokenize: no token request after an error", async () => {
  resetIdp();

  await get("/oidc/tokenize", { state: STATE, error: "access_denied" });

  assert.equal(calls.length, 0);
});

Deno.test("tokenize: unauthorized without a valid state", async () => {
  resetIdp();

  const status = async (params: Record<string, string>) =>
    (await get("/oidc/tokenize", { code: "c1", ...params })).status;

  assert.equal(await status({}), 401);
  assert.equal(await status({ state: "not json" }), 401);
  assert.equal(await status({ state: JSON.stringify({ tenant: "t" }) }), 401);
});

// -----------------------------------------------------------------------------
// Routing
// -----------------------------------------------------------------------------
Deno.test("handler: health endpoints", async () => {
  for (const path of ["/health", "/oidc/health"]) {
    const res = await get(path);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "healthy");
  }
});

Deno.test("handler: unknown path", async () => {
  const res = await get("/oidc/unknown");
  assert.equal(res.status, 404);
});

Deno.test("handler: only GET is allowed", async () => {
  const req = new Request("http://localhost/health", { method: "POST" });
  const res = await handler(req);
  assert.equal(res.status, 405);
});
