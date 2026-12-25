# Show which version runs

[Connect the work](work.md) · [MCP](mcp.md)

BAAG ends at the project. Your project publishes it in its own way: a pipeline, a cluster, an app store. BAAG has no keys to that place and does not look into it. If you want the studio to show what really runs, let the project say so at one address.

## Publish a small file

The answer is a JSON object with `version`, `release` or both. Other fields are ignored.

```json
{ "version": "1.4.2", "release": 7 }
```

- `release` is the number of the approved BAAG release this build contains. With it the studio can say whether the current release runs.
- `version` is any text up to 90 characters, such as a build number or a commit. It is shown and compared with nothing.

Write the file where the build is deployed, not where it is built. A file that ships inside the product tells the truth after a rollback too.

```sh
printf '{"version":"%s","release":%s}\n' "$GIT_COMMIT" "$BAAG_RELEASE" > public/version.json
```

## Enter the address

As the project owner open **Release progress → Set the version address**. BAAG reads the address at once and then about once a minute.

| What was read                        | What the studio shows                                       |
| ------------------------------------ | ----------------------------------------------------------- |
| `release` equals the current release | The current release is running                              |
| Another `release`                    | That release is running, next to the current one            |
| Only `version`                       | The version                                                 |
| Nothing for five minutes             | Running version unknown, with the last reading and its time |

This is a statement of your project, not a check by BAAG. It starts no work, blocks no release and confirms no item. MCP agents see it as `work.running` in the `versions` tool.

## What the address must allow

- One `GET` over HTTP or HTTPS from the studio's machine, answered with status 200 within five seconds and at most 16 KB. Redirects are not followed.
- No sign-in. BAAG sends no key and refuses an address with a password in it. If the version must not be public, publish it on a private address that the studio can reach.
- Private network addresses work. Link-local and cloud metadata addresses are refused.
