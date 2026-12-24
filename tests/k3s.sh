#!/usr/bin/env bash
# Install deploy/k3s in a disposable k3s with its own Traefik and check the result.
# Usage: tests/k3s.sh <studio image>. Needs Docker, OpenSSL and curl.
set -euo pipefail
cd "$(dirname "$0")/.."
image=$1
k3s=rancher/k3s:v1.35.12-k3s1
host=baag.example.org
name=baag-k3s-$$
work=$(mktemp -d)
finish() {
  code=$?
  if [ "$code" != 0 ]; then
    k -n baag get pods 2>&1 || true
    k -n baag logs deploy/studio --all-containers --tail 30 2>&1 || true
  fi
  docker rm -fv "$name" >/dev/null 2>&1 || true
  rm -rf "$work"
  exit "$code"
}
k() { docker exec -i "$name" kubectl "$@"; }
trap finish EXIT
until_ok() {
  for _ in $(seq 90); do
    if "$@" >/dev/null 2>&1; then return; fi
    sleep 1
  done
  echo "Timed out: $*" >&2
  return 1
}
cert() {
  openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=$host" \
    -addext "subjectAltName=DNS:$host" -keyout "$work/$1.key" -out "$work/$1.crt" 2>/dev/null
}
cert public
cert internal
printf 'synthetic-password' > "$work/password"
cp -R deploy/k3s "$work/manifests"
# Stand in for the operator's sign-in with the patch that the file describes.
sed -i -e '/^# patches:/,/^#  *value:/s/^# //' "$work/manifests/kustomization.yaml"
grep -q '^patches:' "$work/manifests/kustomization.yaml"
chmod -R a+rX "$work"

docker run -d --privileged --name "$name" -p 127.0.0.1::443 -v "$work:/work:ro" \
  "$k3s" server --disable metrics-server >/dev/null
port=$(docker port "$name" 443/tcp | sed 's/.*://')
until_ok k get crd serverstransports.traefik.io middlewares.traefik.io
docker tag "$image" ghcr.io/mikhailtsai/baag:0.4.0
docker save ghcr.io/mikhailtsai/baag:0.4.0 | docker exec -i "$name" ctr -n k8s.io images import - >/dev/null

k create namespace baag
k create namespace auth
k -n auth create secret generic people --from-literal="users=me:$(openssl passwd -apr1 sso)"
k apply -f - <<'YAML'
apiVersion: traefik.io/v1alpha1
kind: Middleware
metadata: { name: sso, namespace: auth }
spec: { basicAuth: { secret: people } }
YAML
k -n baag create secret tls studio-tls --cert=/work/public.crt --key=/work/public.key
k -n baag create secret generic studio-internal --type=kubernetes.io/tls \
  --from-file=tls.crt=/work/internal.crt --from-file=tls.key=/work/internal.key --from-file=ca.crt=/work/internal.crt
k -n baag create secret generic studio-owner --from-literal=name=owner --from-file=password=/work/password
k apply -k /work/manifests
k -n baag rollout status deploy/studio --timeout=120s

web() {
  curl -sS -o /dev/null -w '%{http_code} %header{x-baag-studio}' --cacert "$work/public.crt" \
    --resolve "$host:$port:127.0.0.1" --connect-to "$host:443:$host:$port" "$@"
}
expect() {
  local want=$1 got
  shift
  got=$(web "$@")
  [ "$got" = "$want" ] || { echo "Expected '$want', got '$got': $*" >&2; return 1; }
}
json=(-H 'Content-Type: application/json' -H "Origin: https://$host")
until_ok expect '200 1' -u me:sso "https://$host/api/health"
# The sign-in guards people's pages. Only the exact machine paths pass it.
expect '401 ' "https://$host/"
expect '401 ' "https://$host/api/health"
expect '401 ' "https://$host/mcp/"
expect '400 1' "${json[@]}" -d '{}' "https://$host/api/runner"
expect '401 1' "${json[@]}" -d '{}' "https://$host/mcp"
expect '200 1' -u me:sso "${json[@]}" -d '{"name":"owner","password":"synthetic-password"}' "https://$host/api/login"
# Another spelling of an open path is a page for people, not a way around the limit.
for path in api/runner/ API/runner api/Runner api/runner/x MCP Mcp mcp/x; do
  expect '401 ' "${json[@]}" -d '{}' "https://$host/$path"
  # Without that sign-in the studio itself does not take it for a machine path either.
  got=$(web -u me:sso "${json[@]}" -d '{}' "https://$host/$path")
  case "$got" in '404 1' | '405 1') ;; *) echo "Answered '$got' at /$path" >&2; exit 1 ;; esac
