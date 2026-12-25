# Approved BAAG specifications

BAAG describes itself in its own format. The owner approves every release here. **R8** is current. It is written in plain English and has no gaps.

| Release | Graph | Review copy | Scope |
| --- | --- | --- | --- |
| R8 | [JSON](R8.json) | [Markdown](R8.md) | 435 items, 2,178 links, 8 domains, 5 modules |
| R7 | [JSON](R7.json) | [Markdown](R7.md) | 513 items, 3,051 links, 11 domains, 8 modules |
| R6 | [JSON](R6.json) | [Markdown](R6.md) | 560 items, 3,435 links, 11 domains, 8 modules |
| R5 | [JSON](R5.json) | [Markdown](R5.md) | 482 items, 2,971 links, 11 domains, 8 modules |
| R4 | [JSON](R4.json) | [Markdown](R4.md) | 380 items, 2,234 links, 9 product areas |
| R3 | [JSON](R3.json) | [Markdown](R3.md) | 360 items, 2,168 links, 9 product areas |
| R2 | [JSON](R2.json) | [Markdown](R2.md) | 350 items, 2,138 links, 9 product areas |
| R1 | [JSON](R1.json) | [Markdown](R1.md) | 345 items, 2,125 links, 9 product areas |

## Continue the BAAG project

**Import [`spec/baag-project.json`](../baag-project.json).** It holds the approved releases R1 to R8. Numbering continues, so your next approval creates R9.

1. Run `./baag up` and open [the studio](http://localhost:7410). For a separate installation with its own data use `COMPOSE_PROJECT_NAME=baag-rehearsal BAAG_PORT=7412 ./baag up`.
2. Register an owner or choose **New project**. Select **Start with → Import snapshot or history (JSON)** and open the file. Check eight releases, then choose **Create project**.
3. Open R8. **Compare** shows every difference from R7.
4. For MCP, create a token under **Connections**. A useful first request is “Read versions and the current release. Explain BK1 and QG1.”
5. To change something, open a branch from R8, build a candidate, read its report and decide.

To start again at R1 from a single release, import [R8.json](R8.json) instead. [R8.md](R8.md) is its text copy.

The snapshot contains the name, source number, language and authored graph. Account settings, discussions, release presentations, decisions made during approval, keys and runners stay outside it. The [private project transfer](../../docs/operations.md#move-a-project-or-retire-it) preserves release numbers, presentations and drafts. A [private backup](../../docs/install.md#backup-and-restore) restores the installation. Keep both outside Git.

## Changes in R8

R8 makes BAAG the place for the specification and an honest view of the work. An executor of the owner's choice does the work. It adds 108 items, updates 144 and removes 186. [What it changes and why](../proposals/README.md).

**How it was approved.** Like R6 and R7, outside a studio.

- **Decision.** On 25 December 2026 (UTC) the owner made it in the project conversation.
  - At 01:02 the owner chose to take execution out of BAAG and give it to Pi Roam.
  - At 21:06 the owner was asked whether they approve R8. The question named the main change and the three rules that are looser than in R7, and linked the pull request with this record.
  - At 21:16 the owner answered, translated from Russian: “We decided long ago that it will all be this way. At the same time BAAG is the center and the core. It has to know what really works in production from the reports of the executing layer. I do not understand the question, and it confuses me that we are still discussing this.”
- **What the answer covers.** It confirms the direction and that the question was settled. The owner did not name the three looser rules one by one, did not say that they had read the full text, and did not use the word “approve”. This record reads the answer as the approval of R8.
- **What it asks for beyond R8.** Reports about what works in production are not part of R8. They need a proposal of their own.
- **Merging** is not the approval. The pull request with this record follows the ordinary order: it is merged only after an independent review.
- **Record.** Claude wrote the specification, exported it with `npm run release:docs` and prepared this record. Claude did not approve it.
- **Subject.** The graph equals [`r8.json`](../proposals/r8.json) item for item. SHA-256 of `R8.json`: `0dafefbbc27de772ffed4f781b693c52c3ca917e892ca5a0df1f569f87a9b3db`.
- **What does not exist.** There was no candidate in a studio, no candidate number and no passkey receipt.
- **Built before it was approved.** The code on `main` followed four proposals in a row while R7 was the last approved release. R8 is the text of the last one. Merging that code was no approval either.

The 17 items marked Planned are not built.

## Changes in R7

R7 ends BAAG at the project. It adds 11 items, updates 189 and removes 58. [What it changes and why](../proposals/README.md).

**How it was approved.** Like R6, outside a studio.

- **Decision.** On 24 December 2026 (UTC) the owner decided in the project conversation that BAAG ends at the project, that agents may be anything including custom Docker images, and that a project reports its running version itself. The owner confirmed the exact text by merging the pull request that added this record.
- **Record.** Claude wrote the specification, exported it with `npm run release:docs` and prepared this record. Claude did not approve it.
- **Subject.** The graph equals [`r7.json`](../proposals/r7.json) item for item. SHA-256 of `R7.json`: `5649f7cab38444eebd577592cb5d794ccd2b4803a7b95c44e79a089a9fdf1eb5`.
- **What does not exist.** There was no candidate in a studio, no candidate number and no passkey receipt.

BAAG 0.4.0 follows R7. The 15 items marked Planned are not built.

## Changes in R6

R6 adds 78 items, updates 380 and removes none. [What it changes and why](../proposals/README.md).

**How it was approved.** The owner of this repository decided it outside a studio, because BAAG was not installed anywhere at that time.

- **Decision.** On 24 December 2026 (UTC) the owner asked in the project conversation for R6 to be recorded as approved, and confirmed the exact text by merging the pull request that added this record.
- **Record.** Claude wrote the specification, exported it with `npm run release:docs` and prepared this record. Claude did not approve it.
- **Subject.** The graph equals [`r6.json`](../proposals/r6.json) item for item. SHA-256 of `R6.json`: `5ba26892713045d619e00685f6ddc1de5443dcc4eaf531650ffa01162685428f`.
- **What does not exist.** There was no candidate in a studio, no candidate number and no passkey receipt. None was made up afterwards. The studio numbers imported releases by itself, so it shows RC-6. An imported R6 is history and starts no delivery.

BAAG 0.3.0 followed R6. Its 18 items marked Planned are not built. The [R5 implementation review](../../docs/quality/r5.md) names further limits that still hold, such as richer task contracts, a general credential broker and automatic merge requests.

## Changes in R5

The owner approved **R5** from **RC-6**. RC-5 was superseded before approval. A release number counts approvals. A candidate number counts proposals, including superseded attempts. The [architecture](../../docs/model/refactoring.md) links eleven domains through eight modules and records seven release paths. R5 adds 102 items, updates 55 and removes none. [Implementation coverage](../../docs/quality/r5.md) is tracked separately.

## Changes in R4

The [local profile](../../docs/archive/ru/local-profile.ru.md) adds ten rules and ten examples covering twenty new outcomes. The graph matches the owner's published version read through MCP. It also matches R3 plus the original local profile, in order. R5 incorporates the subsequent [English revision](../../docs/model/refactoring.md).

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

Keep earlier records intact. A new installation can have its own R1. Record a separate lineage for a restarted sequence rather than overwriting an existing R1 or assigning a fictitious approval number. Only extend this series with the next actual approval from the same history. If the owner decides outside a studio, say so as R6, R7 and R8 do: quote the owner with the date and say what the words do not cover. Merging the record does not replace these words. Run `npm run spec` and `npm test` before committing.
