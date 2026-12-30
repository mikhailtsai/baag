# BAAG modules

[Graph and migration guide](model/refactoring.md) · [Installation](install.md) · [Connect the work](work.md)

The studio is one program with one database. Five modules share it. Each owns one kind of decision.

```mermaid
flowchart LR
    S["baag-specs"] -->|Approved release| T["baag-tasks"]
    T <-->|Changes, tasks, steps| E(["Executor"])
    E --> P(["Product"])
    P -->|Number of its release| D["baag-delivery"]
    D -->|Implemented| T
    T -->|Blocked by the executor or stopped by the owner| S
    subgraph Platform
        X["baag-access"]
        Y["baag-operations"]
    end
```

| Module            | Decisions and data it owns                                                                                                        |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `baag-specs`      | Graphs, branches, checks, discussions, candidates and immutable releases. Records the owner's personal approval                   |
| `baag-tasks`      | [The state of each release](../src/development.ts), its difference from the last implemented one, the tasks and who works on them |
| `baag-delivery`   | The [release that the product names](../src/version.ts). Only this makes a release implemented                                    |
| `baag-access`     | Membership, sessions, connections of three kinds, consent and the authority to act. Only the owner approves a release             |
| `baag-operations` | Health, model providers, limits, backup, restoration and upgrades                                                                 |

The boundary is the project. An [executor](work.md) is outside: BAAG does not know its repositories, keeps no sign-ins of its agents and never calls it. The executor asks and reports.

Each module changes its own records through explicit operations. The studio pages and MCP use the same rules for access.

## Example

1. A school approves a Spanish exercise as R2. R1 is implemented, so R2 goes into development.
2. An executor on someone's computer asks, reads what changed since R1 and reports five tasks. **Release progress** shows who works on which one.
3. A screen needs a recording that nobody has. The executor blocks R2 and says so. The owner corrects the screen and approves R2.2.
4. The executor goes on with its tasks. The next draft waits meanwhile.
5. The school's own pipeline publishes the exercise. The product names release 2, edition 2 at its [version address](running-version.md), and R2 is implemented. R3 can be approved.

## Before R8

Up to version 0.4 BAAG also had an orchestrator, agents and runners of its own. [How an upgrade treats them](work.md#coming-from-an-earlier-version). Verified results of that time are [read only](../src/earlier.ts).
