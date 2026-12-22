#!/usr/bin/env bash
# Start the offline development runner. Reuse its volume after the first pairing.
set -euo pipefail
umask 077
if [[ $# != 2 || ! "$2" =~ ^[a-z][a-z0-9_-]{0,62}$ ]]; then
  echo "Usage: runner/install.sh '<studio URL with project>' <runner-name>" >&2
  exit 2
fi
cd "$(dirname "$0")/.."
url=$1
name=$2
network=bridge
case "$url" in
  http://localhost:*|https://localhost:*) network=host ;;
  https://*) ;;
  *) echo "Use the studio project link on localhost or trusted HTTPS." >&2; exit 2 ;;
esac
image=baag-local-runner:local
dockerfile=Dockerfile
if [[ -f REVISION && -f Dockerfile.runner ]]; then dockerfile=Dockerfile.runner; fi
docker build --target runner -f "$dockerfile" -t "$image" .
volume=baag-runner-$name
args=(--rm --name "$volume" --init --network "$network" --read-only
  --mount "type=volume,src=$volume,dst=/state" --tmpfs /tmp:rw,noexec,nosuid,size=128m
  --cap-drop ALL --security-opt no-new-privileges --pids-limit 96 --memory 512m --cpus 1)
if [[ "${BAAG_RUNNER_PAIRED_ONLY:-}" == 1 ]]; then
  exec docker run "${args[@]}" -e BAAG_RUNNER_PAIRED_ONLY=1 "$image" local "$url" "$name"
fi
if [[ -n "${BAAG_RUNNER_TOKEN_FILE:-}" ]]; then
  token=$(<"$BAAG_RUNNER_TOKEN_FILE")
elif [[ -n "${BAAG_RUNNER_TOKEN:-}" ]]; then
  token=$BAAG_RUNNER_TOKEN
else
  read -rs -p "One-time BAAG invitation: " token
  printf '\n' >&2
fi
unset BAAG_RUNNER_TOKEN
[[ "$token" == "$name."* ]] || { echo "Invitation and runner names differ" >&2; exit 2; }
# Exclude the invitation from docker inspect, the build, shell history and argv.
printf '%s\n' "$token" | docker run -i "${args[@]}" --entrypoint /bin/sh "$image" -c '
  IFS= read -r BAAG_RUNNER_TOKEN || exit 2
  export BAAG_RUNNER_TOKEN
  exec node src/runner/client.ts local "$1" "$2"
' runner "$url" "$name"
