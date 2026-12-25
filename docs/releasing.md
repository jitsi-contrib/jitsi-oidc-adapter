# Releasing

- Apply your changes.
- Test these changes on a test environment.
- Update `LABEL version` in Dockerfile. Use the date, for example `v20261215`.
  For a second release on the same day, add a number: `v20261215.1`. The
  workflow uses this value as the image tag.
- Run the action manually on GitHub to generate the Docker image.\
  `Actions` -> `jitsi-oidc-adapter` -> `Run workflow`
- Verify the signature and the SBOM of the new image. See
  [Verify the image](setup-docker.md#3-verify-the-image-optional).
- Create a release on GitHub. Use the same version as tag.