done
# The limit in the manifest: a burst of 100, then 20 a second, for both paths together.
burst() {
  web -Z --parallel-max 50 -w '%{http_code}\n' "${json[@]}" -d '{}' "https://$host/$1?n=[1-$2]" | sort | uniq -c
}
passed() { awk -v code="$1" '$2 == code { print $1 }' <<< "$2"; }
for try in 'api/runner 400' 'mcp 401'; do
  read -r path answer <<< "$try"
  sleep 6
  calm=$(burst "$path" 95)
  [ "$(passed "$answer" "$calm")" = 95 ] || { echo "Limited normal work at /$path: $calm" >&2; exit 1; }
  sleep 6
  started=$(date +%s%N)
  flood=$(burst "$path" 600)
  spent=$((($(date +%s%N) - started) / 1000000))
  through=$(passed "$answer" "$flood")
  # Requests that came while the flood ran may add 20 a second. The rest is a margin for timing.
  most=$((100 + 20 * spent / 1000 + 15))
  [ "$through" -ge 95 ] && [ "$through" -le "$most" ] && [ "$(passed 429 "$flood")" = $((600 - through)) ] ||
    { echo "Wrong limit at /$path in $spent ms: $flood" >&2; exit 1; }
  # The paths share one allowance, and it comes back at 20 a second.
  other=$([ "$path" = mcp ] && echo api/runner || echo mcp)
  shared=$(burst "$other" 60)
  [ -n "$(passed 429 "$shared")" ] || { echo "No shared limit at /$other: $shared" >&2; exit 1; }
  sleep 2
  back=$(burst "$path" 100)
  got=$(passed "$answer" "$back")
  [ "$got" -ge 30 ] && [ "$got" -le 75 ] || { echo "Wrong refill at /$path: $back" >&2; exit 1; }
done
until_ok expect '400 1' "${json[@]}" -d '{}' "https://$host/api/runner"

k -n baag exec -i deploy/studio -c studio -- sh scripts/volume.sh backup > "$work/copy.tgz"

# Move the copy to an empty volume, as docs/k3s.md describes, and give the account a new password.
k -n baag delete deploy studio --wait
k -n baag wait --for=delete pod -l app=studio --timeout=60s
k -n baag delete secret studio-owner
k -n baag delete pvc data
cp "$work/manifests/kustomization.yaml" "$work/running.yaml"
printf 'replicas: [{ name: studio, count: 0 }]\n' >> "$work/manifests/kustomization.yaml"
k apply -k /work/manifests
k apply -f /work/manifests/maintenance.yaml
k -n baag wait --for=condition=Ready pod/maintenance --timeout=60s
k -n baag exec -i maintenance -- sh scripts/volume.sh restore < "$work/copy.tgz"
printf 'another-password' |
  k -n baag exec -i maintenance -- node scripts/maintenance.ts reset-account /app/.data/baag.sqlite owner
k -n baag delete pod maintenance --grace-period=1
cp "$work/running.yaml" "$work/manifests/kustomization.yaml"
k apply -k /work/manifests
k -n baag rollout status deploy/studio --timeout=120s
until_ok expect '200 1' -u me:sso "https://$host/api/health"
expect '200 1' -u me:sso "${json[@]}" -d '{"name":"owner","password":"another-password"}' "https://$host/api/login"
echo 'OK: k3s install, sign-in in front, open machine paths with limits, backup and move to an empty volume'
