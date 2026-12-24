# Install and maintain BAAG

[Download and verify](../README.md#install-the-packaged-version-010) · [Private HTTPS](self-hosted.md) · [Operations](operations.md) · [Security](../SECURITY.md)

## Choose an installation

Use Linux with Docker, a current Compose plugin and a local volume that supports SQLite locking. The release has been exercised on Linux x86-64. Check `docker compose version` first. Use one running studio per data directory. The default installation, `baag-local`, binds to `http://localhost:7410`. Set `BAAG_PORT` before startup to use a different port. Set `COMPOSE_PROJECT_NAME` as well if you want **independent data**.

- For a single computer use the [verified archive](../README.md#install-the-packaged-version-010). Choose `baag-0.1.0.tar.gz` in the release assets. The two automatic source downloads require a source build. The archive includes `REVISION`, the UI, runtime packages and an npm CycloneDX inventory. Docker fetches a pinned Node base image. The checksums detect damaged downloads. Get all three assets from the trusted release page.
- For other machines [provision an administrator offline and set up HTTPS](self-hosted.md) before exposing a port. Keep the studio on a trusted network. Choose the final origin before enrolling passkeys.
- Keep the distribution intact. Compose automatically picks up `compose.override.yaml` for the packaged studio. With explicit `-f` arguments or `COMPOSE_FILE`, insert it immediately after `compose.yaml` to keep using the packaged build. Omit it in a source checkout. Optional product, verifier and model images have separate builds and require downloads.

## Install from source

```sh
git clone --depth 1 https://github.com/mikhailtsai/baag.git
cd baag
./baag up
```

Docker builds the UI and runs the tests. A source build needs registry access. Both paths use the same default volume, `baag-local_data`. Switching folders alone does **not** create a new installation. Keep `.env`, TLS files and runner credentials private. The optional [.env.example](../.env.example) lists studio settings.

## From a blank database to a first release

1. Run `./baag status`. Expect version `0.4.0`, schema `3` and `ownerConfigured: false` on a fresh local installation. There is no preset password. Open [MCP setup](http://localhost:7410/?setup=mcp&lang=en), choose **Create a project for an agent**, register the first administrator and name a project. Choose **Example · Forma Studio ** to try the cancellation scenario. Link a passkey in **Settings**.
2. In **Connections** create a token for this project, save it in the MCP client and use the displayed configuration. Ask the agent to read `versions`, prepare a draft, check its candidate with `review` and send you the review link. Keep the token out of prompts. A browser-only workflow also works.
3. Try both sides of a decision in **Scenarios**, review the changes and resolve blocking issues. If you want the first release to start work by itself, [set that up](automatic-delivery.md) **before** signing. Otherwise R1 records the specification and leaves implementation on hold. The project owner approves with a passkey. An MCP client can read `versions.delivery` and `delivery`.
4. Invite editors and viewers as needed. External model calls start disabled. The administrator can configure providers, assignments and daily limits under **Connections → Models**. Any model your key can use may be assigned. A coding runner uses its own account.

## Try unattended work on one machine

Use a disposable project, public-safe examples, Node.js 24.10 or newer and Docker. This rehearsal uses the built-in example renderer. For custom code, backup machines or [your own agent](own-agent.md) see [automatic work](automatic-delivery.md). On each runner machine use the matching unpacked release, or a separate checkout with `npm ci`.

Build the disposable browser image. Then open two terminals in the BAAG directory and set `PROJECT_URL` in both to the URL under **Connections → Runners**. There, use **Invite runner** for `verifier` and for `builder`. Paste each invitation in its terminal and leave both processes online.

```bash
npm run runner:browser
read -rs -p 'Invitation ' BAAG_RUNNER_TOKEN
BAAG_RUNNER_TOKEN="$BAAG_RUNNER_TOKEN" npm run runner -- browser "$PROJECT_URL" verifier
```

```bash
read -rs -p 'Invitation ' BAAG_RUNNER_TOKEN
BAAG_RUNNER_TOKEN="$BAAG_RUNNER_TOKEN" npm run runner -- local "$PROJECT_URL" builder
```

In **Implementation**, pair each runner with its code after matching the profile and fingerprint. [Create an agent](delivery/agents.md#define-the-agents) for each. Choose **Set up work on release**, the two runners and their agents, then confirm. Sign R1 and close the tab. After a few minutes the release shows **Result verified**. A sleeping or disconnected host cannot serve work. For continued operation use [Linux services](delivery/services.md).

## Routine operations

Run `./baag` from the BAAG directory with the same Compose project and overlays each time. `up` builds and starts the studio and required dependencies. `stop` stops only the studio. `logs` shows its last 100 log lines. `status` checks HTTP, database integrity, released graphs, installation ownership and stored model keys. It contacts no provider. For simple service monitoring use `GET /api/health`. If you unexpectedly see first setup, stop and check the volume, project name and port before creating an account.

## Backup and restore

While the studio is running, use an absolute path on private storage outside the distribution. Leave temporary space for a database copy and compressed archive in the container and on the host.

```sh
umask 077
mkdir -p -m 700 "$HOME/baag-backups"
copy="$HOME/baag-backups/studio-$(date -u +%Y%m%d-%H%M%S).tgz"
./baag backup "$copy"
./baag verify "$copy"
```

The tool checks a consistent SQLite snapshot and bundles the local model key when present. It checks the resulting archive before saving it under a new name. **The copy contains credentials and authority** including active sessions, tokens, access rules and delivery state. Encrypt it for storage. Keep configuration, a matching release and external secrets separately. Runner identities, external effects and local environment variables are outside this copy.

Use full restore only for a trusted, recent copy of this installation when owners, deletions, permissions and external work have not changed. It can reinstate old grants. If eligibility has changed, use [conservative specification recovery](operations.md#back-up-and-recover) with current ownership and deletion records. **Never start stale automatic work with live agents.**

For a controlled restore, stop clients and runners, isolate external access and retain the original volume. Use the matching release, the original origin and a **new, unused** Compose project. Set `copy` to the absolute path of the trusted file.

```sh
./baag stop
export COMPOSE_PROJECT_NAME=baag-recovered
./baag restore "$copy" && ./baag up
```

Restore rejects a running or occupied database. Verify the account, release history and credentials before reconnecting clients or enabling access. Persist the new Compose project name in the operator environment. A separate directory alone will reuse the old default volume.

## Upgrade or roll back

1. Pause new work and wait for running tasks. Back up the studio and verify the copy. From 0.3 or earlier, first read [what happens to publishing](automatic-delivery.md#if-you-used-publishing-in-03-or-earlier). For builds predating the helper, [archive the stopped volume](archive/ru/local.md#обновление-и-копия) with its key. A raw volume archive requires a manual restore into a fresh volume with the previous image. The helper accepts only its own format.
2. Stop the old studio. Record its version, Compose project, port, origin, overlays and private configuration. Keep the old release offline. Unpack the verified new distribution in a separate directory and reapply those settings. Run `./baag up` on the same volume. Startup recognizes the previous BAAG schema and refuses unsupported databases.
3. Run `./baag status`. Check the owner, latest release and previous projects. Update runner software, rebuild the browser image, check all roles and resume work. A changed runner profile needs pairing again. Paired runners keep their identity and check their machine before new work.
4. If migration fails, stop the new build, preserve both volumes and investigate `./baag logs`. For a controlled rollback restore the matching snapshot into fresh storage using the prior version. Never run an older image against newer data. Avoid `docker compose down -v` on any installation you want to retain.
