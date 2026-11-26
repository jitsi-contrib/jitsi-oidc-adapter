# Glossary

- **access token**: the OIDC token from the token endpoint. Used once to get
  the user info. Never sent to Jitsi.
- **adapter=true**: hash key that marks a meeting URI made by the adapter.
- **app client**: the iOS, Android or Electron app. Gets an HTML page with a
  link instead of a redirect.
- **app return page**: the HTML page for an app client after the login.
- **auth code**: the short-term `code` the OIDC provider sends to tokenize.
- **client flags**: `ios`, `android` and `electron` in the state.
- **guest**: a user in the meeting without a Jitsi token.
- **hash**: the fragment of the meeting URI, after `#`.
- **interactive login**: a login with `prompt=consent`, started by Jitsi.
- **Jitsi token**: the JWT the adapter signs for Jitsi. Called `jwt` in the
  hash.
- **login failed page**: the 401 page with a link back to the meeting.
- **meeting URI**: where the user goes after the adapter, see
  `contract-jitsi.md`.
- **OIDC provider**: the identity provider, e.g. Keycloak.
- **overrides**: the `config.`, `interfaceConfig.` and `iceServers.` keys.
- **room**: the meeting name, the last part of the meeting path.
- **silent login**: a login with `prompt=none`, started by the script.
- **state**: the JSON object Jitsi sends through the OIDC flow and gets back.
- **sub**: in the Jitsi token, the tenant or the host. Not the user info
  `sub`, which becomes `context.user.id`.
- **tenant**: the path before the room, e.g. `team` in `/team/room`.
- **tokenAuthUrl**: Jitsi setting that points to `/oidc/auth`.
