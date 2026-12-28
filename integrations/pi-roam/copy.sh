#!/bin/sh
# Keeps a copy of the volume in /from, or puts it back. Runs in a container of its own with
# the volumes /from and /to, while nothing else uses them.
#   save   /from is the volume, /to a new one for the copy
#   back   /from is such a copy, /to the volume that gets it
set -eu
from=${FROM:-/from} to=${TO:-/to}
# Everything that a copy has to keep of a folder and the files in it.
list() (
  cd "$1"
  find . -mindepth "${2:-0}" -printf '%y %m %U %G %p %l\n' | LC_ALL=C sort
  find . -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum
)
stop() { echo "$1" >&2; exit 1; }
# The folder itself is in the list, so that the volume cannot come back to another owner. A copy
# of an earlier version does not say it.
whose() { grep -q '^d [0-7]* [0-9]* [0-9]* \. $' "$1"; }
same() { # folder list
  if whose "$2"; then list "$1" > "$2.now"; else list "$1" 1 > "$2.now"; fi
  cmp -s "$2" "$2.now"
}
notes=$(mktemp -d)
trap 'rm -rf "$notes"' EXIT
case ${1:-} in
save)
  [ -z "$(ls -A "$to")" ] || stop 'This volume is not empty. Give the copy a new name.'
  [ -n "$(ls -A "$from")" ] || stop 'There is nothing to copy. Check the name of the volume.'
  # `back` works in a folder of this name. If it was interrupted, the volume is half a copy.
  [ ! -e "$from/.coming" ] ||
    stop 'An earlier copy was not put back completely. Put it back once more first.'
  list "$from" > "$notes/list"
  mkdir "$to/files"
  cp -a "$from/." "$to/files"
  same "$to/files" "$notes/list" || stop 'The copy differs from the volume. Is its container stopped?'
  # Only a copy that is complete has this file.
  cp "$notes/list" "$to/list.part"
  mv "$to/list.part" "$to/list"
  echo 'The copy is complete.'
  ;;
back)
  [ -f "$from/list" ] || stop 'This is no complete copy. Nothing was changed.'
  cp "$from/list" "$notes/list"
  same "$from/files" "$notes/list" || stop 'The copy is damaged. Nothing was changed.'
  # What is there stays until the copy lies next to it and was compared.
  rm -rf "$to/.coming"
  mkdir "$to/.coming"
  # What has arrived holds sign-ins, so it does not stay after a failure.
  if ! cp -a "$from/files/." "$to/.coming" || ! same "$to/.coming" "$notes/list"; then
    rm -rf "$to/.coming"
    stop 'The copy did not arrive whole. The volume is as it was.'
  fi
  find "$to" -mindepth 1 -maxdepth 1 ! -name .coming -exec rm -rf {} +
  chown --reference="$to/.coming" "$to"
  chmod --reference="$to/.coming" "$to"
  find "$to/.coming" -mindepth 1 -maxdepth 1 -exec mv -t "$to" {} +
  rmdir "$to/.coming"
  echo 'The volume is as it was when the copy was made.'
  whose "$notes/list" ||
    echo "An earlier version has made this copy, and it does not say whom the volume belongs to. Now it is $(stat -c %u:%g "$to")."
  ;;
*) stop 'Use: copy.sh save, or copy.sh back' ;;
esac
