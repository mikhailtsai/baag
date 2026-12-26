# Baag

This link lets agents on your own computer do the work that Baag describes. Baag stays where it runs. [Pi Roam](https://github.com/earendil-works/pi), the executors and the code of the product stay on your computer, with your own accounts.

```text
Baag ── events ──▶ link ── message ──▶ Team lead (a Pi Roam session)
  ▲                 ▲                      │ starts a task
  │                 │                      ▼
  │                 │                  Developer (Claude Code or another program)
  │                 │                      │ work in a branch of its own
  │                 │                      ▼
  │                 │                  link: puts the product as it is now and the work
  │                 │ findings              together and runs the tests, without a model
  │                 │                      ▼
  │                 └───────────────── Tester (another program, a fresh context)
  │                                        │ accepted
  │ what the product does                  ▼
  └─────────────────────────────────── merge of exactly the commit that was checked
```

| Role      | Who it is                                                                                               | What it does                                                                                                                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Team lead | A session in Pi Roam with the model you choose there                                                    | Has a release split, starts tasks, has accepted work merged, reports, asks about the specification                                                                                                    |
| Techlead  | Any command, if you want one. The example uses Claude Code with more thinking                           | Reads the code in a copy and splits the open items into tasks: which items, in what order, what to know, what is risky, and questions. After failed attempts it cuts one task anew. It writes nothing |
| Developer | Any command. The example uses [Claude Code](https://code.claude.com/docs/en/headless) with your sign-in | Does one task in a full copy of the repository. The link puts the result into a branch of its own                                                                                                     |
| Tester    | Any other command. The example uses [Codex](https://developers.openai.com/codex/noninteractive)         | Checks the work before it is merged: every item of the specification, and whether the change does harm that no item mentions. It repairs nothing                                                      |

An executor gets the task on its standard input and answers on its standard output. It keeps its own system prompt and reads the rules of your repository. It gets the approved text of the items, the texts of the rules and decisions that are linked with them directly in either direction, the decisions behind these rules, all marked as background, the notes of the team lead and [a short role](roles). Related texts take up to 12,000 characters, and the task names those that did not fit. The link gives it no key of Baag, neither in the task nor in its environment.

## From a release to tasks

`plan` gives the techlead the texts of the items that nobody works on, up to 60 items and about 150,000 characters at once, with the titles of the others. The link takes a plan only if every item is in exactly one task or is left for later, and otherwise asks once more with the reason. Then it gives the tasks numbers that nobody has used, reports them to Baag as planned and tells the team lead. `start` takes title, items and notes from the plan. A new plan drops the tasks that nobody has begun. While a plan is made, its items cannot be started.

## From a task to the product

1. The developer ends. The link puts its work together with the product as it is now, in a commit that no branch has yet. If they contradict each other, the task goes back with the names of the files and the earlier commit. That is no attempt, but it has the same limit of its own.
2. The link runs your `test` command in a fresh copy of this commit, without a model. If it fails, the task goes back with the end of the output, and no tester is started. If it changes a file under Git, the team lead is told that nothing was checked. A program that it leaves running holds the check up until it has ended.
3. The tester gets the same copy with the approved text, the change, the title and the notes of the team lead, but not what the developer says. Harm counts only with steps that show it. Smaller remarks hold nothing up.
4. If something differs or does harm, the task goes back. `start` gives the findings to the developer. If the tester cannot decide, nothing is merged until the reason is removed or you agree. If the work touches money, who may see or do what, or the deletion or move of data, a second tester checks the same commit in a run of its own and does not hear of the first one. The techlead, the team lead or the tester can say so, nobody can take it back, and a tester that does not say it clearly counts too. Both have to find everything right, and one of them is enough to send the work back.
5. If all is well, `merge` moves the branch of the product, which has to be open in your folder, to exactly this commit. It overwrites no file of yours there, also none that Git ignores, and then says which one is in the way. If the product or the release has changed meanwhile, it merges nothing and steps 1 to 4 come again, at most `attempts` times by themselves. For up to 30 minutes no other check begins, so that the accepted work can be merged first. Nor does one begin between the two checks of risky work, unless the second one has to wait for an account.
6. The team lead reports the task as done with this commit, and the link sends the answer of the tester to Baag. Baag hears nothing about work that is not in the product.

Work that reaches the product another way and is reported as done is checked after that, in a copy of exactly that commit. The team lead has a shell, so nothing but its role keeps it from merging with Git itself.

`node bin.ts <project> history` counts attempts, checks, returns and minutes for every task. The team lead adds with `note` which returns were wrong and which harm was found only after the merge. After about twenty tasks this shows whether one tester is enough for work that is not risky. For every run `history.jsonl` also keeps the name of the program and of its options without any value, the model if the program or the command names it, a short hash of the role text and how much text the executor was given, so that runs can be compared.

## Set up

You need Node.js 24.10 or newer, Git 2.40 or newer and Pi Roam 1.11 or newer, which itself needs Node.js 26.15.1. Sign in to the executors once yourself, for example with `claude` and `codex login`.

1. In Baag open **Connections → MCP agent** and create two connections with **Do the work**: `Roam` and `Tester`.
2. Copy [`link.example.json`](link.example.json) to `~/.config/baag/link.json`. Enter the address of Baag, the folder of your product, the two tokens and your commands. Then `chmod 600 ~/.config/baag/link.json`.
3. Start Pi Roam with `pi-roam`, choose a model for its sessions and install the link from this checkout:

```sh
pi-roam plugin install /path/to/baag/integrations/pi-roam
```

Within ten seconds a project **Baag · product** with the session **Team lead** appears. If the backlog has something to do, it starts. To pause everything, run `pi-roam plugin off baag.link`. Executors that already work finish their task. Pi Roam remembers this, also if you remove the link and install it again: `pi-roam plugin on baag.link` turns it on. If nothing appears, the log of Pi Roam says why, in a line with `[baag.link]`.

A token lasts 30 days. Create a new one with the same name and replace it in the file. Tasks and checks go on.

## Settings

| Field                 | Meaning                                                                                                                                                                                                                                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `branch`              | The branch of the product in `folder`. If another one is open there, tasks and checks wait and the team lead hears it. Left out, it is the branch that is open, but never one of a task                                                                                                                                                    |
| `executors`           | Named commands with `minutes`, the longest time for one task, and `account`, a word for the subscription that they use up. Left out, the executor has one of its own                                                                                                                                                                       |
| `developer`, `tester` | Which executor has the role, or a list: the first one whose account is not used up gets the work. The team lead can name another one for a single task. Without `tester` nothing is checked automatically, and the team lead reviews and merges itself                                                                                     |
| `techlead`            | Which executor splits the release into tasks, or a list. It only reads. Left out, the team lead splits it itself                                                                                                                                                                                                                           |
| `careful`             | Which executor develops what touches money, access or the deletion of data, and what was not accepted, or a list. Left out, it is `developer`                                                                                                                                                                                              |
| `test`                | The `command` that tests your repository, with `minutes`. It runs in a fresh copy, so it also has to install what it needs, for example `["sh", "-c", "npm ci && npm test"]`. It runs with your rights and without a sandbox, and the code that it tests was written by the developer. Without `test` the tester is asked to run the tests |
| `parallel`            | Executors at the same time, by default 2                                                                                                                                                                                                                                                                                                   |
| `attempts`            | Starts of one task or check before a person has to look, by default 3                                                                                                                                                                                                                                                                      |
| `lead.model`          | A model for the team lead: `provider`, `model` and `thinking`. `provider` is the ID of your sign-in in Pi Roam, not a name such as `openai`. It is easier to leave this out and choose **Set default model…** in the commands of Pi Roam. Without it Pi Roam's default applies                                                             |

An executor must not get your personal connections, because Baag can be one of them, and a tester would then speak there as you. So the link refuses a command of Claude Code without `--strict-mcp-config` and one of Codex without `--ignore-user-config --disable apps --disable plugins`, before any `--`. It also looks behind `env`, `npx`, `timeout`, `nice`, `sh -c` and other programs that only start another one, and tries to find these two programs in a command of `bwrap`, `podman`, `docker`, `nix`, `ssh` and their like. That is a help against mistakes and no protection: it does not know every option of these programs, so it can miss one, for example behind `docker run --entrypoint=claude`, and it never sees what a script or the start command of an image runs. There you have to take care of it yourself. It can also take a container or a computer with the name `claude` or `codex` for the program: then give it another name, or put the command into a script. A project with such a command stands still, and the others go on. With these words Codex does not read your `config.toml` either: name the model with `--model` and how much it thinks with `-c model_reasoning_effort=…`, or it takes its default. A connection that the work needs, such as a browser, goes into the command itself, for Claude Code with `--mcp-config`. A script of your own that starts one of them is not looked at, so there you have to take care of this yourself.

Permissions are part of the command. Claude Code with `--permission-mode acceptEdits` may edit files and nothing else. To let it run your tests, add for example `--allowedTools "Bash(npm test:*)"`. The copy is no sandbox: a program that may run commands can reach what your account can reach.

## What keeps the check independent

Baag tells the developer and the tester apart by their two tokens. The link refuses to start if both are the same. A tester has to put a word together that is new for every check, so a program that only repeats its task confirms nothing. But every program here runs as you, so an executor that may read your files can also open `link.json` and speak as the tester. The rules of a task forbid nothing to a program that ignores them.

So there is no isolation here, and the link has no tested way to get one. Treat a confirmation as a second opinion, not as protection against a dishonest developer.

The link sends a result only if the copy still has the commit to check, none of its files under Git was changed and there is no other repository inside. Only the last JSON block of the answer counts. If nobody can read that one, there is no result. Otherwise the team lead hears what the tester said and why it does not count.

## Sleep, restart and power cuts

- The link asks Baag for events after the last number it has handled. After sleep it catches up.
- Each task and each check has a folder with a fixed name. While its executor works, a second start is refused. An executor goes on when Pi Roam restarts.
- The system itself drops the lock of a task when its process ends, so no mark is left behind by a power cut.
- A copy gets its name only when it is complete. One that was cut off is made again from the beginning.
- When an executor ends, the link commits what it left and puts it with the commits of the executor into the branch `baag/<project>/task-…` of your repository. A branch only moves forward: if you went on in it or have it open, the result gets a name next to it. If there is another repository inside, or the computer went off before that, the files stay in the copy.
- No Git command of the link uses the settings or hooks in a copy, because the executor could have written them. The commits of the link are not signed. Each command ends after 10 minutes at the latest.
- A new copy begins from the commit that your repository has now, or from the last result of this task if that is not merged yet, with what you have added to its branch. The link sees a merge, also with squash or rebase, if the product had all of the work at some moment since the task began. If you resolved conflicts in a squash, it cannot see that, so it goes on in the old state and says from where. The team lead then starts the task with `"fresh": true`. The same holds if Git is too old for this or needs more than 20 seconds for a very long history. The message about the task says which one it was.
- If the work of a task was merged with squash or rebase, or somebody went on in its branch, an earlier copy does not know that. The next start then refuses and changes nothing. The team lead runs `clean`, or `aside` if something is only in the copy, and starts the task again. It begins from the product or from what was added to the branch.
- `clean` saves nothing. It removes a copy only if your repository has everything in it. A file that is in no commit, also one that Git ignores such as an installed package, another repository inside, a folder of `git worktree`, a stash or a commit that is in no branch, for example one that was replaced, keeps the copy. `clean` then names what it found and the folder, and a person removes it.
- `aside` moves the copy of a task to `aside` next to the state, whatever is in it, and names the new place. It refuses while a program uses the copy. The link never looks there again, and only you remove it. A folder that `git worktree` has made from such a copy needs `git worktree repair`.
- When an executor ends, the programs that it started end too. Something that made itself independent, such as `tmux` or a database service, stays, because you may be using it. If it holds the copy or answers on the port of the task, the check does not count, no other check begins and the team lead is told which process it is. That holds until the program has ended, also if the task or the check is started again or its copy is removed. A shell that is open in the copy when an executor ends there counts too, until you close it. One that you open later counts as long as it is in the copy. Only one check of a product runs at a time. A program that left the copy and uses a port of its own is not found.
- If a check cannot begin, it is tried `attempts` times and then the team lead hears why. If something of an earlier check still runs, the check waits.
- While something stands still, the team lead hears about it: at once if a key ended, a program was left or the settings cannot be used, and after 15 minutes without success for any other trouble with Baag. It hears it again every day until it goes on. The link keeps asking.
- If a file of the link is damaged, the team lead is told once, the file stays next to it with `.damaged` at the end, and everything else goes on.
- If the computer goes off during a task, the team lead learns that the task was interrupted. It looks at the files and decides. An interrupted check starts again by itself in a fresh copy. The time that a computer sleeps does not count as `minutes`.
- If the turn of the team lead breaks off, for example because the limit of your account is used up or it has no model, the link wakes it again after five minutes and then after pauses that double, up to a day. `node bin.ts <project> status` and the log of Pi Roam say since when and why. A turn that you stopped yourself stays stopped until there is news.
- While the team lead works, its news wait in the link until the turn ends. What it has learned and acted on meanwhile, for example with `status` and `result`, is not sent any more. If somebody else has merged a task meanwhile, it learns what is left to report.
- If the account of an executor is used up, that is no attempt. The next one from the list goes on in the same copy. If all of them are used up, Baag shows the task as `waiting`, and it goes on by itself at the time that the program named, or after pauses that grow from 15 minutes to six hours if it named none. An executor that the team lead has named is not replaced by itself. The link knows a limit by the words of Claude Code and Codex, so with another program or new words it is an ordinary failure. All projects share what is known about an account.
- A tester with an account that has written nothing of the work comes first. If no such account can work, another one checks in a new run, and Baag gets a note about it. Risky work waits for that account, and the second tester has another account than the first one, if one can work. If every account has written a part, or nobody knows any more who wrote it, two different accounts have to check it. If the settings have only one tester, a person has to look at risky work that its account may have written. If nobody knows who wrote it, or if the settings have only one account at all, that tester looks twice. What a tester finds wrong counts at once.
- Work that reached the product another way is checked once. If it is risky and no account is left that surely has written nothing of it, a person has to look.
- That work is risky is kept in `risky`, for the task and for all later tasks with one of its items. If a file there is damaged, the team lead is told once, and everything counts as risky until you remove it.
- A message to the team lead that Pi Roam did not confirm is sent again with the same number, and Pi Roam takes it once.

## Without Pi Roam

`link.ts` does not depend on Pi Roam. `node bin.ts <project>` lists its commands, and another program can call `new Link(settings, folder).poll(send)` with its own way to wake a team lead. If it also passes a function that says how the last turn ended, the link wakes a team lead whose turn broke off.

## Files

Settings are in `~/.config/baag/link.json`. State, prompts, answers and logs are in `~/.local/state/baag/<project>`. `runs` has the last run of each task and check, and `past` up to ten earlier ones of each, by the time when they were started. `BAAG_LINK` and `BAAG_LINK_STATE` name other places. The work itself is in branches `baag/<project>/task-…` of your repository. The copies need space on the disk, each as much as the repository.

### Models

The model and how much it thinks are part of the command, with `--model` and `--effort` for Claude Code, and with `--model` and `-c model_reasoning_effort=…` for Codex, which knows `--effort` only since 0.180. The example lets Claude Opus 5.6 write and GPT-6.3 Astra check, both with `medium`. Another vendor for the tester means that both do not share the same blind spots. `claude-high` and `codex-high` think more. They plan as `techlead`, and as `careful` they develop after a result that was not accepted, and what touches money, access or the deletion of data. The tester always comes from the settings. If one subscription is used up, the other one takes over both roles until it is back. Put the executors of one subscription under the same `account`.

## Try it

`node integrations/pi-roam/trial.ts` tries the link with a throwaway product and a studio in memory. It needs Linux with systemd, `npm ci` in this repository, and `pi-roam`, Claude Code and Codex from 0.178, the last two signed in. Run it in an ordinary terminal. It starts a Pi Roam of its own and asks you to sign in there and pick a model for the team lead, every time, because nothing of it is kept. The variables of your terminal with keys do not reach its team lead. Claude Code and Codex get only those whose names begin with `CLAUDE_`, `ANTHROPIC_`, `CODEX_` or `OPENAI_`. A connection in `/etc/pi/mcp.json` reaches every Pi Roam on the computer, so the trial refuses to start while there is one.

The whole trial is one service of systemd, `baag-trial`. When it ends, also after Ctrl+C or if the terminal or the script is killed, systemd ends every process of it and the Pi Roam with its sign-in is deleted. Your own Pi Roam, its plugins and connections and `~/.config/baag` stay as they are. Only Claude Code and Codex work with your real home folder, because your sign-in is there.

It uses your subscriptions, or your key if `ANTHROPIC_API_KEY` is set: usually two runs of Claude Code and four to seven of Codex, never more than six and twelve, and the turns of one team lead, which have no limit of their own. After 25 minutes it stops. In the end it says `PASSED` or `FAILED` and leaves a folder `~/baag-roam-trial-…` with what everybody was told and answered.

`node integrations/pi-roam/trial-here.ts` does the same in the Pi Roam that already runs for you, without a sign-in and without systemd. It refuses if you use the link already. It adds the plugin and `~/.config/baag/link.json` for that time, and in the end it archives the project `Baag · roam-trial`, which ends the team lead and its subagents, and removes both. You can delete the project with the button in its row of the archive of Pi Roam. A click on its name restores it, and opening its session then starts the team lead again. If the script was killed and something is left, the word `clean` behind the command removes it. The team lead then has your connections and rules, as every session there, and could write with them. It is told to use nothing but the studio of the trial, but nothing enforces that. Pi Roam is not restarted, only the link is turned off and on. If Claude Code has started your Pi Roam, the trial stops, because no executor could write.

## What does not work yet

- **Submodules.** They are empty in a copy. A version with submodules is not checked, and the team lead hears that a person has to do it. A developer is told to stop if the task needs a change inside of one.
- **Git filters**, such as LFS or git-crypt. A copy would have other files than your folder, so no task and no check begins.
