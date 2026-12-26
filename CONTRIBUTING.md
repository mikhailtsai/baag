# Contributing to BAAG

Start from `main`. For a bug, describe the version, installation mode, steps, expected result and actual result. Reproduce with synthetic data. Use [private reporting](SECURITY.md) for vulnerabilities.

## Work on a change

1. Use a source checkout with Node.js 24.10 or later. Install dependencies with `npm ci`. Use `npm run build` followed by `npm start` for the local studio. Keep your test data separate from any live installation.
2. Add a regression test. For a visible change check English and Russian at phone and desktop widths. For a setup change run through the instructions in a clean directory.
3. Run the checks below. Explain behavior, scope, upgrade implications and any verification you could not run in your pull request. Do not include credentials, customer data, installation identifiers or browser profiles.
4. Keep [approved specification snapshots](spec/approved/README.md) immutable. Record proposed behavior separately. Only the owner of a project approves its specification, in the studio. For BAAG itself the owner can also do it in words that answer a question about the named release. The [approval record](spec/approved/README.md#maintain-the-archive) quotes them with their date. The owner has also allowed Claude to approve releases of BAAG's own specification that hold what was agreed with the owner. The [approval record](spec/approved/README.md#maintain-the-archive) names the limits, and such a release names Claude and not the owner. An agent never decides by itself that something else was an approval, and a merge approves nothing.

## Checks

The browser suite uses Docker and an isolated test database. The host-side check of a distribution also requires Chrome or Chromium. Set `CHROMIUM_PATH` to the executable if it is not named `chromium`.

```sh
npm run build
npm test
docker compose -p baag-test -f compose.test.yaml run --rm --build test
```

The [self-hosted workflow](.github/workflows/self-hosted.yml) exercises first setup, MCP, owner approval, reported work and recovery with isolated test credentials. These checks need no paid accounts.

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

The test uses a unique disposable Compose project on loopback. The distribution contains source, prebuilt UI, runtime npm dependencies, a Docker build recipe and a CycloneDX inventory of the npm runtime packages. Docker base images, and optional models are outside the inventory. The packager writes the archive, inventory and checksums locally. It does not publish them.

## Publish a version

Every new version in `package.json` becomes a release. The same change names it in the [README](README.md#install), the [installation guide](docs/install.md) and the [change log](CHANGELOG.md). After it is merged and all checks on `main` are green:

1. Package the merged commit as above.
2. Create the release `v` + version for this commit with the archive, the inventory and `SHA256SUMS`. The tag also publishes the studio image.
3. Install it once with the commands of the README. Their links work only from now on, so do this right after the merge.
