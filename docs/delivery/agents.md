# From a release to a checked build

[Русский](agents.ru.md) · [Module map](../modules.md) · [Combined specification](../model/refactoring.md) · [Runner commands](local.md)

These instructions cover the self-hosted 0.2.0 source tree. An owner can keep a project at any of the following stages. A new installation starts in the first row. Every specification release still requires a personal decision in the studio. An MCP client can propose changes, prepare the presentation and inspect delivery.

| Owner's choice | What the next approval authorizes | What can stay offline |
| --- | --- | --- |
| **Save specification only** | Store the release and make its plan available for preview. | All runners, planner and reviewer |
| **Review, then wait for my acceptance** | Save a backlog revision, run a separate check and wait for **Accept reviewed tasks**. | All runners |
| **Move checked tasks to Ready** | Accept the frozen revision on a successful check. | All runners |
| Automatic delivery with **Through verification only** | Prepare, assign, build and verify. Keep the result inside BAAG. | Publication hosts |
| Automatic delivery with a target | Also verify an installed copy, publish and check the chosen address. | Unused adapters |

Use **Implementation → Release backlog** to set the first three modes. Use **Automatic delivery** for the last two. A delivery policy includes automatic preparation. Changing the default applies to future approvals. To prepare an existing local release, choose **Prepare backlog**. To start its work separately, review the recipients and choose **Start work**. A historical import cannot start work.

## Try it with a school exercise

In new plans each domain owns its work items. Referenced project participants, decisions and module descriptions appear as **Read-only context**. They cannot qualify an agent for an area. Unassigned requirements stay visible in a separate brief. Previously accepted plans retain their original scope and fingerprint.

1. Start the [studio](../install.md). Choose an English or Russian interface independently of the project's content language. Add a rule for retrying an exercise and specify the points before and after the retry as a concrete example.
2. Set the backlog policy to manual, approve the specification and inspect the tasks. A local plan creates an area brief per product area, a build and a browser check. The brief includes the rules and examples in its area. The build depends on the briefs and the check depends on the exact output.
3. Inspect coverage, explicit cases, removals and dependencies. Click **Accept reviewed tasks**. With zero runners, the work is ready and costs zero execution starts. A new plan revision resets acceptance. The previous revision remains in history.
4. For a first run on invented data, connect a local example builder and a browser runner as described below. Select the profiles for both roles. Check **Assignment preview** and start the run. A submitted build still needs an independent browser result. The local builder demonstrates authored examples. Use Pi or Claude Code to generate a new implementation.
5. For later releases, select **Through verification only**, then choose the development and browser machines and their agent versions. Review the recipients on the release confirmation screen. After signing, close the tab. The studio advances the cycle as long as it and the necessary workers are running.
6. Add a [website](../automatic-delivery.md), [GitLab Pages deployment](../automatic-delivery.md) or [application server](../product-service.md) when ready for unattended publication. A private server target needs a dedicated DevOps runner. A built-in website uses the studio's publisher on a separate origin.

## Invite one machine

In **Connections → Runners**, use **Invite runner**, give it the key `local-dev-runner` and the tag `dev`, then confirm as owner. Copy the invitation once. From the matching checkout or package on a Linux Docker host, run the command from the studio. Replace the sample project link with the actual one.

```sh
./runner/install.sh 'http://localhost:7410/?project=PROJECT_ID' local-dev-runner
```

Paste the invitation into the hidden prompt. The key name and project URL are public identifiers. The random invitation is sensitive. It expires in ten minutes and can register one key. The studio stores a digest. A successful registration only requests admission. Match the terminal fingerprint and enter the eight-digit code in **Connect runner**. Cancel an unused invitation or revoke the pending request if anything differs.

The script builds the local example client and runs it in the foreground. It keeps the identity in the Docker volume `baag-runner-local-dev-runner`, uses a read-only root, a temporary filesystem and no Docker socket. The example allows one CPU and 512 MiB. On Linux, a localhost link uses host networking. For remote hosts use the canonical HTTPS link. Do not pass a localhost link to a different computer. Pick different keys for simultaneous containers on one host.

After stopping the process, wait for the previous heartbeat to expire (45 seconds) and reuse its identity.

```sh
BAAG_RUNNER_PAIRED_ONLY=1 ./runner/install.sh 'http://localhost:7410/?project=PROJECT_ID' local-dev-runner
```

