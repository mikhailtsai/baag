# Baag

This link lets agents on your own computer do the work that Baag describes. Baag stays where it runs. [Pi Roam](https://github.com/earendil-works/pi), the executors and the code of the product stay on your computer, with your own accounts.

```text
Baag ── events ──▶ link ── message ──▶ Team lead (a Pi Roam session)
  ▲                                        │ starts a task
  │ tasks, questions                       ▼
  ├──────────────────────────────── Developer (Claude Code or another program)
  │ what the product does
  └──────────────────────────────── Tester (another program, another connection)
```

| Role      | Who it is                                                                                               | What it does                                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Team lead | A session in Pi Roam with the model you choose there                                                    | Splits a release, starts tasks, reviews and merges, reports, asks about the specification                              |
| Developer | Any command. The example uses [Claude Code](https://code.claude.com/docs/en/headless) with your sign-in | Does one task in a checkout and branch of its own                                                                      |
| Tester    | Any other command. The example uses [Codex](https://developers.openai.com/codex/noninteractive)         | Checks every task that was reported done, in a checkout of exactly that commit and against the release it was done for |

An executor gets the task on its standard input and answers on its standard output. It keeps its own system prompt and reads the rules of your repository. It gets the approved text of the items, the notes of the team lead and [a short role](roles). The link gives it no key of Baag, neither in the task nor in its environment.

## Set up

You need Node.js 24.10 or newer, Git and Pi Roam 1.11 or newer. Sign in to the executors once yourself, for example with `claude` and `codex login`.

1. In Baag open **Connections → MCP agent** and create two connections with **Do the work**: `Roam` and `Tester`.
2. Copy [`link.example.json`](link.example.json) to `~/.config/baag/link.json`. Enter the address of Baag, the folder of your product, the two tokens and your commands. Then `chmod 600 ~/.config/baag/link.json`.
3. Start Pi Roam with `pi-roam`, choose a model for its sessions and install the link from this checkout:

```sh
pi-roam plugin install /path/to/baag/integrations/pi-roam
```

Within ten seconds a project **Baag · product** with the session **Team lead** appears. If the backlog has something to do, it starts. To pause everything, run `pi-roam plugin off baag.link`. Executors that already work finish their task.

A token lasts 30 days. Create a new one with the same name and replace it in the file. Tasks and checks go on.

## Settings

| Field                 | Meaning                                                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `executors`           | Named commands with `minutes`, the longest time for one task                                                                         |
| `developer`, `tester` | Which executor has the role. The team lead can name another one for a single task. Without `tester` nothing is checked automatically |
| `parallel`            | Executors at the same time, by default 2                                                                                             |
| `attempts`            | Starts of one task or check before a person has to look, by default 3                                                                |
| `lead.model`          | A model for the team lead: `provider`, `model` and `thinking` as in Pi Roam. Without it Pi Roam's default applies                    |

Permissions are part of the command. Claude Code with `--permission-mode acceptEdits` may edit files and nothing else. To let it run your tests, add for example `--allowedTools "Bash(npm test:*)"`. The checkout is no sandbox: a program that may run commands can reach what your account can reach.

## What keeps the check independent

Baag tells the developer and the tester apart by their two tokens. The link refuses to start if both are the same. A tester has to put a word together that is new for every check, so a program that only repeats its task confirms nothing. But every program here runs as you, so an executor that may read your files can also open `link.json` and speak as the tester. The rules of a task forbid nothing to a program that ignores them.

For a real separation let the executors run as another user of the system, or in a sandbox that hides `~/.config/baag` and `~/.local/state/baag/<project>/runs`. Put the wrapper into `command`, for example `["sudo", "-u", "builder", "claude", "-p"]`. Without it treat a confirmation as a second opinion, not as protection against a dishonest developer.

## Sleep, restart and power cuts

- The link asks Baag for events after the last number it has handled. After sleep it catches up.
- Each task and each check has a folder with a fixed name. While its executor works, a second start is refused. An executor goes on when Pi Roam restarts.
- The system itself drops the lock of a task when its process ends, so no mark is left behind by a power cut.
- When an executor ends, the link commits what it left in its checkout. If there is another repository inside, or the computer went off before that, the files stay as they are.
- `clean` saves nothing. It removes a checkout only if the repository of the product has everything in it. A file that is in no commit, also one that Git ignores such as an installed package, another repository inside or a last commit without a branch keeps the checkout. `clean` then names what it found and the folder, and a person removes it.
- If the record of a task is damaged, the team lead is told once, the file stays next to it as `run.json.damaged`, and everything else goes on.
- If the computer goes off during a task, the team lead learns that the task was interrupted. It looks at the branch and decides. An interrupted check starts again by itself in a fresh checkout.
- A message to the team lead that Pi Roam did not confirm is sent again with the same number, and Pi Roam takes it once.

## Without Pi Roam

`link.ts` does not depend on Pi Roam. `node bin.ts <project>` lists its commands, and another program can call `new Link(settings, folder).poll(send)` with its own way to wake a team lead.

## Files

Settings are in `~/.config/baag/link.json`. State, prompts, answers and logs are in `~/.local/state/baag/<project>`. `BAAG_LINK` and `BAAG_LINK_STATE` name other places. The work itself is in branches `baag/task-…` of your repository.
