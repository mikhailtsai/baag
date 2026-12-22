#!/usr/bin/env bash
# Package the exact Git tree in a fresh directory. Host builds, dotfiles and
# local databases never enter the release. Requires Linux, GNU tar and Node 24.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
export LC_ALL=C TZ=UTC
revision=$(git rev-parse --verify HEAD)
stamp=$(git log -1 --format=%ct "$revision")
version=$(git show "$revision:package.json" | node -e 'const v=JSON.parse(require("node:fs").readFileSync(0)).version; if(!/^\d+\.\d+\.\d+$/.test(v))process.exit(1);console.log(v)')
name="baag-$version"
destination="${1:-releases/$version}"
mkdir -p "$destination"
out=$(cd "$destination" && pwd)
test ! -e "$out/$name.tar.gz" || { echo 'Use a new output directory.' >&2; exit 1; }
work=$(mktemp -d)
trap 'find "$work" -depth -delete' EXIT
mkdir "$work/$name"
git archive "$revision" | tar -x -C "$work/$name"
(
  cd "$work/$name"
  test -x baag
  npm ci --ignore-scripts --no-fund --no-audit
  npm run build
  npm test
  npm ci --ignore-scripts --omit=dev --no-fund --no-audit
  npm sbom --package-lock-only --omit=dev --sbom-format=cyclonedx --sbom-type=application > "$work/components.json"
  node --input-type=module - "$stamp" "$work/components.json" <<'JS'
import fs from 'node:fs'
const report=JSON.parse(fs.readFileSync(process.argv[3],'utf8'))
delete report.serialNumber
report.metadata.timestamp=new Date(Number(process.argv[2])*1000).toISOString()
const entries=Object.entries(JSON.parse(fs.readFileSync('package-lock.json','utf8')).packages).filter(([path,p])=>path&&!p.dev)
for(const [path,pkg] of entries){
 const installed=JSON.parse(fs.readFileSync(path+'/package.json','utf8'))
 if(!pkg.integrity||pkg.version!==installed.version||!pkg.license||!fs.readdirSync(path).some(n=>/^(licen[sc]e|copying|notice|ofl)/i.test(n)))throw Error('Check dependency and notices for '+path)
}
if(!report.components?.length)throw Error('Empty inventory')
console.log('Verified production dependencies and notices',entries.length)
fs.writeFileSync('runtime.cdx.json',JSON.stringify(report,null,2)+'\n')
JS
  printf '%s\n' "$revision" > REVISION
  # Reuse the audited runtime stage, replacing only the two build outputs.
  { sed -n '1,/^WORKDIR /p' Dockerfile
    sed -n '/^FROM base$/,$p' Dockerfile |
      sed -e 's|COPY --from=dependencies /app/node_modules|COPY node_modules|' \
          -e 's|COPY --from=build /app/dist|COPY dist|'
    printf 'LABEL org.opencontainers.image.version="%s" org.opencontainers.image.revision="%s"\n' "$version" "$revision"
  } > Dockerfile.release
  grep -qx 'WORKDIR /app' Dockerfile.release
  grep -q '^COPY dist ' Dockerfile.release
  grep -q '^COPY node_modules ' Dockerfile.release
  cat > Dockerfile.release.dockerignore <<'END'
*
!package.json
!src/
!scripts/maintenance.ts
!scripts/volume.sh
!LICENSE
!dist/
!node_modules/
END
  # Use exactly the packaged dependencies for the example worker as well.
  { sed -n '1,/^WORKDIR /p' Dockerfile
    sed -n '/^FROM base AS runner$/,/^ENTRYPOINT /p' Dockerfile |
      sed 's|COPY --from=dependencies /app/node_modules|COPY node_modules|'
  } > Dockerfile.runner
  grep -q '^ENTRYPOINT ' Dockerfile.runner
  cp Dockerfile.release.dockerignore Dockerfile.runner.dockerignore
  cat > compose.override.yaml <<'END'
# The packaged distribution includes the tested UI and production dependencies.
services:
  studio:
    build:
      context: .
      dockerfile: Dockerfile.release
END
)
tar --sort=name --format=gnu --owner=0 --group=0 --numeric-owner --mtime="@$stamp" \
  -C "$work" -cf - "$name" | gzip -n -9 > "$work/$name.tar.gz"
cp "$work/$name.tar.gz" "$out/"
cp "$work/$name/runtime.cdx.json" "$out/$name.cdx.json"
(cd "$out" && sha256sum "$name.tar.gz" "$name.cdx.json" > SHA256SUMS && sha256sum -c SHA256SUMS)
echo "Packaged $revision in $out"
