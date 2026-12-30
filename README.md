# BAAG — Business as a Graph

[Describe a product](docs/describe.md) · [Install and back up](docs/install.md) · [BAAG’s own specification](spec/approved/README.md) · [Contributing](CONTRIBUTING.md) · [Apache 2.0](LICENSE)

BAAG helps a team say exactly how a product works before it is built. You describe processes, rules, screens and examples in plain words. BAAG links them, shows what is missing, lets you try the rules and keeps every approved version. Agents or people of your choice build one release after another, and BAAG shows how far they are.

![Forma Studio shows the rule that returns a credit at 120 minutes](docs/images/forma.png)

## How it works

1. **Describe a process.** Answer one question at a time: who acts, what happens next, what can go wrong, which rule decides. You need no AI, code or machine.
2. **Work through what is missing.** Exact checks find a step nobody performs, a rule without an example at its boundary, a combination without an answer. Each gap opens its fix right there.
3. **Try the rules.** Change 120 minutes to 119 and see who loses a credit and why.
4. **Approve.** The owner sees what is open, explained and planned, and signs in person. An approved version never changes.
5. **Follow the work.** The approved release goes into development at once. A [ready container](integrations/pi-roam/README.md) or any other executor splits it into tasks, and BAAG shows who works on what. It is implemented when the product itself names exactly this release.

An [MCP agent](docs/mcp.md) can do steps 1 and 2 with you. It can never approve.

Start with the [short guide for the person who knows the business](docs/describe.md).

## Install

You need a Linux computer with Docker and a current Compose plugin, curl, GNU tar and sha256sum. Run this in a new directory:

```sh
(
  set -eu
  version=0.6.0
  base=https://github.com/mikhailtsai/baag/releases/download/v$version
  for file in SHA256SUMS baag-$version.tar.gz baag-$version.cdx.json
  do
    curl -fLSsO "$base/$file"
  done
  sha256sum -c SHA256SUMS
  tar -xzf baag-$version.tar.gz
  cd baag-$version
  ./baag up
)
```

Open [the studio](http://localhost:7410). The first person to register becomes the administrator. Choose **Describe a process**, or look at the [example product](http://localhost:7410/?example=studio&lang=en#view=tour) without signing in.

[Version 0.6.0](https://github.com/mikhailtsai/baag/releases/tag/v0.6.0) includes the built UI and runtime dependencies. Docker pulls the base image on first use. You need neither Node.js nor a paid model. Run later commands inside `baag-0.6.0`: `./baag status` checks the installation and `./baag stop` stops the studio.

If you already have an installation, [back it up and read how to upgrade](docs/install.md#upgrade-or-roll-back) first. For another computer or a private HTTPS address, [follow these steps](docs/self-hosted.md) before you create accounts. To run the newest code instead, use a checkout and `./baag up` there. The documents in a branch describe its code, which can do more than the published version: the [release history](CHANGELOG.md) lists it under **Unreleased**. The archive has the documents of its own version.

## See BAAG describe itself

Open `http://localhost:7410/baag-project.json` in your own running studio and save the file. Then choose **Start with → Import snapshot or history (JSON)** and select it. One file brings every approved release that this studio names. A blocked edition has the text of the last one, and a release without a recorded time has the date of the one before. The version address of the project can be that of the same studio, `http://localhost:7410/version.json`, if it runs at this port, and the next approval is the release after the one it names. **Compare** shows what changed between two of them. [How to continue the project](spec/approved/README.md#continue-the-baag-project). [What changed last](spec/proposals/README.md).

## From a release to the product

Releases are built one after another. An [executor](docs/work.md) that you connect gets what changed since the last implemented release, reports its tasks and builds them on its own machines, with its own accounts and models. If the release cannot be built as described, it is blocked with a reason, and you correct it in itself. The next release can be approved once the product [names the current one](docs/running-version.md) at its version address.

**BAAG ends at the project.** It describes, records and shows. It starts no agents, holds no keys to your code or servers and publishes nothing.

[Operating guide](docs/operations.md) covers recovery, project history and usage limits.

## Review a change with a decision model

Open **What is missing** on a draft or candidate. BAAG prepares questions locally, for example whether the text of a rule agrees with its table, whether two requirements that belong together contradict each other after a change, and whether the outcome of a failure is missing. An MCP client can read the findings with `review` and share `semantic.ownerUrl`. Only the owner can preview and send a batch in the browser.

In [Connections → Models](http://localhost:7410/?setup=models), the installation administrator can assign [JEV](https://api.typesafe.ai/docs), Gemini Decision or [another service with the same API as JEV](docs/semantic-review.md#other-decision-models) to checks, and DeepSeek V4.1 Flash through [OpenCode Go](https://opencode.ai/docs/console/go/) to drafts. External calls start disabled on a fresh installation. Optional daily limits apply **per project, provider and model**, reset at **00:00 UTC** and include connection tests and failed attempts. A batch costs one attempt. Provider billing and subscription limits apply separately.

Review is advisory by default. The owner can require a semantic review in **What is missing → Project review policy**. A strict candidate with conflicts or incomplete evidence needs further work or a recorded personal review. Formal issues still block release. [Review workflow and examples](docs/semantic-review.md). The executor can also [read the whole version](docs/spec-review.md) before you approve it.

## Explore a large map

**Architecture** shows responsibilities and handoffs. **Processes** shows where work stops and why. **Actors**, **Data** and **Dependencies** trace who acts, what changes and what else relies on a decision. **Full graph** keeps every item. The [BAAG example](docs/model/refactoring.md#read-a-snapshot) shows how to author these views.

## Languages

The interface is in English and Russian. Each project has its own language for its content. Documents in this repository are in English. Earlier Russian notes are in the [archive](docs/archive/README.md).

## Development

[Modules](docs/modules.md) explain which part of the studio decides what. Use Node.js 24.10 or newer.

```sh
npm ci
npm run build
npm test
docker compose -p baag-test -f compose.test.yaml run --rm --build test
```

`npm run spec` checks that approved releases are intact and that the proposal has no unexplained gap. See the [release notes](CHANGELOG.md), [contributor checks](CONTRIBUTING.md) and [private vulnerability reports](SECURITY.md).
