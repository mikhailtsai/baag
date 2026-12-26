# Running a local BAAG installation

[Setup](../README.md#run-this-version) · [Install](install.md) · [Connect the work](work.md)

Use a trusted operator account. These examples use the loopback setup. See [private HTTPS hosting](self-hosted.md) for access across machines. The installation administrator owns provider settings. A project owner controls releases, connections and project retirement. A machine operator can read the database and its secrets. Restrict that role accordingly.

## Large specifications

The number of items is not limited. The studio reads and writes a project as a whole, so its size decides the time and memory of each action. These are measurements with copies of the BAAG specification, about 700 bytes an item, on one ordinary server core:

| Items   | One project | Save  | Peak memory |
| ------- | ----------- | ----- | ----------- |
| 15,000  | 8 MB        | 0.5 s | 0.5 GB      |
| 150,000 | 80 MB       | 5 s   | 1.7 GB      |

A project with its history can use 256 MiB. An unchanged item is stored once, but each saved version also lists its items: about 0.1 MB a version at 15,000 items and 1 MB at 150,000. Save related changes together. Give the studio container at least 1 GiB of memory, and 4 GiB for the largest projects.

An MCP request can have 3 MB. Send a larger import in several saves, or import it as a file in the studio.

## Move a project or retire it

- **One graph** can be imported as a new draft. For several releases choose **Settings → Download history** as project owner. Keep the file private. The `baag-history-1` format includes the content language, release graphs, original candidate numbers when different, presentations where available and the revisions and questions of open or archived branches. It omits live approvals, accounts, keys, results of earlier versions, reported work and discussions. The file repeats the whole specification for each revision. Its limit is 255 MiB.
- In a signed-in account choose **New project → Import snapshot or history (JSON)**. A checksum detects accidental changes. It cannot establish provenance. Import validates the release chain and commits the whole project at once. Repeating the same import under the same account returns the existing copy. To continue with the same requirements, open one branch from the imported release and build a candidate without edits. The first local release requires personal approval. Later releases require a change. To start an independent BAAG project instead, use [the current snapshot](../spec/approved/README.md#continue-the-baag-project).
- **Archive project** invalidates pending decisions, revokes project tokens and invitations, and disables external model spending. Stop your executor yourself. The owner can download history from the archive. Restoring returns existing membership access. Review members and model budgets before resuming.
- **Schedule deletion** requires an archived project, the matching name and a separate confirmation. **Restore project** remains available before the 30-day deadline. The service checks for expired deletions at startup and hourly. It keeps a deletion record. External copies and exports have their own retention and must be managed separately.

## Back up and recover

**Before an upgrade**, follow the [backup and restore procedure](install.md#backup-and-restore) for a verified studio archive with its model key. On an earlier build, stop the service and [archive the whole volume](archive/ru/local.md#обновление-и-копия). Preserve the matching image or source revision and configuration separately. Use separate private storage for a recovery drill. Never run two studios against one database.

**Database snapshot.** Run the following in a private directory with sufficient space. Use the matching code version, Node.js 24.10 or newer, and existing source paths. The command uses SQLite backup, checks database integrity, release numbers, published candidates and released graphs, and creates a new owner-only file. It refuses to overwrite a destination. A database snapshot alone omits the provider key file.

```sh
npm run maintenance -- snapshot .data/baag.sqlite /private/backup/content.sqlite
```

For Docker, the service path is `/app/.data/baag.sqlite`. Run maintenance in the matching image with the required storage mounted. For example, start from a stopped installation and use a fresh private destination directory writable by the container user.

```sh
docker compose run --rm --no-deps -v "$BACKUP_DIR:/backup" studio \
  node scripts/maintenance.ts snapshot /app/.data/baag.sqlite /backup/content.sqlite
```

**Conservative recovery of specifications.** Stop writes and provide a separate, trusted, current database from the same installation containing account ownership and deletion records. Check its provenance and freshness independently. Two copies of the same old backup cannot establish current ownership. If the current authority is lost, the recovery command cannot establish which projects may be reopened.

```sh
npm run maintenance -- recover /private/backup/content.sqlite /private/current.sqlite /private/new.sqlite
```

The tool creates a new database with archived projects. It uses current owners and skips missing ownership, pending deletion and purged projects. Compare the counts for restored, skipped and missing projects with the operator's inventory. This procedure recovers specifications only. It discards other memberships, sessions, grants, model configuration, usage history and the entries about refusals, roles and connections. Keep the originals offline. Review the new database privately before restoring projects, inviting members and approving new releases. The tool takes the marks of compromised connections and the record of who worked on what from the current database too, if it can read them. Because the copy may miss some of both, no connection confirms anything until the owner allows it again under **Release progress**. A full-volume backup has no such safeguard, see the next paragraph. Use it for a controlled rollback where ownership and deletion state have not changed.

**After a full restore.** `./baag restore` and `scripts/volume.sh restore` bring back the state of the day of the copy, and BAAG cannot see that anything is missing. It does not know which connection was closed as compromised since, or who worked on what. So do this first, before anybody goes on:

1. Disconnect every connection under **Connections**.
2. Mark every connection as compromised again that was closed so after the copy was made, or that you no longer trust. You can do this when you disconnect it, or later under **Release progress** at any of its statements. Otherwise what it stated before the copy still confirms.
3. Create the connections of those who do the work again, under their earlier names. They first report the tasks that they did after the copy was made. Now BAAG knows again who the author is.
4. Create a connection for a tester again only if you trust it and it did none of that work. Let it repeat its checks of what changed since the copy.

**Lost account access.** Verify the identity out of band and stop the service. On the trusted host, pipe a fresh password of 12–256 characters through stdin. Use a private Bash terminal with command tracing disabled. Set `BAAG_LOGIN` first.

```bash
set +x
read -r -s -p 'New password: ' new_password
printf '%s' "$new_password" | npm run maintenance -- reset-account .data/baag.sqlite "$BAAG_LOGIN"
unset new_password
```

Restart and register a new passkey. The command clears the account's old passkey, sessions, open challenges, MCP tokens and invitations to its login. It leaves project membership intact. After a suspected compromise also mark the affected connections in **Release progress** and review provider access separately.
