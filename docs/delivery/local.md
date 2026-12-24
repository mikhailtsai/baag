# Run an offline build

[Installation](../../README.md#run-this-version) · [Target architecture](../archive/ru/delivery/runners.md)

On Linux you can [run an approved profile in the background](services.md) after pairing.

These instructions describe manual mode. To start the entire cycle when the owner approves a release, configure [automatic work](../automatic-delivery.md).

Use this profile on a trusted development installation. Without a Git selection it produces **one self-contained HTML application**. For a multi-file product see [repository builds](../repository.md). It leaves your checkout, production credentials and deployed services alone. To build with your own tools or image, [bring your own agent](../own-agent.md). A specification release remains an immutable snapshot. A separate owner decision authorizes work on the current release.

## Choose a result

| Path | What runs | Data sent to a model |
| --- | --- | --- |
| Rehearsal | Fixed renderer for examples in an exported graph, followed by a disposable browser | None |
| Local example | The same renderer through the work queue, plus a browser runner | None |
| Pi or Claude Code | One design task per area, one application build from their briefs and a separate browser task | Selected release content including notes and examples, briefs, and prior output on a correction |
| Own agent | [Your program or image](../own-agent.md) for the briefs and the build, and your own checker | Whatever your program sends |

The two model clients are **alternatives for a given run**. Neither receives a shell command from the project. The shipped profile disables their tools and passes work through standard input in a temporary directory. It asks the assistant to generate source. Only the separate browser container runs that source. The owner reviews the result before any further use.

## Try without a release

Use Node.js 24.10 or later and Docker on Linux. Run from the repository root. The verifier image must be available on the machine running the browser worker.

```sh
npm ci
npm run runner:browser
npm run rehearse -- spec/approved/R3.json /tmp/baag-r3.html ru
```

The last command reads an exported graph, validates it, exercises its declared scenarios in Chromium and writes a new HTML file only on success. It refuses to overwrite a file. It has no studio session and makes no release or model request. Open the resulting file to try the examples. It illustrates declared behavior. It does not implement unrelated features in the graph.

## Pair a machine

1. Open [Connections → Runners](http://localhost:7410/?setup=runners) in your own project. Set up a passkey under **Settings**. Run `npm ci` in a trusted clone on each machine. Linux, Node.js 24 and Docker are the tested environment.
2. Choose **Invite runner**, name the runner, confirm as owner and copy the invitation. It works once, within ten minutes, for the runner with this name.
3. Under **Connect a machine** choose **Local rules and examples**, **Pi** or **Claude Code**. Run the commands from the page and paste the invitation at the hidden prompt. Leave that terminal open.

```bash
read -rs -p 'Invitation ' BAAG_RUNNER_TOKEN
BAAG_RUNNER_TOKEN="$BAAG_RUNNER_TOKEN" npm run runner -- pi "$PROJECT_URL"
unset BAAG_RUNNER_TOKEN
```

4. Compare the project, name, client version, configured model and full fingerprint with the terminal. Enter the eight-digit pairing code and confirm using your own passkey. The request expires after ten minutes or five incorrect codes. A code cannot start a job.
5. After acceptance the runner checks its machine. The studio shows the result and sends work only after a good one. If the check fails, fix the cause. The runner tries again after five minutes.
6. [Create an agent](agents.md#define-the-agents) for the runner. A connected machine has no work until you select an agent for it.
7. Build the verifier once with `npm run runner:browser`. Pair **Browser check** from another terminal with its own invitation. A second machine can run it. For a second trusted host, use [private HTTPS](../self-hosted.md) or a private tunnel to the same localhost origin, with the same port on both ends. For example, run `ssh -N -L 127.0.0.1:7410:127.0.0.1:7410 user@studio-host` from that host. Check that the tunnel is up and the host key and installation are correct. Keep the studio bound to loopback.
8. Each process owns an Ed25519 identity. To start it again, repeat the command with the runner's name as the last argument and without the invitation. The default private directory is `~/.local/state/baag`. Keep `BAAG_RUNNER_DIR` identical for runners sharing a machine. Never copy a running identity into an image. Each machine ID has one shared slot across projects in this installation. Separate state directories on the same host cannot be discovered automatically. Machine identity and client self-tests rely on a trusted operator.

To check prerequisites without joining a project, run `npm run runner -- pi --check`, `npm run runner -- claude --check` or `npm run runner -- browser --check`. It prints the same machine check that the studio shows. None validates a provider balance.

## Use an existing client

- **Pi** is the default choice. Install the [official coding agent](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/README.md) and configure its provider locally. [Pi Durable](https://earendil.com/posts/pi-durable/) is an experimental framework. The studio owns the durable task state.
- **Claude Code** runs the [official unmodified CLI in print mode](https://code.claude.com/docs/en/headless). Sign in directly on your machine. [Anthropic describes the conditions for user-owned login](https://code.claude.com/docs/en/legal-and-compliance). Each user supplies their own allowed credentials. BAAG never accepts Claude session credentials. A configured API key can change which account is billed. Check your [authentication method](https://code.claude.com/docs/en/authentication) and plan before running.
- To pin a specific model, prefix the pairing command with `BAAG_RUNNER_MODEL='model-id'`. Otherwise the CLI chooses its configured default. A profile change needs a new pairing. Use only trusted client configuration and a dedicated low-privilege OS account. The CLI itself runs on the machine. Tool restrictions and an empty working directory do not provide OS isolation.

Model requests use that client's account and policy. The JEV and drafting quotas under **Connections → Models** apply only to requests from the studio. Runner limits count started tasks, including interrupted attempts. They do not limit provider tokens, cost, or internal requests per invocation.

## Start and verify

1. Add concrete choices, table assertions or numeric samples. The profile accepts 1–500 cases. In **Implementation** inspect the release changes, area tasks, dependencies and runner availability. The second comparison uses the release behind the last browser-tested build. It does not describe what runs. The project can [report that](../running-version.md). An absent baseline is unknown.
   **Examples outside the browser check** lists the release examples without an executable case. Search by ID, title or text. A separate API or manual test may still cover the requirement. The read-only MCP tool `delivery` pages through these items in `uncovered`. Each `read` object pins `read_spec` to the same release.
2. Select the builder and machines. A missing browser can join later. Pause and resume with the newly assigned machine. A connected machine outside the authorized set cannot claim work. Only the owner can authorize or expand the scope. A newer release supersedes an unfinished run without authorizing the next one.
3. By default each task may start once. Optionally authorize up to three starts per task. A browser failure identifies the case, viewport width and failed step. A correction receives the previous source and diagnostic. Repeated failures can require a different machine. Pause to change machines or increase the one-start policy. Cancellation ends the run for that release.
4. Chromium checks the visible action and expected result at 1280 and 390 pixels. The check runs as a non-root user in a disposable container with no network or host mounts and a read-only root. The verifier has time, CPU, memory and process limits. The first tested case can include screenshots. The result carries the digest of the tested source. **Download source** returns plain text. Inspect and isolate generated code before running it. A passing check covers these inputs only. It does not certify general conformance, safety or readiness for production.

## Install after verification

Choose **Install locally** and a browser machine. Confirm the package and time window. The copy opens only after an additional browser check. For a first trial use the Forma Studio rules example and check cancellation at both sides of the refund boundary. The [operator guide](../operations.md) covers the difference between a built-in page and generated source, recovery, named resources, attempts and project retirement.

Pi and Claude Code can return one structured design question tied to a requirement from their assigned area. BAAG creates a branch with that question, blocks dependent work and preserves the release. Resolve the business choice in a new version. Independent areas can finish.

## When work stops

| Observation | Action |
| --- | --- |
| Missing or offline | Check the selected profile, assignment, clock and terminal. A runner stops receiving work after 45 seconds of silence. |
| Machine check failed | The row of the runner names the failed part. `npm run runner -- <client> --check` repeats the check on the machine. |
| Waiting for the machine check | The check runs for up to a minute. If it stays, update the runner to the revision of the studio. |
| Offer lost | An unconfirmed offer expires after 15 seconds without spending an attempt. |
| Work interrupted | A confirmed grant must be renewed within 60 seconds. A task has a hard ten-minute bound. An own agent can be paired with up to four hours. A separate presence poll never renews a grant. |
| Machine still busy | Stop the process and inspect its temporary environment. Use **Confirm cleanup** only after it is clean. A started task without confirmed cleanup keeps the slot quarantined. |
| Retry pending | First and second delays are 30 and 120 seconds. Two identical failures hold the run. A third start is the last. |
| Replaced or revoked | A revoked key cannot reconnect. Invite the runner again and use a new `BAAG_RUNNER_DIR` or a distinct name. |

Use the read-only MCP tool `delivery` to inspect the same plan and job states. It has no runner controls. To reproduce the signed loop after building the verifier, run `npm run test:runner`. With both CLIs installed, `npm run test:harness` uses temporary client homes and a synthetic loopback provider. No subscription or private project is needed.
