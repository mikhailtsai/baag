# Run BAAG on your own machines

[Run in k3s](k3s.md) · [Install or upgrade](install.md) · [Connect the work](work.md) · [Backup and recovery](operations.md)

The default Compose file exposes the studio at `http://localhost:7410` on loopback. You can use the complete editor and MCP without a coding account or a model. To work from a second computer, choose a stable private HTTPS address.

## First start on a private network

Use a Linux host, a current Docker Compose plugin supporting `!override`, a private interface, internal DNS and a certificate trusted by the team and its agents. Limit incoming access to the intended network. Keep TLS keys, the data volume and backups private. The service runs as the image's `node` user (UID 1000). It must be able to read the mounted secrets. Keep key files outside the checkout and restrict access to that account. Choose the final name before enrolling passkeys.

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

From a second computer open the exact origin. Sign in as `owner`, create the project and enroll a passkey under **Settings**. A domain installation requires a provisioned owner and personal passkeys for owner confirmations. The server terminates TLS itself. It rejects a different host or browser origin. If you move a localhost installation to another DNS name, back up first. Existing passkeys are scoped to their old relying party. Plan [account recovery](operations.md) for each affected member, revoke old tokens and enroll the new keys. Point agents at the new origin.

## Connect another machine

1. Use **Connections → MCP agent**. Store the project token in the client's secret store and use the exact studio URL followed by `/mcp`. The client needs DNS, network access and trust in the issuer. Never put the token in a URL.
2. For a private certificate authority set `NODE_EXTRA_CA_CERTS=/path/to/ca.pem` where the client runs on Node. Keep the server's private key on the server. Do not disable certificate verification.
3. An [executor](work.md) gets a connection of its own with **Do the work**. It needs no access to the studio's volume and no open port.

## Put your own sign-in in front

A reverse proxy can require its own sign-in before the studio. Agents have no browser and cannot follow a sign-in page. Exempt these exact paths and nothing else on the studio host:

| Path                | Client                             | What protects it                                                                                                   |
| ------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `POST /mcp`         | MCP agents                         | A project token in `Authorization`. The proxy must pass this header through                                        |
| `GET /mcp`          | Programs that load a whole version | The same token and header. It only reads, and without a token it returns nothing                                   |
| `GET /version.json` | A project that builds BAAG itself  | Nothing. It says only which [release](running-version.md) of BAAG runs here. Leave it closed if you do not need it |

`GET /api/health` returns only the version and can stay behind the sign-in. Check it from inside the container with `node src/health.ts`. Limit request rates or source addresses on the exempt paths where you can. The [k3s manifests](k3s.md#sign-in-in-front) have a working limit. The studio takes only these exact spellings.

- In Traefik give the exempt route an explicit priority. By default the longer rule wins, and a rule for `/mcp` is shorter than one for the whole host. The [k3s manifests](k3s.md) do this.
- Keep the public `Host` and `Origin` headers unchanged and connect to the studio over HTTPS. The studio refuses plain HTTP and any other host, even behind a proxy.
- Allow request bodies of 3 MB for `/mcp`. Allow up to 256 MB for `/api/projects` and `/api/transfer` if you import large specifications or project history. The studio accepts these only from signed-in people.
- The proxy's sign-in does not replace the studio account or the owner's passkey. People sign in to both.
- When the proxy session ends, an open studio page cannot load data until you refresh it.

## Limits

This installation runs one studio and SQLite volume. It has no failover control plane, automatic DNS provisioning or managed cloud service. Keep a tested [recovery procedure](operations.md) and the exact image revision with your backups.
