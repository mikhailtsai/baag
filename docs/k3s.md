# Run the studio in k3s

[Private HTTPS](self-hosted.md) · [Connect the work](work.md) · [Backup and recovery](operations.md)

The studio runs on a server in [k3s](https://k3s.io) under your domain. Agents stay on your own computers and reach it over HTTPS, so they need no open port. The [manifests](../deploy/k3s) use what k3s ships: Traefik, `local-path` storage and Kustomize. They are tested with k3s 1.35 on x86-64.

You need a DNS name that points to the server, a TLS certificate for it, `kubectl` and `openssl`. Choose the final name now. Passkeys belong to it.

## Choose an image

Versioned images are at `ghcr.io/mikhailtsai/baag`. If the version you need is not there, build it from a checkout and copy it to the server. No registry is involved.

```sh
tag=0.5.0-$(git rev-parse --short=12 HEAD)
docker build -t ghcr.io/mikhailtsai/baag:$tag .
docker save ghcr.io/mikhailtsai/baag:$tag | ssh root@server k3s ctr images import -
echo "newTag: $tag"
```

Put this tag into `kustomization.yaml`. The commit in it keeps your build apart from the published image of the same version, also when you roll back.

A maintainer publishes an image with the **Studio image** workflow: by a version tag, or by a manual run on `main`. A new GitHub package is private at first. Make it public, or give the cluster a pull secret.

## Install

1. In [`kustomization.yaml`](../deploy/k3s/kustomization.yaml) set `domain`, and `newTag` if you use another image. To put your own sign-in in front of people, uncomment `patches` and name your Traefik middleware.

2. Create the secrets. `studio-tls` is the public certificate for Traefik. If cert-manager issues it, add its annotation to both Ingresses instead of the second command. `studio-internal` protects the connection from Traefik to the studio. It is private and never leaves the cluster, so renewing the public certificate does not touch the studio.

```sh
kubectl create namespace baag
kubectl -n baag create secret tls studio-tls --cert=fullchain.pem --key=privkey.pem

domain=baag.example.org
umask 077
openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj "/CN=$domain" \
  -addext "subjectAltName=DNS:$domain" -keyout internal.key -out internal.crt
kubectl -n baag create secret generic studio-internal --type=kubernetes.io/tls \
  --from-file=tls.crt=internal.crt --from-file=tls.key=internal.key --from-file=ca.crt=internal.crt
rm internal.key internal.crt
```

3. Choose the administrator's password, 12–256 characters, and start the studio.

```bash
read -rsp 'New administrator password: ' baag_password; echo
printf '%s' "$baag_password" | kubectl -n baag create secret generic studio-owner \
  --from-literal=name=owner --from-file=password=/dev/stdin
unset baag_password
kubectl apply -k deploy/k3s
kubectl -n baag rollout status deploy/studio
kubectl -n baag delete secret studio-owner
```

4. Open the domain, sign in as `owner` and add a passkey under **Settings**.

To change the settings from [.env.example](../.env.example), put them in a Secret named `studio-env` and restart the deployment.

## Sign-in in front

The manifests have two Ingresses. `studio` is for people and takes your sign-in. `machines` leaves exactly `/mcp` open, because agents cannot pass a sign-in page, and `/version.json`, which only names the release of BAAG. [What protects these paths](self-hosted.md#put-your-own-sign-in-in-front). If you use no agents, remove `machines`. If you replace it with rules of your own, let `POST /mcp` and [`GET /mcp`](mcp.md#load-a-whole-version) through with the `Authorization` header.

Traefik lets one address send 20 requests a second, with bursts of 100. Dozens of agents fit. By default k3s hides visitor addresses from Traefik, and then everyone shares this limit. Change `machines-rate` in [`ingress.yaml`](../deploy/k3s/ingress.yaml) if you need another limit.

## Connect an executor at home

The work runs on your own computer, not in the cluster. Create a connection with **Do the work** and follow [Connect the work](work.md). After sleep or a shutdown the executor asks again and goes on.

## Back up

```sh
umask 077
copy="studio-$(date -u +%Y%m%d-%H%M%S).tgz"
kubectl -n baag exec deploy/studio -c studio -- sh scripts/volume.sh backup > "$copy.part" &&
  kubectl -n baag exec -i deploy/studio -c studio -- sh scripts/volume.sh verify < "$copy.part" &&
  mv -n "$copy.part" "$copy"
```

Every copy gets a name of its own, and it has that name only after it was checked. A file that ends in `.part` is no backup. The copy contains credentials. Encrypt it and keep it off the server. The `local-path` volume lives on one node, and deleting the claim `data` or the namespace deletes the database.

## Move an existing installation, or restore

Restore works only into an empty volume with the studio stopped. Do steps 1 and 2 of the installation and skip the administrator, because the copy brings its own accounts.

1. Stop work on the old installation and save a copy with `./baag backup /path/studio.tgz`. Then stop it.
2. Add `replicas: [{ name: studio, count: 0 }]` to `kustomization.yaml` and apply it.
3. Use the same image in [`maintenance.yaml`](../deploy/k3s/maintenance.yaml) and restore.

```sh
kubectl apply -f deploy/k3s/maintenance.yaml
kubectl -n baag wait --for=condition=Ready pod/maintenance
kubectl -n baag exec -i maintenance -- sh scripts/volume.sh restore < studio.tgz
```

4. A passkey from another domain does not work here. Reset each account that has one, starting with the administrator. This sets a new password and removes the old passkey.

```bash
read -rsp 'New password: ' baag_password; echo
printf '%s' "$baag_password" | kubectl -n baag exec -i maintenance -- \
  node scripts/maintenance.ts reset-account /app/.data/baag.sqlite owner
unset baag_password
kubectl -n baag delete pod maintenance
```

5. Remove the `replicas` line and apply again. The restore has closed all sessions and connections, so sign in and create new tokens.

## Upgrade

Back up first. Change `newTag` and run `kubectl apply -k deploy/k3s`. The studio stops for a few seconds, because two of them cannot share one database. If the new version has to change the database, the studio stops with a message that says so and changes nothing. Then put `BAAG_END_EXECUTION=1` into the Secret `studio-env`, restart the deployment, and take it out again. To go back, put the copy into an empty volume:

1. Set `replicas: [{ name: studio, count: 0 }]` in `kustomization.yaml` and apply it.
2. Give the restore a volume of its own. Copy the claim `data` in `studio.yaml` under a new name, such as `data-back`, and apply it. Name it in place of `data` in `maintenance.yaml` and in the deployment, and keep this name in later versions of these files. The claim `data` stays as it is, with everything since the upgrade.
3. [Restore](#move-an-existing-installation-or-restore) with the **new** image in `maintenance.yaml`, because an earlier one up to 0.5.0 does not close the sessions and connections of that day. Do only its step 3, because its last step would start the new version.
4. Delete the pod `maintenance`, set `newTag` to the previous image, take the `replicas` line out and apply again.

Never start an older image on newer data.

## If it does not start

| Observation                                                | Cause                                                                                                         |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Pod waits in `ContainerCreating`                           | The Secret `studio-internal` is missing.                                                                      |
| `Create an owner offline before enabling HTTPS` in the log | No administrator yet. Create the Secret `studio-owner` and restart the deployment.                            |
| The browser shows 500 or 502 while the pod is ready        | Traefik does not trust `studio-internal`. Its name must match the domain, and `ca.crt` must be in the Secret. |
| The browser shows 403                                      | The address differs from `domain`, or a proxy changes the `Host` header.                                      |
| An agent gets the sign-in page or 401 from the proxy       | Your sign-in also covers `/mcp`.                                                                              |
| An agent gets HTTP 429                                     | Too many requests to the open path. Raise the limit in `machines-rate`.                                       |

`tests/k3s.sh <image>` repeats the installation, the sign-in, the limits, a backup and a move in a disposable k3s in Docker.
