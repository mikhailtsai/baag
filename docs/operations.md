# Running a local BAAG installation

[Setup](../README.md#install) · [Install](install.md) · [Connect the work](work.md)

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

- **One graph** can be imported as a new draft. For several releases choose **Settings → Download history** as project owner. Keep the file private. The `baag-history-2` format includes the content language, release graphs, original candidate numbers when different, presentations where available, the marks of each release and the revisions and questions of open or archived branches. Everybody who wrote or decided something has a number in it, and no name. It omits live approvals, accounts, keys, results of earlier versions, reported work, the sendings of releases with their notes, times and people, discussions and the earlier revisions of released drafts. The file counts what it leaves out under `left`, and the activity of the new project shows it. The marks stay with their edition, but nothing is in development in the new project: a transferred release was never sent there. A file with a damaged mark, or with the same mark twice, is refused as a whole. Each text and each revision of an item is there once, so the file is not larger than the project. **Settings** shows that size. The copy names an author with each version, so it can be larger than the original, by a third with very many versions. It may use 8 MiB beyond the limit. A project that would need more is refused before anything is saved. Then move the whole installation with a [backup](#back-up-and-recover). Files in the earlier format `baag-history-1` can still be imported. BAAG 0.5.0 and earlier cannot read the new one, so import with a version that is not older than the one that wrote it.
- In a signed-in account choose **New project → Import snapshot or history (JSON)**. A checksum detects accidental changes. It cannot establish provenance. Import validates the release chain and commits the whole project at once. Repeating the same import under the same account returns the existing copy. To continue with the same requirements, open one branch from the imported release and build a candidate without edits. The first local release requires personal approval. Later releases require a change. To start an independent BAAG project instead, use [the current snapshot](../spec/approved/README.md#continue-the-baag-project).
- **Archive project** invalidates pending decisions, revokes project tokens and invitations, and disables external model spending. Stop your executor yourself. The owner can download history from the archive. Restoring returns existing membership access. Review members and model budgets before resuming.
- **Schedule deletion** requires an archived project, the matching name and a separate confirmation. **Restore project** remains available before the 30-day deadline and first returns it to the archive. Its members get access only after you restore it from there too. The service checks for expired deletions at startup and hourly. It keeps a deletion record. External copies and exports have their own retention and must be managed separately.

## Back up and recover

**Before an upgrade**, follow the [backup and restore procedure](install.md#backup-and-restore) for a verified studio archive with its model key. On an earlier build, stop the service and [archive the whole volume](archive/ru/local.md#обновление-и-копия). Preserve the matching image or source revision and configuration separately. Use separate private storage for a recovery drill. Never run two studios against one database.

**Database snapshot.** Run the following in a private directory with sufficient space. Use the matching code version, Node.js 24.10 or newer, and existing source paths. The command uses SQLite backup, checks database integrity, the owner of every project, release numbers, the bases of drafts and candidates, and released graphs, and creates a new owner-only file. It refuses to overwrite a destination. A database snapshot alone omits the provider key file.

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

The tool creates a new database with archived projects. It uses current owners and skips missing ownership, pending deletion and purged projects. Compare the counts for restored, skipped and missing projects with the operator's inventory. This procedure recovers specifications only. It discards other memberships, sessions, grants, model configuration, usage history and the entries about refusals, roles and connections. Keep the originals offline. Review the new database privately before restoring projects, inviting members and approving new releases. In a recovered project no release goes into development by itself: one that was in development waits until the owner sends it or approves a next edition. Set the version address first, because BAAG has to see what the product runs.

**After a full restore.** `./baag restore` and `scripts/volume.sh restore` bring back the state of the day of the copy, and BAAG cannot see that anything is missing. So the restore closes all sessions, connections and invitations of the copy, and a project with releases needs a new answer of the product before anything can be approved. A project that had no release in the copy looks like a new one: if its address had never named a release by then, BAAG lets you approve R1 while the address is silent, and a blocked R1 of the copy can go on without an answer of the product. If the product already runs a release that was approved after the copy, the number R1 would then be given twice. So open the version address yourself before you approve anything there. The restore keeps the members of that day, because it cannot know whom you have removed since. It cannot know what was deleted since either: a whole backup can bring an erased project back, and one that awaits deletion can be open again. So the operator compares members and deletions **before anybody from outside can reach the studio**:

1. List the projects with their members, and the projects that were erased, before you start the studio. An empty `state` means that the project is open, and `closing` that it awaits deletion until `deadline`. **The first start of a studio erases for good every project whose `deadline` has passed.**

```sh
list='const { DatabaseSync } = require("node:sqlite")
const db = new DatabaseSync(process.argv[1], { readOnly: true })
for (const [name, columns] of [["lifecycle", "project, state, deadline"], ["tombstones", "project"]])
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name = ?").get(name))
    db.exec(`CREATE TEMP TABLE ${name}(${columns})`)
const day = (time) => (time ? new Date(time).toISOString() : null)
const show = (sql) =>
  console.table(db.prepare(sql).all().map((r) => ("deadline" in r ? { ...r, deadline: day(r.deadline) } : r)))
show(`SELECT p.name AS project, p.id, l.state, l.deadline, u.name AS member, m.role FROM projects p
  LEFT JOIN lifecycle l ON l.project = p.id LEFT JOIN members m ON m.project = p.id
  LEFT JOIN users u ON u.id = m.user ORDER BY p.name, p.id, u.name`)
show("SELECT project AS erased FROM tombstones")'
docker compose run --rm -T --no-deps studio node -e "$list" /app/.data/baag.sqlite
```

2. Compare the list with what you know. If you still have the volume from before, stop its studio, run the same command with its `COMPOSE_PROJECT_NAME` and compare both lists: a project that is erased or `closing` there must not be open here, and one that is `closing` here must be `closing` there with the same `deadline`.
3. If a project is `closing` here but its deletion was cancelled or has a later date by now, give it another date **before you start the studio**, or the studio can erase it too early. Take the `id` from the list, and as the date the `deadline` of the volume from before. If the project no longer awaits deletion, take a day that leaves you time: an owner then chooses **Restore project** in the studio. Run the list again to see the new date.

```sh
keep='const { DatabaseSync } = require("node:sqlite")
const [, file, project, date] = process.argv
const time = Date.parse(date)
if (!(time > Date.now())) throw Error("Give a date in the future")
const change = "UPDATE lifecycle SET deadline = ? WHERE project = ? AND deadline > 0"
if (!new DatabaseSync(file).prepare(change).run(time, project).changes) throw Error("No such project awaits deletion")'
docker compose run --rm -T --no-deps studio node -e "$keep" /app/.data/baag.sqlite "$project" "$date"
```

4. If the copy has somebody or something that should not be there, keep the studio closed to the outside until it is corrected. An owner of the project removes the member under **Settings**, or archives the project and schedules its deletion again. If no owner can do it, use the conservative recovery above with the current database instead. It leaves deleted projects out.
5. Sign in and connect the clients that you still trust.
6. Compare the latest release with what the product names under **Release progress**. If the product names a release that the copy does not know, BAAG refuses every approval, because the same number would be given twice. Publish the product with the latest release that the copy knows in its manifest: with its number, its edition and its `mark` if it has one. Then approve the lost release again: it gets its number back and goes into development. While the product does not answer, approvals wait.

**Files that are put back in another way.** An archive of the volume, a snapshot of the disk or a copied database still has the sessions, connections and invitations of its day, and they would work again. So close them first. Do not put the files into the volume of the studio. Unpack them into a private folder that the container user can read and write, with the model key `baag.sqlite.model-key` next to `baag.sqlite` if there is one. Then let this command put them into an empty volume, with the studio stopped:

```sh
docker compose run --rm -T --no-deps -v "$OLD_FILES:/old" studio \
  node scripts/maintenance.ts restore-empty /old/baag.sqlite /app/.data/baag.sqlite
```

Its answer counts under `closed` what it has closed. It refuses files with a `baag.sqlite-wal` that is not empty, because they come from a studio that was running: make a database snapshot of them as above, put the model key next to it as `content.sqlite.model-key` and restore that. As long as the command refuses the files, do not start a studio on them. Afterwards compare members and deletions as after a full restore.

**Lost account access.** Verify the identity out of band and stop the service. On the trusted host, pipe a fresh password of 12–256 characters through stdin. Use a private Bash terminal with command tracing disabled. Set `BAAG_LOGIN` first.

```bash
set +x
read -r -s -p 'New password: ' new_password
printf '%s' "$new_password" | npm run maintenance -- reset-account .data/baag.sqlite "$BAAG_LOGIN"
unset new_password
```

Restart and register a new passkey. The command clears the account's old passkey, sessions, open challenges, MCP tokens and invitations to its login. It leaves project membership intact. After a suspected compromise also disconnect the affected connections and review provider access separately.
