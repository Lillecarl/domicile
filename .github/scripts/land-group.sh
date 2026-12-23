#!/usr/bin/env bash
# Lands small pull requests together, so the full tests (nix-build.yml) run
# once for all of them. See docs/contributing/LANDING.md.
#
#   land-group.sh open         group the pull requests labeled `ready to land`
#   land-group.sh land <pr>    merge a group and close what it landed
#
# A group is a branch off main with one commit for each pull request, which a
# rebase merge keeps. One that conflicts with those before it, needs a
# signature, changes the engine's series or is a draft is left out.
#
# Reads and writes GitHub through `gh api` and pushes to `origin`.
set -euo pipefail
shopt -s inherit_errexit

usage() { echo "usage: $(basename "$0") open | land <pr>" >&2; exit 2; }

REPO="${GITHUB_REPOSITORY:-cprussin/domicile}"
READY="ready to land"
FULL_TESTS="full tests"
# The trailer naming the head a commit was made from.
HEAD_TRAILER="Pull-request-head"

api() { local path="$1"; shift; gh api "repos/$REPO/$path" "$@"; }

# Prints why a pull request can't join, or nothing.
left_out() { # pull request's JSON
  local number sha gate series
  number="$(jq -r .number <<<"$1")"
  sha="$(jq -r .head.sha <<<"$1")"
  if [ "$(jq -r .draft <<<"$1")" = true ]; then
    echo "#$number is a draft"
    return
  fi
  if [ "$(jq -r .base.ref <<<"$1")" != main ]; then
    echo "#$number isn't into main"
    return
  fi
  # GitHub lists the newest status first.
  gate="$(api "commits/$sha/statuses?per_page=100" \
    --jq '[.[] | select(.context == "security-gate")][0].state // "pending"')"
  if [ "$gate" = failure ]; then
    echo "#$number needs a signature, so it lands by itself"
    return
  fi
  series="$(git diff --name-only "origin/main...$sha" -- platform/core/engine/{CHROMIUM_PIN,patches,src})"
  if [ -n "$series" ]; then
    echo "#$number changes the engine, so it lands by itself or in an engine batch"
  fi
}

# The commit message: the pull request's title, then its commit's own body,
# or each commit's subject and every trailer when it has several.
message() { # pull request's JSON
  local number sha count
  number="$(jq -r .number <<<"$1")"
  sha="$(jq -r .head.sha <<<"$1")"
  printf '%s (#%s)\n\n' "$(jq -r .title <<<"$1")" "$number"
  count="$(git rev-list --count --no-merges "origin/main..$sha")"
  if [ "$count" = 1 ]; then
    git log --no-merges --format=%b "origin/main..$sha"
  else
    git log --no-merges --reverse --format='- %s' "origin/main..$sha"
    echo
    git log --no-merges --reverse --format='%(trailers:only,unfold)' "origin/main..$sha" |
      awk 'NF && !seen[$0]++'
  fi
}

