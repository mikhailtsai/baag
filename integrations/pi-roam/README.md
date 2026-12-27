# A team for BAAG in one container

[Connect the work](../../docs/work.md) · [Running version](../../docs/running-version.md)

This container builds the releases that you approve in BAAG. [Pi Roam](https://github.com/earendil-works/pi) runs in it with a team lead, and Claude Code and Codex do the work. You sign in to them yourself, inside of the container. One container builds one product.

1. You approve a release in BAAG. Within ten seconds the team lead has it, in a session of its own.
2. The tech lead reads the code and what the release changes. It splits the release into tasks, or says that it cannot be built as described.
3. A developer does one task after another. After each one the tests run, and a tester of the other program checks it. A task that touches money, access or the deletion of data is checked twice.
4. The finished release is merged with your branch, checked once more as a whole and pushed. The container writes the number of the release into the product. It refuses a file that BAAG would not read, and leaves out the full `commit` of an earlier build.
5. BAAG reads that number in the running product. The release is implemented, and you can approve the next one.

If something turns out to be impossible, the tech lead changes the tasks. Work that gets nowhere does not go on forever: after six plans, ten runs of the programs in a row without an answer, or 30 runs and ten more for each task, the release is blocked with the reason, and you decide. If the description itself cannot be built, the release is blocked in BAAG with the reason. Correct it there and approve it again: the same session goes on, and what was accepted stays.

**Release progress** in BAAG shows who works at which step. The conversations of the team lead are in Pi Roam. `docker compose exec pi-roam pi-roam login --link` prints a link that opens it on this computer.

## Who does what

| Role      | Program                                   | Takes over at a limit or a failure |
| --------- | ----------------------------------------- | ---------------------------------- |
| Team lead | DeepSeek V4.1 Flash in Pi Roam            | –                                  |
| Tech lead | Claude Code with Opus 5.6, high reasoning | Codex with Astra 6.3               |
| Developer | Claude Code with Opus 5.6                 | Codex with Astra 6.3               |
| Tester    | Codex with Astra 6.3                      | Claude Code with Opus 5.6          |

A tester never checks what its own program has written. If the only other program has reached its limit, the work waits for it, and BAAG shows that.

## Set it up

You need Docker with Compose, a clone address of your product, and a product that [shows its release](../../docs/running-version.md) at an address.

1. In BAAG open **Connections → MCP agent** and create a connection with **Do the work**. Under **Release progress** set the version address.
2. Start the container in this folder with `docker compose up -d --build`. If port 8799 is taken, for example by a Pi Roam of your own, write `PI_ROAM_PORT=8798` or another free port into `.env` first, but not 18800 and not the port of BAAG.

3. Open a shell in it with `docker compose exec pi-roam bash`. Sign in to both programs and store the key for the team lead:

   ```sh
   (umask 077; read -rsp 'DeepSeek API key: ' key; echo "$key" > ~/deepseek.key)
   claude auth login
   codex login --device-auth
   ```

   The team lead uses the API of DeepSeek. If you have its model through another provider, change `~/.config/pi/server/default/pi.json` and `models.json` in the container, and restart it. They stay as you write them. For OpenCode Go:

   ```sh
   (umask 077; read -rsp 'OpenCode Go API key: ' key; echo "$key" > ~/opencode.key)
   cd ~/.config/pi/server/default
   sed -i 's/providers.deepseek:deepseek/providers.opencode-go:opencode-go/; s/deepseek-flash/deepseek-v4.1-flash/' pi.json
   sed -i 's/"deepseek"/"opencode-go"/; s/deepseek.key/opencode.key/' models.json
   ```

   `pi-roam config check` says whether the settings are used.

4. Give Git in the container access to your product. It has to be able to push to the branch without a question. A deploy key without a password or a token for this one repository is enough. Then run:

   ```sh
   baag setup
   ```

   It asks for the address of BAAG, the key from step 1, the clone address, the branch, the command that tests the product and the file that names its release. It clones the product into `~/product`, checks the key, the right to push and both sign-ins, and says what is still missing. It does not run the tests. You can run it again at any time: an empty line keeps what is set.

   The answers are in `~/baag.json`, like in [this example](baag.example.json). Some settings are only there:

   | Setting    | Meaning                                                                                                                                                                          |
   | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `baag`     | The address of BAAG as the container sees it. If BAAG runs on the same computer, see below                                                                                       |
   | `key`      | The token of the connection from step 1                                                                                                                                          |
   | `folder`   | The clone of the product                                                                                                                                                         |
   | `branch`   | Finished releases go to this branch                                                                                                                                              |
   | `test`     | The command that tests the whole product, starting from a fresh checkout every time: nothing that Git ignores is there                                                           |
   | `manifest` | The file in the product that says which release it is, such as `public/version.json`                                                                                             |
   | `spec`     | Only if the approved text should lie next to the code: a folder in the product, such as `spec`. Every finished release puts an exact copy there, `R2.json` for R2                |
   | `publish`  | Only if a push does not publish the product: the command that does. It starts in a fresh checkout too, so it also installs what it needs. It can run again after an interruption |
   | `minutes`  | How long one program may work on one step. 90 if you leave it out                                                                                                                |
   | `roles`    | Only to change the table above: for `techlead`, `developer` or `tester` a list of `program`, `model` and `effort`                                                                |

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
- **The programs ask for no permission inside of the container.** They can do whatever the container can, with the sign-ins and keys that you put into it. So give it only this product, and a push right to nothing else.
- The container has no rights on the computer: no root, no Docker, no folders of yours. Pi Roam answers only on this computer, to whoever has opened its link.
- Everything lasting is in the volume `home`. `docker compose down` keeps it, `docker compose down --volumes` deletes it with the sign-ins. Never use one volume in two containers at once.

## If it stands still

`docker compose logs pi-roam` names trouble of the connection to BAAG once. `baag status` says what comes next.

| What you see                                     | What to do                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No program could do the step                     | Usually a sign-in has ended. Sign in again as in step 3. The team lead goes on by itself, at the latest after four hours, or write to it                                                                                                                                                                                                                                                                                        |
| A program has reached its limit                  | Nothing. The other one takes over or the work waits. After you have bought more, delete `~/.baag/limits.json`                                                                                                                                                                                                                                                                                                                   |
| Published, and BAAG does not say **Implemented** | Open the version address. It has to name this release and its edition                                                                                                                                                                                                                                                                                                                                                           |
| The push was refused                             | The answer says why. Usually the container has no right to push to the branch, or a hook of the product refuses. Then run `baag finish`                                                                                                                                                                                                                                                                                         |
| Blocked, because programs gave no answer         | Sign in again or look at the reason. Then send the release again in BAAG                                                                                                                                                                                                                                                                                                                                                        |
| Submodules cannot be fetched                     | Publish the commit in the submodule. If its address has changed, set it in `~/product`: `git config 'submodule.NAME.url' ADDRESS`. If the container has fetched it before, go to its folder inside of `~/.baag/tree`. Only if `git --git-dir=.git remote get-url origin` names the earlier address of the submodule, run `git --git-dir=.git remote set-url origin ADDRESS` there. Then send the release again if it is blocked |

If the container gets another project, another clone, or a studio that was put back from a copy and gave the number to another text, it begins the release anew. After an update of the container the work goes on where it stopped. A release that is already published is not built again. The earlier commits stay in `~/product` on a branch such as `baag/earlier-2-…`.

You can run each `baag` command yourself in the container. Only one works at a time.

## Development

`tests/pi-roam.test.ts` plays whole releases with stand-ins for the programs, a real BAAG and real Git.
