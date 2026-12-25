# Work through MCP

An agent can read the specification, prepare a branch and send you a link. It cannot approve a release, manage connections or spend money. BAAG needs no built-in model for this.

## Connect a client

1. Open **Connections → MCP agent** and check the project name.
2. Choose the client and its access. **Read only** includes drafts. **Prepare changes** allows branches and candidates. **Do the work** is for [an executor or a tester](work.md): it reads releases and reports. A token is valid for 30 days.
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

| Tool            | What it does                                                                                                                                                                                                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `versions`      | Project, access, releases, open branches, returned candidates, questions. Start here                                                                                                                                                                                      |
| `read_spec`     | Without arguments, an outline of areas and processes. `area` returns its full items page by page, `query` and `kind` a paged index with sources and the comparison with the product, `item` one card with its incoming links. Pass `next` to continue in the same version |
| `review`        | What is missing, with the fix for each gap. Also the exact checks, changes, impact and semantic questions of a branch revision or a candidate                                                                                                                             |
| `preview`       | A prototype of selected branch revisions before a candidate is built                                                                                                                                                                                                      |
| `try_change`    | What a `save` or `patch` would do, without saving. Needs the right to prepare                                                                                                                                                                                             |
| `prepare`       | Changes a branch, asks a question, builds or rechecks a candidate. Needs the right to prepare                                                                                                                                                                             |
| `backlog`       | What is still to be done in the current release, tasks that need a look and questions from work. `state` and `item` narrow it                                                                                                                                             |
| `events`        | What happened after an event number                                                                                                                                                                                                                                       |
| `report`        | Reports tasks, asks a question or says what the product does. Only with a [connection for work](work.md#report)                                                                                                                                                           |
| `requirements`  | What blocks a release and what is advised for each kind of item, and which links it can have. Read it before the first save                                                                                                                                               |
| `product`       | Where the product works differently, what was never compared, and what to compare again after its code changed                                                                                                                                                            |
| `compare_local` | Compares two items with a local model, if the owner allowed it                                                                                                                                                                                                            |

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

The answer to `save` and `patch` lists the IDs in `items` as `created`, `changed` and `removed`. Its `remarks` hold what this change added to the list of missing things, also on items it did not touch, and the owner’s questions that it opened again. The first 50 are in `new.items` with their fix. `new.more` lists the others by message with the IDs of their items. A repeated request gets the answer about the revision it made: `head` names it, and `latest` appears if the branch went on.

To see the answer before saving, send the same `change` to `try_change`, without an `intent`. It refuses what `prepare` would refuse and stores nothing.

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

An open question about an item of the candidate does make it out of date, unless your branch has a later edit of this item that the candidate does not contain.

If another branch of the same release changed the same field, your edit stays in the draft with a question to the owner about it.

## Compare with the product

BAAG does not read your code. An agent that does can record what it found. It needs no branch and changes no candidate.

```json
{
  "intent": "example-observe-001",
  "change": {
    "op": "observe",
    "at": { "release": 4 },
    "version": "3f9c2ab",
    "items": [
      { "item": "R12", "result": "matches", "places": ["src/orders/limits.ts"] },
      {
        "item": "S14",
        "result": "differs",
        "note": "The form offers only checked addresses. The server accepts any.",
        "places": ["src/api/", "web/form.tsx:40"]
      }
    ]
  }
}
```

`version` is any text, best the full commit. A place is a file, with or without a line, or a folder. `unknown` withdraws an earlier result. `read_spec` shows the result with each item.

After the code changed, call `product` to see the `versions` that were compared. Take the files changed since one of them, for example with `git diff --name-only 3f9c2ab`, and pass both as `since` and `files`. You get the items to compare again. Items without a place and items whose description changed are always among them. `otherVersions` counts the items that were compared with another version: ask for each of `versions` with its own files. If the answer has `next`, pass it with the same `files` for the following page. You can record results between two pages.

A difference stays visible to the owner until a new result replaces it. It does not block a release. The owner decides whether the description or the product is right.

## Gaps that are right

A gap that is right as it is gets `accepted` with the author's reason. An agent never invents a business answer to close a gap.

## Before the owner decides

Call `versions` again. Tell the owner what `work.approval` says: a connected executor may start by itself. Send the link from `review`. If a candidate came back, read its reason, change the branch, build again and check `sinceReturn`.

## If something fails

| What you see                            | What to check                                                                                                                 |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| No connection                           | The address must be reachable from the client's machine. `localhost` in another container is a different machine              |
| 401, or a request to sign in with OAuth | The Bearer header, the variable, the token's end date and whether it was revoked                                              |
| 403                                     | The host, the user and the role. After a change of role create a new token                                                    |
| No `prepare`                            | The token is read only or for work                                                                                            |
| 409                                     | Read the message. Either the branch changed, so read the latest version and compare, or an ID already belongs to another item |
