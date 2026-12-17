# Contract with Jitsi

## State from Jitsi

Jitsi puts the state, JSON encoded, into `tokenAuthUrl` in place of `{state}`.

| Key                 | Meaning                      | Used        |
| ------------------- | ---------------------------- | ----------- |
| `room`              | Room name, may be raw        | URI, claim  |
| `tenant`            | Path before the room, if any | Yes         |
| `ios`, `android`    | Set by the mobile app        | Client type |
| `electron`          | Set by the Electron app      | Client type |
| `config.*`          | Config overrides             | Passed back |
| `interfaceConfig.*` | Interface config overrides   | Passed back |
| `iceServers.*`      | ICE server overrides         | Passed back |
| `roomSafe`          | Lowercase backend room name  | Room claim  |
| `refreshToken`      | Jitsi refresh token, if any  | No          |

The silent login script builds the same shape: `room`, `tenant` and the override
keys of the hash. It never sets client flags or `roomSafe`.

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

- `adapter=true` marks a URI the adapter made. The silent login script skips it,
  so it does not start a second round.
- Overrides: only the override keys of the state, each value JSON encoded, then
  URI encoded. Jitsi allows only these keys in the state too.
- `jwt`: the token as a JSON string (`"..."`), URI encoded. Jitsi parses hash
  values as JSON.
- The whole URI goes through the URL parser (`new URL(uri).href`). Why: it
  percent-encodes non-ASCII room names and drops tabs and newlines. The URI goes
  into the `Refresh` header, which accepts only Latin-1. Usual ASCII and already
  encoded URIs come out unchanged.

### Why the token is in the hash

The browser never sends the hash to a server. So the token stays out of the
access logs of the proxies and out of the `Referer` header. Jitsi itself still
sends it to Prosody as `?token=` on the BOSH or websocket URL. That is outside
the adapter.

### Minimum versions

The token in the hash needs:

- Jitsi web: `stable-9584` or newer (web build 8000).
- Mobile: app `24.3.0` or newer (SDK 10.0.0).
- Electron: a release with hash token support.

Open: the first Electron release with hash token support is not known. Needs a
check before it is documented.

## Jitsi token

Signed with `JWT_APP_SECRET`, HS256 by default.

| Claim     | Value                                                  |
| --------- | ------------------------------------------------------ |
| `aud`     | `JWT_APP_ID`                                           |
| `iss`     | `JWT_APP_ID`                                           |
| `sub`     | Last folder of the tenant as Jitsi names it, else host |
| `room`    | `roomSafe` from the state, else computed from `room`   |
| `iat`     | Now                                                    |
| `exp`     | Now plus `JWT_EXP_SECOND`                              |
| `context` | From `src/context.ts`                                  |

- The room claim is `roomSafe`. Why: Prosody compares it with the backend room
  name, and `mod_muc_allowners` does so without lowercasing. Jitsi builds that
  name from the URL path part: it removes `:?#[]@!$&'()*+,;=></"`, decodes,
  applies NFKC, lowercases, URI encodes and lowercases again. Prosody lowercases
  only the ASCII letters of the claim, so the raw `room` fails for a non-ASCII
  name and for these characters.
- Without `roomSafe` (the silent login state), the adapter computes the name
  from `room` the same way.
- `sub` is the tenant as Jitsi names it: decoded, dots replaced by underscores,
  lowercased, not encoded. Why: Prosody compares it with that name when domain
  verification is on, and `mod_muc_allowners` compares it without lowercasing.
- No `nbf`. Why: it is optional for Prosody and the Jitsi client, and Prosody
  checks it without leeway. A small clock skew would reject fresh tokens.
- `context.user` sets `lobby_bypass` and `security_bypass`. The jitsi-contrib
  `token_lobby_bypass` and `token_security_ondemand` plugins read them.
- `context.user.avatar` is `picture` from the user info, else empty. Jitsi
  ignores an empty avatar. The image URL must be reachable by every participant.

## What Jitsi does with the answer

- With a token: Jitsi connects with it. If Prosody rejects it, Jitsi does not
  start the login again, so there is no loop.
- Without a token: if the meeting needs a login, Jitsi sends the user to
  `tokenAuthUrl` again at once. See the failures in `architecture.md`.
- With an expired token: Jitsi asks for a new login.
- Jitsi web removes the hash and the query from the address bar after the
  connection, unless it runs in a frame.
- Inline token auth (`tokenAuthInline`, a popup) is not supported.
