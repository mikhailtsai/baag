# Running a local BAAG installation

[Setup](../README.md#run-this-version) · [Runners](delivery/local.md) · [Current coverage](quality/r5.md)

Use a trusted operator account. These examples use the loopback setup. See [private HTTPS hosting](self-hosted.md) for access across machines. The installation administrator owns provider settings. A project owner controls releases, work orders, runner access, the copy opened in the studio and project retirement. A machine operator can read the database and its secrets. Restrict that role accordingly.

To start work with every approval, set up [automatic work](automatic-delivery.md) first. The following steps describe the default manual mode. Account recovery revokes that owner’s automatic permissions and pauses outstanding automated builds. Check what your own agents did independently.

## From a change to a working local copy

1. Start a project from **Forma Studio**. In the candidate dialog select the branch revisions, choose **Try before building** and enter 120 and 119 minutes. In a later release compare the current draft with its base. A changed or closed branch invalidates the old link. A preview is read-only.
2. Review issues, changed behavior and questions. The owner can release the specification with a passkey. Releasing a specification does not spend a runner start.
3. Pair **Local rules and examples** and **Browser check** as described in [runner setup](delivery/local.md). In **Implementation** inspect coverage and grant a bounded work order. For the built-in target, area work inventories the inputs, the compiler generates a page and a different process tests it in Chromium. Choices show authored outcomes. Numeric intervals are evaluated with the typed value.
4. Check the release number, digest and evidence. Choose **Install locally** and a free browser runner. The owner confirms this operation separately. BAAG copies the verified bytes into a private target in SQLite and puts access on hold. The browser tests the installed copy from a fresh assignment. It can run on the same physical computer. This verifies the page itself. The authenticated HTTP route has separate integration tests.
5. Once confirmed, **Open application** serves the built-in page in a sandbox to signed-in project members. The owner can download agent output or a [Git package](repository.md). This copy is for your team. Publishing for visitors is up to [your project](automatic-delivery.md). Inspect generated source in isolation. The studio never grants it access to local records or credentials.

The **Implementation** page also offers personal bookings when the installed release explicitly assigns a refund row to a time rule. The English example does so. An owner or editor can book a future time within 366 days and request a cancellation quote. The server rechecks the current rule and time on confirmation. A quote expires after five minutes or at the start time, whichever comes first. A change of rule outcome or installation invalidates it earlier. Only one cancellation can credit that booking. The balance covers that person and project. These are real local records. No payment or third-party booking system is connected.

## If an installation fails

| Observation | Action |
| --- | --- |
| Awaiting browser evidence | Check the selected browser and the operation deadline. A second switch is blocked. The UI requests five minutes, and more for a release with many exact checks. |
| Checking recovery | A failed switch returned to the previous package. A fresh check must confirm that copy. A first installation without a previous package returns to an empty target. |
| Installation unconfirmed | Inspect the machine and outstanding assignment. After cleanup, use **Recheck installation**. A late result cannot confirm a new attempt. |
| Observation expired | Evidence is valid for 24 hours. Recheck the copy. Access stays closed until fresh evidence arrives. |
| Package or criteria changed | Compare the plan, artifact and local compiler with the release. A changed package cannot be trusted just by retrying. Remove it from local use and build a reviewed replacement from a new release if necessary. |
| Confirmed, but a regression was found | **Roll back installation** tests the previous package again. **Remove from local use** closes access. Both preserve specification history and personal booking records. Neither reverses business operations. |

The target holds one active copy per project. Replacing it reserves a possible recovery check in advance. The log shows the last 20 target events. The MCP tool `delivery` reports `localInstallation`, optional `usage` and `running`, which is what the project [reports about its version](running-version.md).

## Planning and review

`BAAG_PLANNING` controls local planning on the server. Set it in the environment or Compose `.env` and restart the service. The default `local` runs a fixed planner and a separate, read-only structural review in the same process. The reviewer checks area membership, dependencies, removals, cross-area links, allowed task fields, browser expectations and the plan fingerprint against the release. It makes no semantic judgment about business requirements. The owner grants permission per order or through the automatic work settings.

`preview` shows the plan with review unavailable. `off` disables planning as well. Both withhold new assignments and starts, including previously offered work. Already started attempts can finish and release their resources. The specification, history and existing installation remain accessible. To stop a particular work order use the project pause or cancellation controls. MCP exposes the reason in `delivery.planReview`.

## Runner capacity and allowance

One machine identity occupies one slot across the installation. To reserve shared resources within a project, start the runner with `BAAG_RUNNER_RESOURCES=browser-profile,gpu` before the pairing command. Up to eight distinct names are allowed. All named resources travel with that runner's slot. Use the same spelling on every participating machine. A quarantine retains the slot and its names until cleanup. Separate projects do not share named locks. The operator must map names to real resources. Never put credentials in a resource name.

By default the work order and per-task attempt limits apply. An operator may also set an allowance per project. Use the existing database and a private JSON file. For example, to start a new one-day period on a fresh project with the Node installation, set `PROJECT_ID` to the project identifier in its URL and run from the checkout with the service stopped.

```sh
umask 077
policy="$(mktemp)"
node --input-type=module > "$policy" <<'JS'
const from = Date.now()
console.log(JSON.stringify({
  event: crypto.randomUUID(), sequence: 1, name: "Local trial",
  from, until: from + 86400000, included: 50, parallel: 2
}))
JS
npm run maintenance -- allocation .data/baag.sqlite "$PROJECT_ID" "$policy"
```

Keep the file to retry the exact event. Repeating it is harmless. A different payload needs a new event ID and a strictly higher sequence. Use Unix milliseconds. The start is inclusive and the end exclusive. No running or reserved slots may remain during a change. A replacement with the same start retains earlier consumption. A new period starts at or after the prior end. A future period cannot be applied early.

A confirmed start counts once even after interruption. An unused hold returns to the pool. The operation window must fit inside the period. Alerts at 80% and 100% appear once per threshold and period in the project activity. Reading and exporting remain available after exhaustion. This ledger counts starts. Provider costs, subscriptions and the studio's daily model budgets are separate. There is no payment processor.

## Large specifications

The number of items is not limited. The studio reads and writes a project as a whole, so its size decides the time and memory of each action. These are measurements with copies of the BAAG specification, about 700 bytes an item, on one ordinary server core:

| Items   | One project | Save  | Peak memory |
| ------- | ----------- | ----- | ----------- |
| 15,000  | 8 MB        | 0.5 s | 0.5 GB      |
| 150,000 | 80 MB       | 5 s   | 1.7 GB      |

A project with its history can use 256 MiB. An unchanged item is stored once, but each saved version also lists its items: about 0.1 MB a version at 15,000 items and 1 MB at 150,000. Save related changes together. Give the studio container at least 1 GiB of memory, and 4 GiB for the largest projects.

An MCP request can have 3 MB. Send a larger import in several saves, or import it as a file in the studio.

One build covers 1 to 3000 exact checks, because a single browser attempt confirms them all. The time for that attempt grows with their number, up to 2 hours 40 minutes. A larger release can be approved and tried as a prototype, but not built automatically. Pi and Claude Code still have ten minutes and one answer for the whole page. For a release with many checks use [your own agent](own-agent.md).

## Move a project or retire it

- **One graph** can be imported as a new draft. For several releases choose **Settings → Download history** as project owner. Keep the file private. The `baag-history-1` format includes the content language, release graphs, original candidate numbers when different, presentations where available and the revisions and questions of open or archived branches. It omits live approvals, accounts, keys, runner output, discussions, installation state and bookings. The file repeats the whole specification for each revision. Its limit is 255 MiB.
- In a signed-in account choose **New project → Import snapshot or history (JSON)**. A checksum detects accidental changes. It cannot establish provenance. Import validates the release chain and commits the whole project at once. Repeating the same import under the same account returns the existing copy. Imported releases cannot authorize work. To continue with the same requirements, open one branch from the imported release and build a candidate without edits. The first local release requires personal approval. Later releases require a change. To start an independent BAAG project instead, use [the current snapshot](../spec/approved/README.md#continue-the-baag-project).
- Before **Archive project**, stop work and wait for outstanding operations and cleanup. Archiving cancels paused work, removes the local target, invalidates pending decisions, revokes project MCP tokens, invitations and runner access, and disables external model spending. The owner can download history from the archive. Restoring returns existing membership access. Review members and model budgets before resuming.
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

The tool creates a new database with archived projects. It uses current owners and skips missing ownership, pending deletion and purged projects. Compare the counts for restored, skipped, missing and unconfirmed work with the operator's inventory. The unconfirmed count covers running and paused orders present in the content snapshot. Inspect outstanding effects independently. This procedure recovers specifications only. It discards other memberships, sessions, grants, runner and model configuration, balances, usage history, bookings and installed packages. Keep the originals offline. Review the new database privately before restoring projects, inviting members and approving new releases. Use a full-volume backup for a controlled rollback where ownership and deletion state have not changed.

**Lost account access.** Verify the identity out of band and stop the service. On the trusted host, pipe a fresh password of 12–256 characters through stdin. Use a private Bash terminal with command tracing disabled. Set `BAAG_LOGIN` first.

```bash
set +x
read -r -s -p 'New password: ' new_password
printf '%s' "$new_password" | npm run maintenance -- reset-account .data/baag.sqlite "$BAAG_LOGIN"
unset new_password
```

Restart and register a new passkey. The command clears the account's old passkey, sessions, open challenges, MCP tokens and invitations to its login. It leaves project membership intact. Review already granted work and provider access separately after a suspected compromise.
