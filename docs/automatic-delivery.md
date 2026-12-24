# From approval to a verified result

[Installation](../README.md) · [Runner setup](delivery/local.md) · [Own agents](own-agent.md) · [Running version](running-version.md)

**Automatic work starts disabled.** A project owner can authorize a fixed set of runners before the first release. After that, personally approving a release also starts the work: plan, area tasks, build and an independent check. You can close the browser. Keep the studio and the runners running. An MCP client can prepare the release and read progress. It cannot sign or change permissions.

**BAAG ends at a verified result.** How a product is published differs from project to project, so BAAG has no built-in way to do it, no keys for it and no say in it. Your pipeline, your agent or a person takes the verified result from here. To see in the studio which version runs, let the project [report it](running-version.md).

For unattended operation, configure [background runners on Linux](delivery/services.md).

## Set up before the first release

1. [Start the studio](self-hosted.md), create a project, register the owner’s passkey and invite editors or viewers. Configure optional studio models under **Connections → Models**. Coding clients use their own accounts on their own machines. Their charges are independent of the studio’s model limits.
2. Under **Connections → Runners**, copy the project URL and invite each runner. On each trusted machine use the same [unpacked release](install.md#try-unattended-work-on-one-machine) or run `npm ci` in a matching source checkout. Pair each [runner](delivery/local.md#pair-a-machine) by checking its profile, fingerprint and code. Then [create its agent](delivery/agents.md#define-the-agents).
3. In **Automatic work → Set up work on release**, choose who builds and who verifies. Add compatible backups and coding instructions if needed. Check the source scope, recipients and provider costs. Confirm as the owner. Existing releases stay untouched.
4. Write the specification in the UI or via MCP. Add 1–500 executable outcomes, such as the examples in **Forma Studio**. A change in the settings invalidates an outstanding signature request. Open **Implementation** to see the release, stage, missing roles and errors.

| Who builds | Who verifies | What the result is |
| --- | --- | --- |
| `pi` or `claude` with an authenticated client, optionally [selected Git files](repository.md). CLI tools are disabled. | `browser`: disposable Chromium in Docker without a network. Build it once with `npm run runner:browser`. | A page or a source package that BAAG stores and can compare byte by byte |
| `local`, the model-free renderer of the examples, for a rehearsal | `browser` | A demonstration page |
| `agent`: [your own program or image](own-agent.md) with your tools, repository and keys | `checker`: your own program, connected separately | A reference such as a commit or an image, with a verdict for every example |

Write optional coding instructions on the [agent](delivery/agents.md#define-the-agents). The coding provider can read them. A runner that was paired earlier with `BAAG_RUNNER_INSTRUCTIONS` keeps them. Start it with the same value. Never put secrets into instructions, examples or build inputs. Use `BAAG_RUNNER_RESOURCES` to name exclusive shared resources. The operator must represent shared hardware consistently across projects.

## What happens after approval

The release and the pending work are recorded together. A server loop recovers after a restart, reviews the plan, dispatches area tasks, the build and the check. Each task has at most three starts. A newer release supersedes pending work. Turning automation off stops future assignments. A verified result stays in the history with its release, digest or reference, and evidence.

| Symptom | Recovery |
| --- | --- |
| Missing runner | Restart the approved machine or confirm **Replace runner** for an eligible machine with the same scope. Resolve quarantine first. |
| A business question | Answer it in the branch that BAAG opened, then approve the next release. |
| The check failed three times | Read the finding in **Implementation**. Correct the specification or the agent, then approve a new release or start the work by hand. |

An own agent may deploy as part of its work. BAAG does not know this and never says so.

Browser examples cover declared outcomes only. For independent checks run `npm test`, `npm run test:browser`, `npm run test:hosts` and `npm run test:self-hosted`.

## If you used publishing in 0.3 or earlier

The built-in website, GitLab Pages and the application server are gone. Before you upgrade:

1. Set up your own way to publish, for example a job in your pipeline. The old website address stops answering after the upgrade.
2. [Back up](install.md#backup-and-restore) the studio. Take a last copy of an application server's own data with the tools of the old version. BAAG 0.4 does not read or delete that data.

The upgrade turns off automatic work in every project that had a publishing target, pauses its running work and revokes `devops` runners and agents. It never reads an old permission as a new, smaller one. Turn automatic work on again under **Implementation**. Projects that used **Through verification only** continue without a change.

- A paused build resumes under **Implementation** with the same builder and browser. An unfinished build for the application server is cancelled. Publish a new release to build again.
- A checked copy in the studio stays. If an application server version was in use instead, the local copy before it returns as unconfirmed. **Recheck installation** opens it.

Specifications, releases, results and history stay.
