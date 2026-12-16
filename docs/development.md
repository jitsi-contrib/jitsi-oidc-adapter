# Development Notes

## Running the checks

Check the format, the lint rules and the types. The format check covers the
Markdown files too:

```bash
deno fmt --check
deno lint
deno check src/adapter.ts tests/*.ts
```

The tests read the config once per run. The second run covers the client secret,
the auto return to the app and the guest return after a failed login:

```bash
deno test --allow-env tests/
OIDC_CLIENT_SECRET=s AUTO_RETURN_TO_APP=true GUEST_ON_LOGIN_FAILURE=true \
  deno test --allow-env tests/
```

## Updating the dependencies

The Docker image uses the versions in `deno.lock`. To update them, recreate the
lock and commit it:

```bash
rm deno.lock
deno cache --lock=deno.lock src/adapter.ts
```

## Building the image

```bash
docker build -t jitsi-oidc-adapter .
```

## Running the container

```bash
docker run \
  --name adapter \
  -p "9000:9000/TCP" \
  -e OIDC_ISSUER_URL=https://ucs-sso-ng.mydomain.corp/realms/ucs \
  -e OIDC_CLIENT_ID=jitsi \
  -e JWT_APP_ID=myappid \
  -e JWT_APP_SECRET=myappsecret \
  -e ALLOW_UNSECURE_CERT=true \
  jitsi-oidc-adapter
```

## Stopping the container

```bash
docker stop adapter
```
