# Work through MCP

An agent can read the specification, prepare a branch and send you a link. It cannot approve a release, manage connections or spend money. BAAG needs no built-in model for this.

## Connect a client

1. Open **Connections → MCP agent** and check the project name.
2. Choose the client and its access. **Read only** includes drafts. **Prepare changes** allows branches and candidates. **Do the work** is for [an executor](work.md): it reads releases and reports. A token is valid for 30 days.
3. Create the token and store it in the client's secret store. It is shown once. Never send it to the agent in a message.
4. Copy the configuration from the page. For several projects use different server and variable names.
5. Start the client with `BAAG_MCP_TOKEN` in its environment. In Bash this keeps the value out of the history.

```sh
read -rsp "BAAG MCP token: " BAAG_MCP_TOKEN && export BAAG_MCP_TOKEN
```

For [Codex](https://developers.openai.com/codex/mcp/) add this to `~/.codex/config.toml`.

```toml
[mcp_servers.baag]
url = "http://localhost:7410/mcp"
bearer_token_env_var = "BAAG_MCP_TOKEN"
```

[Claude Code](https://code.claude.com/docs/en/mcp#environment-variable-expansion-in-mcp-json) and [OpenCode](https://opencode.ai/docs/mcp-servers/) have ready fragments on the same page. Any other client needs Streamable HTTP and the header `Authorization: Bearer <token>`. In a [private network](self-hosted.md) use the HTTPS address of your installation.

## First messages

> Call versions in BAAG. Name the project, your access and the current release. If there is an initialDraft, pass it to read_spec. Show a short overview and change nothing.

> We describe a bicycle workshop. Ask me about the results that are unclear. Save the goal, the actors, the process with its steps, the rules, the screens and the examples in the first open branch. Then call review and show me what is missing.

## Tools

| Tool            | What it does                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `versions`      | Project, access, releases, open branches, returned candidates, questions. Start here                                                                                                                                                                                                                                                                                                                                             |
| `read_spec`     | Without arguments, an outline of areas and processes. `area` returns its full items page by page, `query` and `kind` a paged index with sources, `item` one card with its incoming links, `items` up to 60 cards at once with the IDs that are `missing`. `source` finds the items that name a file of the code. If no item has all words of `query`, `near` lists the closest ones. Pass `next` to continue in the same version |
| `review`        | What is missing, with the fix for each gap. Also the exact checks, changes, impact and semantic questions of a branch revision or a candidate, those to start with first. For a candidate also the areas that the owner has read                                                                                                                                                                                                 |
| `preview`       | A prototype of selected branch revisions before a candidate is built. To try one part of a large product, pass `scope` with an area or a process from `scopes`                                                                                                                                                                                                                                                                   |
| `try_change`    | What a `save` or `patch` would do, without saving. Needs the right to prepare                                                                                                                                                                                                                                                                                                                                                    |
| `prepare`       | Changes a branch, asks a question, builds or rechecks a candidate. Needs the right to prepare                                                                                                                                                                                                                                                                                                                                    |
| `development`   | How far a release is: its state, what the executor shows of its work, all tasks, why it is blocked, what the product names. Without `release` the latest one. A long answer comes in pages: `total` counts all entries of each list, and `next` goes on in the [same state](work.md#take-a-release)                                                                                                                              |
| `changes`       | What a release adds, changes and removes since the last implemented one, with the full items                                                                                                                                                                                                                                                                                                                                     |
| `report`        | Reports tasks, a scheme, runs, the current step, a finding or a block. Only with a [connection for work](work.md#report)                                                                                                                                                                                                                                                                                                         |
| `requirements`  | What blocks a release and what is advised for each kind of item, and which links it can have. Read it before the first save                                                                                                                                                                                                                                                                                                      |
| `compare_local` | Compares two items with a local model, if the owner allowed it                                                                                                                                                                                                                                                                                                                                                                   |

## Change one field

`patch` keeps everything else on the item. `clear` removes optional fields. Repeat the same `intent` after a lost connection. Use a new one for a new action.

```json
{
  "intent": "example-edit-001",
  "change": {
    "op": "patch",
    "branch": { "id": "branch_id", "rev": 1 },
    "item": "W6",
    "fields": { "title": "Prepare a change with an agent" },
    "note": "Say what the agent is for"
  }
}
```

## Add or replace whole items

`save` adds items. If an ID already belongs to another item, BAAG saves nothing and names that item. To replace it on purpose, read it first and list its ID in `replace`. An item sent without a difference needs no permission.

```json
{
  "intent": "example-save-001",
  "change": {
    "op": "save",
    "branch": { "id": "branch_id", "rev": 2 },
    "items": [
      {
        "id": "W6",
        "kind": "process",
        "title": "Prepare a change",
        "text": "An agent prepares a branch.",
        "links": [{ "type": "contains", "to": "S6" }]
      }
    ],
    "replace": ["W6"],
    "remove": [],
    "note": "Rewrite the process"
  }
}
```

The answer to `save` and `patch` lists the IDs in `items` as `created`, `changed` and `removed`. Its `remarks` hold what this change added to the list of missing things, also on items it did not touch, and the owner’s questions that it opened again. The first 50 are in `new.items`, with a `fix` if one exact step solves the remark. `new.more` lists the others by message with the IDs of their items. A repeated request gets the answer about the revision it made: `head` names it, and `latest` appears if the branch went on. `build` and `recheck` do the same with the state of the candidate.

To see the answer before saving, send the same `change` to `try_change`, without an `intent`. It refuses what `prepare` would refuse and stores nothing.

## Change one note

`setNotes` adds a note or replaces the one with the same title. `dropNotes` removes notes by title. The other notes stay and are not sent. Both work in `patch` and in `edits` of `save`.

```json
{
  "op": "patch",
  "branch": { "id": "branch_id", "rev": 3 },
  "item": "order",
  "setNotes": [{ "title": "Fields", "text": "Number, date, amount", "source": "src/order.ts" }],
  "dropNotes": ["Old fields"],
  "note": "Name the fields of the order"
}
```

## Load a whole version

`read_spec` gives an outline and pages, so an agent never has to read everything. A program that compares the whole specification with the code can load one version as a file. The outline of a release or a branch has its address in `file`. A candidate has none, so load the branch revisions it was built from. It needs the token of the connection, and read access is enough. One connection can load 20 files a minute.

```sh
curl -H "Authorization: Bearer $BAAG_MCP_TOKEN" "http://localhost:7410/mcp?release=3" -o spec.json
curl -H "Authorization: Bearer $BAAG_MCP_TOKEN" "http://localhost:7410/mcp?branch=branch_id&revision=4" -o draft.json
```

`graph` holds the items. The file is for reading. To move a project with its history, the owner exports it in the studio.

If your own sign-in protects the studio, the proxy also has to let `GET /mcp` through with its `Authorization` header. A rule for `POST /mcp` alone is enough for agents, but not for this file. [Which paths to exempt](self-hosted.md#put-your-own-sign-in-in-front).

## Many edits in one revision

`edits` holds any number of partial edits. Each one takes `item` and what `patch` takes. `link` and `unlink` change single links and leave the others alone. This adds a step together with the person who performs it.

```json
{
  "intent": "example-edits-001",
  "change": {
    "op": "save",
    "branch": { "id": "branch_id", "rev": 3 },
    "items": [
      {
        "id": "S70",
        "kind": "step",
        "title": "Call the customer",
        "text": "The customer knows the new time.",
        "links": []
      }
    ],
    "edits": [
      { "item": "dispatcher", "link": [{ "type": "acts", "to": "S70" }] },
      {
        "item": "W6",
        "link": [{ "type": "contains", "to": "S70" }],
        "fields": { "title": "Move a delivery" }
      }
    ],
    "note": "Call the customer after a move"
  }
}
```

## Edit while the owner reads

A candidate never changes, and your later edits do not make it out of date. The answer to an edit lists in `waiting` the candidates that do not contain all edits of your branch. After the release your branch stays open on the new base with these edits, so read its latest revision before the next one. If the owner must not approve without your edit, build a new candidate. It replaces the earlier one.

An open question about an item of the candidate does make it out of date, unless your branch has a later edit of this item that the candidate does not contain, or the item is planned.

If another branch of the same release changed the same field, your edit stays in the draft with a question to the owner about it.

An open question about a planned item does not hold a release. `review` marks it with `planned`. It is in every branch made from the release and blocks again once the item is no longer planned. A question about a removed item waits in the same way, marked with `removed`, and comes back with the item. An answer closes a question only for the item exactly as it is in the candidate. If branches change the item together, make all its edits in one of them and let the owner answer there, or release the branches one after another. `answers` lists the answers that were given.

## Gaps that are right

A gap that is right as it is gets `accepted` with the author's reason. An agent never invents a business answer to close a gap.

## Before the owner decides

Call `versions` again. Tell the owner what `work.approval` says: a connected executor may start by itself. Send the link from `review`. If a candidate came back, read its reason, change the branch, build again and check `sinceReturn`.

## If something fails

| What you see                            | What to check                                                                                                                                                                                             |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No connection                           | The address must be reachable from the client's machine. `localhost` in another container is a different machine                                                                                          |
| 401, or a request to sign in with OAuth | The Bearer header, the variable, the token's end date and whether it was revoked                                                                                                                          |
| 403                                     | The host, the user and the role. After a change of role create a new token                                                                                                                                |
| No `prepare`                            | The token is read only or for work                                                                                                                                                                        |
| 409                                     | Read the message. Either the branch changed, so read the latest version and compare, or an ID already belongs to another item. If it is a further page of `development`, read it again from the beginning |
