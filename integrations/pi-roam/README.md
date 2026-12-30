# A team for BAAG in one container

[Connect the work](../../docs/work.md) · [Running version](../../docs/running-version.md)

This container builds the releases that you approve in BAAG. [Pi Roam](https://github.com/earendil-works/pi) runs in it with a team lead, and Claude Code and Codex do the work. You sign in to them yourself, inside of the container. One container builds one product.

1. You approve a release in BAAG. Within ten seconds the team lead has it, in a session of its own.
2. The tech lead reads the code and what the release changes. It splits the release into tasks, or says that it cannot be built as described.
3. A developer does one task after another. It runs a command for every part of the task and shows what came out before it says that it is done. An answer without this proof is a refused attempt. What a check has sent back it corrects at its cause, which it names first. Then the tests run, and a tester of the other program checks the task. The first check begins with that proof. The tests run before every check, so twice for a high-risk task.
4. After the last task the release is merged with your branch, and the container writes [which release it is](#what-it-writes-into-the-version-file) into the product: the number, the edition and the mark. Then the tech lead compares this version of the whole release with every change of the description, and looks whether the tests of the product cover them. If something is missing, it writes new tasks, and you read why among the findings. [When this look is left out](#how-a-check-comes-to-an-end).
5. The accepted release is tested and checked once more as a whole, and exactly this commit is pushed.
6. BAAG reads that in the running product. The release is implemented, and you can approve the next one.

### What it writes into the version file

| Field     | Value                                                                                                            |
| --------- | ---------------------------------------------------------------------------------------------------------------- |
| `release` | The number, `2` for R2.3                                                                                         |
| `edition` | The edition from the second one on, `3` for R2.3. The first one has no such field                                |
| `mark`    | The `mark` that BAAG gave the release when it was approved or sent. A release from before marks existed has none |

All other values stay as they are written. Only the full `commit` of an earlier build is left out, and the file is indented with two spaces. A file that already names the edition and the mark is not touched.

Somebody else can change the tasks in BAAG while the container works, with another connection for work. If the task under way changes, the container takes nothing for done that was built for its earlier words, and begins it again. A task that is done stays done if somebody only changes its words, so open it again if it needs more work. A release is published only after a check with exactly these tasks and the present settings for the tests, the version file and the approved text. If one of them has changed, also between the push and the command in `publish`, the tech lead looks at the release again and everything is checked once more. The container asks BAAG about it as the last thing before the push, and again before the command in `publish`. A block or a new task that BAAG has when it reads the question stops both. What comes after that cannot stop the step that it was asked for: a push, or the command in `publish`, that has begun runs to its end, because breaking it off could leave the product half published. A block that comes between the two still stops the command. So an answer counts only if it came within 1.5 seconds. Before the command in `publish` the server of the code is asked too, and it has 10 seconds. After five slow tries in a row the container does not go on, and the next command tries again. The command in `publish` also does not run if BAAG or the product names another edition by then, or if the tasks were changed since the check and the product names the release already. Then you decide whether to run it.

### What a stop ends

You can [stop a release](../../docs/work.md#stop-a-release) in BAAG at any time. While a program or the tests of the product work, the container asks BAAG every 30 seconds whether the release is still in development with its mark. If it was blocked, sent again, approved as another edition or implemented, or if BAAG says that there is no release at all, the container ends them within about a minute, with everything that they have started. Changed tasks do not end them. Nothing of this attempt is kept or published, and it counts neither as a refused attempt nor as a failure of the program. A program that was already working stays counted as a start, and one that had not started yet does not count. What was accepted before stays.

After you have sent the release again, or approved its next edition, the container goes on only from what BAAG has, whether you stopped it or it was blocked:

- The tech lead always plans first, also if you send the same edition without a note.
- The plan begins from the accepted work. The task under way is given up with its build, its attempts and all that was found but not reported. A task that was built and waited for its check is planned and built again.
- A task is accepted only if BAAG has it as done with exactly this version. If the answer to that report was lost, it still counts. If BAAG has refused the report, the work goes back to what was there before.
- What checks have found before comes from BAAG, for the whole release and for every task, also one that is done or dropped. The tech lead and the next developer and tester read it again, also what is corrected already. The tech lead reads it for all tasks, both for a plan and before it accepts the whole release. What was sent back in a task goes along with each item that the task has or had, to every other task with this item. This is the same without a new sending: the container adds the items of each task, and the findings that somebody else has reported, whenever it reads the release. An earlier BAAG does not name the items of a finding, so there such findings count only after a new sending. BAAG keeps the last 100 findings of a release.
- The tech lead's acceptance of the whole release counts only if BAAG has taken a later report. Otherwise the tech lead looks once more, also if an earlier version of the container has kept the acceptance, because it did not keep whether BAAG had it.

If BAAG gives no answer or an incomplete one, or refuses the key, the work goes on, but nothing is published without a fresh answer. While the work only waits for the limit of an account, the next report ends it.

### When something comes late

If a push alone publishes your product and it broke off, the product can have the release already. Until the server of the code says whether the push arrived, nothing new is built.

A task that comes after the release was published is not in it, and the container names it. It builds nothing more for this release, because the product can name it at any moment. Usually the rest belongs to the next release, once this one is implemented. If the product must not have the release like this, let the team lead block it before the product names it, and send it again. If the product already names a release that the container has blocked, BAAG does not let you send it again as it is. Then correct its description, which gives the next edition, or take the release back in the product first. A release that you have stopped yourself can be sent again also then. The next reading makes it implemented if the product names it with one of its marks. One from before marks existed gets its first mark only then and has to be published once more with it.

If you send a published release again and nothing was built since, there is no new commit as long as the branch names the edition with one of its marks. The commit of the branch is tested and checked, and the command in `publish` runs again if it did not finish. If it has finished for this commit, it is not repeated, so run it yourself if you want that. Only a container that has lost its memory cannot know it and runs the command again.

BAAG reads up to 16 KiB, as Git checks the file out. The container refuses a larger file, also if only the indentation or the line ends make it larger, and one with a `version` that BAAG does not accept. It also refuses a link in place of the file, and a filter of Git that changes one of the three fields when Git stores the file or checks it out. If nothing is built yet, it says so before it starts a program.

### How a check comes to an end

- **A level for every finding.** Level 1, a high risk, and level 2, a medium one, send the work back. Level 3, a low risk, stops nothing and goes into the report of the release. It is what real use does not reach. The tester names each step on the way of a user to it and says which of them hardly ever happen. An ordinary step counts too if hardly anybody takes it just there. The container counts them, and two rare steps together are level 3. Only a finding that has sent the work back before stays at least at level 2 until it is corrected. If your note for this sending says clearly that something stays as it is for now or is corrected later, it goes into the report and stops nothing, unless it is level 1. What the note asks to correct is checked like everything else, and so is what a check has refused under this same note.
- **One look at everything.** The tester looks at all of a task once and names all that is wrong. A high-risk task, one that touches money, access or the deletion of data, gets a second look at everything by a tester who does not know what the first one found. Every other check only asks whether the findings are corrected and whether the correction has broken something. What is new there sends the work back only if it blocks. The release as a whole is checked in the same way: once completely in each edition and after a new sending, and if this look has sent it back, then only the corrections and what has changed since.
- **What was wrong before the release does not stop it.** The tester tries the same steps in the version before the release. If they go wrong there too, the finding goes into the report, whatever its level, and you can correct it in a next release. This never holds for what the release adds, changes or removes, for what it makes worse or easier to reach, or for a finding that has sent the work back before. The second look at a high-risk task does not know such findings, so once the task was sent back it takes nothing for old. It also does not hold once the branch has work of this release.
- **The tech lead's look at the whole release.** What is missing and does not block sends the release back only once in each edition, and this takes none of the three attempts away. After that it goes into the report. What blocks sends it back every time. The look is left out if nothing was planned to be built, or if the container knows that the tech lead has accepted exactly this code for this edition, with the same tasks and settings. If your branch has changed since, it is other code. In two cases the tech lead may look although it would not be needed: at the same code once more after an interruption or a new sending, and when all planned tasks were dropped. Such a look costs one start of a program and changes nothing in the release. The test and the check of the whole release follow in every case.
- **No check without a proof and the tests.** If the developer shows no proof, or an entry of it lacks the claim, the command or the output, this is a refused attempt, and neither the tests nor a tester start. The work is kept, so the developer only has to prove it. The tests of the product run before every check: before each look at everything, so twice for a high-risk task, before each check of corrections, and before the check of the whole release. If they fail, no tester is asked and the work goes back.
- **The third time the container decides.** A finding blocks if it has level 1, or if something that the release promises does not work in ordinary use. At the third attempt of a task or of the whole release, and also once the six plans are used up, only what blocks sends the work back. Everything else goes into the report, and the work goes on. So a release can go out with findings, and you read them in the report on its page in the studio. Failed tests, a conflict, a missing proof and a refusal without a reason always send the work back. Whoever looks at the whole release knows what is in the report already and names it again only if it does block or if your note asks to correct it. An early studio that takes no findings shows no report either, so update it first.
- **Three attempts, one other plan, then you.** After three refused attempts the tech lead reads the findings that are still known and chooses another way. If the same work fails three times again, or the whole release is sent back three times, by the tech lead for something that blocks, by the tester or by failed tests, the tech lead asks you one question with two or three answers, and the release is blocked until you decide.

After a new plan one look at everything is due again for each task, and in the next edition or after a new sending also for the release as a whole. The same holds after a check that refuses without a reason, and a high-risk task then gets both looks. The first look begins with what was wrong before. Findings of an earlier task go along with each of its items as far as they are still known, also if the task is done or dropped. Its refusals go along with an item that it does not have any more. So a tester can read a finding that is already corrected or is about another item, and you can be asked earlier. An earlier finding can also be missing after a new sending, because BAAG keeps only the last 100 of a release, small remarks included, or because somebody else has changed the tasks. Every task is looked at completely again after a new plan, and the whole release at least once in each edition, so nothing gets into the release unchecked. If somebody opens a task again that was done, or changes the one under way, it gets one look at everything too, and a high-risk task gets both. Whatever happens, a release is also blocked with the reason after six plans, new tasks of the tech lead at the end included, ten runs of the programs in a row without an answer, or 30 runs and ten more for each task. The six plans and the 30 runs with ten more for each task count for one edition, also if you send it again. Then the container blocks it again as soon as it needs one more. Only a next edition begins a new count. The ten runs in a row begin anew whenever you send the release. If the description itself cannot be built, it is blocked too. Correct it in BAAG and approve it again.

A next edition always begins with a new plan, whether the release was blocked, you have stopped it, or you have approved more [before the work began](../../docs/work.md#add-more-before-the-work-begins). The same session of the team lead goes on, and its first message says what has happened. What was accepted stays in the branch of the release. A task that was not done goes on only if the new plan has it, and otherwise it is dropped. If you send the same edition again, the tech lead plans first too. If the branch has got other commits meanwhile, the next task begins with them.

The container remembers the last commit of your branch that it has seen. Before it plans, merges or publishes, and every ten minutes while it waits for the product, it asks the server of the code. The branch has to have that commit in its history still. If the version file there names the release, the branch has to name the same edition and mark. Other commits on top are welcome. Anything else blocks the release, also a rewritten history with the same content, and you decide.

**Release progress** in BAAG shows this as a scheme: who works now, on which task, and how often the work went back. Open a step to read its runs with their program, time, tokens and result. The scheme is made from `plugin/flow.ts`. The container notes each step that it takes in the same description, and the tests go through every link of its own part. What BAAG, you and the team lead do is only described there.

The whole record of each run, with everything that a program or your tests have printed, stays in `/keeper/.baag/runs` for 30 days. BAAG does not get it, because it can have code or keys in it. `zcat` shows one. The conversations of the team lead are in Pi Roam. `docker compose exec pi-roam pi-roam login --link` prints a link that opens it on this computer.

## Review a version before its approval

In BAAG you can [send a draft or a candidate for a review](../../docs/spec-review.md), at any time. The container asks for such a request every 15 seconds, also while it builds a release. The two do not touch each other: a review changes nothing in the clone and nothing in the release.

1. It loads the whole version, with what is new in it and what is approved and not built yet.
2. It fetches the branch and takes the code of the last implemented release from the history of Git: the commit that the product names, or else the newest one whose version file names this release. If it finds neither, it takes the last commit of the branch, and the report says so. If nothing is implemented yet, the model reads the version alone.
3. It sends both to the reviewer as one text, with [these instructions](plugin/roles/reviewer.md). The reviewer runs no command and sees nothing else. The version always goes as a whole.
4. It checks whether the quoted words are where the reviewer says, marks those that are not, and sends every finding to BAAG. No other model looks at them. You decide.

Some code is never sent: pictures and other files that are no text, lock files, files over 200 KiB that only hold data, the copies in `spec`, and files whose names are known for keys, such as `.env.production`, `credentials.json`, `secrets.yml` or `terraform.tfstate`. The container does not look for keys in other files. If the rest is too long, code goes first, with short files before long ones, and data gets the room that is left. The report names what the reviewer has not read. **The code that is sent goes to SubQ**, so use a review only if it may.

If SubQ gives no answer or breaks off, the container tries up to three times and then says why there is no report. No other model steps in, because none of them can read so much at once. The record of a review lies with those of the other runs for 30 days.

## Who does what

| Role      | Program                                   | Takes over at a limit or a failure |
| --------- | ----------------------------------------- | ---------------------------------- |
| Team lead | DeepSeek V4.1 Flash in Pi Roam            | –                                  |
| Tech lead | Claude Code with Opus 5.6, high reasoning | Codex with Astra 6.3               |
| Developer | Claude Code with Opus 5.6                 | Codex with Astra 6.3               |
| Tester    | Codex with Astra 6.3                      | Claude Code with Opus 5.6          |
| Reviewer  | SubQ Savant 1.5, high reasoning           | –                                  |

A tester never checks what its own program has written. If the only other program has reached its limit, the work waits for it, and BAAG shows that.

## Set it up

You need Docker with Compose, a clone address of your product, and a product that [shows its release](../../docs/running-version.md) at an address.

1. In BAAG open **Connections → MCP agent** and create a connection with **Do the work**. Under **Release progress** set the version address.
2. Start the container in this folder with `docker compose up -d --build`. If port 8799 is taken, for example by a Pi Roam of your own, write `PI_ROAM_PORT=8798` or another free port into `.env` first, but not 18800 and not the port of BAAG.

3. Open a shell in it with `docker compose exec pi-roam bash`. Sign in to both programs and store the key for the team lead:

   ```sh
   (umask 077; read -rsp 'DeepSeek API key: ' key; echo "$key" > /home/node/deepseek.key)
   chown node: /home/node/deepseek.key
   claude auth login
   codex login --device-auth
   ```

   If a step of a release begins in the meantime, it ends an open sign-in. Then call it again.

   The team lead uses the API of DeepSeek. If you have its model through another provider, change `/home/node/.config/pi/server/default/pi.json` and `models.json` in the container, and restart it. They stay as you write them. For OpenCode Go:

   ```sh
   (umask 077; read -rsp 'OpenCode Go API key: ' key; echo "$key" > /home/node/opencode.key)
   cd /home/node/.config/pi/server/default
   sed -i 's/providers.deepseek:deepseek/providers.opencode-go:opencode-go/; s/deepseek-flash/deepseek-v4.1-flash/' pi.json
   sed -i 's/"deepseek"/"opencode-go"/; s/deepseek.key/opencode.key/' models.json
   chown node: /home/node/opencode.key *.json
   ```

   `pi-roam config check` says whether the settings are used.

4. Give Git in the container access to your product. It has to be able to push to the branch without a question. A deploy key without a password or a token for this one repository is enough. Keep it in `~`, which is `/keeper` in this shell: only the keeper reads it there. The programs can read the clone with its settings of Git, so write no token into the clone address or into them. The container starts nothing as long as it finds one there, and names the setting. For a token run this first, and Git keeps what you type once:

   ```sh
   git config --global credential.helper store
   ```

   For several tokens on one server also set `credential.useHttpPath` to `true`. Then run:

   ```sh
   baag setup
   ```

   It asks for the address of BAAG, the key from step 1, the clone address, the branch, the command that tests the product and the file that names its release. The last question is for a key of SubQ, which only a [review](#review-a-version-before-its-approval) needs. You get one at [console.subq.ai](https://console.subq.ai). Leave it empty to go on without, or write `-` to remove it. The command clones the product into `/keeper/product`, checks the key, the right to push and both sign-ins, and says what is still missing. It does not run the tests, and it cannot find out whether the server has a rule for the branch, such as a required review or a hook. Let such a rule accept the commits of this container, or name another branch and merge it yourself. You can run it again at any time: an empty line keeps what is set.

   The answers are in `/keeper/baag.json`, like in [this example](baag.example.json). Some settings are only there:

   | Setting    | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
   | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
   | `baag`     | The address of BAAG as the container sees it. If BAAG runs on the same computer, see below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
   | `key`      | The token of the connection from step 1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
   | `folder`   | The clone of the product                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
   | `branch`   | Finished releases go to this branch                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
   | `test`     | The command that tests the whole product, starting from a fresh checkout every time: nothing that Git ignores is there. It gets an empty home folder and none of your keys                                                                                                                                                                                                                                                                                                                                                                                                                                               |
   | `manifest` | The file in the product that says which release it is, such as `public/version.json`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
   | `spec`     | Only if the approved text should lie next to the code: a folder in the product, such as `spec`. Every finished release puts an exact copy there, `R2.json` for R2                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
   | `publish`  | Only if a push does not publish the product: the command that does. It starts in a fresh checkout too. It can run again after an interruption. It has all rights of the container, also the key of BAAG and the access to Git, so it must not run code of the product, such as its build, its scripts or the install scripts of its packages. Let another place build the product, and only start that here. If you set it after a push, the next `baag finish` runs it for that commit, as long as the release is in development and no task is open. With an open task `baag status` names the command, and you decide |
   | `minutes`  | How long one program may work on one step. 90 if you leave it out                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
   | `after`    | Only if your product goes through more steps after the push, such as a rollout: a file that describes them for the scheme. See below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
   | `roles`    | Only to change the table above: for `techlead`, `developer` or `tester` a list of `program`, `model` and `effort`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
   | `subq`     | The key of SubQ for reviews                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
   | `reviewer` | Only to change the reviewer: `model`, `effort` and `address` of an API that answers like the one of SubQ                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

   With `after` the scheme goes on behind the push. The container does not take these steps and reports nothing about them. It only shows them. The file has the parts of a [scheme](../../docs/work.md#report), and `first` names the node that comes after the publishing. A title or a text can also be `{ "en": "…", "ru": "…" }`. The node `reads` is where BAAG reads the running product:

   ```json
   {
     "first": "roll",
     "groups": [{ "id": "rollout", "title": "Rollout" }],
     "nodes": [{ "id": "roll", "group": "rollout", "kind": "program", "title": "Rolls the version out" }],
     "links": [{ "id": "roll-reads", "from": "roll", "to": "reads" }]
   }
   ```

   If BAAG runs on the same computer from `./baag up`, do this before `baag setup`, on the computer itself: start BAAG first, then this container with the second file, which connects the two:

   ```sh
   echo COMPOSE_FILE=compose.yaml:compose.local.yaml >> .env
   docker compose up -d --build
   ```

   The address for `baag setup` is then `http://localhost:7410`, as in your browser. With another port or project name of BAAG also write `BAAG_PORT=…` or `BAAG_NETWORK=…_default` into `.env`.

   `baag status` shows the release, or says that nothing is in development.

Approve the next release, or send the latest one under **Release progress**. Everything else goes by itself, also after a restart of the container.

## What it can and cannot do

- **It cannot change the specification.** The key reads releases and reports about the work. The container refuses to work with any other kind of key, and BAAG refuses everything else to this one.
- **The programs and the tests reach neither the key of BAAG nor your access to Git.** Four users share the container:

  | User     | What it runs                                       | What only it has                                                                                 |
  | -------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
  | `keeper` | `baag` and Git. Your shell is this user too        | `/keeper`: the keys of BAAG and SubQ, the access to Git, the clone and the results of the checks |
  | `node`   | Pi Roam with the team lead                         | `/home/node`: its key and the conversations                                                      |
  | `build`  | Claude Code and Codex, which ask for no permission | `/home/build`: their sign-ins                                                                    |
  | `check`  | The tests of the product, with a new empty home    | Nothing                                                                                          |

  A program changes files in one copy of the product, and the keeper commits them. It publishes exactly the commit that was checked. The programs can read the history of the product, and everybody in the container can use the network. So put nothing secret into the product itself, and give the container a push right to nothing else.

- The keeper is `root` inside of the container, with six rights that it needs to start the others and to take over their files. It has no rights on the computer: no Docker, no folders of yours. Pi Roam answers only on this computer, to whoever has opened its link.
- The tests get no settings of the container. What they need, such as the address of a test database, belongs into the product or into the setting `test`.
- Everything lasting is in the volumes `keeper`, `home`, `build` and `work`. `docker compose down` keeps them, `docker compose down --volumes` deletes them with the sign-ins. Never use one volume in two containers at once.

## If it stands still

`docker compose logs pi-roam` names trouble of the connection to BAAG once. `baag status` says what comes next.

| What you see                                                   | What to do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No program could do the step                                   | Usually a sign-in has ended. Sign in again as in step 3. The team lead goes on by itself, at the latest after four hours, or write to it                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| A program has reached its limit                                | Nothing. The other one takes over or the work waits. After you have bought more, delete `/keeper/.baag/limits.json`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| A review has failed                                            | The page of the review names the reason. Store the key with `baag setup`, or buy more at SubQ, and send the version again                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Published, and BAAG does not say **Implemented**               | Open the version address. It has to name this release, its edition and its `mark`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Blocked, because the branch is not where the container left it | Somebody has undone commits, put the branch back, rewritten its history, changed the release in the version file or deleted the branch. Or a push broke off and did not arrive. Nothing more was pushed or published. Look why, and send the release again in BAAG if the product should have it. Create a deleted branch again first. The container then begins with what the branch has and builds everything again                                                                                                                                                                                |
| The server of the product gave no answer                       | Planning and building go on, but nothing is merged or published until it answers. Planning uses what the clone knows of the branch. The team lead tries again by itself, or run `baag finish`. `baag block` needs no answer                                                                                                                                                                                                                                                                                                                                                                          |
| The push was refused                                           | The answer says why. Usually the container has no right to push to the branch, or a hook of the product refuses. Then run `baag finish`                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| BAAG or the server answers too slowly                          | An old answer can be wrong by now, so the container has stopped. The message says where. Before the push nothing more has left the container. After it the commit is in the branch, and only the command in `publish` has not begun, so do not push again. The team lead tries again by itself, or run `baag finish`. If it stays like this, look at the line between the container and BAAG or the server of the code                                                                                                                                                                               |
| Blocked, because programs gave no answer                       | Sign in again or look at the reason. Then send the release again in BAAG                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Submodules cannot be fetched                                   | Publish the commit in the submodule. If its address has changed, set it in `/keeper/product`: `git config 'submodule.NAME.url' ADDRESS`. If the container has fetched it before, go to its folder inside of `/work/tree`. Only if `git --git-dir=.git remote get-url origin` names the earlier address of the submodule, run `git --git-dir=.git remote set-url origin ADDRESS` there. If the address of the product has changed and those of its submodules are relative to it, run `git submodule sync --recursive` in the clone and in `/work/tree`. Then send the release again if it is blocked |

If the container gets another project, another clone, or a studio that was put back from a copy, it can begin the release anew. The container keeps the `mark` of the release with its work. The work goes on if the release has this mark now or had it in an earlier sending, so also in the next edition. Otherwise the container begins anew with a new session of the team lead, even if the number and the text are the same. The same happens if BAAG names no mark for a release whose work has one, for example because an older BAAG was put back. After an update of the container the work goes on where it stopped. Work from before marks existed goes on only if its approved text is still the same. A release that is already published is not built again. Without its memory the container knows that by the branch, if it names the edition with one of its marks. A rollback it then knows by the commit that it has noted under **Release progress**. If you have sent the release again before the memory was lost, nobody knows of an earlier rollback: nothing is blocked, and the tasks that the branch does not show as done are open again. The earlier commits stay in `/keeper/product` on a branch such as `baag/earlier-2-…`.

You can run each `baag` command yourself in the container. Only one works at a time.

## Update it

`docker compose up -d --build` in the folder of the new version. A container up to BAAG 0.5.0 had one user and one volume. The first start gives each part to its new user and keeps the sign-ins, the settings, the clone and the release that is under way. If the clone lay outside of the home folder, or you changed `test` or `publish` so that they read something from it, look at `/keeper/baag.json` afterwards. If the settings of Git in the clone hold a token, the work stops until you have moved it as in step 4. `baag setup` names the setting.

An earlier version cannot read the new volumes. So before the first start of the new version stop the container with `docker compose stop` in the old folder. Then go to the folder of the new version and keep a copy of the volume. Every copy gets a volume of its own:

```sh
copy="baag-pi-roam_before-$(date -u +%Y%m%d-%H%M%S)"
docker run --rm --network none -v baag-pi-roam_home:/from:ro -v "$copy:/to" -v "$PWD/copy.sh:/copy.sh:ro" \
  node:26-bookworm sh /copy.sh save && echo "$copy"
```

Go on only if it says that the copy is complete, and write down the name that it prints last. The copy holds the sign-ins and the key of BAAG.

To go back, stop the new version with `docker compose down` in its folder and put the copy in its place from there, with the name that you wrote down:

```sh
copy=baag-pi-roam_before-…
docker run --rm --network none -v "$copy:/from:ro" -v baag-pi-roam_home:/to -v "$PWD/copy.sh:/copy.sh:ro" \
  node:26-bookworm sh /copy.sh back
```

It compares the copy before and after it was carried over. Until then the volume stays as it is, so it needs space for both. The copy stays too.

Then start the earlier version in its own folder with `docker compose up -d --build`. It has everything as it was before the update. A sign-in can have ended since, and tasks that were accepted after the update are built again. A release that is already published is not.

What was done after the update stays in the volume `baag-pi-roam_keeper`, with its commits. The new version goes on with it if you start it again. If the earlier version has worked in between and should pass its work on, delete the volumes `baag-pi-roam_keeper`, `baag-pi-roam_build` and `baag-pi-roam_work` with `docker volume rm` before you update again. This also deletes what only they have.

## Development

The files `tests/pi-roam*.test.ts` play whole releases with stand-ins for the programs, a real BAAG and real Git. `node --test` runs them side by side, and `tests/pi-roam.ts` has what they share. `tests/pi-roam-flow.ts` then checks that they took every step that the scheme shows of the container. Its first lines have the command.
