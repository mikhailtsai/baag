# Security

## Report a vulnerability

Please [report a vulnerability privately on GitHub](https://github.com/mikhailtsai/baag/security/advisories/new). Include the BAAG version, affected component, operating system, installation mode, expected behavior and a minimal reproduction with fictional data. Use the private report for sensitive details. Leave out real tokens, passkeys, backups, logs containing secrets and customer specifications. For ordinary bugs, see [Contributing](CONTRIBUTING.md).

The current maintenance target is the [latest published release](https://github.com/mikhailtsai/baag/releases/latest). Check the [change log](CHANGELOG.md) and the [upgrade procedure](docs/install.md#upgrade-or-roll-back) before updating.

## Deployment boundaries

- Keep the studio on loopback or a [private HTTPS network](docs/self-hosted.md). On a remote host provision the administrator before exposing the service. Use one trusted operator and one running studio per local volume. Restrict access to the Docker daemon, host, backups and mounted secrets.
- Issue project tokens to individual clients and revoke unused access. Treat content imported from other people as untrusted input. Review recipients, examples, code scope and costs before sending any material to a model or runner.
- Separate code generation, testing and deployment credentials. Use dedicated runner accounts or machines. Pair by fingerprint and code. Keep GitLab credentials on the deployment host. Restrict access to the application control socket. Never put secrets in runner instructions, project files, generated pages or browser examples.
- Enable [unattended delivery](docs/automatic-delivery.md) only for content suitable for the selected audience. Generated scripts run in visitors’ browsers. Use a separate product origin. Keep the [application server](docs/product-service.md) on a trusted network and limit traffic and storage. Visitor progress is tied to the browser and provides no verified real-world identity.
- A studio backup may preserve active sessions, keys and deployment permissions. Store it encrypted and [verify the recovery conditions](docs/install.md#backup-and-restore). Following suspected compromise, isolate affected machines, pause work, revoke access, rotate exposed provider and deployment secrets and check external effects before resuming.
