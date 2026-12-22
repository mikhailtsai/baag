# Interactive product tours

[Русский](specification/tour.md) · [Forma Studio](http://localhost:7410/?example=studio&lang=en#view=tour)

Select **Scenarios** in a project or **Try scenarios** in a candidate overview. The guide works with the selected version. Explore outcomes, expand the explanation, and open the source item. Choosing an option never spends money, changes product data, or approves a release.

## What the guide can show

| Source in the graph | Interaction | Meaning |
| --- | --- | --- |
| Numeric decision table | Enter a number or use a sample value | BAAG displays the unique matching interval and checks declared expectations for this input. |
| Assertions against a Markdown table | Choose a column for a row | BAAG reads an addressed cell. A missing or ambiguous value is reported. |
| Example with choices | Choose an action and inspect its source | The author describes the intended outcome. A link identifies the requirement to check. |
| Process, step, or plain item | Select a linked step or example | The guide displays written content. Link order alone cannot establish execution order. |

The public example covers class cancellations at Forma Studio. It stays in English across interface languages. Import [BAAG R3](../spec/approved/R3.json) to try seven scenarios in Russian. Three from R2 cover questions, change requests and language choice. Four more cover [semantic checks](semantic-review.md), including a refund threshold, prototype choice, call limits and an owner's response to a conflict. The original [R1 snapshot](../spec/approved/R1.json) has its own introductory guide, including a planned runner scenario. These simulations do not exercise a live product.

## Write an example

In the editor choose an **Example**, open **Scenario actions**, and add two to eight choices. Give each a unique label, an outcome, and a supporting rule, constraint, or step. Choosing a source adds a **Tests** link. Check those links if you replace a source.

For an agent, use `versions` and `read_spec` first. With `prepare`, use `patch` on an existing example. Keep unrelated links. The following fragment assumes that the example already tests the step `pickup`.

```json
{
  "choices": [
    {"label": "Collect the order", "outcome": "The customer receives the order and the pickup is recorded.", "source": "pickup"},
    {"label": "Scan the same order again", "outcome": "The original pickup is shown. The stock count stays unchanged.", "source": "pickup"}
  ]
}
```

Place the fragment in `fields` and supply `item`, `branch` with the exact revision, and `note`. Check the result with `review`. These are authored examples. Reviewers must verify whether each outcome follows from the linked text.

## Ask or request a change

An owner can ask a nonblocking question in the current version. The project stores the item, selection, snapshot reference, and question separately from the released graph. A member with edit access can reply in the browser. An MCP client with write access can use `versions.pendingQuestions`, then `review` on the indicated branch and revision or candidate. Use the discussion ID in `prepare` with `{"op":"reply","discussion":"ID","body":"Answer"}`. A reply is a team comment. It cannot resolve a blocking owner decision. The client has to be running and explicitly check the project. There is no background chat service.

| Request made on | Result |
| --- | --- |
| Active draft | Add a blocking owner question. Existing candidates using that branch become stale. |
| Current candidate | Return it for revision. Assemble a new candidate after corrections. |
| Current release | Create a branch from that release with a blocking owner question. Preserve the released snapshot. |

Agents can find those branches in `versions.changeRequests`. Preserve the owner's request and refine the specification there. Only the owner can answer the blocking question on the website. Public examples and viewer access are read-only. Older versions remain available for reference.

### Review a correction

For a returned candidate, check `versions.returnedCandidates` and read `review` for its ID. `refs` identifies the reviewed revisions and `heads` gives the latest editable revisions. Read `returnRequest` for the item, selected option or input, and feedback. Direct returns have a plain `returned` reason.

A new candidate built on the same release from the same set of branches shows the owner's feedback and the changes since the last returned candidate. `review.sinceReturn` exposes this comparison. The original release comparison stays available. No difference means the requirements have not changed. Check the result with the owner even when there are changes. Only the owner can approve the full candidate.

## Languages

The interface uses an explicit supported `lang` parameter, a saved browser preference, then the browser language, with English as fallback. The sidebar switches the language on this browser. The project owner sets the language for new material at creation or in Settings. Existing installations without this field retain Russian for earlier projects. The choice is available as `versions.language` and informs model prompts for drafting and image descriptions. It never translates previously authored content or rewrites snapshots.

To add a locale, register it in [languages.ts](../src/languages.ts) and add a catalog to [i18n.ts](../web/i18n.ts). English messages are the fallback. The suffix after a vertical bar distinguishes translation contexts. Keep project text outside translation catalogs. Review [graph terms](../web/terms.ts), [legacy API messages](../web/locales/system.ts), example data, model prompts, and plural forms. Add desktop and mobile coverage to [the tours suite](../tests/tours.ts).
