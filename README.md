# BAAG — Business as a Graph

[Русская версия](README.ru.md) · [Download v0.1.0](https://github.com/mikhailtsai/baag/releases/tag/v0.1.0) · [Installation and backups](docs/install.md) · [BAAG specification R5](spec/approved/README.md) · [Contributing](CONTRIBUTING.md) · [Apache 2.0](LICENSE)

BAAG lets a team describe a product, try its rules and approve changes in one place. Connect goals, processes, screens, decisions and examples in a versioned graph. Work in the browser or ask an MCP agent to prepare a branch and send a review link. The project owner signs the release in the browser.

**Try a decision before accepting it.** A studio refunds a class credit for cancellations at least two hours before class. Change 120 minutes to 119 to see who loses a credit and why. Ask a question or request a change while the scenario is open.

![Forma Studio shows the rule that returns a credit at 120 minutes](docs/images/forma.png)

**Delivery is optional.** Connect runners and choose a target before approval to have BAAG build, test and publish a website or a small [application with per-browser progress](docs/product-service.md). The [automatic delivery guide](docs/automatic-delivery.md) covers role assignment, backups and retries. A release with the default settings saves the specification and starts no work.

## Run 0.2.0 from this checkout

Use `./baag up` with Docker Compose, then open [the studio](http://localhost:7410). Keep the named data volume. On an existing 0.1.0 installation, create and verify a [backup](docs/install.md#backup-and-restore) before starting this version. Startup upgrades the database to schema 2. To return to 0.1.0 use its original backup and an empty volume.

Choose **Implementation → Release backlog** to prepare tasks without machines. The [setup guide](docs/delivery/agents.md) walks through a Docker runner, versioned agents, restricted host accounts, browser verification and optional publication. The GitHub download below is the previous packaged version.

### Continue developing BAAG itself

Create the first owner in 0.2.0, choose **Start with → Import snapshot or history (JSON)** and select [`spec/approved/R5.json`](spec/approved/R5.json). This one file contains the entire BAAG specification. Check **BAAG R5 · 482 items** and choose **Create project**. In **Specification → Map** inspect the modules and release paths. Connect MCP with a new token to work on the initial draft.

The snapshot is the source for a new project. Your first approval creates local R1. See the [import guide](spec/approved/README.md#continue-the-baag-project) and the [R5 implementation review](docs/quality/r5.md).

## Run locally

Use a new directory on a Linux host with Docker and a current Compose plugin, curl, GNU tar and sha256sum. The [v0.1.0 distribution](https://github.com/mikhailtsai/baag/releases/tag/v0.1.0) includes the built UI and runtime dependencies. Docker pulls the base image on first use. You can start without installing Node.js or connecting a paid model.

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

1. Open [Forma Studio](http://localhost:7410/?example=studio&lang=en#view=tour). Try the English cancellation example without signing in. You can also [explore its graph](http://localhost:7410/?example=studio&lang=en#view=map) and [preview a candidate](http://localhost:7410/?example=studio&review=1&lang=en).
2. Go to [first setup](http://localhost:7410/?setup=mcp). Choose **Create a project for an agent**. The first user on an empty installation becomes its administrator. Projects start empty by default. Choose **Example · Forma Studio (English)** for a copy or import a JSON snapshot. Keep this installation on loopback.
3. Choose the language for new project content. The sidebar controls your interface language. English is the default and fallback. The studio example stays in English with either English or Russian menus.
4. Connect your client under **Connections → MCP agent**. Store the token privately. Ask the agent to call `versions`, review the current specification, and propose a change on a branch. You can also edit in the browser. Paid models are optional.
5. Use **Scenarios** to try the requirements. Check the candidate overview and complete comparison. Only the owner can approve, with a personal passkey. Approval freezes the specification and closes included branches.

Before building a candidate, select branches and choose **Try before building**. Compare the working draft and its base at phone and desktop widths. The MCP tool `preview` provides project links for the same revisions.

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

[Operating guide](docs/operations.md) covers the private target, recovery, project history, resource reservations and usage limits. The [R4 local profile](docs/local-profile.ru.md) and [implementation coverage](docs/quality/implementation.md) track the requirements in Russian.

## Review a change with a decision model

Open **Checks** on a draft or candidate. BAAG prepares questions locally, including comparisons between a rule and its tested boundaries, missing failure and retry outcomes, and whether a prototype could help. An MCP client can read the findings with `review` and share `semantic.ownerUrl`. Only the owner can preview and send a batch in the browser.

In [Connections → Models](http://localhost:7410/?setup=models), the installation administrator can assign [JEV](https://api.typesafe.ai/docs) or Gemini Decision to checks, and DeepSeek V4.1 Flash through [OpenCode Go](https://opencode.ai/docs/console/go/) to drafts. External calls start disabled on a fresh installation. Optional daily limits apply **per project, provider and model**, reset at **00:00 UTC** and include connection tests and failed attempts. A batch costs one attempt. Provider billing and subscription limits apply separately.

Review is advisory by default. The owner can require a semantic review in **Checks → Project review policy**. A strict candidate with conflicts or incomplete evidence needs further work or a recorded personal review. Formal issues still block release. [Review workflow and examples](docs/semantic-review.md).

## Explore a large map

Open **Specification → Map** on a branch, candidate or release. **Architecture** shows responsibilities and handoffs. In **Processes**, choose a scenario to see where work stops and why. Use **Participants**, **Data** and **Dependencies** to trace who acts, what changes and which other items rely on a decision. **Full graph** keeps every item accessible. The [BAAG example](docs/model/refactoring.md#read-a-snapshot) shows how to author these views in any project.

**Link overview** keeps every item visible, shows a subset of short links within each area, and draws one curve per connected pair of areas. Zoom in to explore an area. Hover over a point or select it to see all its incoming and outgoing links. Use **Direct links** to hide the background connections or **All links** to show every relationship. **Whole project** clears the selection and fits the map back into view.

## Development

The [module boundaries](docs/modules.md) explain how the studio and runners work together. The [backlog and agent guide](docs/delivery/agents.md) covers planning before connecting machines. For the released runner workflow, see [runner setup](docs/delivery/local.md).

The repository keeps the [BAAG specification](spec/approved/README.md) as project documentation. The editor loads it only through an explicit JSON import. Working documents in [docs](docs/) can evolve separately. [Product tours and languages](docs/tours.md) explains scenario data, MCP feedback, and localization. Detailed [installation](docs/local.md), [MCP setup](docs/mcp.md), [architecture](docs/architecture.md), and [acceptance criteria](docs/quality/acceptance.md) are currently in Russian.

For local development use Node.js 24.10 or newer, run `npm ci`, then `npm run build` and `npm test`. The Docker browser suite uses an isolated test database and bundled Chromium.

```sh
docker compose -p baag-test -f compose.test.yaml run --rm --build test
```

See [release notes](CHANGELOG.md), [contributor checks](CONTRIBUTING.md) and [private vulnerability reports](SECURITY.md). The code and specification are distributed under the [Apache License 2.0](LICENSE).
