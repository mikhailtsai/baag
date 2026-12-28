# BAAG for coding agents

What you cannot see quickly in the code. If your task or role sets narrower limits, they win. People start with [CONTRIBUTING.md](CONTRIBUTING.md).

## Where things are

| Path                                    | What it holds                                                                                                                                                                                                                                                                                    |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/`                                  | The studio: one server with one SQLite database. [Modules](docs/modules.md) says who decides what                                                                                                                                                                                                |
| `src/graph.ts`, `src/gaps.ts`           | The format of a specification and its checks. A new check message also needs its entry in `src/requirements.ts`                                                                                                                                                                                  |
| `src/workflow.ts`, `src/development.ts` | Drafts, candidates and approval, then the state of the release that is being built                                                                                                                                                                                                               |
| `src/app.ts`, `src/mcp.ts`              | The two ways in: HTTP for people who are signed in, MCP for agents with a key. The role of the person limits both, and a key can allow less: only reading, or only work on approved releases. What calls `personal()`, such as an approval, needs the owner's own session, whatever key there is |
| `web/`                                  | The pages. An English text is its own key, and `web/locales/ru.ts` has the Russian one. `web/locales/system.ts` has the messages of the server                                                                                                                                                   |
| `integrations/pi-roam/`                 | The container that builds releases. It only talks to the studio over the network and is updated separately, so either side can meet an earlier version of the other                                                                                                                              |
| `spec/approved/`, `spec/proposals/`     | BAAG's own specification, described in BAAG                                                                                                                                                                                                                                                      |
| `docs/archive/`, `docs/quality/r5.md`   | History. Its commands and rules no longer hold                                                                                                                                                                                                                                                   |

The approved texts `R1.json` and so on in `spec/approved/` and `r*.json` in `spec/proposals/` have up to a megabyte each, and the first twelve also have a copy such as `R1.md`. Do not read them whole. One item, here from R14:

```sh
node -p 'JSON.stringify(require("./spec/approved/R14.json").graph.find((x) => x.id === "EX2"), null, 2)'
```

## Tests

Node.js 24.10 or later, and `npm ci` first. There is nothing to start: the tests bring their own server and database.

| Command                                                              | What it checks                                                     | Time          |
| -------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------- |
| `npm run build`                                                      | BAAG's own specification, the types and the pages                  | 15 seconds    |
| `node --test tests/api.test.ts`                                      | One file. Most take less than 5 seconds, `limits.test.ts` takes 40 | Seconds       |
| `node --test --test-name-pattern='submodule' tests/pi-roam*.test.ts` | Some tests of a file, by words of their names                      | Half a minute |
| `node --test 'tests/!(pi-roam*).test.ts'`                            | All of them without the container                                  | 1 minute      |
| `npm test`                                                           | All tests without the browser and Docker                           | 5 minutes     |

- While you work, run the files that belong to your change.
- At the end run `npm run build` and all tests once. Leave out `tests/pi-roam*.test.ts`, which take most of the time, unless you changed `integrations/pi-roam/` or what the container reads from the studio. Then run `npm test`. If your commands end after a limit, such as ten minutes, run it in the background and wait for the end. CI runs all tests, those of the container in Docker.
- A run can succeed without having tested anything. The files `tests/pi-roam*.test.ts` skip almost everything without Git and Bash, and seven of their tests without root. A name that fits no test is no error either. So look for your tests by name in the output, and for `skipped 0`. If something was skipped, say so. `tests/pi-roam.sh` runs these tests in Docker.
- If you change what the container does or shows of itself, also check that the tests took every step of its scheme. The command is in `tests/pi-roam-flow.ts`. `npm test` does not do this, CI does.
- `npm test` does not look at the pages. For a change in `web/` run `npm run build`, then `CHROMIUM_PATH=/path/to/chromium npm run test:browser`, which takes over a minute.
- `npx prettier --check FILE` shows the style of the code. Format only files that you change. If a file failed before your change, leave its other lines alone.

## What never changes

- `R1.json` and all later ones in `spec/approved/`, with their copies: these are approved texts. If the code and the specification differ, do not adjust the specification. Say so. The `README.md` next to them says who approved what. It is written separately and can lag behind: `static/version.json` names the latest release.
- The times of earlier releases in `scripts/project.ts`. `npm run build` makes `dist/baag-project.json` from them, the history of BAAG for import. A release without a line there gets the time of the one before it.
- `static/version.json` names the release that the product contains. It is written when a release is finished, not with a task.
- `version` in `package.json` and everything in `.github/` stay as they are unless the task names them. A new version is published by itself after the merge, and a finished release that changes `.github/` waits for a person.
- The repository is public. No keys, internal addresses or data of real projects, also not in tests.

## What belongs together

These were the usual reasons why finished work came back:

- **One rule, several places.** Before you change a condition, search for everything that asks the same question. In the container a rule often holds in `news.ts` and in `work.ts`, in the studio in `src/app.ts` and in `src/mcp.ts`.
- **Data of the version before.** The database of the studio and the files that the container keeps outlive an update. If you change what is stored, test it with data that the earlier version wrote. A new layout of the database raises `schemaVersion` in `src/store.ts`, and the version before it joins the list in `readableSchema`, or the studio refuses every existing database.
- **Both ends of an answer.** If the studio sends more, less or something else, look at how `integrations/pi-roam/plugin/baag.ts` reads it. An incomplete answer is an error, never an empty list.
- **Long answers.** Whoever reads an MCP answer page by page has to get every entry once, also if something changes meanwhile. A page names the next one in `next`. `changes` and `read_spec` keep to one exact version for this. `review` and `development` refuse the next page with 409 if their lists have changed, and it is read again from the start. A new answer in pages needs one of the two. The limits are in `src/limits.ts` and count the whole answer.
- **Words.** If users notice a change, it also belongs in `CHANGELOG.md` under Unreleased and in the page of `docs/` or the README that describes it. Documents are in English. The test finds only Russian words and links to files that are not there. Check anchors and web addresses yourself. Outside of a Git checkout the test reads only six documents.
