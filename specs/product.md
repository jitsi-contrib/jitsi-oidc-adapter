# Product

## Goal

Let Jitsi users log in through an existing OIDC provider (SSO), without a user
database in Jitsi. Jitsi only sees a signed token.

## What it is

- An OIDC client (authorization code flow) in front of Jitsi's token
  authentication.
- A token issuer: it signs a Jitsi token with the app secret that Prosody also
  knows.
- A small script (silent login) that logs the user in without interaction if
  there is already a session at the OIDC provider.
- Stateless. It keeps no session and no store. Everything needed in a round trip
  travels in the OIDC `state` parameter.

## What it is not

- Not an identity provider. Users and passwords stay at the OIDC provider.
- Not an access control layer. Every user the OIDC provider accepts may join
  every room. The room claim is taken from the state.
- Not a session manager. No logout, no refresh tokens. The Jitsi token is valid
  until `exp`.
- No PKCE and no binding of the state to the browser. Why: both need server-side
  state or a cookie, and the adapter is stateless. Recorded, not planned.

## Features

- Login for the Jitsi web client, the Electron app and the mobile apps.
- Guests: if the meeting allows guests, a user without a login joins as a guest.
- Optional silent login, see `architecture.md`.
- Optional automatic return to the app after the login (`AUTO_RETURN_TO_APP`).
- Optional guest return after a failed login (`GUEST_ON_LOGIN_FAILURE`).
