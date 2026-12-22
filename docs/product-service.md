# Deliver an application with server-side progress

[Русский](product-service.ru.md) · [Automatic delivery](automatic-delivery.md) · [Installation](self-hosted.md) · [Proposed specification](../spec/proposals/product-service.json)

Use this target for a quiz, a training exercise or a calculator with personal history. The browser calls a real API. A separate process runs the product's business rules and commits the result to its own SQLite database. Closing the studio tab, restarting the container and shipping a compatible new release all preserve progress.

**Scope** — one project, one server instance, one origin and one database. Each browser profile has its own temporary identity. There is no account recovery, cross-device sync, shared business data, payment processing, arbitrary network access or general database migration. Keep this deployment on a trusted network. Anyone who can reach the address can run actions and create data. Keep sensitive and regulated data out. Budget disk space, limit traffic at the network boundary and test recovery before admitting visitors.

## Connect the three roles

Start the [studio](self-hosted.md), create a project, set `PROJECT_URL` to the full project URL copied from **Connections → Runners** and use the same BAAG revision on every machine. Run `npm ci` in the checkout with Node.js 24.10 or later. Use separate trusted accounts for builders, browser verification and deployment. Each command below runs in the indicated machine's checkout.

| Role | Prepare once | Keep running |
| --- | --- | --- |
| Builder | Sign into Pi or Claude Code locally. Unset `BAAG_REPOSITORY` for this target. | `npm run runner -- pi "$PROJECT_URL" builder` or replace `pi` with `claude` |
| Browser | With Docker available run `npm run runner:browser`, including after upgrading from a static-only installation. | `npm run runner -- browser "$PROJECT_URL" verifier` |
| DevOps | Start the dedicated product service below on a Linux host with Docker Compose. | Run the DevOps command below on the product host. |

Use `local` instead of `pi` to rehearse authored choices and numeric rules without model calls. The sample records attempts and progress. Generating custom business logic requires a coding client. Its provider can receive the specification, instructions and previous confirmed application source. Studio model limits do not cover that account. Visitor data stays in the product database.

### Local rehearsal

For a studio at `http://localhost:7410`, **Connect a machine → DevOps · Application server** supplies the project-specific commands. Replace the UUID below with the `project` parameter from the URL. The directory must be private and writable by the account selected for the container. Use a fresh directory and port per product. Run the deployment runner on the same computer. For HTTPS follow the next section **before starting the container**.

```sh
export BAAG_PRODUCT_PROJECT='YOUR-PROJECT-UUID'
export BAAG_PRODUCT_USER="$(id -u):$(id -g)"
export BAAG_PRODUCT_DIR="$HOME/.local/state/baag-product-$BAAG_PRODUCT_PROJECT"
mkdir -p -m 700 "$BAAG_PRODUCT_DIR"
docker compose -p "product-$BAAG_PRODUCT_PROJECT" -f compose.product.yaml up -d --build --wait
curl -fsS http://127.0.0.1:7420/_baag/health
```

Before R1, health reports `{"empty":true}` and the homepage returns 404. Keep the socket path short enough for the host's Unix socket limit. Only the product listener is exposed on loopback. Use local HTTP solely for testing. Cookies on the same hostname can be sent to different ports.

### HTTPS on a separate host

Use HTTPS for the studio and a separate, dedicated product hostname outside the studio hostname hierarchy. Configure DNS and certificates yourself. Set the first three variables above and create the directory. Replace the example IP, name and certificate paths. The private key must be readable by the mapped user. Both visitors and the DevOps runner must trust the chain. Set `NODE_EXTRA_CA_CERTS` on the runner for a private CA, and use `curl --cacert` for that CA. The overlay requires Compose with `!override` support.

```sh
export BAAG_PRODUCT_ORIGIN=https://lessons.example.net
export BAAG_PRODUCT_PORT=443
export BAAG_PRODUCT_BIND=192.0.2.10
export BAAG_PRODUCT_CERT=/srv/lessons/tls/fullchain.pem
export BAAG_PRODUCT_KEY=/srv/lessons/tls/key.pem
docker compose -p "product-$BAAG_PRODUCT_PROJECT" -f compose.product.yaml \
  -f compose.product.https.yaml up -d --build --wait
curl -fsS "$BAAG_PRODUCT_ORIGIN/_baag/health"
```

A database is bound to the project and exact origin on first start. Never run two processes against one database. Use a new target for another origin. Treat the operator account as trusted with both product data and deployment. Keep the directory, TLS key and control socket outside the checkout. Do not mount studio data, model credentials, runner keys or the Docker socket into the product container.

### Enable delivery

```sh
unset BAAG_DEPLOY_CONFIG
export BAAG_PRODUCT_SOCKET="$BAAG_PRODUCT_DIR/control.sock"
npm run runner -- devops --check
npm run runner -- devops "$PROJECT_URL" lessons
```

