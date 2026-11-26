# Architecture

## Code

- `src/adapter.ts`: the HTTP server and the whole flow.
- `src/config.ts`: the settings, read once from the environment at start.
- `src/context.ts`: builds the `context` claim from the user info. Admins may
  edit it for their needs.
- `tests/`: unit and endpoint tests with a fake OIDC provider, no network.

## Endpoints

All are GET; any other method gets 405. Unknown paths get 404.

| Path                    | Purpose                                         |
| ----------------------- | ----------------------------------------------- |
| `/health`               | `healthy`                                       |
| `/oidc/health`          | `healthy`, reachable through the Jitsi proxy    |
| `/oidc/auth`            | Redirect to the OIDC auth page                  |
| `/oidc/tokenize`        | OIDC callback; issue the token, return to Jitsi |
| `/oidc/silent-login.js` | The silent login script                         |

The adapter sits behind Jitsi's nginx, which proxies `/oidc/` to it. The
`redirect_uri` is always `https://<Host header>/oidc/tokenize`.

## Interactive login

1. Jitsi sends the user to `tokenAuthUrl`, which is
   `/oidc/auth?state={state}`. Jitsi does it on its own when a connection fails
   without a token, or when the user clicks login.
2. `/oidc/auth` redirects to the OIDC auth page with `prompt=consent` and the
   state unchanged.
3. The OIDC provider redirects to `/oidc/tokenize` with `code` and `state`.
4. The adapter gets the access token, then the user info, signs the Jitsi
   token and sends the user to the meeting URI. See `contract-jitsi.md`.

## Silent login

Jitsi loads `/oidc/silent-login.js` as a plain script in the head of its page
(`plugin.head.html`). The script:

- Skips in a frame (`window.self !== window.top`). Why: the IFrame API id in
  the hash would be lost, so the embedding page gets no events, and many OIDC
  providers refuse to be shown in a frame. This also covers the Electron app.
- Skips if the URL has a token (query or hash) or `adapter=true` in the hash.
  `adapter=true` stops a second round after the adapter has answered.
- Skips if there is no room in the path.
- Copies only `config.`, `interfaceConfig.` and `iceServers.` hash keys into
  the state. Why: these are the keys the adapter passes back; other keys could
  overwrite the room, the tenant or the client flags.
- Redirects to `/oidc/auth?prompt=none&state=...`.

The script is served with `Cache-Control: max-age=3600`, so a change reaches
browsers within an hour.

## Failures

| Case                                          | Answer                 |
| --------------------------------------------- | ---------------------- |
| Silent login fails (`prompt=none`), see below | Guest: meeting URI     |
| Any other failure with a usable state         | Login failed page, 401 |
| No host, no state, invalid state or no room   | 401, empty             |

- A silent login counts as failed with one of the errors listed in
  `contract-oidc.md`, or when `/oidc/auth` itself fails with `prompt=none`.
- The login failed page links to the meeting without a token and never
  redirects by itself. Why: if the meeting does not allow guests, Jitsi sends
  the user to the login again at once (web, Electron and mobile). An automatic
  redirect looped as long as the failure lasted, for example with a wrong
  client secret.
- Trade-off: a silent login with an OIDC session whose token step fails also
  gets the page, not the guest return. It only happens in a broken setup.

## Responses for apps

- Browser: 302 to the meeting URI.
- App clients (iOS, Android, Electron): an HTML page with a link to the
  meeting URI. With `AUTO_RETURN_TO_APP=true` it also sets
  `Refresh: 0; url=<meeting URI>`.
- The link is HTML-escaped. Why: the room and the tenant come from the state,
  which anyone can set.

## OIDC endpoints

Discovered from `<OIDC_ISSUER_URL>/.well-known/openid-configuration` at start.
If that fails, each request tries again until it works; then they are cached
for the process lifetime. Every request to the OIDC provider has a 10 second
timeout. Why: a hanging provider would hang the start and every login.

## Configuration

| Variable              | Default                | Notes                   |
| --------------------- | ---------------------- | ----------------------- |
| `OIDC_ISSUER_URL`     | an example URL         | Discovery base          |
| `OIDC_CLIENT_ID`      | `jitsi`                |                         |
| `OIDC_CLIENT_SECRET`  | empty                  | Empty: public client    |
| `OIDC_SCOPES`         | `openid profile email` |                         |
| `JWT_ALG`             | `HS256`                | Must match `JWT_HASH`   |
| `JWT_HASH`            | `SHA-256`              | Or HS384 + SHA-384, ... |
| `JWT_APP_ID`          | `myappid`              | Prosody `app_id`        |
| `JWT_APP_SECRET`      | `myappsecret`          | Prosody `app_secret`    |
| `JWT_EXP_SECOND`      | `10800`                | Token lifetime          |
| `HOSTNAME`            | `127.0.0.1`            | `0.0.0.0` in the image  |
| `PORT`                | `9000`                 |                         |
| `AUTO_RETURN_TO_APP`  | `false`                | `true` to enable        |
| `ALLOW_UNSECURE_CERT` | `false`                | Docker only             |

The default `JWT_APP_SECRET` is not rejected at start. Recorded, not planned.

## Deployment

- Docker: `Dockerfile` and `docker-entrypoint.sh`. The image runs as user
  `deno` with `--lock=/app/deno.lock --frozen`, so the dependencies are the
  ones in `deno.lock`. `ALLOW_UNSECURE_CERT=true` adds
  `--unsafely-ignore-certificate-errors`.
- Standalone: `templates/` holds the start script, the systemd unit and the
  nginx snippet. The start script comes with the certificate check off. Why:
  it makes development with a self-signed OIDC provider easier. The guide
  says how to switch it for production.
- The nginx location is `location ~ /oidc/`. Kept as it is: `^~ /oidc/`
  breaks a room named `oidc` (nginx answers `/oidc` with a 301 to `/oidc/`),
  and `~ ^/oidc/` only changes paths that Jitsi never uses.

## Releases

- The GitHub workflow is manual. It builds `linux/amd64` and `linux/arm64`
  and pushes `latest` and `v<build date>` to GHCR.
- The base image `denoland/deno` is not pinned. Why: it has only exact tags,
  and a pin would stop security fixes until someone bumps it.
- To update the dependencies, recreate `deno.lock` (see `docs/development.md`).
