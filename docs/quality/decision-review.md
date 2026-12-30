# Evaluating semantic checks

[Owner workflow](../semantic-review.md) · [Offline tests](../../tests/inspection.test.ts) · [Script](../../scripts/checks.ts)

## Current questions

Until December 2026 most answers of a real review were “could not decide”: 30 of 39 in one release of BAAG itself. A question about two texts had four answers. “They agree” and “they have nothing in common” both mean that all is well, but the model divided its certainty between them, and neither reached 0.80. The model also got whole texts and did not learn what had changed, and only pairs with three kinds of links were compared.

Now each question has a yes or a no, and the answers to several short questions count together. How a mark comes about is in [the workflow](../semantic-review.md#data-limits-and-history).

### What was measured

All of this went to JEV on 28 December 2026. The rules for choosing were written before the replies.

- **Which questions and which model.** 73 contradictions and 28 harmless edits in the approved releases of BAAG. Twelve of the contradictions were real: a release had changed one item and forgotten the other. The others were made for the measurement. The previous questions found 13 with JEV 1.14.0 and 33 with JEV 1.16.0. The new ones found 48 and 61. The questions were chosen with 44 of the contradictions, and the other 29 only show how they do.
- **Russian texts.** 16 contradictions and 16 harmless pairs: all 16 found, none marked wrongly.
- **A whole specification.** All 931 pairs of one release: 36 marks. In 16 of them the texts did contradict each other or one was unclear, 20 were wrong. Before the measurement we had decided to look for another way if fewer than a third were real.
- **Failure and repeat.** 49 steps as they are, and again without every sentence about failure or repeating. The question about a failure separates the two well enough. The one about a second attempt does not, so BAAG no longer asks it.

### The control set

[This set](../../tests/fixtures/checks.json.gz) keeps the texts, the right answers and what `jev-1.16.0` answered to exactly the questions of BAAG:

| Question                         | Problems found | Marked without a problem |
| -------------------------------- | -------------: | -----------------------: |
| Two items                        |       77 of 89 |                  1 of 44 |
| The text of a rule and its table |       45 of 46 |                  2 of 56 |
| The outcome of a failure         |       38 of 51 |                  4 of 51 |

`node scripts/checks.ts` prints these numbers and the names of the missed ones. The offline test fails if a word of a question, the size of a call or the model changes, because the numbers then say nothing about BAAG any more. Ask everything again before such a change goes out: `JEV_API_KEY=… node scripts/checks.ts MODEL save` takes 28 calls and costs a few cents. If the result is worse, keep the old words or choose other limits in `src/inspection.ts`.

### Gemini

`gemini-decision-2` answered the control set on 30 December 2026, with a key of Google AI Studio and with the limits of JEV. The question about a pair and the one about a table go to Gemini as a choice of two.

| Question                         | Problems found | Marked without a problem |
| -------------------------------- | -------------: | -----------------------: |
| Two items                        |       73 of 89 |                  0 of 44 |
| The text of a rule and its table |       40 of 46 |                  0 of 56 |
| The outcome of a failure         |       50 of 51 |                  6 of 51 |

- **It finds fewer real contradictions.** Of the twelve that happened in releases of BAAG it found two, and JEV eight.
- **Its limits would be others.** With 0.15 for pairs it would find 81 of 89 and five of the twelve, still without a wrong mark. With 0.80 for tables it would be 41 of 46 without a wrong one, and with 0.60 for failures 47 of 51 with 3 wrong. These limits were chosen with the same set, so they promise too much, and BAAG does not use them.
- A whole specification was not measured with Gemini.

`GEMINI_API_KEY=… node scripts/checks.ts MODEL FILE` repeats this. It asks as the studio does and writes the answers to a new file.

### Known weaknesses

- **What a release forgot is the hardest.** Of the twelve real contradictions the questions found eight.
- **One person wrote and judged most of the set.** The made contradictions are clearer than those that happen by themselves.
- **The limits hold for one model.** TypeSafe.ai lists only the names `jev-latest` and `jev-preview`, and both move from one version to another. In December 2026 `jev-latest` was still `jev-1.14.0`, which finds less, and `jev-preview` was `jev-1.16.0`. The history of a review names the version that answered. The note about another model looks only at the assigned name, so it also appears with `jev-preview`.
- **Pairs without a link are never compared.** A contradiction between two items that do not name each other stays unnoticed.
- **Other decision services were not measured**, and Gemini only with the control set.

## Earlier questions

The rest of this page is history. Its questions are no longer asked, and their examples and replies are in the repository up to version 0.6.0.

### The question about a table until December 2026

After the measurement below, the question about a rule and its table (`table`) was worded again. It asked whether the text says _anything else_ than the table. Now it asks how the two relate, in the same way as the question about two descriptions. It also says that a number without a name in the table measures what the text measures. The second wording changed a little. The other questions stayed the same, but they are no longer asked about a change that the model cannot see.

19 invented examples, most of them with matching limits, went to JEV 1.14.0 on 25 December 2026. The rule for choosing was written before the replies: the first ten may decide, the other nine only show how the chosen wording does. The numbers are answers as expected after the thresholds of BAAG. None of the first ten was wrong and sure.

| Wording             | First ten | Other nine | Wrong and sure |
| ------------------- | --------: | ---------: | -------------: |
| New, used then      |         9 |          7 |              1 |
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

By the rule of the third measurement the last way would have won. That rule hardly counted the clear cases it left to a person. We therefore wrote another rule, with a price for both mistakes, before the fourth measurement and after we had seen the third. By that rule the sign alone won, by a difference within the spread of a repeated call. **So BAAG keeps the sign alone.**

### Weaknesses then

Look at these places yourself. BAAG shows a wrong sure answer as “no remarks”, so nobody asks again.

- **The exact limit.** “18 and younger” against “< 18” and “30 minutes and longer” against “> 30 min” were called consistent, the first in each call that wrote the limit as a sign. Exact examples at the limit find this in BAAG itself: they are calculated without a model.
- **A vague word against an exact limit.** “If somebody waits for too long” was called consistent with “≥ 90 min” in all four calls, with 0.93 in the wording that BAAG uses. “Around 50 euros” got 0.71 and 0.76 with a sign, just below the limit for a sure answer.

## The questions before that

The questions changed again after use on a real specification: most answers were “low confidence” or “more context needed”, also where the rule and its example said the same. The model was asked about the result of a table that it did not get, and had no answer for two texts that have nothing in common. Now the table goes along, and “nothing to compare” is an answer of its own.

The examples for these questions are invented and contain a clear contradiction, a full match, an unrelated pair and a real lack of detail. They were sent to JEV 1.14.0 on 25 December 2026: the 15 pairs and tables with the questions before and after the change, and once more with the questions after it. The table counts what BAAG shows after its thresholds.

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
