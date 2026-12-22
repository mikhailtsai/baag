# BAAG modules

[English graph and migration guide](model/refactoring.md) · [Русский](architecture.md#модули-baag) · [Backlog and agent setup](delivery/agents.md) · [Current installation](install.md) · [Current delivery](automatic-delivery.md)

**Self-hosted architecture in 0.2.0.** The studio ships as a modular monolith in a single repository. A single container with persistent storage serves the UI and MCP, lets owners publish specifications and prepares a backlog. Operators can add runners on the same computer or on other machines. The module names describe ownership. They do not require five installations, databases or network APIs.

```mermaid
flowchart TB
    P["baag-prototypes"] -.->|Draft feedback| S["baag-specs"]
    M["baag-monitoring"] -.->|Findings and proposals| S
    S -->|Approved release| O["baag-orchestrator"]
    O <-->|Plan and status| T["baag-tasks"]
    O <-->|Profiles and grants| A["baag-agents"]
    O <-->|Requests and reports| R["baag-runners"]
```

Dashed connections mark future extensions. Arrows describe information flow. A release can be stored and reviewed even when execution is disabled.

## Five responsibilities

| Module | Decisions and data it owns |
| --- | --- |
| `baag-specs` | Versioned graphs, branches, checks, discussions, candidates and immutable releases. Records the owner's personal approval, the agreed scope and a durable release event. |
| `baag-tasks` | Plan revisions, epics, stories, tasks, dependencies, acceptance criteria, review decisions, assignments, comments and evidence links. Validates task transitions and retains their history between attempts. |
| `baag-agents` | Versioned execution profiles, including role, client, instructions, approved skills, eligible machines, operations and references to access grants. The MCP author and the execution agent are separate identities. |
| `baag-runners` | The studio's machine registry and zero or more connected workers. Tracks verified capabilities, reservations, attempts and cleanup. Each attempt gets its own disposable workspace. |
| `baag-orchestrator` | The release workflow. Proposes a plan, arranges independent review, selects agents, queues eligible work and requests capacity. Coordinates retries, publication and confirmation at the target. |

Each module changes its own records through explicit operations. The studio supplies shared project access, provider configuration, credential mediation, limits and audit. UI and MCP use the same authorization rules. A runner reports the result of an attempt. Only an independent decision against the required evidence can close a task.

## Example

1. A school approves a Spanish exercise. The studio persists the release and event together. If planning is unavailable, the specification remains accessible. Replaying the event produces one logical plan.
2. The orchestrator proposes tasks. The backlog records them as `new`. After an independent check accepts the frozen plan, automatic preparation moves tasks to `ready`. In manual mode the owner accepts the checked plan as a unit. Execution requires its own mandate.
3. With permission to proceed, the orchestrator chooses a version of Developer. The task retains that assignment while a machine is offline. When dependencies pass, the queue describes what the work requires. A `dev` tag alone cannot satisfy a requirement for a verified Pi environment.
4. A runner reserves the required resources and starts a clean attempt. The report names a commit and a merge request. Verification checks the exact revision. Publication requires authorization for the target and a separate observation that the expected version is running.

## Optional extensions

**`baag-prototypes`** helps the owner understand a proposed change **before approval**. It works with an exact draft revision and returns feedback to a branch. A changed draft makes its preview stale. Existing [tours and examples](tours.md) remain available independently.

**`baag-monitoring`** follows the deployed product **after publication**. It connects observations to the actual running revision and proposes improvements in a specification branch. These proposals follow the usual review and personal approval process. Immediate deployment verification stays part of the delivery workflow.

## Migration

The [R4 domain map](architecture.md#кто-за-что-отвечает) has nine domains. The [English proposal](model/refactoring.md#map) adds B10 Backlog and acceptance and B11 Execution agents. It moves existing records by stable ID. Delivery policy still governs the target, evidence and recovery. Splitting processes is a separate operational decision.

Version 0.2.0 persists [backlog revisions](../src/delivery/backlog.ts), stores [agent versions and invitations](../src/delivery/agents.ts) separately, and uses the [same selection rules](../src/delivery/matching.ts) in the owner preview and server dispatch. The [orchestrator](../src/delivery/automation.ts) drives approved release policies. The [worker protocol](../src/delivery/worker-api.ts) rechecks the signed recipient and lease before providing inputs. Existing 0.1.0 machine registrations can keep their original mode. Invited machines always need an explicit approved agent.

The [owner guide](delivery/agents.md) lists supported targets, grant boundaries and remaining limits. The prototype and monitoring extensions above describe future work.
