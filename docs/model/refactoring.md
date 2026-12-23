# From release to acceptance

[Module boundaries](../modules.md) · [English graph proposal](../../spec/proposals/architecture.json) · [Agent setup](../delivery/agents.md) · [Current implementation](../quality/implementation.md)

**A draft based on the BAAG project's R4.** Start at `ARCH` in the specification. A school has approved a Spanish exercise. The owner wants to see who will implement it, why a machine might be idle and which build students can actually use.

## Map

Eight project-level contexts group eleven domains. The map shows the title of each module and keeps its stable ID in the details. Six modules cover the work from specification through delivery. Two serve the whole installation.

| Context | Domains | Record to inspect |
| --- | --- | --- |
| `baag-specs` | B2 Product model, B3 Collaboration, B4 Specification quality, B5 Releases | S21 commits the approved snapshot and XA1 delivers the release event. |
| `baag-tasks` | B10 Backlog and acceptance | O14 and O15 keep their identities. BO1 and BO3 describe the card and its assignment. |
| `baag-agents` | B11 Execution agents | BO2 pins the execution profile. XA3 exposes eligible revisions. |
| `baag-runners` | B7 Execution | O16 identifies a machine. O17 records capacity and O18 records an attempt. |
| `baag-orchestrator` | B6 Planning | O13 limits the cycle. S62 requests an assignment. |
| `baag-delivery` | B8 Delivery | S41 checks the target. S42 reconciles an uncertain result. |
| `baag-access` | B1 Projects and access | W2 controls membership and X8 authorizes operations. |
| `baag-operations` | B9 Operations | W25 makes blocked work visible. SH01 describes setup. |

People and services appear under **Participants**. The two project-wide decisions describe the architecture and future extensions. Neither participants nor decisions form an extra domain. The optional extensions in `ARCH-FUTURE` can return proposals to a branch. They have no authority to release or deploy.

The map reads explicit `contains` edges from a project-level context to domains. A context inside a domain still describes its local vocabulary. A domain with two parent groups makes the overview ambiguous, so the map shows individual areas. Switching levels preserves node IDs, links and selection. Only edits to the specification can move an obligation into a different planning area. AG1 and AX1 capture these expectations.

### Read a snapshot

All six views use the same branch revision, candidate or approved release. They describe expectations recorded in that snapshot. To see current runner capacity and actual results, open **Implementation**.

| View | What to look for |
| --- | --- |
| Architecture | Start with the approved release. Follow the labelled requests from Orchestration and open any module to inspect its domains. |
| Processes | Choose an AX3 scenario or a process. Compare the last step of a successful delivery with a stopped or uncertain one. |
| Participants | Select a person or service to see its declared involvement. Participation conveys no access rights. |
| Data | Select an object such as BO3 to see who reads or changes it. |
| Dependencies | Start with BG07. Expand an affected item to see one shortest path back to the selected item. References appear separately. |
| Full graph | Switch between modules and domains while keeping the selection. The candidate has 482 items and 2,971 directed links. |

### Author the map

Use **Show as a module** on a project context. In MCP, set its `module` to an object with `layer` (`product` or `platform`) and a short `summary`. Connect it to its domains with `contains`. A `uses` edge to another module can carry a short `label` naming the request or event. The map lists connections that cannot fit the diagram. It never infers ownership or a transfer from a name. Older snapshots without these module details keep the full graph as their initial view.

An example choice can have a `path` of 1–80 step IDs in authored order. Give the example a `uses` link to each step. A label on this link provides a short caption. Each transition needs a `next` link to the step or to a process that explicitly contains it. A path can revisit a step and can stop before the end of the process. Missing steps and skipped transitions fail validation. Paths illustrate a possible execution and cannot start work.

### Compare outcomes

| AX3 scenario | Last step | What the owner can conclude |
| --- | --- | --- |
| Deliver and verify the target | S41 | An independent observation identifies the running version. |
| Save the specification only | S24 | The specification is available. Execution remains off. |
| Wait for plan acceptance | S27 | The owner can review the checked tasks. |
| Developer has no available machine | S32 | The assignment survives. No slot has been reserved. |
| Verify without publishing | S38 | The checked build stays inside the approved boundary. |
| GitLab denies publication | S40 | Correct the missing permission before retrying. |
| GitLab loses the reply after a write | S42 | Reconcile the target before issuing another write. |

## Control

The owner chooses a ceiling under RL3 and P1. Specification only is the default. Backlog only allows a reviewed plan without execution. Through verification permits isolated work. Through deployment additionally requires a target policy and independent observation.

