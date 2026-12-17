import { STATUS_CODE } from "jsr:@std/http@^1.0.25/status";
import { encodeBase64 } from "jsr:@std/encoding@^1.0.10/base64";
import { create, getNumericDate } from "jsr:@emrahcom/jwt@^0.4.8";
import type { Algorithm } from "jsr:@emrahcom/jwt@^0.4.8/algorithm";
import {
  AUTO_RETURN_TO_APP,
  GUEST_ON_LOGIN_FAILURE,
  HOSTNAME,
  JWT_ALG,
  JWT_APP_ID,
  JWT_APP_SECRET,
  JWT_EXP_SECOND,
  JWT_HASH,
  OIDC_CLIENT_ID,
  OIDC_CLIENT_SECRET,
  OIDC_ISSUER_URL,
  OIDC_SCOPES,
  PORT,
} from "./config.ts";
import { createContext } from "./context.ts";
import type { UserInfo } from "./context.ts";

// -----------------------------------------------------------------------------
// Globals
// -----------------------------------------------------------------------------
const DISCOVERY_URL = `${OIDC_ISSUER_URL}/.well-known/openid-configuration`;
// Do not let a hanging OIDC provider hang the requests, in milliseconds.
const FETCH_TIMEOUT = 10000;
// The OIDC provider returns an error instead of a code if the login fails.
// These are the errors of a silent login (prompt=none) without a session.
const SILENT_LOGIN_ERRORS = [
  "login_required",
  "interaction_required",
  "consent_required",
  "account_selection_required",
];
let AUTH_ENDPOINT = "";
let TOKEN_ENDPOINT = "";
let USERINFO_ENDPOINT = "";
let CRYPTO_KEY: CryptoKey;

interface StateType {
  android?: boolean;
  electron?: boolean;
  ios?: boolean;
  room: string;
  roomSafe?: string;
  tenant?: string;
  [key: string]: unknown;
}

const enum ClientType {
  ios,
  android,
  electron,
  browser,
}

// -----------------------------------------------------------------------------
// Detect the client type by using the state data coming from the client.
// -----------------------------------------------------------------------------
function detectClientType(state: StateType): ClientType {
  if (state.ios) return ClientType.ios;
  if (state.android) return ClientType.android;
  if (state.electron) return ClientType.electron;

  return ClientType.browser;
}

// -----------------------------------------------------------------------------
// HTTP response for OK
// -----------------------------------------------------------------------------
function ok(body: string): Response {
  return new Response(body, {
    status: STATUS_CODE.OK,
  });
}

// -----------------------------------------------------------------------------
// HTTP response for NotFound
// -----------------------------------------------------------------------------
function notFound(): Response {
  return new Response(null, {
    status: STATUS_CODE.NotFound,
  });
}

// -----------------------------------------------------------------------------
// HTTP response for MethodNotAllowed
// -----------------------------------------------------------------------------
function methodNotAllowed(): Response {
  return new Response(null, {
    status: STATUS_CODE.MethodNotAllowed,
  });
}

// -----------------------------------------------------------------------------
// HTTP response for Unauthorized
// -----------------------------------------------------------------------------
function unauthorized(): Response {
  return new Response(null, {
    status: STATUS_CODE.Unauthorized,
  });
}

// -----------------------------------------------------------------------------
// Generate and set the crypto key at the beginning and use the same crypto key
// during the process lifetime.
// -----------------------------------------------------------------------------
async function setCryptoKey() {
  const encoder = new TextEncoder();
  const keyData = encoder.encode(JWT_APP_SECRET);

  CRYPTO_KEY = await crypto.subtle.importKey(
    "raw",
    keyData,
    {
      name: "HMAC",
      hash: JWT_HASH,
    },
    false,
    ["sign"],
  );
}

