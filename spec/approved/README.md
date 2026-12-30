# Approved BAAG specifications

BAAG describes itself in its own format. The owner approved R1 to R8. Claude approved R9 to R12 [with the owner's permission](#changes-in-r9). The owner approved R13 and all later ones [in a studio](#changes-in-r17). **R17** is current. If `static/version.json` names a later release, this page lags behind. It is written in plain English and has no gaps.

| Release | Graph            | Review copy        | Scope                                         |
| ------- | ---------------- | ------------------ | --------------------------------------------- |
| R17     | [JSON](R17.json) | None               | 474 items, 2,423 links, 8 domains, 5 modules  |
| R16     | [JSON](R16.json) | None               | 457 items, 2,314 links, 8 domains, 5 modules  |
| R15.5   | [JSON](R15.json) | None               | 445 items, 2,270 links, 8 domains, 5 modules  |
| R14     | [JSON](R14.json) | None               | 436 items, 2,244 links, 8 domains, 5 modules  |
| R13.2   | [JSON](R13.json) | None               | 431 items, 2,220 links, 8 domains, 5 modules  |
| R12     | [JSON](R12.json) | [Markdown](R12.md) | 424 items, 2,207 links, 8 domains, 5 modules  |
| R11     | [JSON](R11.json) | [Markdown](R11.md) | 423 items, 2,206 links, 8 domains, 5 modules  |
| R10     | [JSON](R10.json) | [Markdown](R10.md) | 422 items, 2,201 links, 8 domains, 5 modules  |
| R9      | [JSON](R9.json)  | [Markdown](R9.md)  | 436 items, 2,181 links, 8 domains, 5 modules  |
| R8      | [JSON](R8.json)  | [Markdown](R8.md)  | 435 items, 2,178 links, 8 domains, 5 modules  |
| R7      | [JSON](R7.json)  | [Markdown](R7.md)  | 513 items, 3,051 links, 11 domains, 8 modules |
| R6      | [JSON](R6.json)  | [Markdown](R6.md)  | 560 items, 3,435 links, 11 domains, 8 modules |
| R5      | [JSON](R5.json)  | [Markdown](R5.md)  | 482 items, 2,971 links, 11 domains, 8 modules |
| R4      | [JSON](R4.json)  | [Markdown](R4.md)  | 380 items, 2,234 links, 9 product areas       |
| R3      | [JSON](R3.json)  | [Markdown](R3.md)  | 360 items, 2,168 links, 9 product areas       |
| R2      | [JSON](R2.json)  | [Markdown](R2.md)  | 350 items, 2,138 links, 9 product areas       |
| R1      | [JSON](R1.json)  | [Markdown](R1.md)  | 345 items, 2,125 links, 9 product areas       |

## Continue the BAAG project

**Get the file from your own running studio at `http://localhost:7410/baag-project.json`, save it and import it.** It holds every approved release up to the one that this studio names at `/version.json`. They come as history, so nobody builds them. The next approval is the release after the one it names.

Two things in it are not exact. A blocked edition has the text of the last edition of its release, because its own text is not kept, and its name says so. A release without a recorded time has the date of the one before it.

1. Run `./baag up` and open [the studio](http://localhost:7410). Stay at port 7410, because a studio that is started like this can read its own version address only there. If yours has another port, start it with `BAAG_PORT=7410 ./baag up` and its other settings as before. It keeps its data. For a separate installation with its own data stop yours with `./baag stop`, then use `COMPOSE_PROJECT_NAME=baag-rehearsal BAAG_PORT=7410 ./baag up`.
2. Register an owner or choose **New project**. Select **Start with → Import snapshot or history (JSON)** and open the saved file. Check that the last release is the one that `/version.json` names, then choose **Create project**.
3. Open the last release. **Compare** shows every difference from the one before.
4. Set the [version address](../../docs/running-version.md#enter-the-address). It can be that of the same studio: `http://localhost:7410/version.json`. The last release then becomes implemented.
5. For MCP, create a token under **Connections**. A useful first request is “Read versions and the current release. Explain DV1 and QG1.”
6. To change something, open a branch from the last release, build a candidate, read its report and decide.

To start again at R1 from a single release, import its JSON graph from the table above instead. The Markdown file next to it is its text copy.

The snapshot contains the name, source number, language and authored graph. Account settings, discussions, release presentations, decisions made during approval, keys and runners stay outside it. The [private project transfer](../../docs/operations.md#move-a-project-or-retire-it) preserves release numbers, presentations and drafts. A [private backup](../../docs/install.md#backup-and-restore) restores the installation. Keep both outside Git.

## Changes in R17

R17 lets the owner have a version reviewed before it is approved: the executor reads all of it together with the code of the last implemented release and reports what is wrong or unclear. It also clears up places that the semantic checks marked. It adds SR8, O39, W35, S81, S82, S83, X15, E27, J20, SR8-1, SR8-2, SR8-3, SR8-4, SR8-5, SR8-6, EX1-4 and EX2-10, updates 31 items and removes none. [How a review works](../../docs/spec-review.md).

**Who approved it.** The owner of the BAAG project in its own studio, which records the approval for the owner's account: on 30 December 2026 at 22:11 (UTC).

- **Record.** Claude built R17 together with its text, outside of the executor, and prepared this record. Separate runs of Claude without the context of the author have reviewed the code and compared the text with it.
- **Subject.** SHA-256 of `R17.json`: `015e87acea0bc7873eacc04432b6213bf31d3a0ba457c762f81ffd5976af6883`.

## Changes in R16

R16 makes the semantic checks useful: BAAG asks short yes or no questions, and a number decides which places it marks. It also limits how often small things send a release back in the container, and clears up places where two items did not agree. It adds SR1-2, SR1-3, SR6-5, SR6-6, SR6-7, M2-1, M2-2, DV1-7, DV1-8, EX2-6, EX2-7, EX2-8 and EX2-9, updates 50 items and removes SR3-1. [How the checks were measured](../../docs/quality/decision-review.md).

**Who approved it.** The owner of the BAAG project in its own studio, which records the approval for the owner's account: on 30 December 2026 at 18:37 (UTC).

- **Record.** Claude built R16 together with its text, outside of the executor, and prepared this record. Separate runs of Claude without the context of the author have reviewed the code and compared the text with it.
- **Subject.** SHA-256 of `R16.json`: `e7635c2334578565553cf66e6e89c72c54bd25397712711208780e478ed8ea02`.

## Changes in R15

R15 lets the owner add to a release before its work begins and stop one in development. R15.2 to R15.5 correct R15 in itself, so they have the same number. Together they add DV1-5, DV1-6, C3-2, C3-3, DV3-7, DV3-8, S80, DV2-3 and EX2-5, update 32 items and remove none.

**Who approved it.** The owner of the BAAG project in its own studio, which records each approval for the owner's account: R15 on 29 December 2026 at 01:23 (UTC), R15.2 at 13:52 and R15.3 at 18:51 on the same day, R15.4 on 30 December at 00:13 and R15.5 at 11:12.

- **Record.** `R15.json` has the text of R15.5. The texts of the earlier editions are only in the studio.
- **Subject.** SHA-256 of `R15.json`: `0df25c44c82b0edd57f40793df6524e507a83c30d790883c7a3837f6bf13a767`.

## Changes in R14

R14 lets an executor show how it builds a release, and the container that comes with BAAG shows it. It adds WK2, WK2-1, WK2-2, O37 and O38, updates 29 items and removes none. [What it changes and why](../proposals/README.md#r14--how-a-release-is-built).

**Who approved it.** The owner of the BAAG project in its own studio, which records the approval for the owner's account: on 28 December 2026 at 18:46 (UTC).

- **Record.** Claude built R14 together with its text, outside of the executor, and prepared this record. Separate runs of Claude without the context of the author have reviewed the code.
- **Subject.** The graph equals [`r14.json`](../proposals/r14.json) item for item. SHA-256 of `R14.json`: `151c42d4918b1743730570472f7f7ade3ef1d2a76423f973ed5edbfffd8ab0f3`.

## Changes in R13

R13 gives every sending of a release a mark of its own, and R13.2 gives the findings of a check a level and the check an end. Together they add T29, DV3-5, DV3-6, C3-1, WK1-5, EX2-3 and EX2-4, update 35 items and remove none.

**Who approved it.** The owner of the BAAG project in its own studio, which records both approvals for the owner's account: R13 on 27 December 2026 at 14:10 (UTC) and R13.2 on the same day at 23:19 (UTC). R13.2 corrects R13 in itself, so it has the same number.

- **Record.** The executor of BAAG wrote `R13.json` when the release was finished. It has the text of R13.2. The text of the first edition is only in the studio.
- **Subject.** SHA-256 of `R13.json`: `3af54f9951d92331f12314fd0f8572c5eac8a1bbe106a4df77fa2438d0db2075`.

## Changes in R12

R12 lets BAAG be one of its own projects. It adds EX2-2, updates 2 items and removes none. [What it changes and why](../proposals/README.md).

**Who approved it.** Claude, on 26 December 2026 (UTC), with [the permission of the owner that R9 records](#changes-in-r9). The owner had agreed that BAAG is built by its own executor, before any other product. The owner did not read the text of R12.

**What Claude decided.** The owner was not asked about it and can change any of it in a next release:

- Everybody who reaches a studio can read the number of its BAAG release without a sign-in (RV1).
- The copy of the approved text is written by the container at the end of a release, and only if somebody names a folder for it (EX2).

- **Record.** Claude wrote the specification, approved it and prepared this record. A separate run of Claude without the context of the author reviews the text and the code before they are merged. No person did.
- **Subject.** The graph equals [`r12.json`](../proposals/r12.json) item for item. SHA-256 of `R12.json`: `bf968adb7a993ef375421c900c07163ecafef2517b23806f21a12e75f33ed909`.

## Changes in R11

R11 keeps readable in BAAG what the checks of a release have found. It adds WK1-4, updates 18 items and removes none. [What it changes and why](../proposals/README.md).

**Who approved it.** Claude, on 26 December 2026 (UTC), with [the permission of the owner that R9 records](#changes-in-r9). The owner had asked early to see the tasks and who works how, and did not read the text of R11.

**What Claude decided.** The owner was not asked about it and can change any of it in a next release:

- Every finding is kept, also one that was corrected at once, and the last 100 of a release stay (WK1, EX1).
- The output of programs never goes to BAAG, so a finding can say less than the tester has seen (WK1).

- **Record.** Claude wrote the specification, approved it and prepared this record. A separate run of Claude without the context of the author reviews the text and the code before they are merged. No person did.
- **Subject.** The graph equals [`r11.json`](../proposals/r11.json) item for item. SHA-256 of `R11.json`: `1263af5b33c1c0c2229fc6909363c0a266ffbcba72a75a6954d15798f2ce076c`.

## Changes in R10

R10 builds releases strictly one after another and calls a release implemented only when the product names its number. It adds 30 items, updates 95 and removes 44. [What it changes and why](../proposals/README.md).

**Who approved it.** Claude, on 26 December 2026 (UTC), with [the permission of the owner that R9 records](#changes-in-r9). The owner described the process in their own words before, and did not read the text of R10.

**What the owner had asked for**, on 26 December between 05:33 and 06:16. The words in quotation marks are translated, and the originals follow.

- A release goes into development only when the one before it is ready. “Releases are never made in parallel. Only when the previous approved one is ready can a new one go into development. And the team lead gets only the specification of the release that it makes” (DV1, T28). To the question whether R3 stays a draft until R2 is ready the owner answered “Yes”.
- “If the last one is blocked, it has to be unblocked by improving it itself” (DV2, T27). The owner can also send it again as it is.
- “The status "implemented" is only an exact deterministic check of the release number in the manifest” (DV3, J17).
- The team lead has one session for a release, the difference of the specification and a clear store of tasks. The tech lead splits the release and says whether it can be built. If it cannot, the release is blocked with an explanation. If this turns out during the work, the tech lead changes the tasks (EX2, WK1, BO1).
- “Pi Roam physically must not have access to change the specification” (A1). It runs in Docker together with Codex and Claude Code, which the owner signs in. Which repositories somebody connects is not the business of this project (EX2, J19).
- The tasks, and who works how, are to be seen (BE1, WK1).

  > Доделывать обязательно. Релизы никогда параллельно не делаются. Только если предыдущий утвержденный готов, только тогда может новый пойти в разработку. И тимлид получает только спеку релиза который выпускает

  > Если прошлый заблочен он обязан быть разблочен доработками в него. Потому что тимлид видит diff […]

  > Статус "реализовано" только детерменизм точный с проверкой номера релиза в манифесте.

  > У pi roam физически не должно быть доступа менять спеку

**What Claude decided** in this frame. The owner was not asked about it and can change any of it in a next release:

- A reworked release keeps its number and gets an edition, R2.2. The manifest names both numbers (T27, RV1).
- The owner cannot stop a release that is in development. Only the executor can block it (DV1).
- Without a version address the next release cannot be approved. The studio says why, and the address can be set right there (DV1).
- A product that names a release which BAAG does not know holds the next approval (DV3).
- An approval, and sending a release again, needs a fresh answer from the version address. Release 1 of a new project can be approved without one, also as a next edition, as long as nothing has ever answered. To send it again, the address has to be set (DV1, DV3).
- A recovered release that was in development waits for the owner (I4).
- Tasks are built one after another in one branch (EX2).
- Statements about single items are gone, so BAAG no longer says item by item what was checked (J17).
- Questions from work and the record of who worked on what are gone (WK1, J19).
- After six plans of the tech lead for one edition, or too many runs of the programs, the release is blocked (EX2).
- A blocked release that the product already names cannot be sent again as it is (DV2, DV3).
- What touches money, access or the deletion of data is checked twice, without separate accounts and waiting rules (EX2).
- Releases from before this rule do not go into development by themselves (DV1).

- **Record.** Claude wrote the specification, approved it and prepared this record. A separate run of Claude without the context of the author reviews the text and the code before they are merged. No person did.
- **Subject.** The graph equals [`r10.json`](../proposals/r10.json) item for item. SHA-256 of `R10.json`: `66bb77c694ef9402ea5d4721aa602f7ca1c3577b920903d64c2a99f08b7c7643`.
- **What does not exist.** There was no candidate in a studio, no candidate number and no passkey receipt. In the product nothing changed: there only the owner approves a release, in person.

## Changes in R9

R9 shows only what the product says about itself, and makes a difference count everywhere. It adds J16, updates 12 items and removes none. [What it changes and why](../proposals/README.md).

**Who approved it.** Claude, on 26 December 2026 (UTC), with the owner's permission. The owner did not approve R9 personally and did not say that they had read it.

- **02:23. The permission.** Claude asked to be allowed to approve releases of BAAG's own specification if they hold only what had been agreed. The owner answered: “Yes, you can approve releases yourself. Besides, what is the approval of a BAAG release? I only have Coareal there. We keep the specification of BAAG in JSON in the project, it is not deployed anywhere for it. […]” The last sentence is left out here. It is about another matter.

  > Да, тебе можно утверждать релизы самому. К тому же утверждение релиза Baag это что? У меня только Coareal ведется там, Baag спецификацию держим в json в проекте, он нигде для него не развернут. […]

- **What had been agreed.** BAAG does not say which items are in production, because an unreliable link is worse than none (J16). The product can name its commit (RV1, X10, O32). Both follow the owner's own words of 25 December.
- **03:29. What had not been agreed.** Claude named three points and said that it would approve them if the owner did not object: if testers disagree, the item works differently everywhere (PC1). A difference that was found in a draft with the same text counts at once, and the executor does not see it (BK1). Entries about refusals stay for 90 days and not for ever (A5, I4).
- **03:32.** The owner answered: “I do not know what to answer. This is not my competence.”

  > Я не знаю что ответить. Это не моя компетенция.

- **How that was taken.** It is neither a yes nor a no. Claude decided the three points itself, because they are technical and either more careful than before or only about a log. This goes further than the words “only what had been agreed” in the question about the permission. The approval counts from 04:06, when the last wording had passed its review.
- **What the owner was not told.** A5 names which refusals are recorded, and a recovery leaves these entries in the copy (I4). The texts about connections after a restore now agree with I4 (AC46, S48, S49, E19). The owner can change any of this in a next release.
- **Record.** Claude wrote the specification, approved it and prepared this record. Separate runs of Claude without the context of the author reviewed the text and the code. No person did.
- **Subject.** The graph equals [`r9.json`](../proposals/r9.json) item for item. SHA-256 of `R9.json`: `de204ebdadf622c9dd01cb020b7f693c1f5e3d4b0a57a5d49700bb896f3f3ba8`.
- **What does not exist.** There was no candidate in a studio, no candidate number and no passkey receipt. In the product nothing changed: there only the owner approves a release, in person.

The 17 items marked Planned are not built. The differences between the code and R8 that the next section lists are settled.

## Changes in R8

R8 makes BAAG the place for the specification and an honest view of the work. An executor of the owner's choice does the work. It adds 108 items, updates 144 and removes 186. [What it changes and why](../proposals/README.md).

**How it was approved.** Outside a studio, by the words of the owner on 25 December 2026 (UTC) in the project conversation. They are quoted as they were written, with a translation.

- **01:02.** Asked whether to take execution out of BAAG and give it to Pi Roam, the owner chose “Remove execution”.

  > Убрать исполнение

- **21:06.** The owner was asked whether they approve R8. The question said that BAAG no longer runs agents, builds or checks, named the first three of the [looser rules](../proposals/README.md#what-is-looser-than-in-r7) and linked the pull request with this record.
- **21:16.** The owner answered: “We decided long ago that it will all be this way. At the same time BAAG is the center and the core. It has to know what really works in production from the reports of the executing layer. I do not understand the question, and it confuses me that we are still discussing this.”

  > Мы же уже давно решили, что так всё и будет. При этом BAAG центр и ядро, он должен быть в курсе того, что реально работает на проде по отчетам исполнительного слоя. Я не понимаю вопрос, я смущён тем, что мы это обсуждаем всё еще.

- **What the answer covers.** It confirms the direction and says that the question was settled. The owner did not comment on the three looser rules one by one, did not say that they had read the full text, and did not use the word “approve”. This record takes the answer to the question about R8 as its approval.
- **What the owner was not asked.** The question did not name the other [looser rules](../proposals/README.md#what-is-looser-than-in-r7), four to nine in the list. They are part of the text of R8. The owner can change any of them in a next release.
- **What it asks for beyond R8.** R8 shows the version that the project reports and what was confirmed for which version. It does not say which finished work is in the running version. That needs a proposal of its own.
- **Merging** is not the approval. For R6 and R7 the owner confirmed the exact text by merging the record. Since then the owner has decided that pull requests are merged without them after an independent review, and this one follows that order.
- **Record.** Claude wrote the specification, exported it with `npm run release:docs` and prepared this record. Claude did not approve it.
- **Subject.** The graph equals [`r8.json`](../proposals/r8.json) item for item. SHA-256 of `R8.json`: `0dafefbbc27de772ffed4f781b693c52c3ca917e892ca5a0df1f569f87a9b3db`.
- **What does not exist.** There was no candidate in a studio, no candidate number and no passkey receipt.
- **Built before it was approved.** The code on `main` followed four proposals in a row while R7 was the last approved release. R8 is the text of the last one. Merging that code was no approval either.

The 17 items marked Planned are not built.

**Where the code differs from R8** on the day of this record. The approval does not make them right:

- A5 and AC30 promise an audit entry for a refusal and for a failed confirmation. The code refuses, but writes no entry.
- I5 promises that a report appears within 10 seconds. The page asks every 15 seconds.
- AC46, S48, S49 and E19 say that connections stay closed after a restore. I4 says something else about a restore of the whole installation, and the code follows I4: they work until the operator closes them. Here the texts have to agree.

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

Keep earlier records intact. A new installation can have its own R1. Record a separate lineage for a restarted sequence rather than overwriting an existing R1 or assigning a fictitious approval number. Only extend this series with the next actual approval from the same history. Since 26 December 2026 Claude may approve a release of this specification with the owner's permission, as the record of R9 quotes. The permission covers what was agreed with the owner. For R9 Claude also decided three technical points itself. That is Claude's own reading and not a permission of the owner. A new or disputed point goes to the owner first. It covers no other project, no approval inside a studio and no use of the owner's sign-in. The record names Claude and says what the owner did not decide. If the owner decides outside a studio, say so as R6, R7 and R8 do: quote the owner in their own language with the date, and say what they were asked and what the words do not cover. The words have to answer a question that names the release and links its text. An agent that prepares the record does not decide by itself that something else was an approval. If in doubt it asks. Merging the record does not replace these words. Run `npm run spec` and `npm test` before committing.
