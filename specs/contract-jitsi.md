# Contract with Jitsi

## State from Jitsi

Jitsi builds the state in `react/features/authentication/functions.any.ts`
(`_getTokenAuthState`) and puts it, JSON encoded, into `tokenAuthUrl` in place
of `{state}`.

| Key                 | Meaning                         | Used          |
| ------------------- | ------------------------------- | ------------- |
| `room`              | Room name                       | Yes           |
| `tenant`            | Path before the room, may be "" | Yes           |
| `ios`, `android`    | Set by the mobile app           | Client type   |
| `electron`          | Set by the Electron app         | Client type   |
| `config.*`          | Config overrides                | Passed back   |
| `interfaceConfig.*` | Interface config overrides      | Passed back   |
| `iceServers.*`      | ICE server overrides            | Passed back   |
| `roomSafe`          | Lowercase backend room name     | No, see below |
| `refreshToken`      | Jitsi refresh token, if any     | No            |

The silent login script builds the same shape: `room`, `tenant` and the
allowed hash keys. It never sets client flags.

Open: the room claim uses `room`. Prosody compares the claim with the
backend room name, which is the encoded form. A mobile app that sends a raw
Unicode room may need `roomSafe`. Needs a test on a device before a change.

## Meeting URI

`<scheme>://<host>/<tenant>/<room>#adapter=true[&<overrides>][&jwt=<token>]`

| Client   | Scheme           |
| -------- | ---------------- |
| Browser  | `https`          |
| iOS      | `org.jitsi.meet` |
| Android  | `intent`         |
| Electron | `jitsi-meet`     |

Android also gets the suffix
`#Intent;scheme=org.jitsi.meet;package=org.jitsi.meet;end`.

- `adapter=true` marks a URI the adapter made. The silent login script skips
  it.
- Overrides: only the `config.`, `interfaceConfig.` and `iceServers.` keys of
  the state, each value JSON encoded, then URI encoded. Jitsi allows only
  these keys in the state too.
- `jwt`: the token as a JSON string (`"..."`), URI encoded. Jitsi parses hash
  values as JSON.
- The whole URI goes through the URL parser (`new URL(uri).href`). Why: it
  percent-encodes non-ASCII room names and drops tabs and newlines. The URI
  goes into the `Refresh` header, which accepts only Latin-1. ASCII and
  encoded URIs come out unchanged.

### Why the token is in the hash

The browser never sends the hash to a server. So the token stays out of the
access logs of the proxies and out of the `Referer` header. Jitsi itself still
sends it to Prosody as `?token=` on the BOSH or websocket URL; that is outside
the adapter.

### Minimum versions

The token in the hash needs:

- Jitsi web: build 8000 or newer. 7996 to 7999 read the hash token without
  JSON parsing and break the login. Older builds read only `?jwt=`.
- Mobile: SDK 10.0.0 or newer.
- Electron: a release with hash token support (upstream, January 2025). Not
  verified here.

## Jitsi token

HS256 by default, signed with `JWT_APP_SECRET`.

| Claim     | Value                                                   |
| --------- | ------------------------------------------------------- |
| `aud`     | `JWT_APP_ID`                                            |
| `iss`     | `JWT_APP_ID`                                            |
| `sub`     | Last folder of the tenant, or the host without a tenant |
| `room`    | `room` from the state                                   |
| `iat`     | Now                                                     |
| `exp`     | Now plus `JWT_EXP_SECOND`                               |
| `context` | From `src/context.ts`                                   |

- No `nbf`. Why: it is optional for Prosody and the Jitsi client, and Prosody
  checks it without leeway. A rounded value or a small clock skew rejected
  fresh tokens.
- Default `context.user`: `id` (user info `sub`), `name` (`name`, else
  `preferred_username`), `email`, `lobby_bypass: true` and
  `security_bypass: true`. The two flags are read by the jitsi-contrib
  `token_lobby_bypass` and `token_security_ondemand` plugins.

## What Jitsi does with the answer

- With a token: Jitsi connects with it. If Prosody rejects it, Jitsi does not
  start the login again, so there is no loop.
- Without a token: if the meeting needs a login, Jitsi sends the user to
  `tokenAuthUrl` again at once (`_handleLogin`). This is why a failed
  interactive login stops on the login failed page.
- Jitsi web removes the hash and the query from the address bar after the
  connection, unless it runs in a frame.
- Inline token auth (`tokenAuthInline`, a popup) is not supported.
