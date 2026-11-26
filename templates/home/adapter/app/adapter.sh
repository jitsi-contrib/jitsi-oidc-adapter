#!/bin/bash
set -e

BASEDIR=$(dirname $0)

# testing
# allow a self-signed certificate if the OIDC provider has no trusted
# certificate
deno run --allow-net --allow-env --unsafely-ignore-certificate-errors $BASEDIR/adapter.ts

# production
# deno run --allow-net --allow-env $BASEDIR/adapter.ts
