# Work through MCP

An agent can read the specification, prepare a branch and send you a link. It cannot approve a release, manage connections or spend money. BAAG needs no built-in model for this.

## Connect a client

1. Open **Connections → MCP agent** and check the project name.
2. Choose the client and its access. **Read only** includes drafts. **Prepare changes** allows branches and candidates. A token is valid for 30 days.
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

| Tool | What it does |
| --- | --- |
| `versions` | Project, access, releases, open branches, returned candidates, questions. Start here |
| `read_spec` | Without arguments, an outline of areas and processes. `area` returns its full items page by page, `query` and `kind` a paged index, `item` one card with its incoming links. Pass `next` to continue in the same version |
| `review` | What is missing, with the fix for each gap. Also the exact checks, changes, impact and semantic questions of a branch revision or a candidate |
| `preview` | A prototype of selected branch revisions before a candidate is built |
| `prepare` | Changes a branch, asks a question, builds or rechecks a candidate. Needs the right to prepare |
| `delivery` | The plan, the runners and the version the project reports. Read only |
| `compare_local` | Compares two items with a local model, if the owner allowed it |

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
      { "id": "W6", "kind": "process", "title": "Prepare a change", "text": "An agent prepares a branch.", "links": [{ "type": "contains", "to": "S6" }] }
    ],
    "replace": ["W6"],
    "remove": [],
    "note": "Rewrite the process"
  }
}
```

The answer to `save` and `patch` lists the IDs in `items` as `created`, `changed` and `removed`.

A gap that is right as it is gets `accepted` with the author's reason. An agent never invents a business answer to close a gap.

## Before the owner decides

Call `versions` again. If `delivery.automatic` is on, tell the owner that approval also starts work and may cost money. Send the link from `review`. If a candidate came back, read its reason, change the branch, build again and check `sinceReturn`.

## If something fails

| What you see | What to check |
| --- | --- |
| No connection | The address must be reachable from the client's machine. `localhost` in another container is a different machine |
| 401, or a request to sign in with OAuth | The Bearer header, the variable, the token's end date and whether it was revoked |
| 403 | The host, the user and the role. After a change of role create a new token |
| No `prepare` | The token is read only |
| 409 | Read the message. Either the branch changed, so read the latest version and compare, or an ID already belongs to another item |
