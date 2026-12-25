# Evaluating semantic checks

[Owner workflow](../semantic-review.md) · [Synthetic cases and recorded reply](../../tests/fixtures/jev-review.json) · [Offline tests](../../tests/inspection.test.ts)

## Current questions

The questions changed again after use on a real specification: most answers were “low confidence” or “more context needed”, also where the rule and its example said the same. The model was asked about the result of a table that it did not get, and had no answer for two texts that have nothing in common. Now the table goes along, and “nothing to compare” is an answer of its own.

The [examples for these questions](../../tests/fixtures/review-2.json) are invented and contain a clear contradiction, a full match, an unrelated pair and a real lack of detail. **They have not been sent to a live model yet**, so there is no measurement of the current questions. The tests use simulated replies. Everything below is about the questions before this change.

## What changed before

Earlier BAAG requests placed all pairs of inputs in a single shared state. Each question had to identify its pair by key. JEV evaluates questions against that [shared state](https://docs.typesafe.ai/introduction). A change in an unrelated input could affect a judgment. The revised JEV adapter puts the relevant pair in a separate evidence object inside each [Choice question](https://docs.typesafe.ai/primitives/choice). The provider still receives the full packet in one call. This separation helps the model focus and provides no privacy boundary between questions.

Each question asks for one judgment. For example, the visual check asks whether the change affects interaction or feedback, with explicit treatment for wording-only updates. BAAG combines the results to recommend whether to try a prototype. The model has no authority to approve a release.

## Controlled comparison

Two development sets of 16 invented English and Russian examples were used to refine the criteria. A third set of 16 was held out until the questions were fixed. Its cases include changed and unchanged interfaces, failure and retry outcomes, conflicting permissions, numeric boundaries, unrelated requirements and a quoted instruction embedded in a requirement.

The comparison used JEV 1.14.0, one request per variant, the same 16 cases in the same order and the same score thresholds. Fourteen cases had a specific expected outcome. Two lacked sufficient evidence. The counts below describe the first pass only.

| First pass                             | Correct specific answers | Unresolved clear cases | Correct abstentions | Incorrect specific answers |
| -------------------------------------- | -----------------------: | ---------------------: | ------------------: | -------------------------: |
| Shared inputs, previous questions      |                       12 |                      2 |                   2 |                          0 |
| Per-question inputs, revised questions |                       14 |                      0 |                   2 |                          0 |

The two previously unresolved cases were an email label edit and an omitted failure outcome for withdrawal. Reversing the revised batch preserved the 16 final verdicts in another run. Individual scores varied. Wording and context changed together in the comparison. This small sample cannot establish an error rate for real products or other providers. The recorded reply is from a separate repeat using the application code.

## Regression checks

Run `node --test tests/inspection.test.ts` locally. The offline test decodes the saved response to the earlier questions and compares it to the expected labels. For the current questions it checks that each carries only its own inputs, also when issued by itself, and that every expected answer is possible. No live provider is used by the test.

A result must meet the score and margin thresholds. JEV [derives confidence from the highest probability](https://docs.typesafe.ai/confidence), so BAAG looks only at the probabilities. Using the lower of the two numbers had raised the threshold from 0.80 to about 0.87 with three answers. A weak vote can be rephrased once with owner consent. A confident finding of insufficient evidence stays open until a person reviews the requirements. A new wording cannot supply a missing business rule.