// -----------------------------------------------------------------------------
// Discover OIDC endpoints.
// -----------------------------------------------------------------------------
async function getEndpoints() {
  try {
    const res = await fetch(DISCOVERY_URL, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT),
    });
    if (!res.ok) throw new Error("Failed to get endpoints");

    const config = await res.json();
    const auth = config.authorization_endpoint;
    const token = config.token_endpoint;
    const userinfo = config.userinfo_endpoint;

    // Keep all or none, so that one check is enough.
    if (!auth || !token || !userinfo) throw new Error("Missing endpoint");

    AUTH_ENDPOINT = auth;
    TOKEN_ENDPOINT = token;
    USERINFO_ENDPOINT = userinfo;

    console.log(`AUTH_ENDPOINT: ${AUTH_ENDPOINT}`);
    console.log(`TOKEN_ENDPOINT: ${TOKEN_ENDPOINT}`);
    console.log(`USERINFO_ENDPOINT: ${USERINFO_ENDPOINT}`);
  } catch (e) {
    console.error(e);
  }
}

// -----------------------------------------------------------------------------
// Discover the OIDC endpoints if they are not known yet.
// -----------------------------------------------------------------------------
async function ensureEndpoints() {
  if (!AUTH_ENDPOINT) await getEndpoints();
  if (!AUTH_ENDPOINT) throw new Error("Missing OIDC endpoints");
}

// -----------------------------------------------------------------------------
// Prepare the auth URI for the OIDC auth page.
// -----------------------------------------------------------------------------
async function getAuthUri(redirectUri: string, state: string, silent: boolean) {
  await ensureEndpoints();

  const params = new URLSearchParams({
    client_id: OIDC_CLIENT_ID,
    response_type: "code",
    scope: OIDC_SCOPES,
    redirect_uri: redirectUri,
    state: state,
  });
  if (silent) params.set("prompt", "none");

  return `${AUTH_ENDPOINT}?${params.toString()}`;
}

// -----------------------------------------------------------------------------
// Redirect the user to the OIDC auth page to get the short-term auth code.
// prompt=none asks for a silent login, without any interaction. Any other
// login has no prompt, so the OIDC provider shows only the screens it needs.
// -----------------------------------------------------------------------------
async function auth(req: Request): Promise<Response> {
  const host = req.headers.get("host");
  const url = new URL(req.url);
  const state = url.searchParams.get("state");
  const silent = url.searchParams.get("prompt") === "none";

  try {
    if (!host) throw new Error("host not found");
    if (!state) throw new Error("state not found");

    const redirectUri = `https://${host}/oidc/tokenize`;
    const authPage = await getAuthUri(redirectUri, state, silent);

    return Response.redirect(authPage, STATUS_CODE.Found);
  } catch (e) {
    console.error(e);
    return loginFailed(host, state, silent);
  }
}

// -----------------------------------------------------------------------------
// - Sub is tenant (if exists). If not then sub is the meeting domain (host).
// - Tenant is the previous folder in Jitsi's path before the room name.
// - stateTenant (as input) doesn't contain the room name. So, get the last
//   folder.
// - stateTenant doesn't exist all the times. So, it may be undefined.
// - Prosody compares sub with the tenant as Jitsi names it: decoded, dots
//   replaced by underscores and lowercased. Use the same form.
// -----------------------------------------------------------------------------
function getSub(host: string, stateTenant: string | undefined): string {
  if (!stateTenant) return host;

  // trim trailing slashes
  const tenantPath = stateTenant.replace(/\/+$/g, "");

  // get the latest folder from the path
  let tenant = tenantPath.split("/").at(-1) ?? "";
  try {
    tenant = decodeURIComponent(tenant);
  } catch {
    // Not encoded, keep it as it is.
  }

  return tenant.replaceAll(".", "_").toLowerCase() || host;
}

