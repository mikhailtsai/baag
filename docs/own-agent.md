# Bring your own agent

[Runner setup](delivery/local.md) · [Agents](delivery/agents.md) · [Running version](running-version.md) · [Security](../SECURITY.md)

An agent can be any program: a script, a command line tool or a Docker image with your compiler, tests and coding model. BAAG gives it the approved work and the exact examples, and records what it answers. What happens inside is yours: which repository it reads, which model it calls, which keys it has. BAAG passes no keys to it and never asks for them.

There are two roles. An **own agent** prepares and builds. An **own checker** verifies every example. They are two separate connections, so an author never confirms their own work. One program may serve both roles.

## Connect a program

1. Write a program that answers the [contract](#the-contract) below and answers `--version` with one line.
2. On its machine, in a BAAG checkout after `npm ci`, name it by an absolute path and test it.

```sh
export BAAG_RUNNER_COMMAND=/srv/agents/team-agent
npm run runner -- agent --check
```

3. Under **Connections → Runners** copy the project URL and use **Invite runner** twice, for `team-agent` and `team-checker`. Start each role in its own terminal and paste its invitation.

```bash
read -rs -p 'Invitation ' BAAG_RUNNER_TOKEN
BAAG_RUNNER_TOKEN="$BAAG_RUNNER_TOKEN" npm run runner -- agent "$PROJECT_URL" team-agent
```

```bash
read -rs -p 'Invitation ' BAAG_RUNNER_TOKEN
BAAG_RUNNER_TOKEN="$BAAG_RUNNER_TOKEN" npm run runner -- checker "$PROJECT_URL" team-checker
```

4. Pair each one in the studio by its fingerprint and code, and [create an agent](delivery/agents.md#define-the-agents) for it. Then authorize work by hand or [on every release](automatic-delivery.md).

An attempt lasts at most ten minutes. If your program needs longer, set `BAAG_RUNNER_MINUTES`, 10 to 240, before pairing. The owner sees the limit when pairing. A new version line or a new limit needs a new pairing.

## Connect a Docker image

Either way works. Choose by where Docker should be.

**The program starts your image.** The runner stays on the machine, and each attempt gets a fresh container. Save this as the program from step 2:

```sh
#!/bin/sh
exec docker run --rm -i --env-file /srv/agents/team.env registry.example.com/team/agent:7 "$@"
```

If an attempt is cancelled, the runner stops this script, not the container. Give the program in the image its own time limit.

**Your image contains the runner.** Build the runner image once and add your tools. Nothing on the machine needs Docker access from inside.

```sh
docker build --target runner -t baag-runner .
```

```dockerfile
FROM baag-runner
USER root
RUN apk add --no-cache git
COPY team-agent /usr/local/bin/team-agent
USER node
ENV BAAG_RUNNER_COMMAND=/usr/local/bin/team-agent BAAG_RUNNER_MINUTES=60
```

```sh
read -rs -p 'Invitation ' BAAG_RUNNER_TOKEN
export BAAG_RUNNER_TOKEN
docker run -it --name team-agent -v team-agent:/state --env-file /srv/agents/team.env -e BAAG_RUNNER_TOKEN \
  registry.example.com/team/agent:7 agent "$PROJECT_URL" team-agent
```

The volume keeps the runner's identity. Later starts need no invitation. On `localhost` add `--network host`. Give the checker its own container and volume.

## The machine check

Before it gets work, and every six hours, the runner starts your program with `--version` in an empty folder. The line must be the one you paired, and nothing may keep running afterwards. The studio shows what was verified. If the runner is not in a container, the studio shows that isolation is not verified, and the owner decides whether to give it work.

## The contract

For each attempt the runner starts the program without arguments in an empty folder. The program reads one JSON object from standard input, writes one JSON object to standard output and exits with code 0. Standard error is discarded, so write your own log. An answer has at most 600,000 characters.

Every task has `format: "baag-task-1"` and a `phase`.

| Phase | Role | What comes in | What goes out |
| --- | --- | --- | --- |
| `design` | agent | `name`, `area`, `items` to work on, `context` to read, `instructions` | `{"brief": "…"}` up to 8,000 characters |
| `build` | agent | `name`, `lang`, `briefs`, `checks`, `rules`, `removed` titles, `instructions`, and `repair` after a failed check | `{"reference": {…}, "summary": "…"}` |
| `verify` | checker | `checks` and `result`, which is what the build answered | `{"checks": [{"key": "…", "passed": true, "evidence": "…"}]}` |

- **A check** has a `key`, the `label` of the action and the `expected` outcome from the specification.
- **A reference** says what was built. `kind` is a lowercase word such as `commit`, `image` or `package`. `id` has no spaces. `url` is optional, HTTPS only, without a query or a password. BAAG shows it and never opens it.
- **A verdict** names every key exactly once. A missing or unknown key fails the check. A failed example goes back to the agent as `repair.finding` with your `evidence`, up to 500 characters.
- **An open question.** Instead of a brief, answer `{"clarification": {"item": "ID", "question": "…"}}` with the ID of an assigned item. BAAG opens a branch with your question for the owner and holds the dependent work.

Any other answer, an error code or a timeout fails the attempt. Repeats follow the usual limits.

```js
#!/usr/bin/env node
import { readFileSync } from 'node:fs'

if (process.argv[2] === '--version') {
  console.log('team-agent 1')
  process.exit()
}
const task = JSON.parse(readFileSync(0, 'utf8'))
const answer = {
  design: () => ({ brief: 'Build ' + task.area + ': ' + task.items.map((i) => i.title).join(', ') }),
  build: () => ({ reference: { kind: 'commit', id: buildAndPush(task) } }),
  verify: () => ({
    checks: task.checks.map((c) => ({ key: c.key, passed: tryExample(task.result.reference, c) })),
  }),
}
console.log(JSON.stringify(answer[task.phase]()))
```

## What BAAG does and does not know

It knows the reference, the summary and the verdict for each example. It has never seen the source and cannot repeat the check, so the result is as good as your checker. The interface shows it that way.

It does not know whether your agent also deployed the result. Deploying is up to you. If you want the studio to show which version runs, [report it](running-version.md).

## Rights and secrets

- The program runs with the rights of the account that starts the runner. The temporary folder is not a sandbox. Use a container, a separate account or a separate machine for anything you do not trust.
- The program inherits that account's environment, except names that start with `BAAG_`. So it never sees an invitation or the runner's settings.
- Specifications contain text written by people and models. Treat it as data. Never pass it to a shell.
- Neither the studio, a release nor a model can choose or change the program. Only the machine's operator can.
- If the answer contains the value of `ANTHROPIC_API_KEY` or `BAAG_BLOCKED_OUTPUT`, the runner withholds it. Do not rely on this. Keep secrets out of the answer.