open_group() {
  local pulls group pull number sha why status tree tip branch body closes landed=()
  pulls="$(api "pulls?state=open&per_page=100" --paginate --jq '.[] | tojson')"
  group="$(jq -r 'select(.head.ref | startswith("land-")) | .number' <<<"$pulls")"
  [ -z "$group" ] || { echo "#$group is open: land or close it first" >&2; exit 1; }

  # Its own clone: whole history, so every merge base is there, and nothing
  # of the caller's checkout changes. File contents come as they are needed.
  WORK="$(mktemp -d)"
  trap 'rm -rf "${WORK:?}"' EXIT
  git clone -q --bare --filter=blob:none "$(git remote get-url origin)" "$WORK/repo"
  cd "$WORK/repo"
  git update-ref refs/remotes/origin/main refs/heads/main
  # Every pull request adds a line to the same place in the release notes.
  mkdir -p info
  printf '%s merge=union\n' docs/RELEASE-NOTES.md docs/use/RELEASE-NOTES.md >info/attributes

  tip="$(git rev-parse origin/main)"
  body=""
  closes=""
  while IFS= read -r pull; do
    number="$(jq -r .number <<<"$pull")"
    sha="$(jq -r .head.sha <<<"$pull")"
    git fetch -q origin "refs/pull/$number/head"
    [ "$(git rev-parse FETCH_HEAD)" = "$sha" ] || { echo "#$number was pushed just now: left out"; continue; }
    why="$(left_out "$pull")"
    [ -z "$why" ] || { echo "$why"; continue; }
    status=0
    tree="$(git merge-tree --write-tree --no-messages "$tip" "$sha")" || status=$?
    case "$status" in
      0) ;;
      1) echo "#$number conflicts with main or a pull request before it: rebase it once this group lands"
         continue ;;
      *) exit "$status" ;;
    esac
    tip="$(message "$pull" |
      git interpret-trailers --trailer "$HEAD_TRAILER: $sha" |
      GIT_AUTHOR_NAME="$(git log -1 --format=%an "$sha")" \
      GIT_AUTHOR_EMAIL="$(git log -1 --format=%ae "$sha")" \
      GIT_AUTHOR_DATE="$(git log -1 --format=%aI "$sha")" \
        git commit-tree "$tree" -p "$tip")"
    landed+=("$number")
    body+="- #$number"$'\n'
    closes+="$(jq -r '.body // ""' <<<"$pull" |
      { grep -oiE '\b(close[sd]?|fix(e[sd])?|resolve[sd]?):? +#[0-9]+' || :; })"$'\n'
  done < <(jq -c --arg label "$READY" 'select(any(.labels[]; .name == $label))' <<<"$pulls" |
    jq -sc 'sort_by(.number)[]')

  case "${#landed[@]}" in
    0) echo "nothing is ready to land"; return ;;
    1) # Nothing to share the run with.
      api "issues/${landed[0]}/labels" -f "labels[]=$FULL_TESTS" >/dev/null
      echo "#${landed[0]} is alone: squash it once its Full tests pass"
      return ;;
  esac

  branch="land-$(IFS=-; echo "${landed[*]}")"
  git push -q origin "$tip:refs/heads/$branch"
  group="$(api pulls \
    -f title="Land $(printf ', #%s' "${landed[@]}" | cut -c3-)" \
    -f head="$branch" -f base=main \
    -f body="One run of the full tests for these pull requests, each its own commit:

$body
Land it with \`.github/scripts/land-group.sh land\` (docs/contributing/LANDING.md).

$closes" --jq .number)"
  api "issues/$group/labels" -f "labels[]=$FULL_TESTS" >/dev/null
  echo "#$group groups ${landed[*]}"
}

land_group() { # pull request
  local head commit number sha now landed=()
  head="$(api "pulls/$1" --jq .head.sha)"
  git fetch -q origin main "refs/pull/$1/head"
  # A write-back's commit on top came from no pull request.
  while read -r commit; do
    sha="$(git log -1 --format="%(trailers:key=$HEAD_TRAILER,valueonly)" "$commit" | xargs)"
    [ -n "$sha" ] || continue
    number="$(git log -1 --format=%s "$commit" | sed -n 's/.*(#\([0-9]*\))$/\1/p')"
    now="$(api "pulls/$number" --jq .head.sha)"
    # Closing it would drop what was pushed.
    [ "$now" = "$sha" ] || {
      echo "#$number was pushed after it was grouped: close #$1 and group again" >&2
      exit 1
    }
    landed+=("$number")
  done < <(git rev-list --reverse "origin/main..$head")
  [ "${#landed[@]}" -gt 0 ] || { echo "#$1 is not a group" >&2; exit 1; }

  api "pulls/$1/merge" -X PUT -f merge_method=rebase -f sha="$head" >/dev/null
  for number in "${landed[@]}"; do
    api "pulls/$number" -X PATCH -f state=closed >/dev/null
  done
  echo "#$1 landed ${landed[*]}"
}

case "${1:-} $#" in
  "open 1") open_group ;;
  "land 2") land_group "$2" ;;
  *) usage ;;
esac
