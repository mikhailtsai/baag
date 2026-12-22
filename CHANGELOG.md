# BAAG release history

Software versions identify the code that runs a BAAG installation. Each project has its own numbering for the specifications its owner has approved. The [BAAG project history](spec/approved/README.md) tracks those decisions separately.

## [0.1.0](https://github.com/mikhailtsai/baag/releases/tag/v0.1.0) · 2026-12-22

First packaged self-hosted release under the Apache License 2.0.

- Describe a product as a graph. Edit branches, compare a candidate with its base, try concrete examples and approve an immutable release with a passkey. Use English or Russian menus and choose a language per project.
- Give an MCP client project access to prepare and review changes. Configure optional decision and drafting models, review policy and per-project daily allowances.
- Pair Pi, Claude Code, a local example builder, a browser verifier and dedicated deployment runners. Choose manual operation or authorize a delivery policy for future releases.
- Publish checked static files to a dedicated website or GitLab Pages. Run small server applications with isolated business logic and a separate database for per-browser progress. Track blocked stages and retry failed deployments.
- Install with Docker Compose, inspect health and version, verify snapshots and restore into empty storage. The studio recognizes earlier unversioned BAAG data and records schema version 1.

See [installation and upgrade instructions](docs/install.md), [supported application boundaries](docs/product-service.md) and [security guidance](SECURITY.md). Keep a backup of the current volume and a matching copy of any application data before upgrading.
