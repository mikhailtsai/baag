# Approved BAAG specifications

| Release | Graph | Review copy | Scope |
| --- | --- | --- | --- |
| R4 | [JSON](R4.json) | [Markdown](R4.md) | 380 items, 2,234 links, 9 product areas |
| R3 | [JSON](R3.json) | [Markdown](R3.md) | 360 items, 2,168 links, 9 product areas |
| R2 | [JSON](R2.json) | [Markdown](R2.md) | 350 items, 2,138 links, 9 product areas |
| R1 | [JSON](R1.json) | [Markdown](R1.md) | 345 items, 2,125 links, 9 product areas |

## Changes in R4

The [local profile](../../docs/local-profile.ru.md) adds ten rules and ten examples covering twenty new outcomes. The graph matches the owner's published version read through MCP. It also matches R3 plus the original local profile, in order. The [next proposal](../../docs/model/refactoring.md) is a separate English revision based on R4.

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

## Using a snapshot

Choose **Import JSON snapshot** during project creation and select R4.json. Open **Scenarios** to try the examples. The project starts as a draft with separate history. The approved snapshots are in Russian. The editor ships only the English Forma Studio example.

The public files contain the project name, number, format, and graph. Receipts and account data stay with the installation. Add new releases in numerical order through repository review. Preserve earlier versions.

[Порядок выгрузки и проверки](../../docs/local.md#версия-для-git) · [Документация на русском](../../README.ru.md)
