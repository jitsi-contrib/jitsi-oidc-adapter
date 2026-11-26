# Contract with the OIDC provider

Only what the adapter uses. Standard OIDC otherwise.

## Discovery

`<OIDC_ISSUER_URL>/.well-known/openid-configuration`, with
`authorization_endpoint`, `token_endpoint` and `userinfo_endpoint`. All three
must be there.

## Auth request

GET to `authorization_endpoint`:

| Parameter       | Value                                   |
| --------------- | --------------------------------------- |
| `client_id`     | `OIDC_CLIENT_ID`                        |
| `response_type` | `code`                                  |
| `scope`         | `OIDC_SCOPES`                           |
| `prompt`        | `none` for silent login, else `consent` |
| `redirect_uri`  | `https://<host>/oidc/tokenize`, fixed   |
| `state`         | The state from Jitsi, unchanged         |

- `redirect_uri` has no query. Why: providers such as Keycloak match the
  registered redirect URI exactly (PR #5, commit `8809aeb`).
- Open: `prompt=consent` is not the OIDC default. Providers that honour
  it (Entra ID, Google) may show the consent screen at each login. Needs a
  test against the provider before a change.

## Callback

The provider redirects to `/oidc/tokenize` with `code` and `state`, or with
`error` and `state`.

These errors mean a silent login without a usable session. The user returns
as a guest:

- `login_required`
- `interaction_required`
- `consent_required`
- `account_selection_required`

Every other error is a failed login. See `architecture.md`.

## Token request

POST to `token_endpoint`, form encoded: `grant_type=authorization_code`,
`code`, `redirect_uri` and `state`.

- Client authentication: with `OIDC_CLIENT_SECRET`, HTTP Basic with the
  client id and secret. Without it, `client_id` in the body (public client).
- `state` is not a token request parameter. It came in with PR #5, when the
  state moved out of `redirect_uri`. Kept: providers must ignore unknown
  parameters, and removing it gains nothing.
- The answer must have `access_token`.

## User info

GET to `userinfo_endpoint` with `Authorization: Bearer <access token>`.

- `sub` is required.
- `name`, `preferred_username` and `email` are used if present, see
  `contract-jitsi.md`.

## Network

- Every request has a 10 second timeout.
- `ALLOW_UNSECURE_CERT=true` (Docker) or the testing line of the standalone
  start script turns off the certificate check. Only for tests.
