#!/bin/sh
# A container of BAAG 0.5.0 had everything in one home folder. This gives each part to its
# user, once.
set -e
umask 022
old=${OLD:-/home/node} keeper=${KEEPER:-/keeper} work=${BAAG_WORK:-/work} build=${BUILD:-/home/build}
# Pi Roam and the programs, by number.
roam=1000:1000 programs=${BAAG_USERS%,*} programs=$programs:$programs
secrets='.git-credentials .gitconfig .ssh .netrc .npmrc .docker .config/git .config/gh .config/glab-cli .baag baag.json'
signins='.claude .claude.json .codex'

# The copy is complete before the original goes, so an interruption loses nothing.
move() { # to owner names
  to=$1 owner=$2
  shift 2
  for name; do
    [ -e "$old/$name" ] || continue
    if [ -e "$to/$name" ]; then
      # Only a copy that was finished has this name.
      rm -rf "${old:?}/$name"
      continue
    fi
    mkdir -p "$(dirname "$to/$name")"
    rm -rf "$to/$name.moving"
    cp -a "$(readlink -f "$old/$name")" "$to/$name.moving"
    chown -hR "$owner" "$to/$name.moving"
    # Whoever may write into a clone decides what Git runs there.
    find "$to/$name.moving" ! -type l -perm /022 -exec chmod go-w {} +
    mv "$to/$name.moving" "$to/$name"
    rm -rf "${old:?}/$name"
  done
}
# Only once. Later nothing that lies in the home of Pi Roam may get to the keeper.
[ ! -e "$keeper/.moved" ] || exit 0
# The clone can have any name. After an interruption the settings can be on the other side.
clone=product
for file in "$old/baag.json" "$keeper/baag.json"; do
  [ -f "$file" ] || continue
  folder=$(node -p 'JSON.parse(fs.readFileSync(process.argv[1], "utf8")).folder ?? ""' "$file" || true)
  case $folder in
  "$old"/?*) clone=${folder#"$old/"} ;;
  "$keeper"/?*) clone=${folder#"$keeper/"} ;;
  esac
  clone=${clone%"${clone##*[!/]}"}
done
# From here on Pi Roam gets a new folder with the name of one that has moved. So what comes
# before is not repeated after an interruption.
if [ ! -e "$keeper/.sorting" ]; then
  # The copies are made anew from the clone. Accepted work is committed there.
  rm -rf "$old/.baag/tree" "$old/.baag/check"
  move "$build" "$programs" $signins
  move "$keeper" root:root "$clone" $secrets
  touch "$keeper/.sorting"
fi
settings="baag.json .gitconfig .git-credentials .ssh/config .config/git/config"
# Files that they name can lie anywhere, such as a key for SSH.
for file in $settings "$clone/.git/config"; do
  [ -f "$keeper/$file" ] || continue
  { grep -oE "(~|$old)/[^[:space:]\"',:;=()]+" "$keeper/$file" || true; } | while read -r path; do
    name=${path#"~/"} name=${name#"$old/"}
    case $name in .config/* | .local/* | *..*) continue ;; esac
    if [ -f "$old/$name" ]; then move "$keeper" root:root "$name" "$name.pub"; fi
  done
done
for file in $settings "$clone/.git/config"; do
  if [ -f "$keeper/$file" ]; then sed -i "s|$old/|$keeper/|g" "$keeper/$file"; fi
done
# The team lead keeps its own memory, and the approved texts are for the programs.
if [ -f "$keeper/.baag/lead.json" ]; then
  mkdir -p "$old/.baag"
  cp "$keeper/.baag/lead.json" "$old/.baag/lead.json.moving"
  mv "$old/.baag/lead.json.moving" "$old/.baag/lead.json"
  chown -R "$roam" "$old/.baag"
  rm "$keeper/.baag/lead.json"
fi
for file in "$keeper"/.baag/release-*.json; do
  [ -f "$file" ] || continue
  # Each on a line of its own, so that a failure stops here and the next start tries again.
  install -m 644 "$file" "$work/"
  rm "$file"
done
touch "$keeper/.moved"
rm "$keeper/.sorting"
