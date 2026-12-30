# Say which release runs

[Connect the work](work.md) · [MCP](mcp.md)

Your project publishes itself in its own way: a pipeline, a cluster, an app store. BAAG has no keys to that place and does not look into it. The product says at one address which release it is. This is the only way in which a release becomes **implemented**, and only then the next one can be approved.

## Publish a small file

The answer is a JSON object with `release`. From the second edition of a release on it also needs `edition`. If the release has a `mark`, it needs that too. `version` and `commit` are for people. Other fields are ignored.

```json
{
  "release": 2,
  "edition": 2,
  "mark": "0b0e7f5c-2f0e-4d53-9f0c-6a4f5a3f1c27",
  "version": "1.4.2",
  "commit": "3f9c2ab13f9c2ab13f9c2ab13f9c2ab13f9c2ab1"
}
```

- `release` is the number of the approved release that this build contains, `2` for R2.
- `edition` is the second number of a name such as R2.2. Without it BAAG reads the first edition.
- `mark` is the one that [`development`](work.md#take-a-release) names for the release while it is built. Each time the release is approved or sent again it gets a new one, and every mark of this edition counts. A release that was last sent before marks existed, or that was never sent and has none, is named without a `mark`. A `mark` that is empty, longer than 80 characters or has anything but Latin letters, digits and hyphens makes the whole answer unreadable, like a wrong `release`.
- `version` is any text up to 90 characters, such as a build number. It is shown and compared with nothing.
- `commit` is the full commit the build was made from. The studio shows its first 12 characters. A short commit is ignored.

While a release is in development, everybody in the project can copy its `release`, `edition` and `mark` as JSON in the studio, under **Release progress → Running version**.

Let the file ship inside the product, and change its number and its mark only in the commit that finishes the release. Then it also tells the truth after a rollback. The [container for Pi Roam](../integrations/pi-roam/README.md) writes them itself, not one of its agents.

A studio does the same for BAAG itself: its `/version.json` names the release of [BAAG's own specification](../spec/approved/README.md) that it contains. Next to it, `/baag-project.json` is the [project to import](../spec/approved/README.md#continue-the-baag-project) with every approved release up to this one. The archive 0.5.0 has neither of them.

## Enter the address

As the project owner open **Release progress → Set the version address**. BAAG reads the address at once and then about once a minute.

| What was read                                                                          | What happens                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The release in development, with its edition and mark                                  | It becomes implemented                                                                                                                                                                                                                                                                                                                                               |
| Its number and edition without its mark                                                | It is not implemented. The page says that the mark is missing, so it is not proven that this is the current release                                                                                                                                                                                                                                                  |
| Its number and edition with an unknown mark, or with one although the release has none | It is not implemented. The page says that the product names a release with this number that this studio does not know                                                                                                                                                                                                                                                |
| An earlier edition or another release                                                  | It is shown as running. The state of the current release does not change                                                                                                                                                                                                                                                                                             |
| A release that this project does not know yet                                          | It is shown, and no release can be approved or sent, because the same number would be given twice, whatever the mark                                                                                                                                                                                                                                                 |
| Only `version` or `commit`                                                             | It is shown                                                                                                                                                                                                                                                                                                                                                          |
| Nothing for five minutes                                                               | Running version unknown, with the last reading and its time. No release goes into development until the product answers again. Only release 1 of a new project can, as long as the address has never answered and no address of the project, also an earlier one, has ever named a release. If it has answered without a release, remove or change the address first |

**If the release is not proven to be the current one**, the reading itself is good. What to do depends on the mark:

- The mark is missing: the manifest has to name it. [`development`](work.md#take-a-release) says which one it is.
- The mark is unknown: the product was built for another studio, or before a restore. Build the release that is in development here, and name its mark.
- There is a mark although the release has none: the product was built for another studio or before a restore too. A release from before marks existed is implemented by its number and edition alone, as long as the manifest names no mark.

Over MCP `development` has the same in `running`, and `versions` in `work.running`: `current` is `true` only if the latest release is proven, and otherwise `false`. If only the proof is absent, `unproven` says why: `missing`, `unknown` or `unexpected`, which is a mark for a release that has none. An old reading, or one without `release`, is compared with nothing and has neither field.

A blocked release stays blocked, whatever the product names, also if the owner has stopped it. If the product is proven to run a release that the owner has stopped, the page says so. The owner can then approve a next edition or [send it again as it is](work.md#stop-a-release). After it is sent again, the next reading makes it implemented if the product names it with one of its marks. A release that was sent before marks existed gets its first mark only when it is sent again, so the product has to be published once more with this mark. An implemented release stays implemented, also when an older version runs again after a rollback: the studio then shows both.

## What this says and what not

The number, the edition and the mark are a statement of your product. BAAG compares them exactly and checks nothing else, so it does not say whether every item works. That is the work of the [executor](work.md) before it writes them. The mark is needed because a studio that was put back from a copy can give the same number to another text.

## What the address must allow

- One `GET` over HTTP or HTTPS from the studio's machine, answered with status 200 within five seconds and at most 16 KB. Redirects are not followed.
- No sign-in. BAAG sends no key and refuses an address with a password in it. If the version must not be public, publish it on a private address that the studio can reach.
- Private network addresses work. Link-local and cloud metadata addresses are refused.
