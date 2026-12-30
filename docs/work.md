# Connect the work

[MCP](mcp.md) · [Running version](running-version.md) · [Modules](modules.md)

BAAG keeps what the owner has approved and shows how far its development is. Someone else builds it: a team of agents, a coding agent, a person with a script. We call it the executor. A [ready container](../integrations/pi-roam/README.md) has a team lead, a tech lead, a developer and a tester. This page describes what every executor can rely on.

## One release after another

An approved release goes into development at once. The next one can be approved only when this one is implemented. Until then it stays a draft that anybody can go on editing. As long as nobody has reported about the release, [more can be added to it](#add-more-before-the-work-begins).

| State              | Meaning                                                                                 | What comes next                                                                                                                                                                                   |
| ------------------ | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **In development** | An executor builds it, or waits to take it                                              | It becomes implemented or blocked. The owner can stop it. Before the first report the owner can also approve a next edition                                                                       |
| **Blocked**        | It cannot be built as described, and the executor says why. Or the owner stopped it     | The owner corrects it in itself, or sends it again as it is. Sending is refused while the product names a later one, or already names this one with one of its marks, unless the owner stopped it |
| **Implemented**    | The running product names exactly this release, with its mark                           | The next release can be approved                                                                                                                                                                  |
| **Not sent**       | It was approved before BAAG gave releases to executors, was recovered or came by import | The owner sends it, or approves a next edition. Nothing starts by itself                                                                                                                          |

A blocked release is never skipped. Correct its description in a draft and approve it: this is the next **edition** of the same release, `R2.2` after `R2`. The executor goes on in the same place, with its tasks and with everything that was accepted before. Its difference is still counted from the last implemented release, so nothing of the blocked edition gets lost.

**Implemented has one meaning.** BAAG reads the [version address](running-version.md) of the product and compares the numbers of the release and of its edition, and the [mark](#take-a-release). No report of an agent and no person can set this state. So without a version address the next release cannot be approved, and BAAG says so where the address is set.

Before a release goes into development, BAAG has to know what the product runs now. Otherwise the product could already name the number that the release gets, for example after a restore. So an approval, or sending a release again, needs an answer from the version address that is less than five minutes old. Release 1 of a new project is the exception, because its product may not exist yet. It can be approved, also as a next edition, without an address or while nothing has ever answered there. This ends as soon as any address of the project has named a release, also an earlier address. To send it again as it is, the address has to be set, and it may be silent only as long as nothing has ever answered there.

### Stop a release

The owner can stop a release in development under **Release progress**, for example to add something to it, and can say why. Nobody else can, and no key can: MCP has no tool for it. The release is blocked at once. The page shows who stopped it, since when, the reason if there is one, and what the executor said last before. Then the owner approves a next edition or sends the release again, as after any other block. Tasks, findings and earlier sendings stay.

This holds only for the sending that the page showed. If the release was implemented, blocked or sent again meanwhile, nothing changes and the page says so. A question that is still open says it too, and keeps the reason that the owner has written.

BAAG calls nobody, so it cannot end the programs of the executor, and a publishing that has already begun goes on. If the product then names the release with one of its marks, the release stays blocked, and the page says that the product runs it. The owner can still approve a next edition, or send it again as it is. After that the next reading makes it implemented if the product names it with one of its marks. A release that was sent before marks existed gets its first mark only when it is sent again, so the product has to be published once more with this mark. [What an executor does then](#after-a-stop).

### Add more before the work begins

As long as BAAG has accepted no report since the release was sent, the owner can approve another draft without a block. It becomes the next edition, `R6.2` after `R6`, takes the place of the edition before and gets a mark of its own. `R6.3` can follow in the same way. The difference is still counted from the last implemented release, whose exact edition `development` names in `difference.sinceName`, and `reworked` names what changed since the edition before.

The first accepted report ends this, whether it is about tasks, a step, a scheme, runs or a finding. From then on **Release progress** no longer says that it waits for the executor. Reading the release is not a report, and a refused report does not count. If the first report arrives while the owner reads the confirmation, the approval is refused and nothing changes. The same holds for every other change of the latest release in this time, such as a block, a stop, a new sending or a next edition, also if an approval would be allowed after it. The owner then requests the confirmation again and reads the present conditions. So report as soon as you begin. BAAG cannot see somebody who builds without reports, and says so to the owner before the confirmation. After a next edition read the release again: a report with the earlier mark is refused, and a product that names the replaced edition does not implement the new one.

For a release that an earlier version of BAAG sent, the times decide: a task, a step, a scheme, a run or a finding since the sending counts as a report.

## Connect an executor

Create a connection under **Connections → MCP agent** with **Do the work** and a name such as `Team`.

| Access              | For whom               | What it can do                                                                                                                                                                                    |
| ------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Read only**       | A reader or an analyst | Read everything, including drafts and the state of the work                                                                                                                                       |
| **Prepare changes** | An author's agent      | Also prepare branches and candidates                                                                                                                                                              |
| **Do the work**     | An executor            | Read releases and report tasks, a scheme, runs, findings and a block. Read a draft only if the owner has sent it for a [review](#review-a-version-before-its-approval). No changes of any version |

A connection for work cannot change the specification: BAAG does not offer it the tools, and refuses such a request. Which agents, models and repositories an executor uses is its own business.

## Take a release

Ask the MCP tool `development` every few seconds. Asking needs no model, and BAAG calls nobody, so this works from behind a firewall and after any break. While `state` is `development`, there is work for exactly this `release` and `edition`. `sent` says when the owner sent it, with a note if there is one. `earlier` has all sendings before, with their notes.

`mark` tells this handover from every other one. BAAG makes a new random one each time the release is approved or sent again, also if the same edition comes a second time after a block. Keep it with your work and name it in every report. It is no secret and gives no rights. By the marks in `earlier` you know whether work that you already have belongs to this release.

Write the `mark` into the [version file](running-version.md#publish-a-small-file) of the product too, next to `release` and `edition`, in the commit that finishes the release. BAAG never does this for you, and without it the release does not become implemented. If `development` names no `mark`, leave it out of the file, also one of an earlier release.

```json
{
  "release": 2,
  "edition": 1,
  "name": "R2",
  "state": "development",
  "sent": {
    "edition": 1,
    "time": 1798362000000,
    "author": "founder",
    "mark": "0b0e7f5c-2f0e-4d53-9f0c-6a4f5a3f1c27",
    "note": "Use the second service"
  },
  "mark": "0b0e7f5c-2f0e-4d53-9f0c-6a4f5a3f1c27",
  "earlier": [
    {
      "edition": 1,
      "time": 1798275600000,
      "author": "founder",
      "mark": "c7a4b1de-93c5-4b1e-8a57-1f2d0e6b7a90"
    }
  ]
}
```

These are only some of the fields. A release that was last sent before marks existed has no `mark` until it is sent again. It has `attempt` instead, so you always see exactly one of the two while it is in development.

If the state is too large for one answer, `development` gives it in pages. Each page has everything except the lists `uncovered`, `tasks`, `earlier`, `blocks` and `findings`, so the first one and every further one name the `mark`. Of the lists it has a part, in this order, with the tasks that are done or dropped after the others. `total` has the full number of entries of each list. Pass `next` as it is, with its `release`, `offset` and `digest`, until an answer has no `next`, and put the lists together before you decide what is left. All pages show the same state: if it has changed, the next page is refused with a message that begins with 409, and you read `development` again from the beginning. A step or a run that somebody reports meanwhile changes nothing here. Without `total` and `next` the answer is whole.

`changes` lists every item that was added, changed or removed since the last implemented release, page by page, a changed one also as it was `before`. Nothing else has to be built. Only steps, rules, constraints, screens, objects (Data in the studio) and exchanges in it need a task. The other kinds, such as actors, terms and examples, explain them. `reworked` names what the owner has changed in the next editions, after a block or before the first report, and in which one last. It can name an item that `changes` does not have, if a correction took it back. Items marked as planned are named and must not be built. `next` continues with the same edition and comparison, whatever is approved meanwhile. If an item with its text `before` is too large for one answer, `before` is left out. [`GET /mcp?release=2`](mcp.md#load-a-whole-version) loads the whole release as a file.

A release can have nothing to build, such as after a change of a source or of an explanation. You know it by `development`: `uncovered` is empty before there is any task. Then the release needs no tasks. `changes` can still list actors, terms and examples, or another kind that only explains. Every executor still checks it and publishes the product with the number, the edition and the mark of this release at its version address. Until the product names it, the release is not implemented and the next one cannot be approved.

## Report

The tool `report` takes an `intent`, a new one for each report, and one report. Repeat the same `intent` only after a lost connection. BAAG then applies nothing again and answers with `repeated` and what the report led to at that time. It knows a report by a short digest as long as the project is there. Beyond the latest 2000 reports of a connection the answer only says that the report was there. Read `development` for the present state. Every report names the release, the edition and the `mark` from `development`.

BAAG refuses a report that is about anything but the release in development. It also refuses one without the mark or with any other one, even with the right `attempt`. Each of these refusals says to read the release again: call `development` before you go on. Always send the mark that you began the work with, not one that you have read just for the report. Only so a late report cannot stop a release that the owner has sent again since.

If `development` names no `mark`, send none, because a report with one is refused. Such a report may name the `attempt`, and is refused if that is an earlier one.

**Tasks.** Use your own numbers from 1. A later report about a number changes only the fields that it has. `development` names a `rev` with each task. It rises when somebody changes what the task says, or opens, finishes or drops it. If you send that `rev` with the task, BAAG refuses the whole report with 409 if the task has changed since, and nothing is written: read `development` again. So nobody says `done` about words that they have not seen. For a new number `rev` is 0. Without `rev` BAAG takes the report as it is. The states are `planned`, `working`, `checking`, `done`, and `dropped`. `done` needs the `version` of the code, such as its commit. A task that is opened again loses it, and a version that you send with a task that is not done is not kept: name it in the report that says `done`. `edition` of a task that is not done is the one for which it was reported last. `careful` marks a high-risk task, one that touches money, access or the deletion of data. If you repeat a report with so many tasks that the answer would be long, it has `taskCount` instead of `tasks`.

`uncovered` in the answer lists the items that no task covers. A task that was never done covers all its items as a plan until it is done or dropped. A dropped one covers nothing. A done one covers them only as they were when you named its `version` last: `edition` says for which edition that was. `unproven` lists the items for which no `version` was named since, and the task does not cover them. So these stay `uncovered` until the task is done and a report names the `version` again:

- an item that the owner has corrected since,
- an item that the done task got since, also one that was taken out and came back,
- all items of a done task that you have opened again or dropped, whatever its state is meanwhile, and those that it gets until then. Another task can cover them too.

An item that you take out of a task that was done also stays in `unproven` until then. If the owner took back an item that such a task had built, it stays `uncovered` after you drop the task or take the item out of it: let another task remove it from the product. A `version` that you name for the first task empties its `unproven`, so name it only when the item is gone from that code.

A report that names the `version` of a done task covers all its items again, also without `state`. One that only repeats `done` is refused as a whole if the task has such an item. If it has none, the report is accepted and changes neither the version nor its edition. A new title or note covers nothing.

```json
{
  "intent": "tasks-001",
  "report": {
    "op": "tasks",
    "release": 2,
    "edition": 1,
    "mark": "0b0e7f5c-2f0e-4d53-9f0c-6a4f5a3f1c27",
    "tasks": [
      {
        "number": 1,
        "title": "Move a delivery",
        "text": "The form is in web/form.tsx. Use the check of the server.",
        "items": ["S14", "R12"],
        "after": []
      }
    ]
  }
}
```

**How you work.** You decide what the owner sees of your work: a scheme with your runs, the runs alone, one line, or only the tasks. BAAG has no roles and no steps of its own. It expects nothing here, draws what you send in your words, and does not mark what you leave out.

`scheme` sends the scheme. Its `nodes` are steps, each with a `group` and one of the kinds `agent`, `program`, `person`, `condition` and `end`. A node can say `who` does it, explain itself in `text`, refer with `uses` to a group that shows it in detail, and be marked with `later` if it is not in use yet. A link has a `word` such as “yes” if you give it one, and `back` if the work returns by it. Name no positions: BAAG arranges every scheme by the same rules, in the order of its nodes. Send it again when it changes. The latest one is shown.

```json
{
  "intent": "scheme-001",
  "report": {
    "op": "scheme",
    "release": 2,
    "edition": 1,
    "mark": "0b0e7f5c-2f0e-4d53-9f0c-6a4f5a3f1c27",
    "groups": [{ "id": "task", "title": "One task" }],
    "nodes": [
      { "id": "build", "group": "task", "kind": "agent", "title": "Builds the task", "who": "Developer" },
      { "id": "check", "group": "task", "kind": "agent", "title": "Checks it", "who": "Tester" },
      { "id": "good", "group": "task", "kind": "condition", "title": "Is it accepted?" },
      { "id": "done", "group": "task", "kind": "end", "title": "The task is done" }
    ],
    "links": [
      { "id": "built", "from": "build", "to": "check" },
      { "id": "checked", "from": "check", "to": "good" },
      { "id": "yes", "from": "good", "to": "done", "word": "yes" },
      { "id": "no", "from": "good", "to": "build", "word": "no", "back": true }
    ]
  }
}
```

`runs` says what works now and what has ended. A run has a name of your own in `run` and the state `open`, `waiting`, `done` or `failed`. It can name its `node`, `who` works, the `task`, the `program`, the `tokens` and a `result` in a few words, without the output of programs. When it ends, `went` can list the links by which the work went on, and BAAG counts them. Several runs can be open at once. The next report about a run changes only the fields that it has, a new state without a `result` clears the earlier one, and a run that has ended stays as it is. BAAG sets the times itself. A run that names a node or a link that the scheme does not have is refused. Without a scheme leave both out.

```json
{
  "intent": "runs-001",
  "report": {
    "op": "runs",
    "release": 2,
    "edition": 1,
    "mark": "0b0e7f5c-2f0e-4d53-9f0c-6a4f5a3f1c27",
    "runs": [
      {
        "run": "check-7",
        "state": "done",
        "node": "check",
        "task": 1,
        "program": "gpt-6.3-astra",
        "tokens": 48200,
        "result": "Findings: 1",
        "went": ["checked", "no"]
      },
      { "run": "build-8", "state": "open", "node": "build", "task": 1 }
    ]
  }
}
```

`step` says in one line what you do now, with a `role`, a `program` and a `task` if you like, all in your own words. It holds until the next one, until a new run begins, or until the release is blocked, implemented or sent again.

If you have shown one of these, repeat it during long work: after six hours without news the studio says so. When the release is blocked, implemented or sent again, BAAG closes the runs that are still open.

**What a check has found.** In words and without the output of programs, because that can have code or keys in it. Without a `task` it is about the whole release. BAAG has no levels of its own. If you have some, say in `level` how serious it is, in your own words, and BAAG shows them as they are. If the work went on all the same, send `stops` with `false`: the owner then reads it in the report of the release. Without it the work was sent back. Findings stay readable after the task is done: the last 100 of a release, with the number of earlier ones.

In `development` a finding about a task also has `items`: those that the task had when the finding arrived. BAAG fills them in itself, so do not send them. They stay when the task changes later, and the list is empty if the task had none. So you know which items a task had, and can take its findings along if one of them moves to another task. `items` is missing in a finding about the whole release and in findings of earlier versions.

```json
{
  "intent": "finding-001",
  "report": {
    "op": "finding",
    "release": 2,
    "edition": 1,
    "mark": "0b0e7f5c-2f0e-4d53-9f0c-6a4f5a3f1c27",
    "task": 1,
    "level": "Medium risk",
    "text": "A delivery can be moved to a day in the past. How to see it: choose yesterday."
  }
}
```

**It cannot be built as described.** The reason is for the owner, so write it in plain words, and name the items. The release then waits for the owner. If only the tasks have to change, change them and go on.

```json
{
  "intent": "block-001",
  "report": {
    "op": "block",
    "release": 2,
    "edition": 1,
    "mark": "0b0e7f5c-2f0e-4d53-9f0c-6a4f5a3f1c27",
    "reason": "The payment service cannot return a part of a payment.",
    "items": ["R12"]
  }
}
```

### After a stop

You learn that the owner has stopped the release when you ask `development` the next time: `state` is `blocked`, and `blocked` has `stopped`. A report that comes later is refused and says to read the release again. End your work on it and publish nothing more. Then wait until `state` is `development` again, with a new `mark`. It can be a next edition, whose text you read again, or the same one, with which you go on. Tasks that are done stay done.

In `blocked` and in each entry of `blocks` `stopped` is there only if the owner has stopped the release. Do not conclude it from `author`, because your connection has the name of its person too. `reason` is always a text and is empty if the owner gave none. `said` is a list of what your last report of a step or of runs said in this sending. After a `step` it has only this step. After `runs` it has all runs of this report in their order, whatever their state is, and then your step if it still held: a step holds until the next one, until a new run begins, or until the release is blocked, implemented or sent again. What an earlier report said about another run is not there, and tasks, findings and the scheme do not change the list. Each entry has `title`, `who`, `program`, `task`, `note` and `time` as far as BAAG knew them when the report arrived. `note` has your own words: the `note` of the step or the `result` of the run. BAAG cuts off spaces and line breaks at both ends, and the limit of the text counts what remains. The page shows it in full, with the spaces and line breaks inside it. `said` is missing if you reported no step and no run, and in blocks of earlier versions. `note` is missing if you sent no such text, and in blocks of versions that did not keep it. In an entry of `earlier` `blocked` says whether a block has ended this sending, so do not conclude it from the times. It is missing in entries of earlier versions.

If the operator has set `BAAG_BLOCKED_OUTPUT`, a report, an edit or an import that contains this text is refused and not stored. BAAG recognizes no other secrets, so keep keys and passwords out of reports.

## Review a version before its approval

The owner can send a draft or a candidate to the executor before approving it, at any time and also while a release is built. [What the owner sees](spec-review.md). A review has nothing to do with the release in development: it changes no state, and nothing waits for it. An executor that has no use for this need not ask.

Ask `review_request` every few seconds. `request` is `null` if nothing waits. A project has at most one open request, always the last one.

```json
{
  "project": { "id": "project_id", "name": "Bicycle workshop", "language": "en" },
  "request": {
    "review": "2b6f0a53-1f6e-4f0c-8a39-0d9b2c7e5a11",
    "branch": "branch_id",
    "revision": 7,
    "name": "Repairs v7",
    "sent": 1798362000000,
    "note": "Look at the refunds first"
  },
  "file": "https://baag.example.com/mcp?review=2b6f0a53-1f6e-4f0c-8a39-0d9b2c7e5a11"
}
```

Load `file` with `GET` and the key of the connection. It is there only while the request is open:

| Field         | What it has                                                                                                                                               |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `graph`       | All items of the version                                                                                                                                  |
| `changed`     | What the version adds, changes and removes since the release that it is based on, which `base` names                                                      |
| `implemented` | The last implemented release with its `marks`, and with the `commit` if the product names it. Compare the version with this code. `null` if there is none |
| `unbuilt`     | What is approved and not implemented yet. The code cannot have it, so its absence is no mistake                                                           |
| `gaps`        | What **What is missing** shows already                                                                                                                    |

Then send `review_report`, with an `intent` as in `report`. First say that you begin:

```json
{
  "intent": "review-take-001",
  "report": { "op": "take", "review": "2b6f0a53-1f6e-4f0c-8a39-0d9b2c7e5a11" }
}
```

A review that was interrupted stays open, so begin it again. The end is a report, or `fail` with a `reason` for the owner:

```json
{
  "intent": "review-report-001",
  "report": {
    "op": "report",
    "review": "2b6f0a53-1f6e-4f0c-8a39-0d9b2c7e5a11",
    "model": "subq-savant-1.5",
    "summary": "One rule contradicts its screen.",
    "findings": [
      {
        "level": "serious",
        "kind": "contradiction",
        "title": "Two different times for a free cancellation",
        "items": ["R12", "S14"],
        "quotes": [
          { "from": "R12", "text": "free until two hours before the visit" },
          { "from": "S14", "text": "Free until 24 hours before" }
        ],
        "what": "The rule and the screen name different times.",
        "leadsTo": "A customer who cancels three hours before is told to pay, and is not charged.",
        "proposal": "Name one time in R12 and let S14 refer to it."
      }
    ],
    "unread": ["public/logo.svg"]
  }
}
```

`level` is `serious`, `medium` or `small`. `kind` is a word of your own. `from` is the ID of an item or a file of the code. If you did not find the words of a quote there, send `missing` with `true`, and the owner sees it. `unread` names the code that you have not read, and `more` counts findings that did not fit. The report has up to 200 findings in 512 KiB. The same report again changes nothing. BAAG refuses a report if the owner has withdrawn the request, or if there is another report already.

## What everybody sees

**Release progress** in the studio and the tool `development` show the same: the state, what the executor shows of its work, all tasks, what checks have found, items without a task, the whole difference to build, the reasons of a block, the notes of the owner and what the product names. In MCP `development` has the open runs, and with `show` the scheme or the runs, of which the earliest are left out and counted if they do not fit into one answer. Every kind of connection can read this.

## Limits

One key must not stop the studio for the others or quickly fill the project. Over a limit BAAG refuses and says why. A full project takes no new content from anybody, except the work on its release: a step and a block always, tasks, findings, a scheme and runs for another 8 MiB. The owner can still approve a release with its semantic check, return a candidate, archive a branch, stop a release, send it again, close a connection, and archive, delete or restore the project.

| What                                            | Limit                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Requests of one key to `/mcp`                   | 600 a minute, one request in each call. They wait for each other, so that people in the studio do not                                                                                                                                                                                                                    |
| Requests that wait at the same time             | 50 of one connection with 4 MiB of content, 100 of one person with 8 MiB, 400 of all people with 32 MiB. The next one gets 429 at once. A request has 30 seconds to arrive, or it gets 408                                                                                                                               |
| Whole versions from `GET /mcp`                  | 2 at once for one person and 8 for all people, each read within 2 minutes                                                                                                                                                                                                                                                |
| Other answers                                   | 8 MiB each, read within 2 minutes. `development` and `changes` give more in pages with `next`. If the answer about a change would be larger, it only says that the change is saved. While 16 MiB of one connection, 32 MiB of one person or 128 MiB of all people are unread, the next request gets 429 and does nothing |
| Compressed requests                             | None. `POST /mcp` answers 415                                                                                                                                                                                                                                                                                            |
| What one connection adds with `prepare`         | 32 MiB an hour. A refused request counts too, a repeated one does not                                                                                                                                                                                                                                                    |
| What one key writes with `report` and `prepare` | 60 a minute                                                                                                                                                                                                                                                                                                              |
| Tasks of one release                            | 500 with 4 MiB of text. The last 100 blocks and the last 100 findings are kept, and `older` counts those before                                                                                                                                                                                                          |
| Scheme of one release                           | 100 groups, 500 nodes and 1000 links in 512 KiB                                                                                                                                                                                                                                                                          |
| Runs of one release                             | 50 in one report, 100 open at once, a result of 600 characters. The last 1000 are kept, and `older` counts those before                                                                                                                                                                                                  |

The status is 429 for too many requests. Try again after a minute, or after the next answer if too many of yours wait. `prepare` names the hourly limit in its answer. The [k3s manifests](k3s.md) also limit one address to 20 requests a second.

## Coming from an earlier version

Nothing goes into development by an upgrade. Releases that were approved before show **Not sent**, and drafts stay as they are. If the product already names its release at the version address, without a mark because it has none, the release becomes implemented with the next reading. Otherwise the next approval makes a next edition of the latest release. Set the version address first: BAAG waits for its answer.

- `backlog`, `events`, `product`, `observe` and `GET /api/events` are gone, and so are questions from work. Use `development`, `changes` and `report`.
- Earlier tasks and statements about the product stay in the database and are not shown.

Before you upgrade, [back up](install.md#backup-and-restore). From 0.4 or earlier no earlier version can open the database afterwards. `./baag up` says so and stops before it changes anything, until you repeat it with `BAAG_END_EXECUTION=1`. From 0.5.0 the database keeps its form, so 0.5.0 would still open it, but it does not know the marks of releases. [Go back only with the copy](install.md#go-back-to-the-earlier-version).

From 0.4 or earlier: BAAG used to plan, build and check a release itself. `./baag up` also says what the new version will end.

- Unfinished builds end. Machines, their invitations and agents lose their access. A machine that still asks for work gets status 410.
- Practice copies opened in the studio close.
- Automatic work and automatic preparation of a plan are turned off, with the instructions for them. Plans that no build used are left. All of it stays in the database and is not shown. Copy instructions that you still need before you upgrade.
- Verified results stay readable and downloadable at the end of **Release progress**. MCP does not return them, because they say nothing about the product today.
- Nothing is turned into a new permission. Create connections for work yourself.
