#!/bin/sh
# Inside the studio container. Never unpack user-provided paths into the volume.
set -eu
umask 077
base=/app/.data/baag.sqlite
work=$(mktemp -d /tmp/baag-copy.XXXXXXXX)
trap 'find "$work" -depth -delete' EXIT
cd "$work"
admin() { node /app/scripts/maintenance.ts "$@"; }
digests() {
  sha256sum baag.sqlite
  if [ -f baag.sqlite.model-key ]; then sha256sum baag.sqlite.model-key; fi
}
case "$1" in
  backup)
    admin snapshot "$base" "$work/baag.sqlite" >&2
    if [ -f "$base.model-key" ]; then cp "$base.model-key" baag.sqlite.model-key; fi
    admin doctor "$work/baag.sqlite" >&2
    digests > SHA256SUMS
    set -- baag.sqlite SHA256SUMS
    if [ -f baag.sqlite.model-key ]; then set -- "$@" baag.sqlite.model-key; fi
    tar -czf - "$@"
    ;;
  verify|restore)
    cat > copy.tgz
    tar -tzf copy.tgz > files
    tar -xzOf copy.tgz baag.sqlite > baag.sqlite
    if grep -Fqx baag.sqlite.model-key files; then
      tar -xzOf copy.tgz baag.sqlite.model-key > baag.sqlite.model-key
    fi
    tar -xzOf copy.tgz SHA256SUMS > expected
    digests > observed
    cmp expected observed || { echo 'Backup checksum mismatch' >&2; exit 1; }
    if [ "$1" = restore ]; then
      admin restore-empty "$work/baag.sqlite" "$base"
    else
      admin doctor "$work/baag.sqlite"
    fi
    ;;
  *) exit 2 ;;
esac
