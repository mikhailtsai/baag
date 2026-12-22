# BAAG — Business as a Graph

[Русская версия](README.ru.md) · [Approved specification R3](spec/approved/README.md) · [Product tours](docs/tours.md) · [Apache 2.0](LICENSE)

BAAG is an open-source, self-hosted specification editor. Describe a business as connected goals, processes, people, screens, rules, and examples. Your team or an MCP agent can work on branches. The project owner reviews changes and personally approves a release in the browser.

**Try a decision before accepting it.** A studio refunds a class credit for cancellations at least two hours before class. Change 120 minutes to 119, see the outcome, and inspect the interval that produced it. Ask your team a question or request a change while the scenario is open.

**Choose where to run it.** The quick start below keeps the studio on one computer. The [private network guide](docs/self-hosted.md) covers installation over HTTPS, a preconfigured administrator, MCP and runners on other machines, and a separate optional product site.

## Run locally

Install Git and Docker with Compose. Run the following commands from a terminal.

```sh
git clone https://github.com/mikhailtsai/baag.git
cd baag
docker compose up -d --build --wait
```

1. Open [Forma Studio](http://localhost:7410/?example=studio&lang=en#view=tour). Try the English cancellation example without signing in. You can also [explore its graph](http://localhost:7410/?example=studio&lang=en#view=map) and [preview a candidate](http://localhost:7410/?example=studio&review=1&lang=en).
2. Go to [first setup](http://localhost:7410/?setup=mcp). The first user on an empty installation becomes its administrator. Projects start empty by default. Choose **Example · Forma Studio (English)** for a copy or import a JSON snapshot. Keep this installation on loopback.
3. Choose the language for new project content. The sidebar controls your interface language. English is the default and fallback. The studio example stays in English with either English or Russian menus.
4. Connect your client under **Connections → MCP agent**. Store the token privately. Ask the agent to call `versions`, review the current specification, and propose a change on a branch. You can also edit in the browser. Paid models are optional.
5. Use **Scenarios** to try the requirements. Check the candidate overview and complete comparison. Only the owner can approve, with a personal passkey. Approval freezes the specification and closes included branches.

Before building a candidate, select branches and choose **Try before building**. Compare the working draft and its base at phone and desktop widths. The MCP tool `preview` provides project links for the same revisions.

## Build, check and install locally

Open **Implementation** to preview the work for a released specification. The plan groups requirements by area, shows changes and identifies missing runners. Manual mode leaves work on hold until the owner authorizes it.

For a quiz or calculator with progress saved between visits, choose the [application server](docs/product-service.md). This target runs an isolated server function with its own SQLite database and verifies updates at the product address. Each browser has a separate 30-day identity. The application server is optional.

To go from approval to a verified static website, [configure automatic delivery](docs/automatic-delivery.md) before the first release. Select development and browser runners, backups and a dedicated website or GitLab Pages target. Once the owner approves the specification, the server handles the plan, build, browser checks, installation and publication. Track blocked steps and retry deployment from **Implementation**.

Use **Connections → Runners** to pair [Pi](https://github.com/earendil-works/pi), [Claude Code](https://code.claude.com/docs/en/headless), or the model-free example builder. A separate browser runner checks the result in a disposable Docker container. The owner chooses the machines and authorizes the run. [Runner setup and limits](docs/delivery/local.md) covers local accounts, optional remote machines, retries, and isolation.

For an offline rehearsal of an exported example, use Node.js 24.10 or newer and Docker. The commands write a new HTML file and leave project history untouched.

```sh
npm ci
npm run runner:browser
npm run rehearse -- spec/approved/R3.json /tmp/baag-r3.html ru
```

For a checked build, an owner can authorize a separate installation. A browser runner verifies the installed copy before it opens to the team. Try **Local rules and examples** with Forma Studio to book and cancel a class and check the local credit balance. Compare verified screens or request a design change on a new specification branch. Generated source is available as an owner-only download.

An operator can attach [selected Git files](docs/repository.md), pin an offline build image and create a review branch in the product repository. An owner can also [publish a static site](docs/self-hosted.md#optional-website-for-visitors), check its status, restore the previous publication or take it offline. Server-side product code and database migrations remain outside this profile.

[Operating guide](docs/operations.md) covers the private target, recovery, project history, resource reservations and usage limits. The [proposed local profile](docs/local-profile.ru.md) and [implementation coverage](docs/quality/implementation.md) track the requirements in Russian.

## Review a change with a decision model

Open **Checks** on a draft or candidate. BAAG prepares questions locally, including comparisons between a rule and its tested boundaries, missing failure and retry outcomes, and whether a prototype could help. An MCP client can read the findings with `review` and share `semantic.ownerUrl`. Only the owner can preview and send a batch in the browser.

In [Connections → Models](http://localhost:7410/?setup=models), the installation administrator can assign [JEV](https://api.typesafe.ai/docs) or Gemini Decision to checks, and DeepSeek V4.1 Flash through [OpenCode Go](https://opencode.ai/docs/console/go/) to drafts. External calls start disabled on a fresh installation. Optional daily limits apply **per project, provider and model**, reset at **00:00 UTC** and include connection tests and failed attempts. A batch costs one attempt. Provider billing and subscription limits apply separately.

Review is advisory by default. The owner can require a semantic review in **Checks → Project review policy**. A strict candidate with conflicts or incomplete evidence needs further work or a recorded personal review. Formal issues still block release. [Review workflow and examples](docs/semantic-review.md).

## Explore a large map

**Link overview** keeps every item visible, shows a subset of short links within each area, and draws one curve per connected pair of areas. Zoom in to explore an area. Hover over a point or select it to see all its incoming and outgoing links. Use **Direct links** to hide the background connections or **All links** to show every relationship. **Whole project** clears the selection and fits the map back into view.

## Development

The repository keeps the [BAAG specification](spec/approved/README.md) as project documentation. The editor loads it only through an explicit JSON import. Working documents in [docs](docs/) can evolve separately. [Product tours and languages](docs/tours.md) explains scenario data, MCP feedback, and localization. Detailed [installation](docs/local.md), [MCP setup](docs/mcp.md), [architecture](docs/architecture.md), and [acceptance criteria](docs/quality/acceptance.md) are currently in Russian.

For local development use Node.js 24.10 or newer, run `npm ci`, then `npm run build` and `npm test`. The Docker browser suite uses an isolated test database and bundled Chromium.

```sh
docker compose -p baag-test -f compose.test.yaml run --rm --build test
```

The code and specification are distributed under the [Apache License 2.0](LICENSE).
