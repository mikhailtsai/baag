# Security

## Report a vulnerability

Please [report a vulnerability privately on GitHub](https://github.com/mikhailtsai/baag/security/advisories/new). Include the BAAG version, affected component, operating system, installation mode, expected behavior and a minimal reproduction with fictional data. Use the private report for sensitive details. Leave out real tokens, passkeys, backups, logs containing secrets and customer specifications. For ordinary bugs, see [Contributing](CONTRIBUTING.md).

The current maintenance target is the [latest published release](https://github.com/mikhailtsai/baag/releases/latest). Check the [change log](CHANGELOG.md) and the [upgrade procedure](docs/install.md#upgrade-or-roll-back) before updating.

## Deployment boundaries

- Keep the studio on loopback or a [private HTTPS network](docs/self-hosted.md). On a remote host provision the administrator before exposing the service. Use one trusted operator and one running studio per local volume. Restrict access to the Docker daemon, host, backups and mounted secrets.
- Issue project tokens to individual clients and revoke unused access. Treat content imported from other people as untrusted input. Review recipients, examples, code scope and costs before sending any material to a model or runner.
- Keep building and checking on separate accounts or machines. Pair by fingerprint and code. BAAG needs no key to your repository, pipeline or production. If your own agent has one, keep it on that agent's machine. Never put secrets in runner instructions, project files, generated pages or examples.
- An [own agent](docs/own-agent.md) runs with the rights of the account that starts it, and BAAG does not sandbox it. Use a container or a dedicated account. Only the machine's operator names the program. The studio, a release or a model cannot.
- BAAG reads the [version address](docs/running-version.md) of a project from the studio's own network, without a key and without following redirects. Only the owner sets it. Link-local and cloud metadata addresses are refused. Private addresses are allowed, so an owner can learn whether an internal address answers with a version file.
- Enable [automatic work](docs/automatic-delivery.md) only for people and machines you trust with the specification. A verified result is not a security review of the generated code.
- A studio backup may preserve active sessions, keys and permissions to work. Store it encrypted and [verify the recovery conditions](docs/install.md#backup-and-restore). Following suspected compromise, isolate affected machines, pause work, revoke access, rotate exposed secrets, including those of your own agents, and check external effects before resuming.
