# Show which version runs

[Connect the work](work.md) · [MCP](mcp.md)

BAAG ends at the project. Your project publishes it in its own way: a pipeline, a cluster, an app store. BAAG has no keys to that place and does not look into it. If you want the studio to show what really runs, let the project say so at one address.

## Publish a small file

The answer is a JSON object with `version`, `release`, `commit` or several of them. Other fields are ignored.

```json
{ "version": "1.4.2", "release": 7, "commit": "3f9c2ab13f9c2ab13f9c2ab13f9c2ab13f9c2ab1" }
```

- `release` is the number of the approved BAAG release this build contains. With it the studio can say whether the current release runs.
- `version` is any text up to 90 characters, such as a build number. It is shown and compared with nothing.
- `commit` is the full commit the build was made from. With it the studio can say [which finished work runs](#see-which-work-runs). A short commit is ignored.

Write the file where the build is deployed, not where it is built. A file that ships inside the product tells the truth after a rollback too.

```sh
printf '{"version":"%s","release":%s,"commit":"%s"}\n' \
  "$VERSION" "$BAAG_RELEASE" "$(git rev-parse HEAD)" > public/version.json
```

## Enter the address

As the project owner open **Release progress → Set the version address**. BAAG reads the address at once and then about once a minute.

| What was read                        | What the studio shows                                       |
| ------------------------------------ | ----------------------------------------------------------- |
| `release` equals the current release | The current release is running                              |
| Another `release`                    | That release is running, next to the current one            |
| Only `version`                       | The version                                                 |
| `commit`                             | The first characters of it, and which finished work it has  |
| Nothing for five minutes             | Running version unknown, with the last reading and its time |

This is a statement of your project, not a check by BAAG. It starts no work, blocks no release and confirms no item. MCP agents see it as `work.running` in the `versions` tool.

## See which work runs

The address says which commit runs. What is in that commit only the executor knows, so it [sends this once for each build](work.md#report), before the build is deployed. **Release progress** then marks the items whose work runs.

| What is known                                                           | What the studio shows                                      |
| ----------------------------------------------------------------------- | ---------------------------------------------------------- |
| The commits of all finished work on an item are in the running commit   | In the running version                                     |
| The work is done, but it is not certain that all of it is there         | Unknown if in the running version                          |
| No reading for five minutes, no `commit`, or nobody said what is inside | It is unknown which work is running, with the missing part |

The studio says that work runs only if nothing leaves a doubt. The last report about an item has to be about finished work on its current text. So the mark goes if the item was worked on for another text in between, if a later task about it was dropped, if a connection that reported the work was compromised, or after a restore. Report the work done once more to end the doubt.

BAAG does not see that work was undone, for example by `git revert`. Only the executor can say so: it [reports the task as working again](work.md#report).

Only full commits are compared, never version numbers, because two builds can share one. The same commit deployed again changes nothing. After a rollback the address names the earlier commit, and the studio follows it without any report. For the same reason BAAG takes no report such as “deployed”: after a rollback by hand it would be wrong, and nobody would notice. A failed deployment changes nothing here either, so look for it where you deploy.

## What the address must allow

- One `GET` over HTTP or HTTPS from the studio's machine, answered with status 200 within five seconds and at most 16 KB. Redirects are not followed.
- No sign-in. BAAG sends no key and refuses an address with a password in it. If the version must not be public, publish it on a private address that the studio can reach.
- Private network addresses work. Link-local and cloud metadata addresses are refused.
