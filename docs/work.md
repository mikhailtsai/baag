# Connect the work

[MCP](mcp.md) · [Running version](running-version.md) · [Modules](modules.md)

BAAG knows what the owner approved. Someone else does the work: a coding agent, a team of agents, a person with a script. We call it the executor. It splits a release into tasks, does them in its own way and tells BAAG how far it is. BAAG shows what is still to be done and never gives orders.

If you use [Pi Roam](https://github.com/earendil-works/pi), a [ready link](../integrations/pi-roam/README.md) gives you a team lead, a developer and a tester on your own computer. The rest of this page is for any other executor.

## Three kinds of connection

| Access              | For whom                | What it can do                                                                                                   |
| ------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------- |
| **Read only**       | A reader or an analyst  | Read everything, including drafts                                                                                |
| **Prepare changes** | An author's agent       | Also prepare branches and candidates and compare the product                                                     |
| **Do the work**     | An executor or a tester | Read releases, report tasks, ask about the specification and say what the product does. No drafts and no changes |

Create one under **Connections → MCP agent** with **Do the work** and a name such as `Builder`. The name is the identity. A new token with the same name continues the same connection, so tasks stay in the same hands when a token ends.

Give the tester a connection of its own. A check by a connection that ever reported work on the item is shown as **checked only by its author**, also after the task was dropped.

## What is still to be done

Every step, rule, constraint, screen, data item and exchange of the current release that is not marked as planned is one thing to do. **Release progress** in the studio and the MCP tool `backlog` show the same states.

| State       | Meaning                                                    |
| ----------- | ---------------------------------------------------------- |
| `free`      | No task covers it                                          |
| `open`      | A task covers it and is not done                           |
| `done`      | The executor reports it done. Nobody has looked            |
| `own`       | Only a connection that reported a task about it checked it |
| `confirmed` | Another connection found it in the product                 |
| `differs`   | The product works in another way                           |
| `remove`    | It left the release and is still in the product            |

A check confirms only what was reported done last for the item: the same release, the same text and the same version of the product. A check of anything else, for example one that arrives late, leaves the item as it is. If a new release came before the check, report the task `done` once more for this release. If nobody ever reported a task about the item, a check of its current text is enough.

A difference stays until the connection that stated it takes it back, or a connection that never worked on the item finds a match in a version that was reported done after it. If two testers disagree about one version, the difference holds, whichever of them reports first. So after a mistake let the same tester check again, or report a new version done and have it checked. The word of an author never ends a difference that somebody else found. After a difference in the last version only a new check confirms.

BAAG remembers for good which connection ever reported a task about which item, also a planned or dropped one. Such a connection cannot confirm the item. So let the tester only check, and give it a connection that never reports tasks.

A new release starts nothing from zero. What did not change keeps its state. A task about changed text asks for another look.

## Wait for events

Ask for what happened after the last number you have seen. Asking costs nothing and needs no model. BAAG calls nobody, so this works from a laptop behind a firewall and after any break.

```sh
curl -fsS -H "Authorization: Bearer $BAAG_WORK_TOKEN" "http://localhost:7410/api/events?after=0"
```

```json
{
  "release": 7,
  "events": [
    {
      "num": 1798185600000,
      "time": 1798185600000,
      "author": "owner",
      "kind": "release",
      "release": 7,
      "changed": 12
    }
  ],
  "last": 1798185600000,
  "more": false
}
```

| Event              | Who usually reacts                                             |
| ------------------ | -------------------------------------------------------------- |
| `release`          | The executor: a release was approved                           |
| `answer`, `closed` | The executor: a question got an answer, or a release closed it |
| `done`             | The tester: a task is ready for a check                        |
| `differs`          | The executor: something works in another way                   |

Store `last` after you have handled the events. The numbers only grow, also after the studio was recovered from an older copy, and they have gaps. If `more` is true, ask again at once. An event is news, not permission to work. The MCP tool `events` answers the same.

Ask no more often than every few seconds. See [the limits](#limits).

## Report

The MCP tool `report` takes an `intent`, a new one for each report, and one of four reports. Repeat the same `intent` only after a lost connection. Every report except the last one is about the current release. If a new one came in between, BAAG refuses it, so read the backlog again.

**Tasks.** Use your own numbers. A later report about a number replaces its state. The states are `planned`, `working`, `waiting` with a `reason`, `done` with the `version` that contains the work, and `dropped`. Name the full commit, not a branch: the tester has to find exactly this version.

```json
{
  "intent": "tasks-001",
  "report": {
    "op": "tasks",
    "release": 7,
    "tasks": [
      {
        "number": "42",
        "title": "Move a delivery",
        "items": ["S14", "R12"],
        "state": "done",
        "version": "3f9c2ab"
      }
    ]
  }
}
```

**A question.** If the specification is unclear or contradicts itself, ask instead of guessing. The question opens a branch for the owner. Only the owner answers, and the answer comes as an event.

```json
{
  "intent": "ask-001",
  "report": {
    "op": "ask",
    "release": 7,
    "item": "R12",
    "question": "Does the limit count cancelled orders?"
  }
}
```

**What the product does.** The tester says for each item `matches`, `differs` with a `note`, or `gone` for something that was removed. `unknown` withdraws an earlier statement.

```json
{
  "intent": "check-001",
  "report": {
    "op": "observe",
    "at": { "release": 7 },
    "version": "3f9c2ab",
    "items": [{ "item": "S14", "result": "differs", "note": "The server accepts any address." }]
  }
}
```

**What a build contains.** Name the full commit of the build, and in `contains` the full commits of the done tasks that are in it. Leave out work that was undone later. Send it before you deploy the build. BAAG does not need to know when that happens: the project [names the running commit itself](running-version.md#see-which-work-runs).

```json
{
  "intent": "contents-001",
  "report": {
    "op": "contents",
    "commit": "c04d5e6fc04d5e6fc04d5e6fc04d5e6fc04d5e6f",
    "contains": ["3f9c2ab13f9c2ab13f9c2ab13f9c2ab13f9c2ab1"]
  }
}
```

With Git, take each `version` that you reported done and keep it if `git merge-base --is-ancestor <version> <commit>` succeeds. **This command also succeeds for a commit that was reverted later.** BAAG cannot see that either. So when you revert the work of a task, report the task as `working` again. The studio then stops saying that this work runs, at once and in every build, until you report it done with a new commit. Report tasks done with the full commit on the main branch, not with one that a squash merge replaces. Sending the same contents again changes nothing. BAAG keeps the last 50 builds of a connection, each with up to 2,000 commits.

If the operator has set `BAAG_BLOCKED_OUTPUT`, a report that contains this text is refused and not stored. BAAG recognizes no other secrets, so keep keys and passwords out of reports.

## Limits

One key must not stop the studio for the others or quickly fill the project. Over a limit BAAG refuses and says why. A full project takes no new content from anybody, but the owner can still approve a release with its semantic check, return a candidate, archive a branch, close a connection, archive or delete the project and restore a copy.

| What                                            | Limit                                                                                                                                                                                                                                                        |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Requests of one key to `/mcp` and `/api/events` | 600 a minute, one request in each call. They wait for each other, so that people in the studio do not                                                                                                                                                        |
| Requests that wait at the same time             | 50 of one connection with 4 MiB of content, 100 of one person with 8 MiB, 400 of all people with 32 MiB. The next one gets 429 at once. A request has 30 seconds to arrive, or it gets 408                                                                   |
| Whole versions from `GET /mcp`                  | 2 at once for one person and 8 for all people, each read within 2 minutes                                                                                                                                                                                    |
| Other answers                                   | 8 MiB each, read within 2 minutes. If the answer about a change would be larger, it only says that the change is saved. While 16 MiB of one connection, 32 MiB of one person or 128 MiB of all people are unread, the next request gets 429 and does nothing |
| Compressed requests                             | None. `/mcp` answers 415, and a body of `GET /api/events` is not read                                                                                                                                                                                        |
| What one connection adds with `prepare`         | 32 MiB an hour. A refused request counts too, a repeated one does not                                                                                                                                                                                        |
| What one key writes with `report` and `prepare` | 60 a minute, up to 200 tasks and 5,000 items in a report                                                                                                                                                                                                     |
| What one connection leaves in a project         | 100,000 mentions of items and 16 MiB of reports and statements. Before that, earlier states of its tasks leave, except versions reported done                                                                                                                |
| Questions of one connection without an answer   | 100                                                                                                                                                                                                                                                          |
| News about finished work and differences        | 50,000 mentions of items, then the oldest leaves                                                                                                                                                                                                             |

A long list in an answer of `backlog` is cut to `total` and `latest`. Ask for one `item` to see more about it. The status is 429 for too many requests. Try again after a minute, or after the next answer if too many of yours wait. `prepare` names the hourly limit in its answer. The [k3s manifests](k3s.md) also limit one address to 20 requests a second.

## What the owner sees

**Release progress** shows how many items are confirmed, what differs, what waits for an answer and which tasks have had no news for a day. It names the connection behind each statement. If a connection was compromised, the owner marks it so under **Connections**, or at any of its statements here if its key is gone already. Its statements stay visible and no longer count.

After a [recovery from a copy](operations.md#back-up-and-recover) no connection confirms anything until the owner allows it again on this page. The copy may not know that its key was stolen, or what it worked on. After a full restore [close every connection first](operations.md#back-up-and-recover).

If the project names its running commit, the page also marks [the work that runs](running-version.md#see-which-work-runs).

Reported done, confirmed and [running](running-version.md) are three different facts, and BAAG never turns one into another.

## Coming from 0.4 or earlier

BAAG used to plan, build and check a release itself. That part is gone. Before you upgrade, [back up](install.md#backup-and-restore). `./baag up` says what the new version will end and stops there until you repeat it with `BAAG_END_EXECUTION=1`.

- Unfinished builds end. Machines, their invitations and agents lose their access. A machine that still asks for work gets status 410.
- Practice copies opened in the studio close.
- Automatic work and automatic preparation of a plan are turned off, with the instructions for them. Plans that no build used are left. All of it stays in the database and is not shown. Copy instructions that you still need before you upgrade.
- Verified results stay readable and downloadable at the end of **Release progress**. MCP does not return them, because they say nothing about the product today.
- A comparison with the product from before connections had names stays visible, but it confirms nothing. Let a tester repeat it.
- Nothing is turned into a new permission. Create connections for work yourself.
