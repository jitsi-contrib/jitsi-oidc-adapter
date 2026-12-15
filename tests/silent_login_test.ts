// -----------------------------------------------------------------------------
// Tests of the silent login script. The script runs with a fake window, which
// records the redirect instead of doing it.
// -----------------------------------------------------------------------------
import assert from "node:assert/strict";
import { handler } from "../src/adapter.ts";

const res = await handler(
  new Request("http://localhost/oidc/silent-login.js"),
);
const SCRIPT = await res.text();

// Run the script on the given page URL, in a top window or in a frame. Return
// the redirect target, or undefined if the script skips the redirect.
function run(href: string, inFrame = false): string | undefined {
  let target: string | undefined;
  const window: Record<string, unknown> = {
    location: {
      href: href,
      replace: (url: string) => {
        target = url;
      },
    },
  };
  window.self = window;
  window.top = inFrame ? {} : window;

  new Function("window", SCRIPT)(window);

  return target;
}

// Return the state sent to the auth endpoint.
function redirectState(href: string): Record<string, unknown> {
  const target = run(href);
  assert.ok(target, `no redirect for ${href}`);

  const url = new URL(target, "https://meet.example.com");
  assert.equal(url.pathname, "/oidc/auth");
  assert.equal(url.searchParams.get("prompt"), "none");

  return JSON.parse(url.searchParams.get("state") ?? "");
}

Deno.test("silent login: served as a cached script", () => {
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "text/javascript");
  assert.equal(res.headers.get("cache-control"), "max-age=3600");
});

Deno.test("silent login: redirect with the room and tenant", () => {
  assert.deepEqual(redirectState("https://meet.example.com/room"), {
    room: "room",
    tenant: "",
  });
  assert.deepEqual(redirectState("https://meet.example.com/org/team/room"), {
    room: "room",
    tenant: "org/team",
  });
});

Deno.test("silent login: room and tenant as in the encoded path", () => {
  const href = "https://meet.example.com/Team/Besprechung-\u00DCbung";

  assert.deepEqual(redirectState(href), {
    room: "Besprechung-%C3%9Cbung",
    tenant: "Team",
  });
});

Deno.test("silent login: keep the hash values in the state", () => {
  const href = "https://meet.example.com/room" +
    "#config.startWithAudioMuted=true" +
    "&config.subject=%22a%20b%22" +
    "&config.plain=abc" +
    "&config.empty=";

  assert.deepEqual(redirectState(href), {
    room: "room",
    tenant: "",
    "config.startWithAudioMuted": true,
    "config.subject": "a b",
    "config.plain": "abc",
    "config.empty": "",
  });
});

Deno.test("silent login: drop the other hash values", () => {
  const href = "https://meet.example.com/team/room" +
    "#jitsi_meet_external_api_id=0" +
    "&userInfo.displayName=%22Jane%22" +
    "&room=%22other%22" +
    "&tenant=%22x%22" +
    "&android=true" +
    "&config.startWithAudioMuted=true";

  assert.deepEqual(redirectState(href), {
    room: "room",
    tenant: "team",
    "config.startWithAudioMuted": true,
  });
});

Deno.test("silent login: skip a page in a frame", () => {
  assert.equal(run("https://meet.example.com/room", true), undefined);
});

Deno.test("silent login: skip a URL with a token", () => {
  assert.equal(run("https://meet.example.com/room?jwt=x"), undefined);
  assert.equal(run("https://meet.example.com/room#jwt=%22x%22"), undefined);
  assert.equal(
    run("https://meet.example.com/room#config.a=1&jwt=%22x%22"),
    undefined,
  );
});

Deno.test("silent login: skip a URL handled by the adapter", () => {
  assert.equal(run("https://meet.example.com/room#adapter=true"), undefined);
});

Deno.test("silent login: skip a URL without a room", () => {
  assert.equal(run("https://meet.example.com/"), undefined);
  assert.equal(run("https://meet.example.com/team/"), undefined);
});
