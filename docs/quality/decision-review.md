# Evaluating semantic checks

[Owner workflow](../semantic-review.md) · [Synthetic cases and recorded reply](../../tests/fixtures/jev-review.json) · [Offline tests](../../tests/inspection.test.ts)

## What changed

Earlier BAAG requests placed all pairs of inputs in a single shared state. Each question had to identify its pair by key. JEV evaluates questions against that [shared state](https://docs.typesafe.ai/introduction). A change in an unrelated input could affect a judgment. The revised JEV adapter puts the relevant pair in a separate evidence object inside each [Choice question](https://docs.typesafe.ai/primitives/choice). The provider still receives the full packet in one call. This separation helps the model focus and provides no privacy boundary between questions.

Each question asks for one judgment. For example, the visual check asks whether the change affects interaction or feedback, with explicit treatment for wording-only updates. BAAG combines the results to recommend whether to try a prototype. The model has no authority to approve a release.

## Controlled comparison

Two development sets of 16 invented English and Russian examples were used to refine the criteria. A third set of 16 was held out until the questions were fixed. Its cases include changed and unchanged interfaces, failure and retry outcomes, conflicting permissions, numeric boundaries, unrelated requirements and a quoted instruction embedded in a requirement.

The comparison used JEV 1.14.0, one request per variant, the same 16 cases in the same order and the same score thresholds. Fourteen cases had a specific expected outcome. Two lacked sufficient evidence. The counts below describe the first pass only.

| First pass | Correct specific answers | Unresolved clear cases | Correct abstentions | Incorrect specific answers |
| --- | ---: | ---: | ---: | ---: |
| Shared inputs, previous questions | 12 | 2 | 2 | 0 |
| Per-question inputs, revised questions | 14 | 0 | 2 | 0 |

The two previously unresolved cases were an email label edit and an omitted failure outcome for withdrawal. Reversing the revised batch preserved the 16 final verdicts in another run. Individual scores varied. Wording and context changed together in the comparison. This small sample cannot establish an error rate for real products or other providers. The recorded reply is from a separate repeat using the application code.

## Regression checks

Run `node --test tests/inspection.test.ts` locally. The offline test rebuilds the packet from the synthetic inputs, verifies its fingerprint, decodes the saved response and compares it to the expected labels. It also checks that a question carries the same inputs when issued by itself. The digest detects changes to the questions. When they change, review the examples and capture fresh results with synthetic data before updating the fixture. No live provider is used by the test.

A result must meet the existing score and margin thresholds. JEV [derives confidence from the probability distribution](https://docs.typesafe.ai/confidence). The lower score is a conservative filter, and the two numbers should not be counted as independent signals. A weak vote can be rephrased once with owner consent. A confident finding of insufficient evidence stays open until a person reviews the requirements. A new wording cannot supply a missing business rule.
