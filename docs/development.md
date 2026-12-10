# Development

Everything runs in Docker:

```bash
docker compose run --rm dev                    # lint, typecheck, unit tests, build
docker compose --profile test run --rm e2e     # end-to-end tests against an isolated container without internet
docker compose --profile test run --rm e2e-php # the PHP test helper against the same container
docker compose --profile test down
docker compose --profile compat run --rm compat-js  # official JavaScript SDKs of the mail providers
docker compose --profile compat run --rm compat-php # official PHP SDKs of the mail providers
docker compose --profile compat down
```

The compatibility suites install the latest official SDKs when the image is built and then run on the same
internal network, so the SDKs cannot reach the real providers.

The end-to-end tests run Postroom on an internal Docker network without a default route, so they also prove that
it works fully offline. ESLint forbids outbound network clients in `src/`.

GitHub Actions run the same commands: the checks and the end-to-end tests on every push to `master` and every pull
request, the provider SDK suites every Monday (and on demand from the Actions tab), so a new SDK version that breaks
compatibility shows up without a release.

## Releasing

1. Set the version in `package.json`, `package-lock.json` and the `org.opencontainers.image.version` label in the
   `Dockerfile`, and rename `## Unreleased` in `CHANGELOG.md` to `## <version>`.
2. Commit, then push a tag: `git tag v0.5.0 && git push origin master v0.5.0`.

The release workflow checks that the tag matches those three files, runs all checks and end-to-end tests, publishes
the amd64 and arm64 image to `ghcr.io/tommasv/postroom` as `0.5.0`, `0.5` and `latest`, verifies both platforms in
the registry and that the image starts healthy, and creates the GitHub release from the changelog section.

To refresh the bundled caniemail data (the only command that downloads anything):

```bash
docker compose run --rm dev npm run caniemail:update
```

## Screenshots and animation

The images in the README come from a made-up shop and are produced by a script, so they can be refreshed after a UI
change:

```bash
docker compose --profile demo run --build --rm demo
docker compose --profile demo down
```

It starts Postroom on an internal network, sends the demo emails, SMS and push notification from
`scripts/demo/emails` and `scripts/demo/capture.mjs`, and writes light and dark screenshots and `demo.gif` to
`docs/images`.
