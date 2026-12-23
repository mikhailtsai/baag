# Approved BAAG specifications

| Release | Graph | Review copy | Scope |
| --- | --- | --- | --- |
| R5 | [JSON](R5.json) | [Markdown](R5.md) | 482 items, 2,971 links, 11 domains, 8 modules |
| R4 | [JSON](R4.json) | [Markdown](R4.md) | 380 items, 2,234 links, 9 product areas |
| R3 | [JSON](R3.json) | [Markdown](R3.md) | 360 items, 2,168 links, 9 product areas |
| R2 | [JSON](R2.json) | [Markdown](R2.md) | 350 items, 2,138 links, 9 product areas |
| R1 | [JSON](R1.json) | [Markdown](R1.md) | 345 items, 2,125 links, 9 product areas |

## Continue the BAAG project

**Use [R5.json](R5.json) to start from the approved architecture.** This single file contains the full graph. Earlier releases, proposals, the old database and MCP access are unnecessary. [R5.md](R5.md) is the text review copy.

1. Run `./baag up` from the 0.2.0 checkout and open [the studio](http://localhost:7410). A second installation can use `COMPOSE_PROJECT_NAME=baag-rehearsal BAAG_PORT=7412 ./baag up` and [port 7412](http://localhost:7412). Use those variables for subsequent commands. A separate Compose project gets an independent data volume.
2. Register an owner or choose **New project**. Select **Start with → Import snapshot or history (JSON)** and open `spec/approved/R5.json`. Check the source name, 482 items and English project language. Choose **Create project**.
3. Open **Specification → Map → Architecture**. Inspect the eight modules. Under **Processes** try both a successful delivery and a refused deployment.
4. For MCP, create a new token under **Connections**. A useful first request is “Read versions and the initial draft. Explain ARCH and AX3. Check the graph before editing.” You can build a candidate from the initial branch as it stands or edit it first.
5. The first approval in this independent project creates R1. R5 remains the immutable source snapshot in this repository. Subsequent changes use branches from the new release. Automatic delivery is off by default.

The snapshot contains the name, source number, language and authored graph. Account settings, discussions, release presentations, decisions made during approval, keys, runners and deployments stay outside it. The [private project transfer](../../docs/operations.md#move-a-project-or-retire-it) preserves release numbers, presentations and drafts. A [private backup](../../docs/install.md#backup-and-restore) restores the installation. Keep both outside Git.

## Changes in R5

The owner approved **R5** from **RC-6**. RC-5 was superseded before approval. A release number counts approvals. A candidate number counts proposals, including superseded attempts. The [architecture](../../docs/model/refactoring.md) links eleven domains through eight modules and records seven release paths. R5 adds 102 items, updates 55 and removes none. [Implementation coverage](../../docs/quality/r5.md) is tracked separately.

## Changes in R4

The [local profile](../../docs/local-profile.ru.md) adds ten rules and ten examples covering twenty new outcomes. The graph matches the owner's published version read through MCP. It also matches R3 plus the original local profile, in order. R5 incorporates the subsequent [English revision](../../docs/model/refactoring.md).

## Changes in R3

- [SR1–SR3](R3.md#правило-351) describe checks on changes, the data sent with owner consent and the optional strict review policy.
- [SR4–SR6](R3.md#правило-354) describe prototype suggestions, external call limits and how review evidence follows revisions.
- [SC1–SC4](R3.md#пример-357) let the owner try a cancellation boundary, a Spanish exercise, a daily allowance and a conflict in a strict review. See the [review guide](../../docs/semantic-review.md).

R3 adds ten items and thirty links. The four existing items with new links are E7, E11, S17 and S20. The exported graph matched the candidate and the published R3 snapshot read through MCP. The local receipt matched the candidate and its review revision.

## Changes in R2

- [TR1](R2.md#правило-346) covers interactive scenarios, questions, and owner requests for changes. Step S18 now refers to this rule.
- [TR2](R2.md#правило-347) separates the interface language from the language of new project content. Step S2 now refers to this rule.
- [TOUR1](R2.md#пример-348), [TOUR2](R2.md#пример-349), and [TOUR3](R2.md#пример-350) let an owner explore the consequences of those choices. See the [tour guide](../../docs/tours.md).

R2 preserves all R1 items and adds five items and thirteen links. The exported graph matched the owner-approved R2 snapshot read through MCP. The local decision receipt was checked against the published candidate and its review revision.

## Maintain the archive

Export only an approved release from the owner interface. Review its text, links, labels, examples and notes for private details. Use `npm run release:docs -- /path/to/release.json /path/to/new-directory` to generate a JSON snapshot and Markdown copy without overwriting previous files. The optional final argument `en` or `ru` selects the review headings for older exports.

Keep earlier records intact. A new installation can have its own R1. Record a separate lineage for a restarted sequence rather than overwriting an existing R1 or assigning a fictitious approval number. Only extend this series with the next actual approval from the same history. Run `npm run spec` and `npm test` before committing.

[Порядок выгрузки и проверки](../../docs/local.md#версия-для-git) · [Документация на русском](../../README.ru.md)
