# Build a static application from a Git checkout

[Self-hosting](self-hosted.md) · [Pair a runner](delivery/local.md#pair-a-machine) · [Operator guide](operations.md)

Use a trusted local checkout of the **product** and a separate checkout of **BAAG**. The machine operator controls repository access. The project owner approves a particular source selection, plan and workers. BAAG itself stays on `main`. The only Git write below is an explicit operator command in the product checkout.

## Select sources on the build machine

Run `npm ci` in the BAAG checkout with Node.js 24.10+ on Linux. Install Git. Use a dedicated low-privilege account with only the required checkouts and CLI configuration. Do not select secrets, personal data, deployment files or runner configuration. Outside both checkouts create a private file such as `$HOME/baag-repository.json`.

```json
{
  "name": "Lesson practice",
  "directory": "/srv/products/lessons",
  "files": ["public/index.html", "public/app.js", "public/app.css"]
}
```

```sh
export BAAG_REPOSITORY="$HOME/baag-repository.json"
npm run repository -- check
```

Check the name, exact commit, file names and hashes. `null` marks a new path that must be supplied by the builder. The absolute directory and original file contents stay off the pairing request. The operator can list 1–48 files with up to 400,000 bytes of initial UTF-8 text in total. Each path is at most 180 characters. Use forward slashes and ASCII letters, digits, dots, underscores and hyphens. Dot-prefixed names, traversal, glob patterns, case collisions, symlinks, submodules, executable files and binary data are outside this profile. BAAG reads ordinary blobs from the local `HEAD` commit. Staged edits, worktree edits, Git filters and unlisted files are excluded.

## Authorize a build

Copy the project's URL from **Connections → Runners**. [Invite](delivery/local.md#pair-a-machine) the builder by its name and set the invitation as `BAAG_RUNNER_TOKEN` for the first start. In the same shell choose one builder. For example, after setting `PROJECT_URL` to the copied URL, run one of the following.

```sh
npm run runner -- pi "$PROJECT_URL" lessons-pi
npm run runner -- claude "$PROJECT_URL" lessons-claude
npm run runner -- local "$PROJECT_URL" lessons-demo
```

The first two choices require a [configured CLI](delivery/local.md#use-an-existing-client). They send selected text and business requirements to the CLI provider. The studio and assigned browser receive the complete output bundle, including selected source files. Treat backups and the downloaded bundle as private. With no adapter, `local` replaces `public/index.html` with the model-free example renderer and preserves other existing selected files. With an adapter, `local` compiles the selected committed files as they are. Each local path requires all necessary sources to exist, except for the generated index in the first mode.

Pair a browser runner separately. Choose **Implementation → Build with → Build source**. Compare the full commit, file list, optional image and recipient machines. All builders for the order must agree on this source. A different revision, file selection or image requires a new pairing and a new order for that scope. Revoke superseded identities. A previous order cannot be repointed to another source on resume.

The generated site must provide `public/index.html` and use local assets under `public/` with extensions `.html`, `.css`, `.js`, `.mjs`, `.txt`, `.json` or `.svg`. A reference to `/app.js` loads `public/app.js`. Each declared example supplies a key, label and expected outcome. For browser checks render a visible native button with `data-case` equal to that key, containing the label. On activation place the exact expected text in a previously empty visible element with `data-result` equal to that key. The verifier runs without external network access at widths 1280 and 390. A green result covers these particular interactions. Test any other behavior independently.

## Optional offline build image

The [example image](../examples/site-builder/) strips erasable TypeScript annotations from `src/*.ts` and copies the contents of `public/`. It never imports the application. For example, select `public/index.html` and `src/app.ts` and reference `/app.js` from the page. Avoid listing a pre-existing `public/app.js` alongside that input.

```sh
docker build -t baag-lessons-builder:local examples/site-builder
docker image inspect --format '{{.Id}}' baag-lessons-builder:local
```

Add the resulting `sha256:…` value as `"adapter"` in the private JSON selection. Recheck and pair the builder on the machine with that image. Use only images the operator has reviewed and loaded locally. Docker access is privileged. The runner never pulls a requested image from the network or mounts the checkout into the container.

The image must have a `node` user and accept `{"files":[{"path":"src/app.ts","text":"..."}]}` on standard input. Write a JSON array of `{"path":"public/…","text":"…"}` records to standard output. The same file name constraints apply. Include a non-empty `public/index.html`. The container has a read-only root, writable temporary directory, no network and bounded resources. Keep the canonical bundle (metadata, sources and optional web output combined) at or below 550,000 bytes. The browser checks only this public tree. Publish only this tree, and keep out of it everything that visitors must not read.

## Review the result and create a product branch

After verification the project owner can download `BAAG-R1.baag.json`, see the changed paths and copy the command for that exact release. Run it from the BAAG checkout on the selected machine. Pass the SHA-256 displayed by the studio via a trusted channel. A hash calculated only from the downloaded file gives no independent comparison.

```sh
npm run repository -- branch /private/downloads/BAAG-R1.baag.json "$VERIFIED_SHA256"
```

The command checks the exact bytes, source manifest, base commit and resulting changed paths. It creates `baag/r1-<first 16 digest characters>` in the product repository using a temporary index. It leaves the checked-out branch, staged edits and working files in place. Repeating the same command returns the existing matching branch. A mismatch stops the operation. Review the diff, run project-specific tests and decide whether to merge. BAAG never pushes that branch. Publishing the result is up to [your project](automatic-delivery.md).

## Repeat the checks

```sh
npm run runner:browser
npm run test:repository
BAAG_TEST_REPO=1 npm run test:harness
```

The repository test creates and discards a test checkout. The harness test also requires both installed CLIs. It uses temporary configuration and a synthetic provider on loopback. It checks the offline image, changed files, isolation of unselected edits and browser interactions. These tests do not establish the quality of a particular model or the suitability of a customer's own application.
