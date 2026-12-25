# Architecture

## Code

- `src/adapter.ts`: the HTTP server and the whole flow.
- `src/config.ts`: the settings, read once from the environment at start.
- `src/context.ts`: builds the `context` claim from the user info. Admins may
  edit it for their needs.
- `tests/`: unit and endpoint tests with a fake OIDC provider, no network.

## Endpoints

All are GET. Any other method gets 405. Unknown paths get 404.

| Path                    | Purpose                                         |
| ----------------------- | ----------------------------------------------- |
| `/health`               | `healthy`                                       |
| `/oidc/health`          | `healthy`, reachable through the Jitsi proxy    |
| `/oidc/auth`            | Redirect to the OIDC auth page                  |
| `/oidc/tokenize`        | OIDC callback; issue the token, return to Jitsi |
| `/oidc/silent-login.js` | The silent login script                         |

The adapter sits behind Jitsi's nginx, which proxies `/oidc/` to it.

## Interactive login

1. Jitsi sends the user to `tokenAuthUrl`, which is `/oidc/auth?state={state}`.
   Jitsi does it on its own when the meeting needs a login and there is no token
   or an expired one. It also does it when the user clicks login.
2. `/oidc/auth` redirects to the OIDC auth page with the state unchanged.
3. The OIDC provider redirects to `/oidc/tokenize` with `code` and `state`.
4. The adapter gets the access token, then the user info, signs the Jitsi token
   and sends the user to the meeting URI. See `contract-jitsi.md`.

## Silent login

Jitsi loads `/oidc/silent-login.js` as a plain script in the head of its page
(`plugin.head.html`). The script:

- Skips in a frame (`window.self !== window.top`). Why: the IFrame API id in the
  hash would be lost, so the embedding page gets no events. Many OIDC providers
  also refuse to be shown in a frame. This also covers the Electron app.
- Skips if the URL has a token (query or hash) or `adapter=true` in the hash.
- Skips if there is no room in the path.
- Copies only the override keys of the hash into the state. Why: other keys
  could overwrite the room, the tenant or the client flags.
- Redirects with `location.replace` to `/oidc/auth?prompt=none&state=...`. Why:
  with a normal redirect, Back would start the silent login again.

The script is served with `Cache-Control: max-age=3600`, so a change reaches
browsers within an hour.

## Failures

| Case                                          | Answer                 |
| --------------------------------------------- | ---------------------- |
| Silent login fails (`prompt=none`), see below | Guest: meeting URI     |
| Any other failure with a usable state         | Login failed page, 401 |
| The same with `GUEST_ON_LOGIN_FAILURE=true`   | Guest: meeting URI     |
| No host, no state, invalid state or no room   | 401, empty             |

- A silent login counts as failed when the OIDC provider answers with one of the
  errors in `contract-oidc.md`. It also counts as failed when `/oidc/auth`
  itself fails with `prompt=none`. Why the error code: the callback does not
  carry the prompt and the adapter keeps no state.
- The login failed page links to the meeting without a token and never redirects
  by itself. Why: if the meeting does not allow guests, Jitsi sends the user to
  the login again at once. An automatic redirect would loop as long as the
  failure lasts, for example with a wrong client secret.
- `GUEST_ON_LOGIN_FAILURE=true` returns as a guest instead, for setups that
  allow guests. Why: a user the OIDC provider denies, e.g. without the needed
  role, should join as a guest. Default `false`. Why: in a setup without guests,
  it loops. The adapter cannot tell if guests are allowed.
- Trade-off: a silent login with an OIDC session whose token step fails also
  gets the page, not the guest return. It only happens in a broken setup or
  during an OIDC provider outage.

## Responses for apps

- Browser: 302 to the meeting URI.
- App clients (iOS, Android, Electron): an HTML page with a link to the meeting
  URI. With `AUTO_RETURN_TO_APP=true` it also sets
  `Refresh: 0; url=<meeting URI>`.
- The link is HTML-escaped. Why: the room and the tenant come from the state,
  which anyone can set.

## OIDC endpoints

Discovered at start, see `contract-oidc.md`. If that fails, each request tries
again until it works. Then they are cached for the process lifetime. Every
request to the OIDC provider has a 10 second timeout. Why: a hanging provider
would hang the start and every login.

## Configuration

The settings and their defaults are in `src/config.ts`. The `Dockerfile` sets
its own defaults as `ENV` and these win in the image, so a default changes in
both places. Today they differ only in `HOSTNAME`: `127.0.0.1` and `0.0.0.0`.

Points that are not obvious:

- `JWT_ALG` and `JWT_HASH` must match, for example `HS256` and `SHA-256`. Only
  HMAC algorithms work.
- The default `JWT_APP_SECRET` is not rejected at start. Recorded, not planned.
- Secrets are never logged. The start log masks `OIDC_CLIENT_SECRET` and
  `JWT_APP_SECRET`.

## Deployment

- Docker: `Dockerfile` and `docker-entrypoint.sh`. The image runs as user `deno`
  with `--lock=/app/deno.lock --frozen`, so the dependencies are the ones in
  `deno.lock`. `ALLOW_UNSECURE_CERT=true` adds
  `--unsafely-ignore-certificate-errors`.
- Standalone: `templates/` holds the start script, the systemd unit and the
  nginx snippet. It runs without `deno.lock`. The start script comes with the
  certificate check off. Why: it makes development with a self-signed OIDC
  provider easier. The guide says how to switch it for production.
- The nginx location is `location ~ /oidc/`. Kept as it is: `^~ /oidc/` breaks a
  room named `oidc` (nginx answers `/oidc` with a 301 to `/oidc/`) and
  `~ ^/oidc/` only changes paths that Jitsi never uses.
- The nginx snippet sets `Host $http_host`. Why: the redirect URI and the
  meeting URI are built from it, port included. `$host` drops the port.

## Releases

- The GitHub workflow is manual. It builds `linux/amd64` and `linux/arm64` and
  pushes `latest` and the `LABEL version` of the `Dockerfile` to GHCR.
- The workflow signs the multi-arch digest with cosign, keyless, with its GitHub
  identity. Why: there is no key to store or leak. The identity contains the
  repo, the workflow file name and the branch. Renaming one of them, or running
  the workflow from another branch, breaks the verification for users.
- The workflow attaches an SPDX SBOM to the image, one per platform. It is part
  of the signed digest, so there is no separate `cosign attest`.
- The SBOM does not list the JSR packages. `/SBOM/application-dependencies.json`
  in the image lists them.
- The base image `denoland/deno` is not pinned. Why: it has only exact tags, and
  a pin would stop security fixes until someone bumps it.
- To update the dependencies, recreate `deno.lock` (see `docs/development.md`).
