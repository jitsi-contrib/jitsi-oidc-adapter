# Glossary

- **access token**: the OIDC token from the token endpoint. Used once to get the
  user info.
- **adapter=true**: hash key that marks a meeting URI made by the adapter.
- **app client**: the iOS, Android or Electron app.
- **client flags**: `ios`, `android` and `electron` in the state.
- **guest**: a user in the meeting without a Jitsi token.
- **interactive login**: a login with `prompt=consent`, started by Jitsi.
- **Jitsi token**: the JWT the adapter signs for Jitsi. Called `jwt` in the
  hash.
- **login failed page**: the page shown when the login fails.
- **meeting URI**: where the user goes after the adapter, see
  `contract-jitsi.md`.
- **OIDC provider**: the identity provider, e.g. Keycloak.
- **overrides**: the `config.`, `interfaceConfig.` and `iceServers.` keys.
- **room**: the meeting name, the last part of the meeting path.
- **silent login**: a login with `prompt=none`, started by the script.
- **state**: the JSON object Jitsi sends through the OIDC flow and gets back.
- **sub**: in the Jitsi token, the backend name of the last folder of the tenant
  or the host. Not the user info `sub`, which becomes `context.user.id`.
- **tenant**: the path before the room, e.g. `team` in `/team/room`.
- **tokenAuthUrl**: Jitsi setting that points to `/oidc/auth`.
