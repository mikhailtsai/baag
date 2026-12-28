# Proposals

A proposal is not approved. It becomes a release only when the owner approves it, in BAAG or in their own words that the [release record](../approved/README.md) quotes. For BAAG itself Claude may do it too, with the owner's permission that is quoted there.

## R14 · How a release is built

[`r14.json`](r14.json) follows R13.2, adds five items, changes 29 and removes nothing. It is approved, by the owner in the studio. The [release record](../approved/README.md#changes-in-r14) says when.

- **The executor decides what it shows** (WK2, O37, O38). It can send a scheme of its work and its runs, only one of the two, or neither. BAAG draws what was sent, by the same rules for every executor, and has no roles and no steps of its own.
- **The tasks do not depend on it** (WK1, BE1). Without a scheme and without runs the page shows the tasks and their states, and nothing is marked as missing.
- **The tech lead accepts the whole release** (EX2). In the container that comes with BAAG it compares the finished release with the specification and its tests, and writes tasks for what is missing.
- **What else changes in the container** (EX2). It asks the server of the code before it plans, merges and publishes. If the branch is gone, undone or names something else, the release is blocked and the owner decides. An answer of the developer without a proof counts as a refusal.
- **Nobody finishes what has changed meanwhile** (BO1, WK1, DV2, EX2). A report can name the state of the task that it was written for, and is refused if the task has changed. The container builds such a task again, publishes only after a check with the present tasks, and builds nothing more for a published release. Sending a release again answers only the block that the owner has read.
- **Deleted means deleted here** (I4, I4-2). After 30 days a project is erased from this installation, instead of "for good", because a whole backup can still have it.

## R12 · A project of its own

[`r12.json`](r12.json) follows R11, adds one example and removes nothing. It is approved, by Claude with the owner's permission. The [release record](../approved/README.md#changes-in-r12) says how.

- **BAAG names its own release** (RV1), so BAAG can be a project in BAAG.
- **The approved text lies next to the code** (EX2, EX2-2). The container can put an exact copy of every finished release into the product. Nobody has to keep the two alike by hand.
- **The container asks for its settings** (EX2) and checks them.

## R11 · What the checks have found

[`r11.json`](r11.json) follows R10, adds one example and removes nothing. It is approved, by Claude with the owner's permission. The [release record](../approved/README.md#changes-in-r11) says how.

- **Findings stay readable** (WK1, O36, BE1). In the first trial with real models a tester found mistakes, and nobody could read them in BAAG after they were corrected. The executor now reports each finding, about a task or the whole release.
- **Only words** (WK1). The output of programs can have code or keys in it, so it stays with the executor.

## R10 · One release after another

[`r10.json`](r10.json) follows R9. 44 items leave, 30 come, and 422 remain. It is approved, by Claude with the owner's permission. The [release record](../approved/README.md#changes-in-r10) says how, and what the owner had asked for.

The progress of every single item had needed records of who worked on what, waiting rules and many exceptions, and still did not say what runs. R10 replaces it with one line of releases and one exact comparison.

- **Releases go one after another** (DV1, T28). An approved release goes into development at once. The next one stays a draft until this one is implemented, so the executor always builds one known difference.
- **A blocked release is reworked in itself** (DV2, T27). The executor says why it cannot be built. The owner approves its next edition or sends it again.
- **Implemented is one comparison** (DV3, RV1, J17): the product names the number of the release and its edition at its version address.
- **Tasks are in one place** (BO1, BE1, WK1). Everybody sees the current step, the role, the program and the task.
- **BAAG comes with an executor** (EX2, J19): one container with Pi Roam, Claude Code and Codex. It has no way to change a specification (A1).

## R9 · What the product says about itself

[`r9.json`](r9.json) follows R8, adds one decision and removes nothing. It is approved, by Claude with the owner's permission. The [release record](../approved/README.md#changes-in-r9) says how.

- **Which items are in production is not shown** (J16). The owner asked whether BAAG can know it, and set the condition that no link is better than an unreliable one. It was built, and two reviews in a row each found ordinary cases in which true reports led to a false mark. So BAAG shows only what the product says about itself.
- **The product can name its commit** (RV1, X10, O32), because two builds can have the same version number.
- **A difference holds everywhere** (PC1, BK1). The comparison with the product and the progress call the same items different, if two testers disagree and if the difference was found in a draft with the same text.
- **What was refused is in the log** for 90 days (A5, I4). A5 names which refusals these are, and a recovery leaves them in the copy. The texts agree about connections after a restore (AC46, S48, S49, E19 with I4). R8 differed from the code or from itself here.

## R8 · The specification and an honest view of the work

[`r8.json`](r8.json) contains the whole specification: 435 items and 2,178 links. It is approved. The [release record](../approved/README.md#changes-in-r8) says how.

- **BAAG no longer runs agents** (D1, J13). Planning, building, checking and publishing belong to an executor. 186 items left.
- **It shows how far the product meets the specification** (BK1, PC1) from what the executor and testers report. It checks nothing itself.
- **Work goes on while the owner reads** (GO1), large versions are read by area (RA1), and nothing is overwritten by accident (CH1).
- **Semantic checks** ask fewer questions, all in one run, and after an edit only what can have changed (SR1 to SR7).

### What is looser than in R7

1. **A confirmation** is the word of another connection. In R7 BAAG itself required an independent check of the exact result (D4).
2. **A new text with nothing to compare.** In a strict project a new text of an example, a goal, an actor, a process or a data item holds no candidate if nothing is linked to compare it with (SR1, SR3).
3. **An open question about something planned** does not hold a release. The same is true for something that was removed (PL1).
4. **An edit of an included branch** no longer makes a candidate out of date. It stays ready, and the edit goes into the next release. A question about something that the candidate does not contain in the same form leaves it ready too (AC13, GO1, TR1).
5. **“Nothing to compare” closes a question** of the semantic check. Before, the model could only be unsure about such a pair, and a strict candidate waited for a person (SR3).
6. **One consent can send all remaining parts** to the model. In R7 each batch needed its own. The owner still sees all contents first and can stop (SR2).
7. **A question that is too long** with the tables of its rules can be closed by an answer that did not see them. Before, it stayed for a person (SR2).
8. **Earlier answers outlive an edit** if nothing that the model saw has changed. In R7 every edit needed a new check (SR6, SR7).
9. **An editor can create a connection for work** without the owner, and a match that it states can confirm an item. In R7 the owner paired every machine that checked in person (EX1, and A2 and F1 in R7).

It grew in four steps, which are described below as they were written. Their files are in [`before-r8`](before-r8). A release number counts approvals, so none of them became a release of its own.

### Fourth step, called R11 · Checks that say what they compared

[`r11.json`](before-r8/r11.json) follows R10, keeps its 420 items and adds 15.

- **Fewer and better questions** (SR1). BAAG calculates examples itself and asks one question for each table, with the whole table. It no longer compares screens with the data they show, and asks about prototypes only for screens and steps.
- **No question about a change that nobody reads** (SR1), such as another ID of a table row.
- **Less strict than before** (SR1, SR3). A new text of an example, a goal, an actor, a process or a data item alone raises no question if nothing is linked to compare it with. Such a change no longer holds a candidate in strict mode, as it did before. An example with words that disagree with its own calculated result therefore passes. BAAG did not compare these words with the rule before either. A question about a refusal or a repeat that is too long with the tables of its rules (SR2) can now be closed by an answer that did not see them. Before, it waited for a person.
- **Nothing to compare is an answer** (SR3). It closes a question and holds nothing. The owner can still open every such pair.
- **All remaining questions in one run** (SR2). The owner confirms once, sees the number of calls and every text before, and can stop. Each answer is saved at once and is never asked for again.
- **An edit does not send everything again** (SR7). An answer stays good while nothing that the model saw has changed. Every such answer names the check that gave it.
- **Two testers who disagree** (BK1). A difference holds until the connection that stated it takes it back or a new version is checked. Before, a later match of another tester in the same version ended it, so the order of the reports decided.
- **Findings first, no percentages** (SR1). What the model could not decide or what is too long to send has its own line.
- **New questions need new answers** (SR3). Open drafts and candidates are checked again. Releases keep the answers of their time.
- O12 and LP09 say exactly which questions and answers a release and a history file hold.

### Third step, called R10 · The specification and the progress of the work

[`r10.json`](before-r8/r10.json) follows R9. 186 items leave, 49 come, and 420 remain.

- **BAAG no longer runs agents** (D1, J13). Machines, agent profiles, work permissions, plans, builds and their checks leave. An executor of the owner's choice does the work. Stored results stay readable (HR1).
- **The backlog is derived** (BK1, BK2). BAAG compares the release with reported tasks and statements about the product. Reported done, confirmed and running are always shown apart (D4). A confirmation is about one version of the product and never comes from who worked on the item. A record of who worked on what only grows, and after a recovery from a copy the owner allows each connection again (I4).
- **The executor splits the work and reports it** (TK1, TK2, W34). BAAG does not assign, order or repeat tasks.
- **Problems come back as questions** (LP04). An executor cannot change the specification.
- **Connections have a kind** (EX1): read, prepare or work. Each has limits, so one key cannot stop the studio or fill a project.
- **An executor asks for events** (EV1). BAAG calls no other system.
- **Planned:** one measure next to a goal (GM1).

### Second step, called R9 · Work goes on while the owner reads

[`r9.json`](before-r8/r9.json) follows R8, keeps its 536 items and adds 21.

- **An edit leaves the candidate ready** (GO1). The owner approves exactly what was built. The report names what changed in the draft since, and the draft goes on after the release with its later edits. If another branch of the release changed the same, the draft keeps its edit and the owner is asked.
- **Two approved items change.** In R7 any edit of an included branch made the candidate out of date (AC13), and so did every question to the owner (TR1). Now a question does so only if the candidate contains the same item. A newer candidate or archiving the branch still replaces it.
- **A new check leaves releases alone** (C4, UP-2). It applies to drafts and to candidates that wait for the owner.
- **A question about a planned item waits** (PL1). It does not hold a release, goes along into new branches and counts again when the item is no longer planned. A question about a removed item waits too and comes back with it.
- **Read a version by area** (RA1, S70). The owner marks what is read. A mark holds while the area stays the same, and one approval covers the whole version. A prototype can show one area or process (LP01).
- **The first match decides** (DT1). A table can use the order of its rows, and BAAG names a row that never decides.
- **Find by file, load as a file** (A3). Items are found by the source they name, a search without a full match offers the closest ones, and a program can load one exact version whole.

### First step, called R8 · Predictable changes and a comparison with the product

[`r8.json`](before-r8/r8.json) keeps all 513 items of R7, adds 23 and describes what the next version of BAAG does.

- **Change only what you name** (CH1). An agent replaces an item only if it names it. Many edits fit into one revision, and a trial run stores nothing.
- **Compare the description with the product** (PC1, W33). An agent states whether an item matches the product, for which version and where. BAAG notices when the description changes afterwards and lists what a change of the code affects. It does not read the code itself.
- **Read an area from its processes** (AO1). Examples open inside their rule.
- **Known in advance** (QG1, SZ1). Requirements can be read before writing. A project with its history can use 256 MiB, and the number of items has no limit.

## R7 · A specification and any agents

**Approved.** The [release record](../approved/README.md#changes-in-r7) says how. [`r7.json`](r7.json) stays as it was proposed and contains the whole specification: 513 items and 3,051 links.

- **BAAG ends at a verified result** (D1, J13). Publishing differs from project to project. A built-in way fits one kind of product, needs its keys and makes BAAG responsible for a place it does not own. The website of the studio, GitLab Pages, the application server and everything about targets, visitors and rollouts left the specification.
- **Any program can be an agent** (AR1). It gets the approved work as JSON and answers with a brief, a reference to the result or a verdict for every example. A separate checker verifies, never the author. BAAG does not know what is inside.
- **The project reports its version** (RV1). BAAG reads one address, compares the release number and shows the answer with its time. It is a statement of the project, not a check.
- **Fewer promises.** 58 items left and 11 came. The one gap that R6 had to explain left with the published product.

## R6 · One process to describe, build and check

**Approved.** The [release record](../approved/README.md#changes-in-r6) says how. [`r6.json`](r6.json) stays as it was proposed and contains the whole specification: 560 items and 3,435 links. It keeps all 482 items of [R5](../approved/R5.json) with the same identifiers and adds 78.

- **Plain English throughout.** 325 items were still in Russian. They and 55 more were rewritten in short sentences with one term for one thing. 102 items did not change.
- **One guided start.** [PW1](r6.json) asks about a process one question at a time.
- **Gaps are visible.** QG1 lists 17 exact checks, six of which block a release. QF1 puts the fix next to each gap.
- **Exact tables.** DT1 lets several facts decide together. Limits that were only prose now have a table and an example on each boundary.
- **Planned is marked.** PL1 separates what is described from what is built. A planned rule decides nothing in a running application. The hosted service and gradual rollout are planned.
- **Access.** RL1 allows several owners and always keeps one. SI1 keeps a stranger from locking an owner out.
- **Upgrades keep applications.** UP-1 shows what happens to an installed application, an unfinished build and a changed package.
- **One size for one build.** VS1 sets the limit at 500 exact checks. R6 itself has 220.

One gap is explained: the visitor uses the published product directly, so nobody performs that step inside the studio before it.

To read it, save `http://localhost:7410/baag-project.json` from your own running studio, create a project, choose **Start with → Import snapshot or history (JSON)** and select the saved file. It holds every approved release. A blocked edition has the text of the last one, and a release without a recorded time has the date of the one before. The version address of the project can be [that of the same studio](../approved/README.md#continue-the-baag-project), if it runs at this port, and the next approval is the release after the one it names. **Compare** shows the difference between any two.

## The next proposal

Save it as the next `r<number>.json` with the same fields. `npm run spec` checks that it has no unexplained gap. `npm run build` adds it to the importable project as an open draft, and the studio that you start from this build offers it at `http://localhost:7410/baag-project.json`. Save and import it from there. `npm run spec:project` makes only this file, `dist/baag-project.json`.

## Earlier proposals

The other files led to R4 and R5. They are kept as they were.
