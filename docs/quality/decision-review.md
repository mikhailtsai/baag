# Evaluating semantic checks

[Owner workflow](../semantic-review.md) · [Synthetic cases and recorded reply](../../tests/fixtures/jev-review.json) · [Offline tests](../../tests/inspection.test.ts)

## Current questions

After the measurement below, the question about a rule and its table (`table`) was worded again. It asked whether the text says _anything else_ than the table. Now it asks how the two relate, in the same way as the question about two descriptions. It also says that a number without a name in the table measures what the text measures. The second wording changed a little. The other questions stayed the same, but they are no longer asked about a change that the model cannot see.

[19 invented examples](../../tests/fixtures/review-3.json), most of them with matching limits, went to JEV 1.14.0 on 25 December 2026. The rule for choosing was written before the replies: the first ten may decide, the other nine only show how the chosen wording does. The numbers are answers as expected after the thresholds of BAAG. None of the first ten was wrong and sure.

| Wording             | First ten | Other nine | Wrong and sure |
| ------------------- | --------: | ---------: | -------------: |
| New, used now       |         9 |          7 |              1 |
| Previous            |         7 |          7 |              1 |
| New, second wording |         8 |          6 |              1 |

- The example of two hours is clear again, with 0.95. The previous wording gave it 0.70.
- **All three wordings missed the same exact limit.** The text says “18 and younger”, the table “< 18”. JEV called them consistent with 0.91, 0.86 and 0.96. A second wording would not help, because nobody asks again after a sure answer.
- One contradiction about an exact limit became uncertain: 0.71 instead of 0.87.
- “Around 50 euros” is shown as uncertain, as expected, but the model leaned to consistent with 0.71.

### How to write a limit

Two more measurements compared three ways to write a limit in the table. The third used the 19 examples above and 13 new ones, the fourth 28 that the model had never seen. Each cell counts answers as expected, clear cases left uncertain, and wrong and sure answers.

| Limit                            | Third, 32 examples | Fourth, 28 examples | Fourth, repeated |
| -------------------------------- | -----------------: | ------------------: | ---------------: |
| `< 18 years`                     |         27 / 3 / 2 |          25 / 2 / 1 |                  |
| `< 18 years (18 not included)`   |         28 / 3 / 1 |          24 / 3 / 1 |       25 / 2 / 1 |
| `less than 18 years, but not 18` |         23 / 9 / 0 |          21 / 5 / 2 |                  |

By the rule of the third measurement the last way would have won. That rule hardly counted the clear cases it left to a person. We therefore wrote another rule, with a price for both mistakes, before the fourth measurement and after we had seen the third. By that rule the sign alone won, by a difference within the spread of a repeated call. **So BAAG keeps the sign alone.** The [examples and replies](../../tests/fixtures/review-4.json) of both are kept with limits written this way.

### Known weaknesses

Look at these places yourself. BAAG shows a wrong sure answer as “no remarks”, so nobody asks again.

- **The exact limit.** “18 and younger” against “< 18” and “30 minutes and longer” against “> 30 min” were called consistent, the first in each call that wrote the limit as a sign. Exact examples at the limit find this in BAAG itself: they are calculated without a model.
- **A vague word against an exact limit.** “If somebody waits for too long” was called consistent with “≥ 90 min” in all four calls, with 0.93 in the wording that BAAG uses. “Around 50 euros” got 0.71 and 0.76 with a sign, just below the limit for a sure answer.

## The questions before that

The questions changed again after use on a real specification: most answers were “low confidence” or “more context needed”, also where the rule and its example said the same. The model was asked about the result of a table that it did not get, and had no answer for two texts that have nothing in common. Now the table goes along, and “nothing to compare” is an answer of its own.

The [examples for these questions](../../tests/fixtures/review-2.json) are invented and contain a clear contradiction, a full match, an unrelated pair and a real lack of detail. They were sent to JEV 1.14.0 on 25 December 2026: the 15 pairs and tables with the questions before and after the change, and once more with the questions after it. The table counts what BAAG shows after its thresholds.

| 15 pairs and tables         | As expected | Clear case left uncertain | Wrong and sure |
| --------------------------- | ----------: | ------------------------: | -------------: |
| Questions before the change |           9 |                         4 |              2 |
| Questions after the change  |          13 |                         2 |              0 |
| Questions after, repeated   |          14 |                         1 |              0 |

- One of the two wrong answers before was a rule that says three hours with a table that says two. JEV called them consistent with 0.99. With the new question it finds the contradiction with 0.99.
- Three of the four uncertain answers before had nothing to compare. The earlier questions had no answer for them.
- **One example became worse.** A rule “no later than two hours before” and a table with the same limit got 0.99 before. With the questions after the change they get 0.75 and 0.65, with 0.23 and 0.34 for a contradiction. A person sees “uncertain”. The earlier question was easier: it asked about one exact value and not about the whole table.
- A rule without an outcome to compare is close to the threshold: 0.78 and 0.81.
- The other eight examples, about screens, failures and repeats, all got the expected answer. They were not sent with the earlier questions.

The examples were written together with the questions, not held out, and there are only 23 of them. They show no error rate for a real product. The second wording, which BAAG can use for a weak answer, was not measured.

Everything below is about the questions before both changes.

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

Run `node --test tests/inspection.test.ts` locally. The offline test decodes the saved response to the earlier questions and compares it to the expected labels. For the reply of December 2026 it does the same, where two clear cases stay uncertain. It also checks that each carries only its own inputs, also when issued by itself, and that every expected answer is possible. No live provider is used by the test.

A result must meet the score and margin thresholds. JEV [derives confidence from the highest probability](https://docs.typesafe.ai/confidence), so BAAG looks only at the probabilities. Using the lower of the two numbers had raised the threshold from 0.80 to about 0.87 with three answers. A weak vote can be rephrased once with owner consent. A confident finding of insufficient evidence stays open until a person reviews the requirements. A new wording cannot supply a missing business rule.
