# Say which release runs

[Connect the work](work.md) · [MCP](mcp.md)

Your project publishes itself in its own way: a pipeline, a cluster, an app store. BAAG has no keys to that place and does not look into it. The product says at one address which release it is. This is the only way in which a release becomes **implemented**, and only then the next one can be approved.

## Publish a small file

The answer is a JSON object with `release`. From the second edition of a release on it also needs `edition`. `version` and `commit` are for people. Other fields are ignored.

```json
{ "release": 2, "edition": 2, "version": "1.4.2", "commit": "3f9c2ab13f9c2ab13f9c2ab13f9c2ab13f9c2ab1" }
```

- `release` is the number of the approved release that this build contains, `2` for R2.
- `edition` is the second number of a name such as R2.2. Without it BAAG reads the first edition.
- `version` is any text up to 90 characters, such as a build number. It is shown and compared with nothing.
- `commit` is the full commit the build was made from. The studio shows its first 12 characters. A short commit is ignored.

Let the file ship inside the product, and change its number only in the commit that finishes the release. Then it also tells the truth after a rollback. The [container for Pi Roam](../integrations/pi-roam/README.md) writes the number itself, not one of its agents.

A studio does the same for BAAG itself: its `/version.json` names the release of [BAAG's own specification](../spec/approved/README.md) that it contains.

## Enter the address

As the project owner open **Release progress → Set the version address**. BAAG reads the address at once and then about once a minute.

| What was read                                 | What happens                                                                                                                                                                                                         |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The release in development, with its edition  | It becomes implemented                                                                                                                                                                                               |
| An earlier edition or another release         | It is shown as running. The state of the current release does not change                                                                                                                                             |
| A release that this project does not know yet | It is shown, and no release can be approved, because it would count as built                                                                                                                                         |
| Only `version` or `commit`                    | It is shown                                                                                                                                                                                                          |
| Nothing for five minutes                      | Running version unknown, with the last reading and its time. No release goes into development until the product answers again. Only release 1 of a new project can, as long as the address has never answered. If it has answered without a release, remove or change the address first |

A blocked release stays blocked, whatever the product names. An implemented release stays implemented, also when an older version runs again after a rollback: the studio then shows both.

## What this says and what not

The number is a statement of your product. BAAG compares it exactly and checks nothing else, so it does not say whether every item works. That is the work of the [executor](work.md) before it writes the number.

## What the address must allow

- One `GET` over HTTP or HTTPS from the studio's machine, answered with status 200 within five seconds and at most 16 KB. Redirects are not followed.
- No sign-in. BAAG sends no key and refuses an address with a password in it. If the version must not be public, publish it on a private address that the studio can reach.
- Private network addresses work. Link-local and cloud metadata addresses are refused.
