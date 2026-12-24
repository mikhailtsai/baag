# Run BAAG on your own machines

[Run in k3s](k3s.md) · [Install or upgrade](install.md) · [Git and offline builds](repository.md) · [Runner setup](delivery/local.md) · [Backup and recovery](operations.md)

The default Compose file exposes the studio at `http://localhost:7410` on loopback. You can use the complete editor and MCP without a coding account, a runner or a model. To work from a second computer, choose a stable private HTTPS address or a [loopback tunnel](delivery/local.md#pair-a-machine).

## First start on a private network

Use a Linux host, a current Docker Compose plugin supporting `!override`, a private interface, internal DNS and a certificate trusted by the team and runner machines. Limit incoming access to the intended network. Keep TLS keys, the data volume and backups private. The service runs as the image's `node` user (UID 1000). It must be able to read the mounted secrets. Keep key files outside the checkout and restrict access to that account. Choose the final name before enrolling passkeys.

From an unpacked release, include `-f compose.override.yaml` immediately after `-f compose.yaml` in the studio commands below to use the packaged UI and dependencies. In a source checkout use the commands as shown.

Before starting, configure your own values in the launch environment. The port in the origin must match the external mapping. Use a canonical HTTPS origin with a DNS name and no path, credentials or trailing slash. For the default HTTPS port omit `:443` in the origin and set `BAAG_PORT=443`.

```sh
export BAAG_PRIVATE_IP=10.10.10.12
export BAAG_PORT=7410
export BAAG_HTTPS_ORIGIN=https://studio.example.org:7410
export BAAG_CERT_FILE=/srv/baag/tls/studio-chain.pem
export BAAG_KEY_FILE=/srv/baag/tls/studio-key.pem
docker compose -f compose.yaml -f compose.https.yaml config --quiet
docker compose -f compose.yaml -f compose.https.yaml build studio
```

On an **empty volume** provision the installation administrator with the service stopped. This one-shot container publishes no ports. In Bash, choose a unique password of 12–256 characters. Run without shell tracing.

```bash
read -rsp 'New administrator password: ' baag_password
printf '%s' "$baag_password" | docker compose -f compose.yaml -f compose.https.yaml run --rm -T --no-deps studio node scripts/maintenance.ts init-owner /app/.data/baag.sqlite owner
unset baag_password
```

A second initialization fails. On an existing installation skip this command. Use the same Compose project and volume for all subsequent operations.

```sh
docker compose -f compose.yaml -f compose.https.yaml up -d --wait studio
curl --fail "$BAAG_HTTPS_ORIGIN/api/health"
```

From a second computer open the exact origin. Sign in as `owner`, create the project and enroll a passkey under **Settings**. A domain installation requires a provisioned owner and personal passkeys for owner confirmations. The server terminates TLS itself. It rejects a different host or browser origin. If you move a localhost installation to another DNS name, back up first. Existing passkeys are scoped to their old relying party. Plan [account recovery](operations.md) for each affected member, revoke old tokens and enroll the new keys. Reconnect runners for the new origin.

## Connect another machine

1. Use **Connections → MCP agent**. Store the project token in the client's secret store and use the exact studio URL followed by `/mcp`. The client needs DNS, network access and trust in the issuer. Never put the token in a URL.
2. On the build and browser machines check out the same BAAG revision. Install Node.js 24.10 or later and run `npm ci`. For a private certificate authority set `NODE_EXTRA_CA_CERTS=/path/to/ca.pem` in the runner environment before starting Node. Keep the server's private key on the server. Do not disable certificate verification.
3. Copy the project URL from **Connections → Runners** and [invite](delivery/local.md#pair-a-machine) `builder` and `verifier`. Set each invitation as `BAAG_RUNNER_TOKEN` for the first start. On the builder run `npm run runner -- local "$PROJECT_URL" builder` to try the model-free example, or use [Pi, Claude Code](delivery/local.md#use-an-existing-client) or [a Git checkout](repository.md). On the browser machine run `npm run runner:browser` once, then `npm run runner -- browser "$PROJECT_URL" verifier`. The browser runner needs Docker access. No runner needs the studio volume. Keep the processes running.
4. Check each fingerprint, code, profile and project against the terminal. Pair each identity as the project owner and [create an agent](delivery/agents.md#define-the-agents) for it. For future releases you can now [authorize automatic work](automatic-delivery.md). For manual work open **Implementation**, inspect the plan, selected recipients and start budget, then grant work separately. A verified package can be installed for a fresh check of the internal copy. Review the evidence at desktop and phone widths. When the first tested scenario still matches the previous verified build, compare the two frames. **Request a design change** opens a blocking question in a new specification draft. Publishing the revised specification still requires the owner.

## Put your own sign-in in front

A reverse proxy can require its own sign-in before the studio. Runners and MCP clients have no browser and cannot follow a sign-in page. Exempt these exact paths and nothing else on the studio host:

| Path               | Client                             | What protects it                                                                            |
| ------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------- |
| `POST /api/runner` | Every runner, for pairing and work | A signature from the runner's own key, valid for 30 seconds. A new key needs an unused invitation, and the owner admits it. |
| `POST /mcp`        | MCP agents, if you use them        | A project token in `Authorization`. The proxy must pass this header through.                |

`GET /api/health` returns only the version and can stay behind the sign-in. Check it from inside the container with `node src/health.ts`. Limit request rates or source addresses on the exempt paths where you can: pairing accepts 20 requests a minute for the whole installation.

- In Traefik give the exempt route an explicit priority. By default the longer rule wins, and a rule for `/mcp` is shorter than one for the whole host. The [k3s manifests](k3s.md) do this.
- Keep the public `Host` and `Origin` headers unchanged and connect to the studio over HTTPS. The studio refuses plain HTTP and any other host, even behind a proxy.
- Allow request bodies of 3 MB for `/mcp` and `/api/runner`. Allow up to 256 MB for `/api/projects` and `/api/transfer` if you import large specifications or project history. The studio accepts these only from signed-in people.
- The proxy's sign-in does not replace the studio account or the owner's passkey. People sign in to both.
- When the proxy session ends, an open studio page cannot load data until you refresh it.
- A runner that meets the sign-in page keeps waiting. It logs the HTTP status, or only `Waiting to reconcile with the studio` after a redirect.

## Test boundaries

```sh
npm ci
npm run runner:browser
npm run test:hosts
npm run test:self-hosted
```

The host test builds a fresh local image by default. To test an existing image, set `BAAG_TEST_IMAGE` to its tag or digest. The combined specification test runs all 77 example outcomes from R3 and four proposals through a synthetic Git project, one build, one check of the result and one check of the copy opened in the studio.

The host test uses Docker and OpenSSL (`BAAG_TEST_OPENSSL` can point at the executable). It creates its own private network and temporary certificate. Three isolated containers exercise studio, builder and test client communication, a studio restart after the release and an independent browser check. The test driver launches a disposable offline Chromium process. One Docker host cannot test physical host failures. For real machines repeat setup, restart the studio between build and verification and confirm that one work order remains.

This installation runs one studio and SQLite volume. It has no failover control plane, automatic DNS provisioning, managed cloud service or general-purpose application server. Keep a tested [recovery procedure](operations.md) and the exact image revision with your backups.