// -----------------------------------------------------------------------------
// Get the access token by using the short-term auth code.
// -----------------------------------------------------------------------------
async function getAccessToken(
  host: string,
  code: string,
  jsonState: string,
): Promise<string> {
  const redirectUri = `https://${host}/oidc/tokenize`;

  const headers = new Headers();
  headers.append("Accept", "application/json");

  const data = new URLSearchParams();
  data.append("grant_type", "authorization_code");
  data.append("redirect_uri", redirectUri);
  data.append("code", code);
  data.append("state", jsonState);

  if (OIDC_CLIENT_SECRET) {
    headers.append(
      "Authorization",
      "Basic " + encodeBase64(`${OIDC_CLIENT_ID}:${OIDC_CLIENT_SECRET}`),
    );
  } else {
    data.append("client_id", OIDC_CLIENT_ID);
  }

  await ensureEndpoints();

  // Send the request for the access token.
  const res = await fetch(TOKEN_ENDPOINT, {
    headers: headers,
    method: "POST",
    body: data,
    signal: AbortSignal.timeout(FETCH_TIMEOUT),
  });
  const json = await res.json();
  const accessToken = json.access_token;
  if (!accessToken) throw new Error("access-token request failed");

  return accessToken;
}

// -----------------------------------------------------------------------------
// Get the user info from OIDC by using the access token.
// -----------------------------------------------------------------------------
async function getUserInfo(
  accessToken: string,
): Promise<UserInfo> {
  await ensureEndpoints();

  // Send request for the user info.
  const res = await fetch(USERINFO_ENDPOINT, {
    headers: {
      "Accept": "application/json",
      "Authorization": `Bearer ${accessToken}`,
    },
    method: "GET",
    signal: AbortSignal.timeout(FETCH_TIMEOUT),
  });
  const userInfo = await res.json() as UserInfo;

  // Sub is the mandatory field in response for a successful request.
  if (!userInfo.sub) throw new Error("No user info");

  return userInfo;
}

// -----------------------------------------------------------------------------
// Generate Jitsi's token (jwt).
// -----------------------------------------------------------------------------
async function generateJwt(
  sub: string,
  room: string,
  userInfo: UserInfo,
): Promise<string> {
  const header = { typ: "JWT", alg: JWT_ALG as Algorithm };
  const payload = {
    aud: JWT_APP_ID,
    iss: JWT_APP_ID,
    sub: sub,
    room: room,
    // No nbf. It is optional and Prosody checks it without any leeway, so a
    // rounded or skewed clock could reject a fresh token.
    iat: getNumericDate(0),
    exp: getNumericDate(JWT_EXP_SECOND),
    context: createContext(userInfo),
  };

  return await create(header, payload, CRYPTO_KEY);
}

// -----------------------------------------------------------------------------
// Generate hashes for Jitsi session.
// -----------------------------------------------------------------------------
function generateHash(state: StateType): string {
  let hash = "adapter=true";

  for (const key in state) {
    // Only the overrides that Jitsi allows in the state.
    if (
      !key.startsWith("config.") &&
      !key.startsWith("interfaceConfig.") &&
      !key.startsWith("iceServers.")
    ) continue;

    hash = `${hash}&${encodeURIComponent(key)}`;
    hash = `${hash}=${encodeURIComponent(JSON.stringify(state[key]))}`;
  }

  return hash;
}

// -----------------------------------------------------------------------------
// Create URI of the Jitsi meeting with a token and hashes.
// Use URI scheme depending on the detected client type.
// -----------------------------------------------------------------------------
function getMeetingUri(
  host: string,
  tenant: string | undefined,
  room: string,
  jwt: string | undefined,
  hash: string,
  client: ClientType,
): string {
  const clientUriScheme: Record<ClientType, string> = {
    [ClientType.ios]: "org.jitsi.meet",
    [ClientType.android]: "intent",
    [ClientType.electron]: "jitsi-meet",
    [ClientType.browser]: "https",
  };

  const scheme = clientUriScheme[client];

  tenant = tenant || "";

  let uri = `${host}/${tenant}/${room}`;
  uri = uri.replace(/\/+/g, "/");
  uri = `${scheme}://${uri}`;
  uri += `#${hash}`;
  // Keep the token in the hash. Unlike the query string, the browser never
  // sends it to a server, so it stays out of the access logs and the Referer.
  // Jitsi parses hash values as JSON, so the token must be a quoted string.
  if (jwt) uri += `&jwt=${encodeURIComponent(JSON.stringify(jwt))}`;
  if (client === ClientType.android) {
    uri += "#Intent;scheme=org.jitsi.meet;package=org.jitsi.meet;end";
  }

  // Percent-encode the non-ASCII characters, e.g. in the room name. The URI
  // goes into the Refresh header, which accepts only Latin-1. Encoded parts
  // stay as they are.
  return new URL(uri).href;
}

