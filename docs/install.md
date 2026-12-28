# Install and maintain BAAG

[Download and verify](../README.md#install) · [Private HTTPS](self-hosted.md) · [Operations](operations.md) · [Security](../SECURITY.md)

## Choose an installation

Use Linux with Docker, a current Compose plugin and a local volume that supports SQLite locking. The release has been exercised on Linux x86-64. Check `docker compose version` first. Use one running studio per data directory. The default installation, `baag-local`, binds to `http://localhost:7410`. Set `BAAG_PORT` before startup to use a different port. Set `COMPOSE_PROJECT_NAME` as well if you want **independent data**.

- For a single computer use the [verified archive](../README.md#install). Choose `baag-0.6.0.tar.gz` in the release assets. The two automatic source downloads require a source build. The archive includes `REVISION`, the UI, runtime packages and an npm CycloneDX inventory. Docker fetches a pinned Node base image. The checksums detect damaged downloads. Get all three assets from the trusted release page.
- For other machines [provision an administrator offline and set up HTTPS](self-hosted.md) before exposing a port. Keep the studio on a trusted network. Choose the final origin before enrolling passkeys.
- Keep the distribution intact. Compose automatically picks up `compose.override.yaml` for the packaged studio. With explicit `-f` arguments or `COMPOSE_FILE`, insert it immediately after `compose.yaml` to keep using the packaged build. Omit it in a source checkout. Optional model images have separate builds and require downloads.

## Install from source

```sh
git clone --depth 1 https://github.com/mikhailtsai/baag.git
cd baag
./baag up
```

A checkout of `main` can be newer than the latest release and still have its number. `git rev-parse HEAD` tells the two apart. Docker builds the UI and runs the tests. A source build needs registry access. Both paths use the same default volume, `baag-local_data`. Switching folders alone does **not** create a new installation. Keep `.env`, TLS files and tokens private. The optional [.env.example](../.env.example) lists studio settings.

## From a blank database to a first release

1. Run `./baag status`. Expect version `0.6.0`, schema `5` and `ownerConfigured: false` on a fresh local installation. There is no preset password. Open [MCP setup](http://localhost:7410/?setup=mcp&lang=en), choose **Create a project for an agent**, register the first administrator and name a project. Choose **Example · Forma Studio ** to try the cancellation scenario. Link a passkey in **Settings**.
2. In **Connections** create a token for this project, save it in the MCP client and use the displayed configuration. Ask the agent to read `versions`, prepare a draft, check its candidate with `review` and send you the review link. Keep the token out of prompts. A browser-only workflow also works.
3. Try both sides of a decision in **Scenarios**, review the changes and resolve blocking issues. The project owner approves with a passkey. The release goes into development at once, and [an executor](work.md) that you connect before or after takes it.
4. Invite editors and viewers as needed. External model calls start disabled. The administrator can configure providers, assignments and daily limits under **Connections → Models**. Any model your key can use may be assigned.

## Routine operations

Run `./baag` from the BAAG directory with the same Compose project and overlays each time. `up` builds and starts the studio and required dependencies. `stop` stops only the studio. `logs` shows its last 100 log lines. `status` checks HTTP, database integrity, released graphs, installation ownership and stored model keys. It contacts no provider. For simple service monitoring use `GET /api/health`. If you unexpectedly see first setup, stop and check the volume, project name and port before creating an account.

## Backup and restore

Use an absolute path on private storage outside the distribution. Leave temporary space for a database copy and compressed archive in the container and on the host.

```sh
umask 077
mkdir -p -m 700 "$HOME/baag-backups"
copy="$HOME/baag-backups/studio-$(date -u +%Y%m%d-%H%M%S).tgz"
./baag backup "$copy"
./baag verify "$copy"
```

Write down next to the copy which code made it. The number of the version alone does not say it, if you build from source:

```sh
{ cat REVISION 2>/dev/null || git rev-parse HEAD; ./baag status; docker compose images; } > "$copy.txt"
```

The tool checks a consistent SQLite snapshot and bundles the local model key when present. It checks the resulting archive before saving it under a new name. **The copy contains credentials and authority** including access rules. Encrypt it for storage. Keep configuration, a matching release and external secrets separately. Your executor's own state and local environment variables are outside this copy.

Use full restore only for a trusted, recent copy of this installation when owners, deletions, permissions and external work have not changed. It closes sessions, connections and invitations, but it can reinstate a member or an owner whom you have removed since, and it can bring an erased project back. If eligibility has changed, use [conservative specification recovery](operations.md#back-up-and-recover) with current ownership and deletion records. Before you connect an executor again, compare the latest release with [what the product names](operations.md#back-up-and-recover).

For a controlled restore, stop clients and executors, isolate external access and retain the original volume. Use version 0.6.0 or later, also for a copy that an earlier version has made, the original origin and a **new, unused** Compose project. Set `copy` to the absolute path of the trusted file.

```sh
./baag stop
export COMPOSE_PROJECT_NAME=baag-recovered
./baag restore "$copy"
```

**Look at the answer first. It has to end with `closed`** and count the sessions, connections and invitations that were closed. If it does not have `closed`, nothing was closed: the archive 0.5.0 and everything before it restores the copy as it was, and access that you have ended since would work again. A checkout from before 0.6.0 can call itself 0.5.0 and still close everything, so look at the answer and not at the number. If `closed` is missing, do not start this studio. Restore the copy again into another new Compose project with [version 0.6.0 or later](../README.md#install), and [go on with the version that you had](#go-back-to-the-earlier-version) if you want to stay with it.

Restore rejects a running or occupied database. It closes every session, connection and invitation, and keeps the members of that day. Before anybody from outside can reach the studio, [compare the members and the deletions](operations.md#back-up-and-recover). Then run `./baag up`, sign in again and verify the release history before you connect clients or enable access. With `compose.https.yaml`, set `BAAG_PRIVATE_IP=127.0.0.1` as long as something has to be corrected, and let the name of the studio lead there on this computer. Persist the new Compose project name in the operator environment. A separate directory alone will reuse the old default volume.

If you put the files back in another way, such as from an archive of the volume, [close the sessions and connections first](operations.md#back-up-and-recover).

## Upgrade or roll back

1. Back up the studio and verify the copy. Version 0.4 and earlier also did the work itself. First read [what an upgrade ends](work.md#coming-from-an-earlier-version). From 0.3 or earlier, also read [what happened to publishing](https://github.com/mikhailtsai/baag/blob/925c812/docs/automatic-delivery.md#if-you-used-publishing-in-03-or-earlier). For builds predating the helper, [archive the stopped volume](archive/ru/local.md#обновление-и-копия) with its key. `./baag restore` accepts only its own format. The way back from a raw volume archive is [below](#go-back-to-the-earlier-version) too.
2. Stop the old studio. Record its version, Compose project, port, origin, overlays and private configuration. Keep the old release offline. Unpack the verified new distribution in a separate directory and reapply those settings. Run `./baag up` on the same volume. Startup recognizes the previous BAAG schema and refuses unsupported databases. If the database has to change, `up` stops before that and asks for `BAAG_END_EXECUTION=1`: make sure that you have the copy. The studio itself and the maintenance commands also refuse such a database without it, however you start them.
3. Run `./baag status`. Check the owner, latest release and previous projects. Then connect your clients.
4. If migration fails, stop the new build, preserve both volumes and investigate `./baag logs`. To go back, see below. Never run an older image against newer data. Avoid `docker compose down -v` on any installation you want to retain.

### Go back to the earlier version

Only a restore with the new version closes everything that was open on the day of the copy. An earlier version up to 0.5.0 does not, and then a session, a connection or an invitation that you have ended since would work again. So the new version restores the copy, and the earlier one only runs on it:

1. In the folder of the new version, stop it with `./baag stop`. Take the copy from before the upgrade, a **new, unused** Compose project and no access from outside.

```sh
export COMPOSE_PROJECT_NAME=baag-back
./baag restore "$copy"
```

If your copy is a raw volume archive from before the helper, put its files into this volume [with the command for files that are put back in another way](operations.md#back-up-and-recover) in place of `./baag restore`, also in the folder of the new version and with this `COMPOSE_PROJECT_NAME`. It takes the databases of all earlier versions. The other steps are the same.

2. Its answer ends with `closed` and counts the sessions, connections and invitations that it has closed. It does not change the schema of the database, so the earlier version can read it. If the command fails, do not go on.
3. In the folder of the earlier version, [compare the members and the deletions](operations.md#back-up-and-recover) with the same `COMPOSE_PROJECT_NAME`. Then run `./baag up` and sign in again. Only when all of it is right, allow access from outside and connect clients anew.

What was done after the upgrade stays in the volume of the new version.