1. S21 and XA1 record one logical release event. S24 resumes the same cycle on redelivery.
2. S26 proposes a plan. S27 gets a separate verdict. Review can ask S32 for a capacity estimate without a reservation.
3. S59 records readiness. S62 can request an assignment only for eligible work under a current mandate.
4. S32 and S33 check and reserve capacity at dispatch. After S34–S36 an independent reviewer checks evidence at S60.
5. S41 observes what is running. A confirmed refusal can be retried after correction. A missing reply requires reconciliation first. Try BX11 and BX12.

## Tasks

A new plan for this candidate has eleven domain briefs, one build and one independent verification. A brief owns its `items`. Linked project participants, decisions and module headings appear separately in its read-only `context`. Each context reference must be supported by the snapshot. An unassigned requirement still creates visible work. AG4 and AX4 describe these boundaries.

The earlier graph placed the plan and task contract under planning. The backlog now owns T10, O14 and O15 in K11. Planning proposes revisions through XA2. A task can be ready while execution remains disabled. The BO3 assignment survives a temporary shortage. Attempt history and evidence survive retries.

| Owner question | Process or step | Rule and example |
| --- | --- | --- |
| Can the school prepare work before buying a machine? | S26 | BG01 → BX01 |
| What happens when feedback for a wrong answer is missing? | S27 | BG02 → BX02 |
| Can ready tasks run without a mandate? | W28, S59 | BG03 → BX03 |
| Does a merge request prove the feature works? | S36, S60 | BG10 → BX10 |

## Agents

W29 records the profile under B11. S61 pins reviewed instructions, skill revisions, recipients and grants. The registry answers XA3 with eligible versions and reasons, excluding secret values. W30 and S62 ask the backlog to record an assignment. BX06, BX07 and BX09 cover revocation, shortages and restricted GitLab operations. The identity editing specifications over MCP has no automatic execution rights.

## Runners

W15 verifies identity and capabilities. W16 checks the machine and reserves capacity. W17 confirms an isolated attempt, reports evidence and verifies cleanup. BX04, BX05 and BX08 cover invitation replay, missing capabilities and shared capacity. A disconnected worker may still hold an unclean slot.

AG2 and AX2 define the transition from a combined profile. Keep earlier attempts and receipts tied to their original mandate. Reconcile uncertain writes first. Obtain owner approval for the new recipients and grants before dispatching under the split model. Restoring earlier product behavior does not reinstate revoked permissions.

## Operations

The English revision incorporates four earlier proposals into a single R4 branch. Every source rule and example keeps its stable ID, typed links and choices. The three older delivery proposals are mapped by domain ID to avoid losing membership when context names change.

| Earlier proposal | Records | Scenarios | Where to check |
| --- | --- | --- | --- |
| Self-hosted setup, Git and website | SH01–SH07 and ST01–ST07 | 14 | [Installation and repository inputs](../self-hosted.md) |
| Automatic delivery | AD01–AD06 and AT01–AT06 | 12 | [Target, retries and confirmation](../automatic-delivery.md) |
| Application service | PS01–PS06 and PT01–PT06 | 12 | [Progress, upgrades and recovery](../product-service.md) |
| Backlog, agents and runners | BO1–BO3, BE1–BE3, BG01–BG12 and BX01–BX12 | 32 | [Agent setup](../delivery/agents.md) |

These 70 outcomes, 39 retained from R4 and 17 architecture and migration outcomes give 126 preview cases. AX3 provides seven paths. AX4 covers three planning cases. The [regression test](../../tests/architecture.test.ts) checks all four sources against the combined proposal.

## Reviewing this revision

The English proposal is a complete set of upserts against R4. Replace records by ID and append new records in file order. There are no removals. Select the English branch alone. The older proposals remain available for comparison. Adding them again would introduce competing definitions under the same IDs.

R4 is the published R3 graph plus the local profile in this installation. The old release snapshots, their notes and the untouched parts of the draft retain their original language. Keep all new content, revisions, examples and presentation text in English. When bringing older branches forward, check domain membership by stable ID, especially for items using a translated context name.

The [R4 archive](../../spec/approved/R4.json) remains fixed. In 0.2.0 the map and reader implement the grouping view, the backlog and agents have independent histories, and the studio rechecks assignments on dispatch. The [setup guide](../delivery/agents.md) lists operational boundaries and commands to exercise the engine. Preview cases demonstrate the requirements. A separate browser run verifies a concrete delivery.
