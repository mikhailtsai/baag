# Run BAAG on your own machines

[Run in k3s](k3s.md) · [Install or upgrade](install.md) · [Git and offline builds](repository.md) · [Runner setup](delivery/local.md) · [Backup and recovery](operations.md)

The default Compose file exposes the studio at `http://localhost:7410` on loopback. No product listener runs by default. You can use the complete editor and MCP without a coding account, a runner or a model. To work from a second computer, choose a stable private HTTPS address or a [loopback tunnel](delivery/local.md#pair-a-machine).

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

From a second computer open the exact origin. Sign in as `owner`, create the project and enroll a passkey under **Settings**. A domain installation requires a provisioned owner and personal passkeys for owner confirmations. The server terminates TLS itself. It rejects a different host or browser origin. If you move a localhost installation to another DNS name, back up first. Existing passkeys are scoped to their old relying party. Plan [account recovery](operations.md) for each affected member, revoke old tokens and enroll the new keys. Reconnect runners for the new origin. Review stored publications before enabling an address on a restored installation.

## Connect another machine

1. Use **Connections → MCP agent**. Store the project token in the client's secret store and use the exact studio URL followed by `/mcp`. The client needs DNS, network access and trust in the issuer. Never put the token in a URL.
2. On the build and browser machines check out the same BAAG revision. Install Node.js 24.10 or later and run `npm ci`. For a private certificate authority set `NODE_EXTRA_CA_CERTS=/path/to/ca.pem` in the runner environment before starting Node. Keep the server's private key on the server. Do not disable certificate verification.
3. Copy the project URL from **Connections → Runners**. On the builder run `npm run runner -- local "$PROJECT_URL" builder` to try the model-free example, or use [Pi, Claude Code](delivery/local.md#use-an-existing-client) or [a Git checkout](repository.md). On the browser machine run `npm run runner:browser` once, then `npm run runner -- browser "$PROJECT_URL" verifier`. The browser runner needs Docker access. No runner needs the studio volume. Keep the processes running.
4. Check each fingerprint, code, profile and project against the terminal. Pair each identity as the project owner. For future releases you can now [authorize automatic delivery](automatic-delivery.md). For manual delivery open **Implementation**, inspect the plan, selected recipients and start budget, then grant work separately. A verified package can be installed for a fresh check of the internal copy. Review the evidence at desktop and phone widths. When the first tested scenario still matches the previous verified build, compare the two frames. **Request a design change** opens a blocking question in a new specification draft. Publishing the revised specification still requires the owner.

## Put your own sign-in in front

A reverse proxy can require its own sign-in before the studio. Runners and MCP clients have no browser and cannot follow a sign-in page. Exempt these exact paths and nothing else on the studio host:

| Path               | Client                             | What protects it                                                                            |
| ------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------- |
| `POST /api/runner` | Every runner, for pairing and work | A signature from the runner's own key, valid for 30 seconds. The owner admits each new key. |
| `POST /mcp`        | MCP agents, if you use them        | A project token in `Authorization`. The proxy must pass this header through.                |

`GET /api/health` returns only the version and can stay behind the sign-in. Check it from inside the container with `node src/health.ts`. Limit request rates or source addresses on the exempt paths where you can: pairing accepts 20 requests a minute for the whole installation.

- In Traefik give the exempt route an explicit priority. By default the longer rule wins, and a rule for `/mcp` is shorter than one for the whole host. The [k3s manifests](k3s.md) do this.
- Keep the public `Host` and `Origin` headers unchanged and connect to the studio over HTTPS. The studio refuses plain HTTP and any other host, even behind a proxy.
- Allow request bodies of 3 MB, and 32 MB for `/api/transfer` if you import project history.
- The proxy's sign-in does not replace the studio account or the owner's passkey. People sign in to both.
- When the proxy session ends, an open studio page cannot load data until you refresh it.
- A runner that meets the sign-in page keeps waiting. It logs the HTTP status, or only `Waiting to reconcile with the studio` after a redirect.

## Optional website for visitors

For saved progress, use a [dedicated application server](product-service.md) with its own deployment runner, storage and backup. The static target below is independent of the application server.

The product listener serves static assets from **one project**. Every visitor who can reach that address can read those files and run their scripts without a BAAG account. Use a dedicated, clean hostname without unrelated cookies, secrets, service workers or other applications. Never include sensitive examples, notes or credentials in published files. If you need to inspect individual builds before publication, use manual mode. The server has no studio API, MCP or booking routes on that listener. Running generated scripts can still affect visitors. Use reviewed content and appropriate network controls.

Set `BAAG_SITE_PROJECT` to the value of `project` in the project URL. Pick **one** configuration.

- For localhost, use `docker compose -f compose.yaml -f compose.site.yaml up -d --build --wait studio`. The website uses `http://127.0.0.1:7411` while the studio uses `localhost`.
- For a private network, keep the studio settings above and supply a different HTTPS DNS name. Neither name may be a subdomain of the other. For example, put the site on a separate domain you control.

```sh
export BAAG_SITE_PORT=7411
export BAAG_SITE_ORIGIN=https://lessons.example.net:7411
export BAAG_SITE_CERT_FILE=/srv/baag/tls/lessons-chain.pem
export BAAG_SITE_KEY_FILE=/srv/baag/tls/lessons-key.pem
docker compose -f compose.yaml -f compose.https.yaml -f compose.site.https.yaml up -d --build --wait studio
```

A new address returns 404 until the first publication. In manual mode the owner chooses **Publish website** for a recently verified installation of the latest release. Review the origin, package digest and full list of public files. The studio keeps the last two published sets. **Restore previous website** swaps them. **Take website offline** removes both from the address. The private installation and specification release are independent. Removing a private installation leaves the published website online. Archiving the project clears the publication.

The server reads each file back through its local listener about every 30 seconds and compares the response with the selected bytes. Observations expire after 90 seconds. Check DNS, certificates and access from a visitor machine separately. If an observation fails, investigate or choose rollback explicitly. Stopping a listener or removing its Compose overlay preserves the recorded choice. To retire an address permanently, take it offline in BAAG first. A different address needs a new decision.

## Test boundaries

```sh
npm ci
npm run runner:browser
npm run test:hosts
npm run test:self-hosted
```

The host test builds a fresh local image by default. To test an existing image, set `BAAG_TEST_IMAGE` to its tag or digest. The combined specification test runs all 77 example outcomes from R3 and four proposals through a synthetic Git project, one build and two browser checks.

The host test uses Docker and OpenSSL (`BAAG_TEST_OPENSSL` can point at the executable). It creates its own private network and temporary certificate. Three isolated containers exercise studio, builder and test client communication, a studio restart after the release, automatic installation, publication and independent site checks. The test driver launches disposable offline Chromium processes. One Docker host cannot test physical host failures. For real machines repeat setup, restart the studio between build and verification, confirm that one work order remains and test the site from a separate client.

This deployment runs one studio and SQLite volume. It has no failover control plane, automatic DNS provisioning, managed cloud service or general-purpose application server. Keep a tested [recovery procedure](operations.md) and the exact image revision with your backups.