1. Compare all three fingerprints, names and codes with the terminals. Check the DevOps origin and instance identifier. Pair each runner in the studio. An upgraded browser image or changed profile requires approval of the new identity. Retire unused identities.
2. Under **Automatic delivery → Set up delivery on release**, select a compatible builder, browser and the application server. Check who receives source and where visitors will go. Only an owner can opt in. New releases use this configuration.
3. Describe 1–128 explicit example outcomes. After the owner approves the candidate, the studio can plan, build, check and deploy unattended. Keep the three processes running under a [Linux user service](delivery/services.md) or another supervisor with their own stable identity directories. Restart them after reboot. A suspended laptop cannot accept work.
4. Check **Implementation** or MCP `delivery`. Open the actual product address, perform one action, reload, then try a separate browser profile. After R2 repeat the first check. Server health verifies identity and reachability from the deployment machine. Also verify access from the visitor network.

## What is checked

- The [package](../src/product/contract.ts) contains HTML, the initial data shape, one synchronous JavaScript function and a case per expected outcome. The builder returns data. The studio stores the package, keeps it off static targets and never runs its server code.
- Each browser assignment runs a fresh loopback service inside a disposable offline container. At 1280 and 390 pixels each scenario starts with a fresh cookie, clicks a real button and checks the displayed text, request, visitor-scoped receipt and new revision. Examples only cover the stated outcomes. They cannot establish the correctness of unrelated rules.
- DevOps checks the instance, base version and digest over a local Unix socket. The server tests actions on fresh data and validates additive defaults against existing records. For up to 30 seconds writes pause during a trial. DevOps reads health, HTML, the SDK and new visitor state at the actual origin before and after switching. Confirmation persists current and previous packages together. A failed probe, timeout or restart before confirmation retains the prior version. Retrying the same confirmed run verifies it without another switch.
- The runner probes the product regularly. A failure, mismatch or observation older than 90 seconds removes the current confirmation. The history remains. A restored matching service can regain confirmation without rebuilding. A conflicting instance, version or schema requires investigation. Avoid resetting the database to force an upgrade. A rollback of the studio installation has no effect on this independent target. Correct a confirmed application through a new compatible release.

## Application contract

Load `<script src="/baag.js"></script>` before the application script. `await baag.read()` returns `{release,revision,state}`. `await baag.act(action,input)` returns `{revision,result}`. Refresh state after conflicting edits. The SDK retries a transport failure once using the same request ID. The server receives just `{state,action,input}` and must return `{state,result}`. Validate all action parameters in that function. Input is limited to 8 KiB. State holds 1–64 fields and up to 32 KiB of strings, numbers, booleans and flat arrays. Preserve field names and types. New fields need defaults. The runtime exposes no host APIs to the guest. It uses [QuickJS limits](https://github.com/justjake/quickjs-emscripten) and an independent worker timeout. Keep actions small and synchronous.

`GET /api/state` issues a random [HttpOnly cookie](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie) for 30 days. Losing it loses access to that browser's progress. Records stay on disk. `POST /api/act` requires the configured origin, JSON, the cookie, release run ID, matching revision and request ID. A [SQLite transaction](https://www.sqlite.org/lang_transaction.html) commits the change with its receipt. The last 32 receipts per visitor deduplicate exact retries. A stale revision cannot write again. `GET /_baag/health` returns the run, release and digest or an empty marker. No HTTP administration route exists.

## Back up and recover

Copy the product **separately** from the studio. Preserve both backups and the BAAG revision together. The online copy includes committed data, version identity and recent receipts. Protect it as private data.

```sh
umask 077
mkdir -p -m 700 "$HOME/product-backups"
snapshot="$HOME/product-backups/$BAAG_PRODUCT_PROJECT-$(date +%Y%m%d-%H%M%S).sqlite"
npm run product:copy -- "$BAAG_PRODUCT_DIR/product.sqlite" "$snapshot"
```

To recover, pause delivery and stop DevOps and the product container. Keep the old directory intact. Check the reported release, visitor and receipt counts.

```sh
restore_dir=$(mktemp -d "$HOME/.local/state/recovered-product.XXXXXXXX")
npm run product:copy -- "$snapshot" "$restore_dir/product.sqlite"
```

Set `BAAG_PRODUCT_DIR="$restore_dir"` and export it again. Recreate the container using the **same** Compose project, project UUID and origin. Reset `BAAG_PRODUCT_SOCKET` to the new path and restart the same runner. Verify the release and progress before resuming. Restore discards changes newer than the snapshot from the recovered instance. If the restored version predates the studio's last confirmation, reconcile the backups before any new delivery. Never overwrite a live database or copy a lone SQLite file while it is open.

Run `npm test`, `npm run build`, `npm run runner:browser` and `npm run test:product` with Docker and Chromium available. `CHROMIUM_PATH` can point to a browser executable. The integration test uses synthetic users, two releases, real runner processes and an isolated product container. It requires no provider key.
