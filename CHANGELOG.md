# BAAG release history

Software versions identify the code that runs a BAAG installation. Each project has its own numbering for the specifications its owner has approved. The [BAAG project history](spec/approved/README.md) tracks those decisions separately.

## 0.3.0 · Local build

The specification comes first. [R6](spec/proposals/README.md) is proposed and this version follows it.

- **Describe a process** one question at a time. Answers become linked items with the names you typed. Nothing is invented.
- **What is missing** lists gaps by 17 exact checks, those that block a release first, with the fix in place. Write a reason if a gap is right as it is.
- **Several facts** can decide a rule together. BAAG names a combination without an answer or with two.
- **Planned** items stay in the specification and out of the delivery plan and the running application. Marking a built item asks the builder to remove it.
- The owner sees open and explained gaps, planned items and the number of exact checks before approving. One build now checks up to 500, up from 128.
- **Several owners.** An owner shares ownership in person with a member who has a passkey. The last owner stays.
- Failed sign-ins from an unknown browser no longer lock out the owner's own browser. An invitation lasts exactly 48 hours.
- MCP: `read_spec` starts with an outline instead of the whole graph, `review` returns gaps with their fixes, `prepare` can clear a field.
- The history of a project with a long change request can be exported again.
- Run the studio [in k3s](docs/k3s.md) with your own sign-in in front and runners on other machines. A version tag publishes a studio image.
- A paired runner waits while the studio restarts behind a proxy, instead of stopping on its 502 or 404. It keeps running work and sends a finished result once the studio is back, within the lease.
- Repository documents are in English. Earlier Russian notes moved to [docs/archive](docs/archive/README.md).

A project that was ready for release in 0.2.0 can show new blocking gaps, for example a process that never ends or text that still says “to be decided”. Approved releases stay as they are and still import. Applications installed in 0.2.0 keep working, and unfinished runs continue.

## 0.2.0 · Local build

- Explore [six map views](docs/model/refactoring.md#map) of the selected version. Label module handoffs, author scenario paths, check transitions and trace dependencies back to the source. Domain briefs carry shared participants and decisions as read-only context.

- Set a backlog policy independently of runners. Freeze tasks per revision and review their coverage before accepting the plan. Allow automatic work through verification without authorizing publication.
- Invite a machine, verify its key and select approved identities for each versioned agent. Pin instructions, host account labels, text skills, operations and concurrency. Preview assignments and inspect signed reports, retries and acceptance evidence.
- Run the offline builder in its own Docker container with a private identity volume. Keep existing deployments and runner permissions through an explicit, owner-controlled transition. Back up the studio before upgrading to database schema 2.
- Import the [approved R5 specification](spec/approved/R5.json) into a new draft. Check the source version, language and item count before creation. The owner sees both the target release and the candidate number. Private project transfers retain the original presentation and candidate numbering when available.

## [0.1.0](https://github.com/mikhailtsai/baag/releases/tag/v0.1.0) · 2026-12-22

First packaged self-hosted release under the Apache License 2.0.

- Describe a product as a graph. Edit branches, compare a candidate with its base, try concrete examples and approve an immutable release with a passkey. Use English or Russian menus and choose a language per project.
- Give an MCP client project access to prepare and review changes. Configure optional decision and drafting models, review policy and per-project daily allowances.
- Pair Pi, Claude Code, a local example builder, a browser verifier and dedicated deployment runners. Choose manual operation or authorize a delivery policy for future releases.
- Publish checked static files to a dedicated website or GitLab Pages. Run small server applications with isolated business logic and a separate database for per-browser progress. Track blocked stages and retry failed deployments.
- Install with Docker Compose, inspect health and version, verify snapshots and restore into empty storage. The studio recognizes earlier unversioned BAAG data and records schema version 1.

See [installation and upgrade instructions](docs/install.md), [supported application boundaries](docs/product-service.md) and [security guidance](SECURITY.md). Keep a backup of the current volume and a matching copy of any application data before upgrading.
