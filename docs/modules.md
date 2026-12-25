# BAAG modules

[Graph and migration guide](model/refactoring.md) · [Installation](install.md) · [Connect the work](work.md)

The studio is one program with one database. Five modules share it. Each owns one kind of decision.

```mermaid
flowchart LR
    S["baag-specs"] -->|Approved release| T["baag-tasks"]
    T <-->|Events, tasks, questions| E(["Executor"])
    E -->|What the product does| D["baag-delivery"]
    D --> T
    T -->|Question for the owner| S
    subgraph Platform
        X["baag-access"]
        Y["baag-operations"]
    end
```

| Module            | Decisions and data it owns                                                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `baag-specs`      | Graphs, branches, checks, discussions, candidates and immutable releases. Records the owner's personal approval                                              |
| `baag-tasks`      | What is still to be done. It is [derived](../src/progress.ts) from the release, the reported tasks and the statements about the product, and is never stored |
| `baag-delivery`   | [Statements about the product](../src/observation.ts) and the [version the project reports](../src/version.ts). It confirms nothing by itself                |
| `baag-access`     | Membership, sessions, connections of three kinds, consent and the authority to act. Only the owner approves a release                                        |
| `baag-operations` | Health, model providers, limits, backup, restoration and upgrades                                                                                            |

The boundary is the project. An [executor](work.md) is outside: BAAG does not know which agents, people and tools it uses, gives it no orders and never calls it. The executor asks for events and reports.

Each module changes its own records through explicit operations. The studio pages and MCP use the same rules for access.

## Example

1. A school approves a Spanish exercise. The release and its event are stored together.
2. An executor on someone's computer asks for events, reads the release and reports five tasks. **Release progress** shows two rules that no task covers.
3. One rule contradicts a screen. The executor asks. The question opens a branch, the owner answers, and the answer comes back as an event.
4. The tasks are done. A tester with its own connection learns this, tries the exercise and finds that one step works differently. The executor learns that too.
5. After the fix everything is confirmed. The school's own pipeline publishes it and [names the running commit](running-version.md). The executor has said what is in it, so the owner sees which work the students have.

## Before R8

Up to version 0.4 BAAG also had an orchestrator, agents and runners of its own. [How an upgrade treats them](work.md#coming-from-04-or-earlier). Verified results of that time are [read only](../src/earlier.ts).
