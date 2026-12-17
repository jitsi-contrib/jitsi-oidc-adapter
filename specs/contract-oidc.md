# Contract with the OIDC provider

Only what the adapter uses. Standard OIDC otherwise.

## Discovery

`<OIDC_ISSUER_URL>/.well-known/openid-configuration`, with
`authorization_endpoint`, `token_endpoint` and `userinfo_endpoint`. All three
must be there.

## Auth request

GET to `authorization_endpoint`:

| Parameter       | Value                                  |
| --------------- | -------------------------------------- |
| `client_id`     | `OIDC_CLIENT_ID`                       |
| `response_type` | `code`                                 |
| `scope`         | `OIDC_SCOPES`                          |
| `prompt`        | `none` for silent login, else not sent |
| `redirect_uri`  | `https://<Host header>/oidc/tokenize`  |
| `state`         | The state from Jitsi, unchanged        |

- `redirect_uri` has no query. Why: providers such as Keycloak match the
  registered redirect URI exactly.
- No `prompt` for the interactive login. Why: it is the OIDC default, the
  provider shows only the screens it needs. `prompt=consent` made some providers
  show the consent screen at every login, e.g. Dex 2.46 or later.

## Callback

The provider redirects to `/oidc/tokenize` with `code` and `state`. On an error
it sends `error` and `state` instead.

These errors mean a silent login without a usable session. The user returns as a
guest:

- `login_required`
- `interaction_required`
- `consent_required`
- `account_selection_required`

Every other error, e.g. `access_denied`, is a failed login. See
`architecture.md`.

## Token request

POST to `token_endpoint`, form encoded: `grant_type=authorization_code`, `code`,
`redirect_uri` and `state`.

- Client authentication: with `OIDC_CLIENT_SECRET`, HTTP Basic with the client
  id and secret. Without it, `client_id` in the body (public client).
- `state` is not a token request parameter. It is kept: providers ignore unknown
  parameters and removing it gains nothing.
- The answer must have `access_token`. The ID token is not used. Why: the user
  info gives the same claims without a signature check.

## User info

GET to `userinfo_endpoint` with `Authorization: Bearer <access token>`.

- `sub` is required.
- `name`, `preferred_username`, `email` and `picture` are used if present, see
  `src/context.ts`.
