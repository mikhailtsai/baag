# Security

## Report a vulnerability

Please [report a vulnerability privately on GitHub](https://github.com/mikhailtsai/baag/security/advisories/new). Include the BAAG version, affected component, operating system, installation mode, expected behavior and a minimal reproduction with fictional data. Use the private report for sensitive details. Leave out real tokens, passkeys, backups, logs containing secrets and customer specifications. For ordinary bugs, see [Contributing](CONTRIBUTING.md).

The current maintenance target is the [latest published release](https://github.com/mikhailtsai/baag/releases/latest). Check the [change log](CHANGELOG.md) and the [upgrade procedure](docs/install.md#upgrade-or-roll-back) before updating.

## Deployment boundaries

- Keep the studio on loopback or a [private HTTPS network](docs/self-hosted.md). On a remote host provision the administrator before exposing the service. Use one trusted operator and one running studio per local volume. Restrict access to the Docker daemon, host, backups and mounted secrets.
- Issue project tokens to individual clients and revoke unused access. Treat content imported from other people as untrusted input. Review recipients, examples, code scope and costs before sending any material to a model.
- An [executor](docs/work.md) is your own software on your own machine. BAAG gives it no orders and does not sandbox it. Keep its keys to code, pipelines and production there. BAAG needs none of them.
- Give the executor a connection of its own with **Do the work**. Such a connection cannot see drafts or change the specification. It can only report tasks, steps and a block, and its texts are shown as data from outside. If its machine was compromised, disconnect it, revoke what else it held and check the code that it published.
- BAAG reads the [version address](docs/running-version.md) of a project from the studio's own network, without a key and without following redirects. Only the owner sets it. Link-local and cloud metadata addresses are refused. Private addresses are allowed, so an owner can learn whether an internal address answers with a version file.
- **Implemented** means that the product names the release at its version address. It is a statement of the product, not a check of its behavior or a security review of the code.
- A studio backup may preserve active sessions, keys and connections. Store it encrypted and [verify the recovery conditions](docs/install.md#backup-and-restore). Following suspected compromise, isolate affected machines, stop your executor, revoke access, rotate exposed secrets, including those of your own agents, and check external effects before resuming.
