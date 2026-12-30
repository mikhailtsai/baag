# Review changes before approving a release

[Setup](../README.md#review-a-change-with-a-decision-model) · [MCP](mcp.md)

## Try the boundary case

1. Create a project from **Forma Studio**. On the first draft change “at least two hours” in **Class credit refund** to “at least three hours”. Leave the table and tested examples at 119 and 120 minutes.
2. Open **What is missing**. The table still agrees with its examples. A separate question compares the text of the rule with its whole table, where 120 minutes is also given as two hours.
3. Read the question locally, or send it as the owner. **Check all remaining** covers everything that is left, **Review batch** one call. Expand **Exact inputs and questions**, check the destination, the number of questions and calls, and confirm. This is the only step in this workflow that contacts the decision provider.
4. Contradictions and missing outcomes are at the top. Open one to see the two inputs and the source items. A model can miss a conflict. Decide the policy first. If three hours is correct, update the table, expectations and boundary examples together. If two hours is correct, restore the wording.
5. Review the new revision. Build the candidate, check the full scope and decide personally whether to release it.

When a base release exists, **Scenarios → In this version** starts with the new or changed examples and scenarios that use a changed rule. The other scenarios and processes stay in the selector.

## What each result means

| Finding | Owner action | Strict review |
| --- | --- | --- |
| Possible conflict | Compare the two requirements for the same situation. | Holds the candidate. |
| Missing outcome | Define what happens on failure or repeat, or explain why it does not apply. | Warning. |
| Nothing to compare | The model says that the two texts speak about different things. It can be wrong, so every pair can be opened. | Holds nothing. |
| The model could not decide | If the place matters, read both texts. After the initial pass you may send a rephrased question. | Holds a nonvisual question. |
| More context needed | Check the actor, the conditions and the expected outcome. Clarify which case each requirement describes. | Holds a nonvisual question. |
| Too long to send | Read the texts and the table yourself. BAAG never shortens them. | Holds the candidate. |
| Prototype suggested | Try the interaction with the owner before settling the design. | Advisory. No prototype or design is generated. |
| Unchecked | Check all that remain, or one call of up to 18 questions. | An incomplete pass holds the candidate. |

**Project review policy** controls whether review is advisory or strict. Only the owner can record a manual rationale on a blocked candidate. This resolves the semantic hold for that snapshot, preserves the findings and leaves release approval to a separate action. An open owner question or a formal error still prevents release.

## Data, limits and history

BAAG builds a plan from the difference against the base release. On the first version it covers the proposed graph. Questions use changed items and selected linked requirements. BAAG calculates the examples of a table itself and asks one question for each rule with a table: does its text agree with it? The table goes along with its rule in every question, except as described below. A change that the model would not see, such as another ID of a table row, raises no question. Screens are not compared with the data they show, and prototypes are considered only for screens and steps. A change of a goal can therefore raise no question. BAAG then says so, and strict review holds nothing.

Answers count only for the questions they were given to. After an edit BAAG asks only what changed. An earlier answer is used again in another draft or in a new candidate of the project if the question, both texts with their tables, the assigned model, the model that actually answered and the required certainty are all the same. Gemini reads all questions of a call as one text, so its answer is used again only if none of the questions of that call has changed. After an edit it is therefore asked more than JEV, which gets each question separately. A contradiction stays in any case. An earlier answer is marked **from an earlier check**, and opening it shows which one. A contradiction passes on in the same way, a manual rationale of the owner never does. If two questions of a version read the same and got different answers, the stricter answer counts for both in every later draft and candidate, also without an edit. A change of the project language takes no contradiction away, even if something else is edited afterwards. Other answers about tables are asked for again, because tables read differently in another language. If BAAG is not sure that nothing changed, it asks again, for example after a reply that did not name its model. Answers from versions of BAAG before this change have no mark of their question and count only where they were given.

If an upgrade changes the questions, open drafts and candidates have to be checked again, and the page says so. If a contradiction was among the old answers, the page names the items. In strict mode it holds the candidate until exactly that question is asked again. If BAAG has no such question any more, only a manual rationale of the owner settles it. Closed candidates and releases keep their answers. The other way round, a version of BAAG from before the change does not know the new answers. If you go back to it, a contradiction that only a new round found holds no candidate there, and if its own earlier rounds were complete, it asks nothing again. So look at the contradictions before you go back.

If more than one call is needed, **Check all remaining** sends them one after another after one confirmation. It shows the number of questions, calls and characters and the contents of each call first. If the call limit is lower, it covers what fits and says how many questions stay. Every call counts towards the limit, also a failed one. The answers of each call are saved at once. You can look at other parts of BAAG meanwhile. The list that you opened stays as it is, also if the limit changes before you confirm. The run ends if you stop it, close the page or edit the version, if another person signs in to the same browser, and at the first error. After an edit BAAG says why the run ended. The answers appear by themselves. If the page has text that you have not saved, it keeps the text, waits and says so. Going on asks only what is left.

An individual packet contains up to 18 questions and 24,000 UTF-16 code units of source material. Each question includes its own input, instructions and allowed answers. If a question about a refusal or a repeat is too long with the tables of its rules, it goes without them, and the packet and the page say so. Such an answer counts only while the question is still asked without the tables. A text or a table is never cut. The owner can inspect the packet before sending. Text may itself contain private data. Notes, credentials, file contents, account fields and chat history are never added to the packet.

A valid response must match the question set and its choices. The winning probability must reach 0.80. JEV derives its confidence from the same probability, so BAAG does not use it. The two highest probabilities must differ by at least 0.25. These are triage thresholds. They do not guarantee accuracy. A declined call, a malformed reply or a reply for a stale revision adds no evidence. BAAG never retries automatically. Each round takes the pending questions in one order: tables, refusals and repeats, agreement, prototypes, and in each group the items with the most links first. In advisory mode you can stop at any point. Later rounds cover pending questions first. With fresh consent, BAAG can ask about an undecided question in different words once per assigned model for that revision. The second phrasing uses the same evidence. A confident selection of “insufficient evidence” calls for clarification in the draft and is excluded from retries. Findings are tied to the exact question, see above.

For JEV, each [Choice question](https://docs.typesafe.ai/primitives/choice) contains one evidence object. Only the task and instructions for handling quoted text are shared. A visual check, for example, compares the previous and proposed interaction, including additions and removals. Gemini receives named inputs and string instructions. See the [test cases and limitations](quality/decision-review.md).

The installation administrator chooses a shared lifetime allowance per project or separate daily allowances per provider and model in every project. Daily mode denies unlisted routes. Reassigning a job does not reset the counters. A project lifetime cap and an explicit server `MODEL_CALL_LIMIT` remain hard ceilings. Local models are excluded. The counters track attempts reserved by this installation, independent of provider charges, subscription quotas and requests made directly by a chat client.

An MCP client calls `review` with a branch and revision or a candidate ID. It reads `semantic.checks.items`, where findings come first, passes `next` for the next page, uses `read_spec` for the referenced items, and passes `semantic.ownerUrl` to the owner. The agent can propose edits. It cannot send batches, change policy, record a manual review or release a specification.

### Gemini

Google serves Gemini in two places, and **Access** in the connection of Google Gemini chooses one:

- **Google AI Studio key**: only the [key](https://aistudio.google.com/docs/api-key). BAAG asks `generativelanguage.googleapis.com`. For semantic checks choose a model from the list, such as `gemini-decision-2`. The list leaves out models that do not answer the kind of request that the task needs. With an unpaid key Google [uses what is sent](https://ai.google.dev/gemini-api/terms) to improve its products, and people may read it.
- **Google Cloud access token**: a token and the ID of its project. BAAG asks `aiplatform.googleapis.com`. The token expires, usually after an hour, and has to be replaced.

A key of one place does not work at the other. An earlier version of BAAG knows only Google Cloud, so after going back to it connect Gemini again.

### Other decision models

Several services offer the same API as JEV: `POST /systemone` with a `state` and named questions, and `GET /models`. In **Connections → Models** the installation administrator can add one with **Add decision model**: a name, the address up to `/systemone` and a key. For [Nace](https://console.nace.ai/docs/drex) the address is `https://console.nace.ai/v1`. Then choose the service and a model from its list for **Semantic checks**, set a call limit, because a new model starts with none, and test the connection.

- The address needs HTTPS and a public name. The key is stored encrypted, like the keys of other providers, and goes only to this address. Redirects are refused.
- Each question carries its own evidence, as for JEV. The [thresholds above](#data-limits-and-history) are the same for every service, but they were only tried with JEV and Gemini, so read the first answers of another model with care.
- Such a connection serves semantic checks only. Projects that have refused JEV refuse it as well.
- Services with the OpenAI Decisions format alone, `POST /decisions`, are not supported.
- An earlier version of BAAG does not show these connections and leaves the checks without a model. After the upgrade they are there again. Check their daily limit then: saving the limits in the earlier version drops it.
