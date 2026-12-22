# Contributing to BAAG

Start from `main`. For a bug, describe the version, installation mode, steps, expected result and actual result. Reproduce with synthetic data. Use [private reporting](SECURITY.md) for vulnerabilities.

## Work on a change

1. Use a source checkout with Node.js 24.10 or later. Install dependencies with `npm ci`. Use `npm run build` followed by `npm start` for the local studio. Keep your test data separate from any live installation.
2. Add a regression test. For a visible change check English and Russian at phone and desktop widths. For a setup change run through the instructions in a clean directory.
3. Run the checks below. Explain behavior, scope, upgrade implications and any verification you could not run in your pull request. Do not include credentials, customer data, installation identifiers or browser profiles.
4. Keep [approved specification snapshots](spec/approved/README.md) immutable. Record proposed behavior separately. Only a project owner approves a specification through the studio.

## Checks

The browser suite uses Docker and an isolated test database. The verifier target builds a disposable Chromium image. Host-side checks also require Chrome or Chromium and OpenSSL. Set `CHROMIUM_PATH` to the executable if it is not named `chromium`.

```sh
npm run build
npm test
docker compose -p baag-test -f compose.test.yaml run --rm --build test
npm run runner:browser
npm run test:product
npm run test:hosts
npm run test:self-hosted
```

The [self-hosted workflow](.github/workflows/self-hosted.yml) exercises first setup, MCP, owner approval, deployments, upgrades, recovery and a private HTTPS network with isolated test credentials. These checks need no paid accounts. For Pi and Claude Code protocol checks, install both CLIs and run `BAAG_TEST_REPO=1 npm run test:harness` with a local test provider.

## Build a distribution

Use Linux, Bash, GNU tar, gzip, Git, Node 24 and npm 11. Run from a clean checkout after committing your change. The packager reads `HEAD` and ignores local modifications and untracked files. It builds the UI, runs the tests and checks the production dependencies and their notices.

```sh
version=$(node -p 'require("./package.json").version')
out=$(mktemp -d)
npm run release:bundle -- "$out"
(cd "$out" && sha256sum -c SHA256SUMS && tar -xzf "baag-$version.tar.gz")
test "$(cat "$out/baag-$version/REVISION")" = "$(git rev-parse HEAD)"
npm run test:distribution -- "$out/baag-$version"
```

The test uses a unique disposable Compose project on loopback. The distribution contains source, prebuilt UI, runtime npm dependencies, a Docker build recipe and a CycloneDX inventory of the npm runtime packages. Docker base images, optional models and external runner CLIs are outside the inventory. The packager writes the archive, inventory and checksums locally. It does not publish them.
