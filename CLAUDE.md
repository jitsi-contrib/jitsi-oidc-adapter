# jitsi-oidc-adapter

A small Deno service between Jitsi and an OIDC provider such as Keycloak. It
logs the user in at the OIDC provider, signs a Jitsi token from the user info
and sends the user back to the meeting. It runs as a Docker image or as a
standalone service next to Jitsi. It is stateless. The details are in `specs/`.

Keep existing deployments working. A change that alters what Jitsi, the OIDC
provider or an admin sees needs a clear reason and a note in the specs.

## Specs

- `specs/` is authoritative. Code follows it. Write only what the next change
  needs and update the specs in the same commit as the code.
- Each rule that is not obvious from the code carries a short "why". Things we
  chose not to do are recorded too, so they are not raised again.
- `specs/glossary.md` lists the terms. Update it with every term change.

## Verification commands

Run all of them after every change, whatever it touches: code, tests, specs,
docs, CI or the Dockerfile. Report the results with the commit message. Use no
other formatter.

All of them must pass. If one fails or cannot run, stop: the change is not done
and gets no commit message until it is fixed. Never skip a check or replace it
with a weaker one.

- Format, code and Markdown: `deno fmt --check`
- Lint: `deno lint`
- Type check: `deno check src/adapter.ts tests/*.ts`
- Tests, both runs:

  ```bash
  deno test --allow-env tests/
  OIDC_CLIENT_SECRET=s AUTO_RETURN_TO_APP=true GUEST_ON_LOGIN_FAILURE=true \
    deno test --allow-env tests/
  ```

The config is read once per test run, so the second run covers the other
branches. There is no CI for the tests, by choice.

## User documents

The README and `docs/` use simple English: short sentences, common words, one
idea per sentence. Most readers know English as a second language. Specs are
internal and not covered by this rule.

## Commits

Type prefix (`feat`, `fix`, `refactor`, `test`, `docs`, `ci`, `build`, `chore`),
a short subject and a short body when the reason is not obvious. One atomic
change per commit.