The studio volume and each runner volume are separate. Back up the [studio](../install.md#backup-and-restore) before upgrading. To retire the example, drain its work, confirm cleanup, revoke the key and stop the container. Remove only its own identity volume if you have finished with it.

## Add the browser, Pi, Claude Code or DevOps

Use a separate invitation per client. Install its [dependencies](local.md) on a trusted host. Build the verifier once with `npm run runner:browser`. The verifier launcher needs its own Docker engine. Never expose the engine socket to the studio or a generated application. The following Bash example reads an invitation without putting it in history.

```bash
read -rs -p 'Invitation ' BAAG_RUNNER_TOKEN
BAAG_RUNNER_TOKEN="$BAAG_RUNNER_TOKEN" npm run runner -- browser 'http://localhost:7410/?project=PROJECT_ID' qa-runner
unset BAAG_RUNNER_TOKEN
```

For another client replace `browser` with `pi`, `claude`, `local` or `devops` and use its matching key. A private mounted file at `BAAG_RUNNER_TOKEN_FILE` also works. On subsequent starts omit the invitation, keep the same arguments and private state directory, and set `BAAG_RUNNER_PAIRED_ONLY=1`. A changed client profile needs a new admission. Use a fresh runner key after revocation.

## Define the agents

Under **Versioned execution agents** choose **Create agent**. Example profiles for a small team follow.

| Key | Client | Operations | Access |
| --- | --- | --- | --- |
| `developer` | Pi or Claude Code | Prepare area briefs, build | Approved development machines. Enable repository access only for an explicit [Git selection](../repository.md). |
| `example` | Local rules and examples | Prepare area briefs, build | A local example machine |
| `qa` | Browser | Verify | Browser machines |
| `publisher` | DevOps | Deploy | A specific target and its operator-managed account |

Select exact machine identities. Tags only narrow the set. The owner can save an unassigned agent before enrollment. Add machines by creating its next version. Choose a priority (1 first), a concurrency limit and optional area item IDs for a brief-only specialist. The selector uses priority, existing assignment count in that plan and a stable key. It fixes the agent before waiting for a free machine. The server repeats the selection in the transaction and rechecks the recipient on every new grant. A paused order can be revised explicitly. Revocation interrupts affected execution and preserves the evidence.

### Access and skills

Set `BAAG_RUNNER_ACCOUNT` to a non-secret label such as `school-dev` on a dedicated client, then select the same label on the agent. A label describes credentials configured by the operator for that process. It never supplies credentials by itself. Keep accounts with different privileges on separate OS identities or isolated machines. Use the maximum permitted scope on the host as a second boundary. Pin a host model with `BAAG_RUNNER_MODEL`. The studio checks the requested model against the host's declaration. Coding fees use the runner's account.

Store GitLab publication credentials on the DevOps machine in the [protected token file](../automatic-delivery.md). Only the deployment adapter uses them for its configured host, project and branch. Pi and Claude Code get a fresh directory and home with selected provider files on each attempt. They run as trusted local executables with tools disabled. This alone does not sandbox a compromised executable. Browser and fixed-image repository checks use disposable containers. Use separate trusted hosts for untrusted inputs and privileged deployment.

Write instructions and versioned text skills on the agent. A host operator can also point `BAAG_RUNNER_SKILLS` at an absolute path to a JSON file owned by the operator, with no group or world write permission.

```json
[
  {"key":"lesson-copy","version":"1","body":"Use the approved terms for correct and incorrect answers."}
]
```

Only metadata and a digest of the trimmed body go to the studio. Verify those with the operator before selecting a host skill. The client rechecks the file before passing the text to the coding provider. Changes require a fresh pin. The runner ignores global plugins and never follows a studio-supplied skill path. Keep secrets out of instructions, skill text and task reports.

## Read results and recover

- The project status links to **Implementation**. An idle queue can mean missing agent coverage, dependencies, a concurrency limit, an offline machine, an occupied resource or an exhausted budget. A blocked release remains visible.
- A job records the selected version, starts, submitted artifact digest, failure and evidence. The signed client can include a brief report. A repository build may also report an HTTPS merge request or pull request against its pinned base. BAAG displays the reference as owner-only text. It cannot establish that a merge happened. The built-in repository tool creates a separate local branch on operator request. It does not open external merge requests automatically.
- A GitLab permission denial leaves earlier verification intact. Correct the host permission and retry deployment. If a write may have succeeded, the adapter checks remote state before another write. A lost worker with an unconfirmed cleanup remains quarantined. Inspect the machine before clearing its slot.
- The MCP tools `versions` and `delivery` expose the project status and paginated tasks. They cannot invite machines, change grants, launch work or approve a release.

## Verification and limits

The independent local reviewer checks plan identity, coverage, dependencies, removals and executable criteria against frozen inputs. Semantic review of product intent is a separate consented operation. The 0.2.0 adapters cover static sites, selected repository files and the supported application contract. A host's capability report is operator-supplied evidence. Hardware attestation, a general secret vault, arbitrary shell agents and unattended merge request creation are outside these adapters.

Run `npm test` and `npm run build`, then `npm run test:browser`, `npm run test:enrollment`, `npm run test:self-hosted`, `npm run test:product` and `npm run test:hosts`. The host test also needs OpenSSL. `npm run test:harness` uses real installed clients with a synthetic loopback provider.
