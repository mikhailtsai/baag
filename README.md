# BAAG — Business as a Graph

[Describe a product](docs/describe.md) · [Install and back up](docs/install.md) · [BAAG’s own specification](spec/approved/README.md) · [Contributing](CONTRIBUTING.md) · [Apache 2.0](LICENSE)

BAAG helps a team say exactly how a product works before it is built. You describe processes, rules, screens and examples in plain words. BAAG links them, shows what is missing, lets you try the rules and keeps every approved version. If you connect machines, it can also build, check and publish the result.

![Forma Studio shows the rule that returns a credit at 120 minutes](docs/images/forma.png)

## How it works

1. **Describe a process.** Answer one question at a time: who acts, what happens next, what can go wrong, which rule decides. You need no AI, code or machine.
2. **Work through what is missing.** Exact checks find a step nobody performs, a rule without an example at its boundary, a combination without an answer. Each gap opens its fix right there.
3. **Try the rules.** Change 120 minutes to 119 and see who loses a credit and why.
4. **Approve.** The owner sees what is open, explained and planned, and signs in person. An approved version never changes.
5. **Build it, if you want.** Connected machines plan, build, check every example in a browser and publish. The default is to save the specification and start nothing.

An [MCP agent](docs/mcp.md) can do steps 1 and 2 with you. It can never approve.

Start with the [short guide for the person who knows the business](docs/describe.md).

## Run this version

You need Docker with Compose. Run `./baag up` in this checkout and open [the studio](http://localhost:7410). The first person to register becomes the administrator. Choose **Describe a process**, or look at the [example product](http://localhost:7410/?example=studio&lang=en#view=tour) without signing in.

If you already have an installation, create and verify a [backup](docs/install.md#backup-and-restore) first.

### See BAAG describe itself

Choose **Start with → Import snapshot or history (JSON)** and select [`spec/baag-project.json`](spec/baag-project.json). One file brings the five approved releases and the open proposal for R6. **Compare** shows what R6 changes. [What is in R6](spec/proposals/README.md).

## Install the packaged version 0.1.0

Version 0.1.0 is the last packaged release. Use a new directory on a Linux host with Docker and a current Compose plugin, curl, GNU tar and sha256sum. The [v0.1.0 distribution](https://github.com/mikhailtsai/baag/releases/tag/v0.1.0) includes the built UI and runtime dependencies. Docker pulls the base image on first use. You can start without installing Node.js or connecting a paid model.

```sh
(
  set -eu
  base=https://github.com/mikhailtsai/baag/releases/download/v0.1.0
  for file in SHA256SUMS baag-0.1.0.tar.gz baag-0.1.0.cdx.json
  do
    curl -fLSsO "$base/$file"
  done
  sha256sum -c SHA256SUMS
  tar -xzf baag-0.1.0.tar.gz
  cd baag-0.1.0
  ./baag up
)
```

Run subsequent commands inside `baag-0.1.0`. Use `./baag status` to check the installation and `./baag stop` to stop the studio. For [installation from source, upgrades and recovery](docs/install.md) or [a private HTTPS address](docs/self-hosted.md), follow the linked steps before creating accounts.

## Deliver a working product

Open **Implementation** to preview the work for a released specification. The plan groups requirements by area, shows changes and identifies missing runners. Manual mode leaves work on hold until the owner authorizes it.

For a quiz or calculator with progress saved between visits, choose the [application server](docs/product-service.md). This target runs an isolated server function with its own SQLite database and verifies updates at the product address. Each browser has a separate 30-day identity. The application server is optional.

To go from approval to a verified static website, [configure automatic delivery](docs/automatic-delivery.md) before the first release. Select development and browser runners, backups and a dedicated website or GitLab Pages target. Once the owner approves the specification, the server handles the plan, build, browser checks, installation and publication. Track blocked steps and retry deployment from **Implementation**.

Use **Connections → Runners** to pair [Pi](https://github.com/earendil-works/pi), [Claude Code](https://code.claude.com/docs/en/headless), or the model-free example builder. A separate browser runner checks the result in a disposable Docker container. The owner chooses the machines and authorizes the run. [Runner setup and limits](docs/delivery/local.md) covers local accounts, optional remote machines, retries, and isolation.

For an offline rehearsal of an exported example, use a [source checkout](docs/install.md#install-from-source), Node.js 24.10 or newer and Docker. The commands write a new HTML file and leave project history untouched.

```sh
npm ci
npm run runner:browser
npm run rehearse -- spec/approved/R5.json /tmp/baag-r5.html en
```

For a checked build, an owner can authorize a separate installation. A browser runner verifies the installed copy before it opens to the team. Try **Local rules and examples** with Forma Studio to book and cancel a class and check the local credit balance. Compare verified screens or request a design change on a new specification branch. Generated source is available as an owner-only download.

An operator can attach [selected Git files](docs/repository.md), pin an offline build image and create a review branch in the product repository. An owner can also [publish a static site](docs/self-hosted.md#optional-website-for-visitors), check its status, restore the previous publication or take it offline. This static target serves files only.

[Operating guide](docs/operations.md) covers the private target, recovery, project history, resource reservations and usage limits. The [R5 implementation review](docs/quality/r5.md) records what was checked.

## Review a change with a decision model

Open **What is missing** on a draft or candidate. BAAG prepares questions locally, including comparisons between a rule and its tested boundaries, missing failure and retry outcomes, and whether a prototype could help. An MCP client can read the findings with `review` and share `semantic.ownerUrl`. Only the owner can preview and send a batch in the browser.

In [Connections → Models](http://localhost:7410/?setup=models), the installation administrator can assign [JEV](https://api.typesafe.ai/docs) or Gemini Decision to checks, and DeepSeek V4.1 Flash through [OpenCode Go](https://opencode.ai/docs/console/go/) to drafts. External calls start disabled on a fresh installation. Optional daily limits apply **per project, provider and model**, reset at **00:00 UTC** and include connection tests and failed attempts. A batch costs one attempt. Provider billing and subscription limits apply separately.

Review is advisory by default. The owner can require a semantic review in **What is missing → Project review policy**. A strict candidate with conflicts or incomplete evidence needs further work or a recorded personal review. Formal issues still block release. [Review workflow and examples](docs/semantic-review.md).

## Explore a large map

**Architecture** shows responsibilities and handoffs. **Processes** shows where work stops and why. **Actors**, **Data** and **Dependencies** trace who acts, what changes and what else relies on a decision. **Full graph** keeps every item. The [BAAG example](docs/model/refactoring.md#read-a-snapshot) shows how to author these views.

## Languages

The interface is in English and Russian. Each project has its own language for its content. Documents in this repository are in English. Earlier Russian notes are in the [archive](docs/archive/README.md).

## Development

[Modules](docs/modules.md) explain how the studio and the runners work together. Use Node.js 24.10 or newer.

```sh
npm ci
npm run build
npm test
docker compose -p baag-test -f compose.test.yaml run --rm --build test
```

`npm run spec` checks that approved releases are intact and that the proposal has no unexplained gap. See the [release notes](CHANGELOG.md), [contributor checks](CONTRIBUTING.md) and [private vulnerability reports](SECURITY.md).
