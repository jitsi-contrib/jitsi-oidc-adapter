# ------------------------------------------------------------------------------
# prod
# ------------------------------------------------------------------------------
FROM denoland/deno
LABEL version="v20261217"

WORKDIR /app

COPY src/config.ts src/context.ts src/adapter.ts deno.lock /app/
COPY docker-entrypoint.sh /usr/local/bin/
RUN \
  mkdir -p /SBOM && \
  deno cache --lock=/app/deno.lock --frozen /app/adapter.ts && \
  deno info --lock=/app/deno.lock --frozen /app/adapter.ts --json \
    > /SBOM/application-dependencies.json && \
  chmod +x /usr/local/bin/docker-entrypoint.sh

ENV OIDC_ISSUER_URL="https://ucs-sso-ng.mydomain.corp/realms/ucs"
ENV OIDC_CLIENT_ID="jitsi"
ENV OIDC_CLIENT_SECRET=""
ENV OIDC_SCOPES="openid profile email"
ENV JWT_ALG="HS256"
ENV JWT_HASH="SHA-256"
ENV JWT_APP_ID="myappid"
ENV JWT_APP_SECRET="myappsecret"
ENV JWT_EXP_SECOND=10800
ENV ALLOW_UNSECURE_CERT=false
ENV HOSTNAME="0.0.0.0"
ENV PORT=9000

USER deno
EXPOSE 9000
ENTRYPOINT ["docker-entrypoint.sh"]
