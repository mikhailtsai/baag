# Evaluating semantic checks

[Owner workflow](../semantic-review.md) · [Synthetic cases and recorded reply](../../tests/fixtures/jev-review.json) · [Offline tests](../../tests/inspection.test.ts)

## Current questions

The questions changed again after use on a real specification: most answers were “low confidence” or “more context needed”, also where the rule and its example said the same. The model was asked about the result of a table that it did not get, and had no answer for two texts that have nothing in common. Now the table goes along, and “nothing to compare” is an answer of its own.

The [examples for these questions](../../tests/fixtures/review-2.json) are invented and contain a clear contradiction, a full match, an unrelated pair and a real lack of detail. They were sent to JEV 1.14.0 on 25 December 2026: the 15 pairs and tables with the questions before and after the change, and once more with the questions after it. The table counts what BAAG shows after its thresholds.

| 15 pairs and tables         | As expected | Clear case left uncertain | Wrong and sure |
| --------------------------- | ----------: | ------------------------: | -------------: |
| Questions before the change |           9 |                         4 |              2 |
| Current questions           |          13 |                         2 |              0 |
| Current questions, repeated |          14 |                         1 |              0 |

- One of the two wrong answers before was a rule that says three hours with a table that says two. JEV called them consistent with 0.99. It now finds the contradiction with 0.99.
- Three of the four uncertain answers before had nothing to compare. The earlier questions had no answer for them.
- **One example became worse.** A rule “no later than two hours before” and a table with the same limit got 0.99 before. They now get 0.75 and 0.65, with 0.23 and 0.34 for a contradiction. A person sees “uncertain”. The likely cause is that the question asks whether the text says _anything else_ than the table. This is a guess.
- A rule without an outcome to compare is close to the threshold: 0.78 and 0.81.
- The other eight examples, about screens, failures and repeats, all got the expected answer. They were not sent with the earlier questions.

The examples were written together with the questions, not held out, and there are only 23 of them. They show no error rate for a real product. The second wording, which BAAG can use for a weak answer, was not measured.

A new wording makes every answer in an open draft or candidate outdated. So the question about tables will be changed together with other changes of the questions, and only after both wordings are measured on more examples of matching limits.

Everything below is about the questions before this change.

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

Run `node --test tests/inspection.test.ts` locally. The offline test decodes the saved response to the earlier questions and compares it to the expected labels. For the current questions it does the same with the reply above, where two clear cases stay uncertain. It also checks that each carries only its own inputs, also when issued by itself, and that every expected answer is possible. No live provider is used by the test.

A result must meet the score and margin thresholds. JEV [derives confidence from the highest probability](https://docs.typesafe.ai/confidence), so BAAG looks only at the probabilities. Using the lower of the two numbers had raised the threshold from 0.80 to about 0.87 with three answers. A weak vote can be rephrased once with owner consent. A confident finding of insufficient evidence stays open until a person reviews the requirements. A new wording cannot supply a missing business rule.
