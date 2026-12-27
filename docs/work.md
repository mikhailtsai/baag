# Connect the work

[MCP](mcp.md) · [Running version](running-version.md) · [Modules](modules.md)

BAAG keeps what the owner has approved and shows how far its development is. Someone else builds it: a team of agents, a coding agent, a person with a script. We call it the executor. A [ready container](../integrations/pi-roam/README.md) has a team lead, a tech lead, a developer and a tester. This page describes what every executor can rely on.

## One release after another

An approved release goes into development at once. The next one can be approved only when this one is implemented. Until then it stays a draft that anybody can go on editing.

| State              | Meaning                                                                                 | What comes next                                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **In development** | An executor builds it, or waits to take it                                              | It becomes implemented or blocked                                                                                  |
| **Blocked**        | It cannot be built as described. The executor says why                                  | The owner corrects it in itself, or sends it again as it is. Sending is refused while the product already names it |
| **Implemented**    | The running product names exactly this release                                          | The next release can be approved                                                                                   |
| **Not sent**       | It was approved before BAAG gave releases to executors, was recovered or came by import | The owner sends it, or approves a next edition. Nothing starts by itself                                           |

A blocked release is never skipped. Correct its description in a draft and approve it: this is the next **edition** of the same release, `R2.2` after `R2`. The executor goes on in the same place, with its tasks and with everything that was accepted before. Its difference is still counted from the last implemented release, so nothing of the blocked edition gets lost.

**Implemented has one meaning.** BAAG reads the [version address](running-version.md) of the product and compares the numbers of the release and of its edition. No report of an agent and no person can set this state. So without a version address the next release cannot be approved, and BAAG says so where the address is set.

Before a release goes into development, BAAG has to know what the product runs now. Otherwise the product could already name the number that the release gets, for example after a restore. So an approval, or sending a release again, needs an answer from the version address that is less than five minutes old. Release 1 of a new project is the exception, because its product may not exist yet. It can be approved, also as a next edition, without an address or while nothing has ever answered there. To send it again as it is, the address has to be set, and it may be silent only as long as nothing has ever answered there.

## Connect an executor

Create a connection under **Connections → MCP agent** with **Do the work** and a name such as `Team`.

| Access              | For whom               | What it can do                                                                                                |
| ------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------- |
| **Read only**       | A reader or an analyst | Read everything, including drafts and the state of the work                                                   |
| **Prepare changes** | An author's agent      | Also prepare branches and candidates                                                                          |
| **Do the work**     | An executor            | Read releases and report tasks, a scheme, runs, findings and a block. No drafts and no changes of any version |

A connection for work cannot change the specification: BAAG does not offer it the tools, and refuses such a request. Which agents, models and repositories an executor uses is its own business.

## Take a release

Ask the MCP tool `development` every few seconds. Asking needs no model, and BAAG calls nobody, so this works from behind a firewall and after any break. While `state` is `development`, there is work for exactly this `release` and `edition`. `sent` says when the owner sent it, with a note if there is one. Once the owner sends it again, `sent.time` and `attempt` are new. The same edition can come a second time after a block, so name the `attempt` in every report.

