#!/usr/bin/env bash
# Run the container for Pi Roam as it is shipped, without any account, and all of its tests in it.
# Usage: tests/pi-roam.sh. Needs Docker with Compose and the packages of `npm ci`.
set -euo pipefail
cd "$(dirname "$0")/.."
name=baag-pi-roam-$$
export PI_ROAM_PORT=18799
c() { docker compose -p "$name" -f integrations/pi-roam/compose.yaml "$@"; }
finish() {
  code=$?
  if [ "$code" != 0 ]; then c logs --tail 60 2>&1 || true; fi
  c down --volumes --timeout 1 >/dev/null 2>&1 || true
  exit "$code"
}
trap finish EXIT
until_ok() {
  for _ in $(seq 60); do
    if "$@" >/dev/null 2>&1; then return; fi
    sleep 1
  done
  echo "Timed out: $*" >&2
  return 1
}
refused() {
  if "$@" >/dev/null 2>&1; then
    echo "This has to be refused: $*" >&2
    return 1
  fi
}
in_it() { c exec -T pi-roam "$@"; }
as() { c exec -T -u "$@"; }

c build --quiet
c up -d
# Pi Roam loads the plugin, and the plugin reaches the keeper.
# Whether an answer has these words, whatever its exit code is.
says() {
  local words=$1 answer
  shift
  answer=$("$@" 2>&1) || true
  if [[ $answer != *"$words"* ]]; then
    echo "Expected «$words» from $*: $answer" >&2
    return 1
  fi
}
told() { says '[baag] There are no settings yet' c logs pi-roam; }
until_ok told
until_ok curl -s -o /dev/null http://127.0.0.1:$PI_ROAM_PORT/
in_it pi-roam config check
for program in claude codex; do in_it "$program" --version; done
test "$(in_it sh -c 'eval echo ~root')" = /keeper

# Only root writes to what the others run, whatever umask the service of Docker has.
test -z "$(in_it find /etc /opt /usr/local /keeper ! -type l -perm /022)"
test "$(in_it bash -ic umask 2>/dev/null)" = 0022

# Each user has its own part.
in_it sh -c 'umask 077; echo "{\"key\":\"synthetic\"}" > /keeper/baag.json'
in_it sh -c 'install -o build -m 600 /dev/null /home/build/signin; install -o node -m 600 /dev/null /home/node/lead'
for user in node build check; do
  refused as "$user" pi-roam cat /keeper/baag.json
  refused as "$user" pi-roam touch /keeper/x
  refused as "$user" pi-roam touch /work/x
done
refused as node pi-roam cat /home/build/signin
refused as build pi-roam cat /home/node/lead
refused as check pi-roam cat /home/build/signin
# The team lead may give commands, and the programs may not.
says 'baag.json needs' as node pi-roam baag status
says 'Only the person sets this up' as node pi-roam baag setup
says 'does not answer' as build pi-roam baag status
# Everything is there again after a new start.
c up -d --force-recreate
until_ok in_it test -S /run/baag/keeper.sock
in_it grep -q synthetic /keeper/baag.json

# The tests in this image, with the rights of this container. First as in a development
# environment, where nothing may be left out, and then with separate users.
image=$(c images -q pi-roam)
tests() {
  docker run --rm --cap-drop ALL --security-opt no-new-privileges:true \
    --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add FOWNER --cap-add KILL --cap-add SETGID --cap-add SETUID \
    --init -e HOME=/root -e BAAG_TEST_APART="$1" -v "$PWD:/repo:ro" -w /repo "$image" \
    env -u BAAG_USERS -u BAAG_WORK BAAG_FLOW=/tmp/flow bash -c "$2"
}
all='node --test --test-reporter=spec tests/pi-roam*.test.ts'
results=$(mktemp -d)
# Together they also take every step that the container shows of itself.
tests '' "$all && node tests/pi-roam-flow.ts" > "$results/together" 2>&1 & together=$!
tests 1 "$all" > "$results/apart" 2>&1 & apart=$!
bad=0
wait "$together" || bad=1
wait "$apart" || bad=1
if [ "$bad" = 1 ]; then cat "$results"/*; exit 1; fi
tail -n 9 "$results"/*
grep -qx 'ℹ skipped 0' "$results/together"
