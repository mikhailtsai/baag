# BAAG release history

Software versions identify the code that runs a BAAG installation. Each project has its own numbering for the specifications its owner has approved. For BAAG itself the [project history](spec/approved/README.md) keeps the approved releases and says who approved each one.

## Unreleased

This version follows [R14](spec/approved/README.md#changes-in-r14).

- **See how a release is built.** An executor can send a scheme of its work and its runs, and **Release progress** draws them: who works now, on which task, and how often the work went back. BAAG has no roles and no steps of its own. What an executor does not send is not missed.
- The container shows its whole process this way. The full record of each run stays with it for 30 days.
- **Add more to a release before its work begins.** As long as nobody has reported about the release in development, the owner can approve a next edition of it, such as R6.2 after R6. The confirmation names the edition that is replaced. The first accepted report ends this, also while the owner is reading. An approval counts only for the state of the latest release that the owner confirmed: if the release was reported about, blocked, stopped, sent again or replaced since the confirmation was requested, nothing changes and the owner confirms again. A confirmation that was requested before the update has to be requested again too. [How it works](docs/work.md#add-more-before-the-work-begins).
- **Stop a release in development.** The owner can do this under **Release progress** and say why. The release is blocked at once, and the page shows who stopped it, since when, and what the executor said last before. Then the owner approves a next edition or sends it again. No key can stop a release. [How it works](docs/work.md#stop-a-release).
- **A release that was stopped too late.** If the product names a release that the owner has stopped, it stays blocked, and **Release progress** says that the product runs it. The owner can approve a next edition or send it again as it is. Then the next reading makes it implemented if the product names it with one of its marks. A release from before marks existed gets its first mark only then and has to be published once more with it. A release that the executor has blocked still cannot be sent again while the product names it.
- Every new block keeps what the last report of the executor about its work said before it, whether that was a step or runs: all runs of this report, and the step if it still held. This includes its own words: the note of a step or the result of a run. **Release progress** shows them in full, with the spaces and line breaks inside them. In `development` `said` of a block is the list of these entries. A block of the owner has `stopped`, and its `reason` can be empty. In `earlier` `blocked` says whether a block has ended a sending.
- The page of a candidate and the message after an approval name every edition as the history does, such as R6.2 and not R7. An open page follows if the first report or the product changes what the approval would make.
- **Release progress**, `baag status` and the first message to the team lead name the exact edition from which the difference is counted, such as R6.2 and not R6. In `development` it is `sinceName` in `difference`. `since` stays the number of the release.
- **Release progress** no longer says that it waits for the executor after a finding was the first report.
- **The tech lead accepts the whole release.** After the last task it compares the release with every change and with the tests that cover them, and writes tasks for what is missing. After an interruption or a new sending, or when all planned tasks were dropped, it may look once more than needed.
- **The container pushes and publishes only on a fresh answer.** It asks BAAG as the last thing before the push and before the command in `publish`, also if an answer was lost just before. A block or a new task that BAAG has when it reads this question stops both. An answer that was long on its way does not count, and after five of them the container stops before that step until the next command.
- **The container ends its programs when the release was stopped.** While a program or the tests of the product work, it asks BAAG every 30 seconds whether the release is still in development with its mark. If not, it ends them within about a minute and keeps nothing of the attempt. A push, or the command in `publish`, that has begun runs to its end. If BAAG gives no answer or one that is not complete, the work goes on, but nothing is published. A program that had not started yet does not count as a start. [What a stop ends](integrations/pi-roam/README.md#what-a-stop-ends).
- **The container knows why a release comes again.** The team lead and the tech lead read whether you have stopped the release or the executor has blocked it, and whether you have corrected the description, also for a next edition without a block. A stop is no evidence for the tech lead that something cannot be built. A next edition always begins with a new plan. [What happens then](integrations/pi-roam/README.md#how-a-check-comes-to-an-end).
- **After a new sending the container goes on only from what BAAG has.** The task under way is given up, also one that was built and waited for its check, and the tech lead plans first, also for the same edition without a note. An acceptance that BAAG has refused does not count, and findings that BAAG has are read again, also for a task without items and by whoever checks an item that has moved to another task. What was sent back in a task goes along with each of its items as far as it is still known, also if the task is done or dropped, and also without a new sending. This includes findings of another connection and items that a task had only for a while. The tech lead reads all of it for a plan and before it accepts the release. So a tester can read a finding that is already corrected, and you can be asked earlier. An earlier finding can also be missing, because BAAG keeps the last 100 of a release, but the next tester looks at all of the work anyway. For this BAAG keeps the `items` of the task with each finding. This also holds for what an earlier version of the container has kept. [What a stop ends](integrations/pi-roam/README.md#what-a-stop-ends).
- **What was sent back before and is still not corrected sends the work back again**, also when the tester of the container looks at everything, such as after a new plan or a new sending. After a refusal without a reason the next look is one at everything. [How a check comes to an end](integrations/pi-roam/README.md#how-a-check-comes-to-an-end).
- A plan looks at the files of the accepted work only. What a refused or given up task left behind, such as a rule in `.gitignore` for the version file, does not stop it any more.
- The command in `publish` does not run for a release if another edition of it was sent or implemented meanwhile, or if its tasks were changed after the check.
- If a push that publishes the product broke off, nothing new is built until the server of the code says whether it arrived.
- **Connect any decision model with the API of JEV.** In **Connections → Models**, **Add decision model** takes a name, an address and a key, for example of [Nace](https://console.nace.ai/docs/drex). The list of its models comes from the service. [Other decision models](docs/semantic-review.md#other-decision-models).
- **Gemini works with a key of Google AI Studio.** It needs no Google Cloud project and does not expire after an hour. The list for semantic checks then shows only the models that can decide. A connection through Google Cloud works as before. [Gemini](docs/semantic-review.md#gemini).
- `baag status` asks for the command in `publish` only if it was left to run and nobody runs it now.
- A task that is not done when the product names the release is named by `baag finish` and `baag status`, and it stays open.
- **Semantic checks give an answer.** Before, the model often could not decide. Now BAAG asks short yes or no questions about exactly what a change adds, what it takes away and what the other text still says, and shows a short list of places to look at with the change next to them. In a set of 89 known contradictions they mark 77, and one of 44 harmless edits. [What was measured](docs/quality/decision-review.md).
- More pairs are compared: also items that name each other in the text, links with `uses` and `explains`, and the words of examples that BAAG calculates. Goals, people and areas are no longer compared with anything, because they state no outcome.
- The questions about a second attempt and about a prototype are gone, and so is asking again in other words. `semantic` in `review` therefore has no `needsContext`, `canClarify` and `prototype` any more, and the `score` of a check is now the chance of a problem.
- **Assign the model `jev-1.16.0`** in **Connections → Models**. The limits were measured with it, and the page says if another one is assigned. Open drafts and candidates have to be checked once more, because the questions are new. An installation that sets only `JEV_API_KEY` now uses this model by itself, no longer `jev-latest`. `JEV_MODEL` still chooses another one.

## [0.6.0](https://github.com/mikhailtsai/baag/releases/tag/v0.6.0) · 2026-12-28

This version follows [R13.2](spec/approved/README.md#changes-in-r13).

**Restore every full copy with this version, also one that 0.5.0 has made.** With 0.5.0 the sessions, connections and invitations of the copy work again, also those that you have ended since. This version closes them and says so: its answer ends with `closed`. If you already run a studio that 0.5.0 has restored, the upgrade alone does not close them: back it up and restore that copy with this version. [Backup and restore](docs/install.md#backup-and-restore).

**Before you upgrade from 0.5.0.** [Back up](docs/install.md#backup-and-restore) as always. The database keeps schema 5, so nothing is ended. For the same reason 0.5.0 would open it afterwards without a warning, but it does not know the marks and could show a release as implemented that is not. So go back [only with the copy](docs/install.md#go-back-to-the-earlier-version). Update the [container for Pi Roam](integrations/pi-roam/README.md#update-it) before you approve or send the next release, and keep a copy of its volume first, because an earlier container cannot read the new ones. An executor of your own has to name the `mark` in its reports and in the version file if `development` names one, name the `version` of the code when it reports a task as done, and pass `next` to go on in `development`, `changes` and `read_spec`. [Connect the work](docs/work.md).

- **The container publishes only what was accepted and checked last.** If somebody opens a task again, adds one or changes its words while the container works, what was built before no longer counts. If the tasks, the command for the tests, the version file or the approved text have changed since the last check, the release is checked again before it is published. Nothing new is built for a release that is already published. If the command ends before BAAG has answered, the next one goes on with what was accepted. [What the container does then](integrations/pi-roam/README.md#what-it-writes-into-the-version-file).
- **A report can say which state of a task it is about.** `development` names a `rev` with each task, and a report with an earlier one is refused as a whole. So nobody finishes a task whose words have changed meanwhile. Without `rev` everything works as before. [Report](docs/work.md#report).
- **A release is sent again only from the block that the owner has read.** A repeated or late click changes nothing, and the page says that the release was sent meanwhile. `POST /api/projects/ID/development` now needs an `intent`.
- **Release progress** shows what no task covers also before there is any task, and marks the items of a done task for which no version of the code was named yet.
- The activity no longer says that a connection was closed when only one of its keys was revoked.
- A backup, its check and a restore refuse a copy in which the work on a release cannot be read.
- `copy.sh` of the container also compares the owner and the rights of the volume itself, so a copy that has lost them is refused before anything is replaced. Copies of the version before can still be put back.
- The backup command for k3s fails if a copy with this name is already there. Before, it could end without an error and without a new copy.
- **Look at the answer of a full restore.** Without `closed` at its end nothing was closed, as with the archive 0.5.0. [What to do then](docs/install.md#backup-and-restore).
- **A check comes to an end.** The tester looks at all of a task once, and a second tester does the same for a high-risk one. After that only the corrections are checked. If the same work still fails after another plan, the owner gets one question instead of more attempts. [How a check comes to an end](integrations/pi-roam/README.md#how-a-check-comes-to-an-end).
- **Extremes stop no release any more.** Every finding of the container has a level. What real use does not reach goes into the report of the release, which the owner reads in the studio. An executor of your own decides this itself: it can send `level` in its own words and `stops` with a finding.
- The developer in the container proves every part of its work with a command before it is done, and the check begins with this proof.
- In the container an answer of the developer without a proof is a refused attempt, and the tests of the product run before every check, so twice for a high-risk task.
- In the container six plans and the limit of program starts count for one edition, also if it is sent again, and after a new plan the whole release gets one look at everything again.
- For every finding about a task the developer first names the cause, the rule that was broken and what the correction covers. The next check looks whether the cause is gone, and a cause that did not hold is passed on. The tester has examples of what is a high, a medium and a low risk.
- The tech lead in the container gives a task one result and at most 5000 characters. When it plans again, it reads everything that was sent back so far and not only the last finding.
- `baag setup` in the container asks for the settings, checks them and says what is missing.
- With the new setting `spec` the container puts an exact copy of every finished release into the product.
- A studio names the release of BAAG that it contains at `/version.json`. The k3s manifests open this path next to `/mcp`.
- Every studio offers the BAAG project that fits this release at `/baag-project.json`. The build makes it, and `spec/baag-project.json` is no longer in the repository. [How to continue the project](spec/approved/README.md#continue-the-baag-project).
- **A full restore lets nobody in.** It closes the sessions, connections and invitations of the copy, and a project with releases approves nothing until the product has answered again. If the copy has no release of a project yet, or a blocked first one, [compare it with the product yourself](docs/operations.md#back-up-and-recover) first. Sign in and connect your clients anew.
- **No unasked change of the database.** The studio and the maintenance commands refuse a database of an earlier version until `BAAG_END_EXECUTION=1` is set, however they are started. Wrong TLS settings are found before the database is opened.
- Stopping a deletion returns the project to the archive. Opening it for its members is a second decision.
- Removing a member or changing a role also withdraws an open invitation, and a member cannot be invited again.
- If the connections that take a release change before the owner confirms, the owner confirms again.
- The owner reads in the activity who got or lost access, with the role before and after, which connection was created or closed, and changes of the version address.
- The text that an operator blocks with `BAAG_BLOCKED_OUTPUT` is refused in the studio, in `try_change` and in imports too.
- Saving the version address again no longer forgets what the product has answered.
- A viewer no longer gets the technical records of model checks. A connection for work gets the text of a transferred history only after the owner has approved a release there.
- A backup is refused if a project in it has no owner or a draft has a base that is not there.
- **A built item cannot need a planned one.** What is built now does not apply, read, change, test or show an item that is only planned, and what a release requires is also there without the planned items. A project with such links corrects them before its next release. An approved one stays as it is.
- Tables are checked between boundaries that are very close to each other too.
- If somebody else has saved the same item, your edit goes on from their version: their other changes stay, and you see what yours would change now.
- The page of the work shows the texts of a next edition as soon as it is approved.
- **The pages of `review` over MCP lose no finding.** Before, a check that ended between two pages could move a contradiction to a page that was already read. Now every page names the next one in `next`, and a page of a review that has changed since is refused, so that the agent reads it again. An `offset` alone is no longer enough, also in `read_spec` and `changes`, where it could join two releases: pass `next`.
- `changes` over MCP reads all its pages from one approval, and a page ends early before it is too large for an answer.
- The history names releases with their edition, and the file of a release keeps the language in which it was approved.
- The container keeps the work of different projects and approvals apart, also if they have the same number, for example after a restore. After an update of the container a release goes on where it stopped, and one that is already published is not built again. Other commits stay in the clone.
- The container knows by the `mark` which work belongs to a release. After a restore, work for a mark that the release never had is set aside, also if the number and the text are the same.
- **The container writes the `mark` of the release into the version file**, next to `release` and `edition`. All other values stay as they are written, also long numbers. If a published release is sent again and nothing was built since, there is no new commit, and only a publishing that did not finish is repeated. The limit of 16 KiB now counts for the file as Git checks it out. A link in place of the file, or a filter of Git that changes one of the three fields, is refused before anything is published. [What it writes](integrations/pi-roam/README.md#what-it-writes-into-the-version-file).
- The container finds out before the work that BAAG would not read the version file, and publishes nothing if the release changed during the last check.
- **The programs and the tests in the container reach neither the key of BAAG nor the access to Git.** The container has a user for each part, and only its keeper commits and publishes. Nobody else can write into the clone, whatever rights and owner its files had. If the settings of Git in the clone hold a token, the container names the setting and starts nothing until you have moved it. The first start after the update moves what is there, and an earlier version cannot read it any more, so keep a copy of the volume first. [How to update and go back](integrations/pi-roam/README.md#update-it).
- `baag setup` says that a rule of the server for the branch can still refuse a release.
- **The downloaded history is not larger than the project.** Before, a small project with many edits could not be moved any more. The new format `baag-history-2` says what it leaves out and keeps apart who wrote what, without names. Files of the earlier format can still be imported.
- A repeated report gets the answer of its own time and `repeated`. However late it comes, it is not applied again. Beyond the latest 2000 reports of a connection the answer only says that the report was there.
- **`development` over MCP can always be read.** If tasks, findings, blocks and earlier sendings are together too large for one answer, it comes in pages. Each names the release and its `mark`, `total` counts all entries, and `next` goes on in the same state or is refused if that has changed. Before, the whole answer was refused. The container reads all pages before it decides anything. An executor of your own has to follow `next`.
- **Every report names the mark of its release.** `development` names a new random `mark` each time a release is approved or sent again, and a report without it or with another one is refused. So a late report cannot block a release that the owner has sent again since. An executor of your own has to send the mark. A release that was sent before the update goes on without one. Update the container before you approve or send the next release, because the reports of an earlier container are refused then.
- **A release is implemented only with its mark.** The version file of the product names the `mark` next to `release` and `edition`, and BAAG compares all three. Every mark of this edition counts, also one that came with a transfer or a recovery. A release that was last sent before the update has none and is named without one, as before. The container writes the mark. An executor of your own has to [write it too](docs/running-version.md#publish-a-small-file), or its next release does not become implemented. A `mark` that is no valid text makes the whole answer unreadable.
- A blocked release can be sent again although the product names its number and edition, if the mark there is missing or unknown.
- **The studio says why a release with the right number does not count as the current one.** The page of the running version tells a missing mark from one that this studio does not know, and `development` and `versions` over MCP have the same in `running`, as `current` and `unproven`. [What to do](docs/running-version.md#enter-the-address).
- The page of the running version shows what the manifest has to name for the release in development, with its `mark`, and everybody in the project can copy it.
- **A transferred history keeps the marks of its releases**, each with its edition. The sendings themselves, with their notes, times and people, stay behind and are counted. Nothing is in development in the copy, and files without marks can still be imported.
- All sendings of a release stay readable with their notes and marks, not only the last 100.
- A task is done only with the version of its code, and loses it when it is opened again. Its items are then uncovered until it is done with a version again. An executor of your own that left it out has to send it.
- Every task keeps the edition for which it was reported, and the studio shows it.
- A done task covers an item that it got later, or that the owner has corrected since, only after a report names the version of the code again. Before, repeating `done` was enough. Such a report without the version is refused now.
- Work on a release can be reported in a full project too.
- The studio counts the findings and blocks that are no longer kept.
- The activity tells a key that was revoked from a connection that was closed, and how many keys still work.
- `BAAG_BLOCKED_OUTPUT` counts also if it has fewer than eight characters. Before it was ignored then without a word.
- `reworked` in `changes` names only corrections up to the edition that is read.
- A project near the limit of 256 MiB can usually be moved too: the copy may use 8 MiB more. Before, a file above 255 MiB was refused. The file detects a change of what it says is left out.
- A backup is refused if the owner of a project has no account.
- A release that changes nothing to build, such as only a source, needs no tasks. The container checks and publishes it.
- The tests of the container run in its own image before every release.
- The team lead is reminded until the release has really left the container, whatever step another connection has reported.
- **The container blocks a release whenever the branch of the product is not where it left it**, for example after somebody has undone it, put the branch back, deleted it or rewritten its history, also with the same content. It looks before it plans, merges and runs the command in `publish`, and every ten minutes while it waits. Nothing more is pushed or published then, and the owner decides. Before, it waited without end. If the owner sends the release again, the container starts from what the branch has now and builds everything again. Ordinary commits of others block nothing. [What to do](integrations/pi-roam/README.md#if-it-stands-still).
- A push of the container never brings back what somebody has just undone. If nobody has heard how a push ended, the server decides: if the commit is there, the work goes on, and otherwise the release is blocked.
- Without an answer of the server of the code the container still plans with what its clone knows, also the first time and after a release was sent again, but it merges and publishes nothing.
- The container works with products whose Git has identifiers of 64 characters.
- The way back to an earlier version closes the sessions, connections and invitations of the copy too, also those of the machines of 0.4 and earlier. [Go back to the earlier version](docs/install.md#go-back-to-the-earlier-version). It also takes the files of builds from before `./baag backup` existed.
- An update of the container from 0.5.0 goes on after an interruption at any point. `copy.sh` keeps a copy of its volume, checks that it is whole and puts it back.
- **Release progress** shows every sending of the release with its edition, time, author, mark and note, and not only the notes.

## [0.5.0](https://github.com/mikhailtsai/baag/releases/tag/v0.5.0) · 2026-12-26

The first packaged release since 0.1.0. It also holds everything from 0.2.0 to 0.4.0, which were never published.

**BAAG keeps the specification and follows one release after another.** Agents and their machines are no longer its business. This version follows [R11](spec/approved/README.md#changes-in-r11).

- **One release after another.** An approved release goes into development at once. The next one can be approved when this one is implemented, and stays a draft until then. A release that cannot be built as described is **blocked** with a reason. The owner corrects it in itself as its next edition, such as R2.2, or sends it again. [How releases go](docs/work.md).
- **Implemented is exact.** The only sign is the number of the release, with its edition, that the running product names at its [version address](docs/running-version.md). Without that address the next release cannot be approved, and the owner can set it right there.
- **Release progress** shows who works now, at which step and on which task, all tasks of the release, what checks have found and what stands in the way. The MCP tool `development` answers the same to every connection.
- **Connect any executor.** A connection with **Do the work** reads releases and what changed since the last implemented one, and reports tasks, steps, findings or a block. It cannot see drafts or change anything.
- **A container with a team.** Pi Roam, Claude Code and Codex build your releases in one Docker container that you sign in yourself: a tech lead plans, a developer builds, another program checks. [Set it up](integrations/pi-roam/README.md).
- **Findings in your language.** The container writes findings and reasons in the language of the project. The output of failed tests stays in the container, and `baag status` shows it there.
- **Limits for each connection.** One key can neither stop the studio for others nor quickly fill a project, and a full project can still be approved, archived, restored and closed to a connection. Requests of keys wait for people. One request to `/mcp` has one call: a batch is refused.
- **After an edit only changed questions are asked again.** An answer of the model stays good while nothing that it saw has changed, also in a new candidate. Such answers are marked with the check that gave them.
- **Unsaved text stays.** New data never replaces text that you have typed and not saved, also when you come back to the window.
- **All remaining semantic checks in one run.** One confirmation covers all calls. BAAG shows their number and contents first, counts them while they run and can stop. Answers are saved after each call, so nothing is paid for twice.
- **Semantic checks say what they compared.** The model gets the whole table of a rule and may answer that there is nothing to compare. Contradictions and missing outcomes come first, everything else takes one line that opens, and no percentages are shown. The questions changed, so open drafts and candidates have to be checked again. In a strict project a candidate waits for that. Released versions keep their answers.
- **The running version can name its commit.** The version address may answer with the full `commit`, so two builds with one version number are told apart. [What the studio shows](docs/running-version.md).
- **Refusals are in the activity.** The owner sees who was refused and why, for example a report with a secret or a failed confirmation. What was sent is not shown, and an entry stays for 90 days.

**Removed.** Runners, agents, automatic work, plans, builds, their checks, the copy opened in the studio with its bookings, `BAAG_PLANNING` and the MCP tool `delivery`. If you ran a build of this version from before R10: also the MCP tools `backlog`, `events`, `product` and the change `observe`, `GET /api/events`, questions from work, the state of single items and the first link for Pi Roam. A release may have any number of exact checks.

**Before you upgrade.** The database moves to schema 5, which 0.4.0 and earlier builds of this version cannot open, so [back up](docs/install.md#backup-and-restore) first. Unfinished work ends, automatic work is turned off, unused plans are left, machines and agents lose their access, and copies in the studio close. `./baag up` says so before it changes anything, also between builds of this version, and waits for `BAAG_END_EXECUTION=1`. Verified results stay readable. No release goes into development by the upgrade: earlier ones are **Not sent** until you send them or approve again. [Details](docs/work.md#coming-from-an-earlier-version).

- **Room for a large specification.** The number of items in a project and of links in an item is no longer limited. Checks that searched the whole specification for each item now take time in proportion to its size, and long lists open in portions.
- A project with its history can use 256 MiB instead of 64 MiB. Signed-in people can send and import that much in one request, so a proxy in front of the studio needs [the same limit](docs/self-hosted.md#put-your-own-sign-in-in-front). The memory limit in the k3s manifest is now 4 GiB, see [how much a large project needs](docs/operations.md#large-specifications).
- **Choose any model.** BAAG no longer keeps its own list of provider models. For each task **Connections → Models** offers the models that the provider lists for your key. If the list does not load, the page says why and can load it again. Every reasoning level is offered; the provider refuses one that its model lacks. Semantic checks use TypeSafe.ai or Gemini, because they need the fixed answers of those APIs.
- **An agent no longer overwrites an item by accident.** `save` over MCP refuses an ID that already belongs to another item and names that item. To replace it on purpose, the agent lists the ID in `replace`. The answer to `save` and `patch` lists what was created, changed and removed. An agent that replaced items with `save` before needs `replace` now. Editing in the studio works as before.
- **Many edits in one revision.** `save` takes `edits`, a list of partial edits, next to new items. `patch` and `edits` can `link` and `unlink` single links, so a role with a hundred steps no longer has to be sent whole.
- `save` and `patch` answer with the remarks that the change added, and the new MCP tool `try_change` gives the same answer without saving. An owner’s answer stays if a save or **Update base** leaves its item as it is. The new MCP tool `requirements` lists what each kind of item needs. `review` shows the space a project uses and has left.
- **Work goes on while the owner reads.** An edit of a draft no longer makes a candidate out of date. The owner approves exactly what was built, and the report names what changed in the draft since. After the release the draft stays open with its later edits. If another branch of the release changed the same field, the owner is asked which one is right. A question about something in the candidate, a newer candidate or archiving the branch still replaces it. The answer to `save` and `patch` lists the candidates that lack edits of the branch in `waiting`.
- **Read a large version by area.** The report of a candidate lists the areas it changes, or all areas of a first version. The owner opens an area in place, marks it as read and continues later. A mark stays while the area does not change, also in the next candidate. It is a bookmark: one approval still covers the whole version, and nothing waits for the marks.
- **The first match decides.** A table of cases can say that its first matching row from the top answers, `first: true` over MCP. BAAG names a row that never decides. Existing tables work as before.
- A prototype can show one area or one process, so a large product can be tried in parts.
- The MCP tool `read_spec` reads up to 60 items at once by their IDs in `items`.
- Semantic questions start with those that matter most, and the page says that they are advice unless the project is strict.
- **For agents that compare with the code.** `read_spec` finds items by `source`, the file they name, and offers the closest items in `near` if no item has all words of a search. `patch` changes single notes with `setNotes` and `dropNotes`. A program can load a whole release or branch revision as a file with its MCP token.
- The page of an area starts with its processes, steps and rules. Examples open inside their rule.
- **Questions about planned items wait.** An open question about something marked as planned no longer holds a release. It stays at its item in every new branch and counts again once the item is no longer planned. A question about a removed item waits too and comes back with the item. An answer closes a question only for the item exactly as it is in the released version, so branches that change an item together can need the answer again. A history file that contains such a question cannot be imported by an earlier version of BAAG.
- **An upgrade can add a check.** Released versions stay as they are, also in backups and transfers. A candidate that waits for approval follows the checks of the installed version and shows what they find. New in this version: a goal needs a link to a process or constraint, and a related link alone no longer counts, and a link in a note leads to an existing item, as in the text.
- A repeated `build` or `recheck` gets the answer of the first time. If the candidate changed since, `latest` shows its state now. A refusal of `edits` or `remove` names every unknown ID.
- A time in the text of a rule is no longer a gap if a linked rule has it in its table.
- Assignments made earlier stay as they are. OpenAI shut down `gpt-5-mini` on December 11, 2026, so choose another model where it is assigned. A saved model that its provider no longer lists is marked.
- Daily limits list the assigned models and those that already have a limit. A newly assigned model starts at zero until you set its limit.

## 0.4.0 · Local build

**BAAG ends at the project.** It keeps the specification, coordinates independent agents and records a verified result. It no longer publishes. This version follows [R7](spec/approved/README.md#changes-in-r7).

- **Bring your own agent.** Any program or Docker image can prepare, build or check. It reads one JSON task and writes one JSON answer. [The contract](https://github.com/mikhailtsai/baag/blob/925c812/docs/own-agent.md) fits on one page. A separate checker verifies the result, and an attempt can take up to four hours if its operator allows it.
- **Evidence stays open.** The build history shows what confirmed each example, also for earlier releases. The MCP tool `delivery` takes `release` for the same.
- **Running version.** A project can publish its version at one address. The studio reads it about once a minute, without a key, and shows it next to the approved release. [How to report it](docs/running-version.md).
- Run the studio [in k3s](docs/k3s.md) with your own sign-in in front and runners on other machines. A version tag publishes a studio image.
- A paired runner waits while the studio restarts behind a proxy, instead of stopping on its 502 or 404. It keeps running work and sends a finished result once the studio is back, within the lease.

**Removed.** The studio's own website, GitLab Pages, the application server, the `devops` runner and the `BAAG_SITE_*`, `BAAG_PRODUCT_SOCKET` and `BAAG_DEPLOY_CONFIG` settings. The MCP tool `delivery` has `running` instead of `production`, and `versions` no longer has `delivery.origin`.

**Before you upgrade.** The database moves to schema 3, which 0.3.0 cannot open, so [back up](docs/install.md#backup-and-restore) first. If the studio published for you, set up your own pipeline first: the old address stops answering. Automatic work with a publishing target is turned off, its running work pauses and `devops` access is revoked. Automatic work that ended at verification continues. [Details](https://github.com/mikhailtsai/baag/blob/925c812/docs/automatic-delivery.md#if-you-used-publishing-in-03-or-earlier).

## 0.3.0 · Local build

The specification comes first. This version follows [R6](spec/approved/README.md#changes-in-r6).

- **Describe a process** one question at a time. Answers become linked items with the names you typed. Nothing is invented.
- **What is missing** lists gaps by 17 exact checks, those that block a release first, with the fix in place. Write a reason if a gap is right as it is.
- **Several facts** can decide a rule together. BAAG names a combination without an answer or with two.
- **Planned** items stay in the specification and out of the delivery plan and the running application. Marking a built item asks the builder to remove it.
- The owner sees open and explained gaps, planned items and the number of exact checks before approving. One build now checks up to 500, up from 128.
- **Several owners.** An owner shares ownership in person with a member who has a passkey. The last owner stays.
- Failed sign-ins from an unknown browser no longer lock out the owner's own browser. An invitation lasts exactly 48 hours.
- MCP: `read_spec` starts with an outline instead of the whole graph, `review` returns gaps with their fixes, `prepare` can clear a field.
- The history of a project with a long change request can be exported again.
- Repository documents are in English. Earlier Russian notes moved to [docs/archive](docs/archive/README.md).

A project that was ready for release in 0.2.0 can show new blocking gaps, for example a process that never ends or text that still says “to be decided”. Approved releases stay as they are and still import. Applications installed in 0.2.0 keep working, and unfinished runs continue.

## 0.2.0 · Local build

- Explore [six map views](docs/model/refactoring.md#map) of the selected version. Label module handoffs, author scenario paths, check transitions and trace dependencies back to the source. Domain briefs carry shared participants and decisions as read-only context.

- Set a backlog policy independently of runners. Freeze tasks per revision and review their coverage before accepting the plan. Allow automatic work through verification without authorizing publication.
- Invite a machine, verify its key and select approved identities for each versioned agent. Pin instructions, host account labels, text skills, operations and concurrency. Preview assignments and inspect signed reports, retries and acceptance evidence.
- Run the offline builder in its own Docker container with a private identity volume. Keep existing deployments and runner permissions through an explicit, owner-controlled transition. Back up the studio before upgrading to database schema 2.
- Import the [approved R5 specification](spec/approved/R5.json) into a new draft. Check the source version, language and item count before creation. The owner sees both the target release and the candidate number. Private project transfers retain the original presentation and candidate numbering when available.

## [0.1.0](https://github.com/mikhailtsai/baag/releases/tag/v0.1.0) · 2026-12-22

First packaged self-hosted release under the Apache License 2.0.

- Describe a product as a graph. Edit branches, compare a candidate with its base, try concrete examples and approve an immutable release with a passkey. Use English or Russian menus and choose a language per project.
- Give an MCP client project access to prepare and review changes. Configure optional decision and drafting models, review policy and per-project daily allowances.
- Pair Pi, Claude Code, a local example builder, a browser verifier and dedicated deployment runners. Choose manual operation or authorize a delivery policy for future releases.
- Publish checked static files to a dedicated website or GitLab Pages. Run small server applications with isolated business logic and a separate database for per-browser progress. Track blocked stages and retry failed deployments.
- Install with Docker Compose, inspect health and version, verify snapshots and restore into empty storage. The studio recognizes earlier unversioned BAAG data and records schema version 1.

See [installation and upgrade instructions](docs/install.md) and [security guidance](SECURITY.md). Keep a backup of the current volume before upgrading.