`changes` lists all that has to be built: every item that was added, changed or removed since the last implemented release, page by page, a changed one also as it was `before`. `reworked` names what the owner has corrected in the next editions, and in which one last. It can name an item that `changes` does not have, if a correction took it back. Items marked as planned are named and must not be built. `next` continues with the same edition and comparison, whatever is approved meanwhile. If an item with its text `before` is too large for one answer, `before` is left out. [`GET /mcp?release=2`](mcp.md#load-a-whole-version) loads the whole release as a file.

## Report

The tool `report` takes an `intent`, a new one for each report, and one report. Repeat the same `intent` only after a lost connection. BAAG then applies nothing again and answers with `repeated` and what the report led to at that time. It knows an `intent` as long as the project is there. Beyond the latest 2000 reports of a connection the answer only says that the report was there, and for tasks what is `uncovered` now. Every report names the release and the edition, and best also the `attempt` from `development`. BAAG refuses one that is about anything but the release in development. With an `attempt` it also refuses one that was written before the owner sent the same edition again.

**Tasks.** Use your own numbers from 1. A later report about a number changes only the fields that it has. The states are `planned`, `working`, `checking`, `done`, and `dropped`. `done` needs the `version` of the code, such as its commit. A task that is opened again loses it. `careful` marks a high-risk task, one that touches money, access or the deletion of data. `uncovered` in the answer lists the items that no task names yet, also those that the owner corrected after their task was done for an earlier edition. If you repeat a report with so many tasks that the answer would be long, it has `taskCount` instead of `tasks`.

```json
{
  "intent": "tasks-001",
  "report": {
    "op": "tasks",
    "release": 2,
    "edition": 1,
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

`step` says in one line what you do now, with a `role`, a `program` and a `task` if you like, all in your own words. It holds until the next one or until a new run begins.

If you have shown one of these, repeat it during long work: after six hours without news the studio says so. When the release is blocked, implemented or sent again, BAAG closes the runs that are still open.

**What a check has found.** In words and without the output of programs, because that can have code or keys in it. Without a `task` it is about the whole release. BAAG has no levels of its own. If you have some, say in `level` how serious it is, in your own words, and BAAG shows them as they are. If the work went on all the same, send `stops` with `false`: the owner then reads it in the report of the release. Without it the work was sent back. All findings stay readable after the task is done.

```json
{
  "intent": "finding-001",
  "report": {
    "op": "finding",
    "release": 2,
    "edition": 1,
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
    "reason": "The payment service cannot return a part of a payment.",
    "items": ["R12"]
  }
}
```

If the operator has set `BAAG_BLOCKED_OUTPUT`, a report, an edit or an import that contains this text is refused and not stored. BAAG recognizes no other secrets, so keep keys and passwords out of reports.

## What everybody sees

**Release progress** in the studio and the tool `development` show the same: the state, what the executor shows of its work, all tasks, what checks have found, items without a task, the whole difference to build, the reasons of a block, the notes of the owner and what the product names. In MCP `development` has the open runs, and with `show` the scheme or all runs. Every kind of connection can read this.

## Limits

One key must not stop the studio for the others or quickly fill the project. Over a limit BAAG refuses and says why. A full project takes no new content from anybody, except the work on its release: a step and a block always, tasks, findings, a scheme and runs for another 8 MiB. The owner can still approve a release with its semantic check, return a candidate, archive a branch, close a connection, archive or delete the project and restore a copy.

| What                                            | Limit                                                                                                                                                                                                                                                        |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Requests of one key to `/mcp`                   | 600 a minute, one request in each call. They wait for each other, so that people in the studio do not                                                                                                                                                        |
| Requests that wait at the same time             | 50 of one connection with 4 MiB of content, 100 of one person with 8 MiB, 400 of all people with 32 MiB. The next one gets 429 at once. A request has 30 seconds to arrive, or it gets 408                                                                   |
| Whole versions from `GET /mcp`                  | 2 at once for one person and 8 for all people, each read within 2 minutes                                                                                                                                                                                    |
| Other answers                                   | 8 MiB each, read within 2 minutes. If the answer about a change would be larger, it only says that the change is saved. While 16 MiB of one connection, 32 MiB of one person or 128 MiB of all people are unread, the next request gets 429 and does nothing |
| Compressed requests                             | None. `POST /mcp` answers 415                                                                                                                                                                                                                                |
| What one connection adds with `prepare`         | 32 MiB an hour. A refused request counts too, a repeated one does not                                                                                                                                                                                        |
| What one key writes with `report` and `prepare` | 60 a minute                                                                                                                                                                                                                                                  |
| Tasks of one release                            | 500 with 4 MiB of text. The last 100 blocks and the last 100 findings are kept, and `older` counts those before                                                                                                                                              |
| Scheme of one release                           | 100 groups, 500 nodes and 1000 links in 512 KiB                                                                                                                                                                                                              |
| Runs of one release                             | 50 in one report, 100 open at once, a result of 600 characters. The last 1000 are kept, and `older` counts those before                                                                                                                                      |

The status is 429 for too many requests. Try again after a minute, or after the next answer if too many of yours wait. `prepare` names the hourly limit in its answer. The [k3s manifests](k3s.md) also limit one address to 20 requests a second.

## Coming from an earlier version

Nothing goes into development by an upgrade. Releases that were approved before show **Not sent**, and drafts stay as they are. If the product already names its release at the version address, the release becomes implemented with the next reading. Otherwise the next approval makes a next edition of the latest release. Set the version address first: BAAG waits for its answer.

- `backlog`, `events`, `product`, `observe` and `GET /api/events` are gone, and so are questions from work. Use `development`, `changes` and `report`.
- Earlier tasks and statements about the product stay in the database and are not shown.

Before you upgrade, [back up](install.md#backup-and-restore), because no earlier version can open the database afterwards. `./baag up` says so and stops before it changes anything, until you repeat it with `BAAG_END_EXECUTION=1`.

From 0.4 or earlier: BAAG used to plan, build and check a release itself. `./baag up` also says what the new version will end.

- Unfinished builds end. Machines, their invitations and agents lose their access. A machine that still asks for work gets status 410.
- Practice copies opened in the studio close.
- Automatic work and automatic preparation of a plan are turned off, with the instructions for them. Plans that no build used are left. All of it stays in the database and is not shown. Copy instructions that you still need before you upgrade.
- Verified results stay readable and downloadable at the end of **Release progress**. MCP does not return them, because they say nothing about the product today.
- Nothing is turned into a new permission. Create connections for work yourself.
