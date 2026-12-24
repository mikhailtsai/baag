# Proposals

A proposal is not approved. It becomes a release only when the owner builds a candidate from it and approves it in BAAG.

## R6 · One process to describe, build and check

[`r6.json`](r6.json) contains the whole specification: 560 items and 3,435 links. It keeps all 482 items of [R5](../approved/R5.json) with the same identifiers and adds 78.

- **Plain English throughout.** 325 items were still in Russian. They and 55 more were rewritten in short sentences with one term for one thing. 102 items did not change.
- **One guided start.** [PW1](r6.json) asks about a process one question at a time.
- **Gaps are visible.** QG1 lists 17 exact checks, six of which block a release. QF1 puts the fix next to each gap.
- **Exact tables.** DT1 lets several facts decide together. Limits that were only prose now have a table and an example on each boundary.
- **Planned is marked.** PL1 separates what is described from what is built. A planned rule decides nothing in a running application. The hosted service and gradual rollout are planned.
- **Access.** RL1 allows several owners and always keeps one. SI1 keeps a stranger from locking an owner out.
- **Upgrades keep applications.** UP-1 shows what happens to an installed application, an unfinished build and a changed package.
- **One size for one build.** VS1 sets the limit at 500 exact checks. R6 itself has 220.

`npm run spec` checks that the proposal has no unexplained gap. One gap is explained: the visitor uses the published product directly, so nobody performs that step inside the studio before it.

To review it, create a project, choose **Start with → Import snapshot or history (JSON)** and select [`spec/baag-project.json`](../baag-project.json). It holds the approved releases R1 to R5 and an open draft with R6. **Compare** shows every difference from R5. If you approve it there, the release gets the number R6.

`npm run spec:project` builds that file again after the proposal changes.

## Earlier proposals

The other files led to R4 and R5. They are kept as they were.