// -----------------------------------------------------------------------------
// The backend room name, the way Jitsi computes roomSafe from the URL path: the
// characters that Jitsi does not allow are removed, then the name is decoded,
// normalized, lowercased, encoded and lowercased again.
// -----------------------------------------------------------------------------
function getBackendSafeRoomName(room: string): string {
  let name = room.replace(/[:?#[\]@!$&'()*+,;=></"]/g, "");
  try {
    name = decodeURIComponent(name);
  } catch {
    // Not encoded, keep it as it is.
  }

  return encodeURIComponent(name.normalize("NFKC").toLowerCase())
    .toLowerCase();
}

// -----------------------------------------------------------------------------
// Escape a value for HTML. The meeting URI contains the room and the tenant
// from the state, which anyone can set.
// -----------------------------------------------------------------------------
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// -----------------------------------------------------------------------------
// Generate the response for the tokenize endpoint.
// -----------------------------------------------------------------------------
function generateTokenizeResponse(uri: string, client: ClientType): Response {
  // Normal browser client, redirect to the meeting page.
  if (client === ClientType.browser) {
    return Response.redirect(uri, STATUS_CODE.Found);
  }

  // Show page in web browser that feeds JWT to other clients.
  const body = `<!DOCTYPE html>
    <html>
    <head>
      <title>Meeting Authentication</title>
      <meta
        name="viewport"
        content="width=device-width, initial-scale=1, shrink-to-fit=no"
      >
    </head>
    <body>
      <h1>Meeting Authentication</h1>
      <p>
        <a href="${escapeHtml(uri)}">
          <strong>Finish authentication and return to app</strong>
        </a>
      </p>
      <p>
        <small>After successful authentication, this tab can be closed.</small>
      </p>
    </body>
    </html>`;

  const headers = new Headers();
  headers.append("Content-Type", "text/html");
  if (AUTO_RETURN_TO_APP) headers.append("Refresh", `0; url=${uri}`);

  return new Response(body, { headers: headers });
}

// -----------------------------------------------------------------------------
// Generate the page for a failed interactive login. It links back to the
// meeting, without a token, but never redirects by itself. If the meeting
// does not allow guests, Jitsi sends the user to the login again, so an
// automatic redirect would loop as long as the failure lasts.
// -----------------------------------------------------------------------------
function generateLoginFailedResponse(uri: string): Response {
  const body = `<!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Login Failed</title>
      <meta
        name="viewport"
        content="width=device-width, initial-scale=1, shrink-to-fit=no"
      >
    </head>
    <body>
      <h1>Login Failed</h1>
      <p>
        <a href="${escapeHtml(uri)}">
          <strong>Return to the meeting</strong>
        </a>
      </p>
    </body>
    </html>`;

  const headers = new Headers();
  headers.append("Content-Type", "text/html; charset=utf-8");

  return new Response(body, {
    status: STATUS_CODE.Unauthorized,
    headers: headers,
  });
}

// -----------------------------------------------------------------------------
// If the login fails, the user goes back to the meeting without a token.
// - Silent login: return as a guest at once. login_required is the normal
//   answer if there is no session on the OIDC provider.
// - Anything else: show the login failed page with a link to the meeting.
//   With GUEST_ON_LOGIN_FAILURE, return as a guest at once too.
// This needs the meeting in the state. Without it, there is no meeting to
// return to.
// -----------------------------------------------------------------------------
function loginFailed(
  host: string | null,
  jsonState: string | null,
  silent: boolean,
): Response {
  try {
    if (!host) throw new Error("host not found");
    if (!jsonState) throw new Error("state not found");

    const state = JSON.parse(jsonState) as StateType;
    if (!state.room) throw new Error("room not found in state");

    const client = detectClientType(state);
    const hash = generateHash(state);
    const uri = getMeetingUri(
      host,
      state.tenant,
      state.room,
      undefined,
      hash,
      client,
    );

    if (!silent && !GUEST_ON_LOGIN_FAILURE) {
      return generateLoginFailedResponse(uri);
    }

    return generateTokenizeResponse(uri, client);
  } catch (e) {
    console.error(e);
    return unauthorized();
  }
}

// -----------------------------------------------------------------------------
// - User comes here after redirected by the auth page with a short-term code
// - Get the OIDC access token by using this short-term auth code
// - Get the OIDC user info by using the access token
// - Generate Jitsi's token by using the user info
// - Redirect the user to Jitsi's meeting page with a token and hashes
// - If anything fails, see loginFailed
// -----------------------------------------------------------------------------
async function tokenize(req: Request): Promise<Response> {
  const host = req.headers.get("host");
  const url = new URL(req.url);
  const searchParams = url.searchParams;
  const jsonState = searchParams.get("state");
  const error = searchParams.get("error");
  const silent = SILENT_LOGIN_ERRORS.includes(error ?? "");

  try {
    if (!host) throw new Error("host not found");
    if (!jsonState) throw new Error("state not found");

    const state = JSON.parse(jsonState) as StateType;
    const sub = getSub(host, state.tenant);
    const room = state.room;
    if (!room) throw new Error("room not found in state");

    const client = detectClientType(state);

    if (error) throw new Error(`login failed: ${error}`);

    const code = searchParams.get("code");
    if (!code) throw new Error("code not found");

    const accessToken = await getAccessToken(host, code, jsonState);
    const userInfo = await getUserInfo(accessToken);
    // Prosody compares the room claim with the backend room name. Jitsi sends
    // it as roomSafe. The silent login state has none, so compute it.
    const roomClaim = state.roomSafe || getBackendSafeRoomName(room);
    const jwt = await generateJwt(sub, roomClaim, userInfo);
    const hash = generateHash(state);
    // Use the full tenant path here, not the last folder used for sub.
    const uri = getMeetingUri(host, state.tenant, room, jwt, hash, client);

    return generateTokenizeResponse(uri, client);
  } catch (e) {
    console.error(e);
    return loginFailed(host, jsonState, silent);
  }
}

// -----------------------------------------------------------------------------
// Generate the silent login script. Jitsi loads it in the head of its page:
//
//   <script src="/oidc/silent-login.js"></script>
//
// - Skip if the page is in a frame, e.g. the IFrame API or the Electron app.
//   The redirect would drop the IFrame API id in the hash, and the OIDC
//   provider may refuse to be shown in a frame.
// - Skip if the URL has already a token, in the query or in the hash, or if the
//   adapter has already handled it (adapter=true in the hash)
// - Skip if there is no room in the path, e.g. / or /tenant/
// - Redirect the user to the auth page with prompt=none. The user comes back
//   with a token if there is a session on the OIDC provider, or as a guest if
//   not.
// -----------------------------------------------------------------------------
function silentLogin(): Response {
  const body = `
    function oidcSilentLogin() {
      if (window.self !== window.top) return;

      const url = new URL(window.location.href);
      if (url.searchParams.has("jwt")) return;

      const params = url.hash.substring(1).split("&").filter(Boolean);
      if (params.includes("adapter=true")) return;
      if (params.some((p) => p.startsWith("jwt="))) return;

      const folders = url.pathname.split("/");
      const room = folders.pop();
      if (!room) return;

      const tenant = folders.filter(Boolean).join("/");
      const state = { room: room, tenant: tenant };

      // keep the config overrides in the hash, only the keys that the adapter
      // passes back to Jitsi. Others could overwrite the room or the client.
      for (const param of params) {
        const [key, value = ""] = param.split("=");
        const name = decodeURIComponent(key);
        if (!/^(config|interfaceConfig|iceServers)\\./.test(name)) continue;

        try {
          state[name] = JSON.parse(decodeURIComponent(value));
        } catch {
          state[name] = decodeURIComponent(value);
        }
      }

      window.location.replace(
        "/oidc/auth?prompt=none&state=" +
          encodeURIComponent(JSON.stringify(state)),
      );
    }

    oidcSilentLogin();`;

  const headers = new Headers();
  headers.append("Content-Type", "text/javascript");
  headers.append("Cache-Control", "max-age=3600");

  return new Response(body, { headers: headers });
}

// -----------------------------------------------------------------------------
// handler
// -----------------------------------------------------------------------------
async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;

  if (req.method !== "GET") return methodNotAllowed();

  if (path === "/health") {
    return ok("healthy");
  } else if (path === "/oidc/health") {
    return ok("healthy");
  } else if (path === "/oidc/auth") {
    return await auth(req);
  } else if (path === "/oidc/tokenize") {
    return await tokenize(req);
  } else if (path === "/oidc/silent-login.js") {
    return silentLogin();
  } else {
    return notFound();
  }
}

// -----------------------------------------------------------------------------
// main
// -----------------------------------------------------------------------------
async function main() {
  // Generate the crypto key and use it during the process lifetime.
  await setCryptoKey();

  // Get OIDC endpoints. It will try later if it fails in the initial try.
  await getEndpoints();

  console.log(`OIDC_ISSUER_URL: ${OIDC_ISSUER_URL}`);
  console.log(`OIDC_CLIENT_ID: ${OIDC_CLIENT_ID}`);
  console.log(
    `OIDC_CLIENT_SECRET: ${OIDC_CLIENT_SECRET ? "*** masked ***" : "not used"}`,
  );
  console.log(`OIDC_SCOPES: ${OIDC_SCOPES}`);
  console.log(`JWT_ALG: ${JWT_ALG}`);
  console.log(`JWT_HASH: ${JWT_HASH}`);
  console.log(`JWT_APP_ID: ${JWT_APP_ID}`);
  console.log(`JWT_APP_SECRET: *** masked ***`);
  console.log(`JWT_EXP_SECOND: ${JWT_EXP_SECOND}`);
  console.log(`HOSTNAME: ${HOSTNAME}`);
  console.log(`PORT: ${PORT}`);
  console.log(`AUTO_RETURN_TO_APP: ${AUTO_RETURN_TO_APP}`);
  console.log(`GUEST_ON_LOGIN_FAILURE: ${GUEST_ON_LOGIN_FAILURE}`);

  const controller = new AbortController();
  const shutdown = () => controller.abort();
  Deno.addSignalListener("SIGINT", shutdown);
  Deno.addSignalListener("SIGTERM", shutdown);

  try {
    const server = Deno.serve({
      hostname: HOSTNAME,
      port: PORT,
      signal: controller.signal,
    }, handler);

    // Wait the web server until the clean shutdown.
    await server.finished;
  } finally {
    Deno.removeSignalListener("SIGINT", shutdown);
    Deno.removeSignalListener("SIGTERM", shutdown);
  }
}

// -----------------------------------------------------------------------------
// Start the server only when run directly, not when imported by the tests.
if (import.meta.main) main();

export {
  ClientType,
  detectClientType,
  escapeHtml,
  generateHash,
  getBackendSafeRoomName,
  getMeetingUri,
  getSub,
  handler,
  setCryptoKey,
};
