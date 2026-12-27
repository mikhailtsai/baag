#!/usr/bin/env bash
# Take a finished release from next to main, and name what main contains.
#
#   take  merge next into main once its checks have passed, and start the checks of main
#   tag   give the commit of main that has passed them the tag of its release, such as R13
#   sync  move next up to main, so that the next release starts from everything in main
#
# The workflows run this file from main, never from next. Needs git with the whole history, jq and gh.
set -euo pipefail
export GH_REPO=$GITHUB_REPOSITORY
api() { gh api "repos/$GITHUB_REPOSITORY/$1" "${@:2}"; }
say() { echo "$*" | tee -a "$GITHUB_STEP_SUMMARY"; }
fail() {
  echo "::error::$*"
  exit 1
}
fetch() { git fetch -q --prune --tags origin '+refs/heads/main:refs/remotes/origin/main' '+refs/heads/next:refs/remotes/origin/next'; }
# "13 1" for R13, "13 2" for R13.2
number() {
  git show "$1:static/version.json" |
    jq -er '[.release, .edition // 1] | if all(type == "number" and . >= 1 and . == floor) then "\(.[0]) \(.[1])" else error("no release") end'
}
name() {
  local release edition
  read -r release edition <<< "$1"
  if [ "$edition" = 1 ]; then echo "R$release"; else echo "R$release.$edition"; fi
}
within() { git merge-base --is-ancestor "$1" "$2"; }

sync() {
  fetch
  if [ "$(git rev-parse origin/next)" = "$(git rev-parse origin/main)" ]; then return; fi
  if within origin/next origin/main; then
    api git/refs/heads/next -X PATCH -f sha="$(git rev-parse origin/main)" -F force=false --silent
    say 'next is up to date with main'
  else
    say 'next has a release that is not in main yet, so it stays as it is'
  fi
}

# A merge with the token of a workflow starts no other workflow, only a dispatch does.
check_main() {
  local main runs
  main=$(git rev-parse origin/main)
  if git rev-parse -q --verify "refs/tags/$(name "$(number origin/main)")" > /dev/null; then return; fi
  runs=$(api "actions/workflows/self-hosted.yml/runs?head_sha=$main" --jq .total_count)
  if [ "$runs" = 0 ]; then
    gh api "repos/$GITHUB_REPOSITORY/actions/workflows/self-hosted.yml/dispatches" -f ref=main --silent
    say 'The checks of main have started'
  fi
}

take() {
  fetch
  local sha=$1 new old base checks pr
  if within "$sha" origin/main; then
    say 'This is in main already'
    check_main
    sync
    return
  fi
  if [ "$(git rev-parse origin/next)" != "$sha" ]; then
    say 'next has moved on, its last commit decides'
    return
  fi
  new=$(number "$sha")
  old=$(number origin/main)
  if [ "$new" = "$old" ]; then
    say "next names $(name "$new") like main, so no release is finished"
    return
  fi
  if [ "$(printf '%s\n%s\n' "$old" "$new" | sort -k1,1n -k2,2n | tail -n 1)" != "$new" ]; then
    fail "next names $(name "$new"), but main already has $(name "$old")"
  fi
  # What decides about a release must not come with it.
  base=$(git merge-base "$sha" origin/main)
  if ! git diff --quiet "$base" "$sha" -- .github; then
    fail "$(name "$new") changes .github. Look at it and merge it by hand"
  fi
  checks=$(api "commits/$sha/check-runs?per_page=100" \
    --jq '[.check_runs[] | select(.app.slug == "github-actions" and .conclusion == "success") | .name]')
  if ! jq -e 'contains(["distribution"]) and contains(["executor"]) and contains(["image"])' <<< "$checks" > /dev/null; then
    say 'Not all checks of next have passed yet'
    return
  fi
  pr=$(api "pulls?state=open&base=main&head=${GITHUB_REPOSITORY%%/*}:next" --jq '.[0].number // empty')
  if [ -z "$pr" ]; then
    pr=$(api pulls -f base=main -f head=next -f title="$(name "$new")" \
      -f body="The finished release $(name "$new"). It was checked in its container and by the workflows of this repository at $sha." --jq .number)
  fi
  # GitHub first finds out whether it can be merged.
  for attempt in 1 2 3 4 5 6; do
    if api "pulls/$pr/merge" -X PUT -f sha="$sha" -f merge_method=merge --silent; then
      say "Merged $(name "$new") with pull request $pr"
      fetch
      check_main
      sync
      return
    fi
    sleep "${PAUSE:-10}"
  done
  fail "Pull request $pr with $(name "$new") cannot be merged"
}

# $1 is the checked commit, $2 is true for another build of a release that already has a tag.
tag() {
  fetch
  local tag n=0
  tag=$(name "$(number "$1")")
  within "$1" origin/main || fail 'Only commits of main get a tag'
  local found=$tag
  while git rev-parse -q --verify "refs/tags/$found" > /dev/null; do
    if [ "${2:-}" != true ]; then
      say "$tag has its tag already"
      return
    fi
    if [ "$(git rev-parse "refs/tags/$found^{commit}")" = "$1" ]; then
      say "This commit is $found already"
      return
    fi
    n=$((n + 1))
    found=$tag-$n
  done
  api git/refs -f ref="refs/tags/$found" -f sha="$1" --silent
  say "$found is $1"
}

"$@"
