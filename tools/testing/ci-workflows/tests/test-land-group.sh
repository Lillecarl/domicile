#!/usr/bin/env bash
# Tests `land-group.sh`, which puts pull requests that are ready to land on one
# branch, a commit each, so the full tests run once for all of them.
#
# `gh` is stubbed; `git` runs against a local remote.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
LAND="$ROOT/.github/scripts/land-group.sh"
[ -x "$LAND" ] || { echo "no $LAND" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "${WORK:?}"' EXIT
export GIT_CONFIG_GLOBAL="$WORK/gitconfig" GIT_CONFIG_SYSTEM=/dev/null
git config --global user.name "A Lander"
git config --global user.email lander@example.invalid
git config --global init.defaultBranch main

FAILED=0
expect() {
  if [ "$3" = "$2" ]; then
    printf '  ok    %s\n' "$1"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}
contains() {
  case "$3" in
    *"$2"*) printf '  ok    %s\n' "$1" ;;
    *)
      printf '  FAIL  %s\n    wanted: %s\n    in:     %s\n' "$1" "$2" "$3"
      FAILED=$((FAILED + 1))
      ;;
  esac
}

NOTES=docs/RELEASE-NOTES.md
SERIES=platform/core/engine/patches/0001.patch

# Commits files on a branch off main and opens pull request <number> from it.
pull() { # number, labels, gate state, message, <path>=<content>...
  local number="$1" labels="$2" gate="$3" message="$4" sha file
  shift 4
  git -C "$REPO" checkout -q -B "pr-$number" main
  for file in "$@"; do
    mkdir -p "$REPO/$(dirname "${file%%=*}")"
    printf '%b' "${file#*=}" >"$REPO/${file%%=*}"
  done
  git -C "$REPO" add -A
  git -C "$REPO" commit -q --author "Writer $number <w$number@example.invalid>" -m "$message"
  sha="$(git -C "$REPO" rev-parse HEAD)"
  git -C "$REPO" push -q origin "HEAD:refs/pull/$number/head"
  git -C "$REPO" checkout -q main
  jq -n --argjson number "$number" --arg labels "$labels" --arg sha "$sha" '{
    number: $number, title: "Change \($number)", state: "open", draft: false,
    body: "What it does.\n\nCloses #\($number + 100)",
    labels: ($labels | split(",") | map({name: .})),
    head: {sha: $sha, ref: "pr-\($number)"}, base: {ref: "main"}}' >"$FAKE/pulls/$number"
  jq -n --arg state "$gate" '[{context: "security-gate", state: $state}]' >"$FAKE/statuses/$sha"
}

# Changes what GitHub says of a pull request.
edit() { # number, jq program
  jq "$2" "$FAKE/pulls/$1" >"$FAKE/edited"
  mv "$FAKE/edited" "$FAKE/pulls/$1"
}

# Each case gets a directory of its own.
setup() {
  FAKE="$(mktemp -d "$WORK/case.XXXXXX")"
  export FAKE
  mkdir -p "$FAKE/bin" "$FAKE/pulls" "$FAKE/statuses"
  : >"$FAKE/calls"
  REPO="$FAKE/repo"
  git init -q --bare "$FAKE/remote"
  git init -q "$REPO"
  mkdir -p "$REPO/docs"
  printf 'top\n\nend\n' >"$REPO/$NOTES"
  echo main >"$REPO/shared"
  git -C "$REPO" add -A
  git -C "$REPO" commit -qm main
  git -C "$REPO" remote add origin "file://$FAKE/remote"
  git -C "$REPO" push -q origin main

  # GitHub, from the files `pull` wrote. Records each write.
  cat >"$FAKE/bin/gh" <<'GH'
#!/usr/bin/env bash
set -euo pipefail
shift # api
method="" path="" jq=. fields=()
while [ $# -gt 0 ]; do
  case "$1" in
    -X) method="$2"; shift ;;
    -f) fields+=("$2"); shift ;;
    --jq) jq="$2"; shift ;;
    --paginate) ;;
    *) path="$1" ;;
  esac
  shift
done
if [ -z "$method" ]; then
  method=GET
  [ "${#fields[@]}" -eq 0 ] || method=POST
fi
path="${path#repos/owner/repo/}"
if [ "$method" != GET ]; then
  { printf '%s %s' "$method" "$path"; printf ' [%s]' "${fields[@]}"; echo; } >>"$FAKE/calls"
fi
case "$method $path" in
  "GET pulls?"*) jq -s . "$FAKE"/pulls/* ;;
  "GET pulls/"*) cat "$FAKE/pulls/${path#pulls/}" ;;
  "GET commits/"*) sha="${path#commits/}"; cat "$FAKE/statuses/${sha%%/*}" ;;
  "POST pulls") echo '{"number": 90}' ;;
  "PUT pulls/"*)
    [ -z "${FAKE_UNMERGEABLE:-}" ] || { echo "Required status check is expected" >&2; exit 1; }
    echo '{}' ;;
  *) echo '{}' ;;
esac | jq -r "$jq"
GH
  chmod +x "$FAKE/bin/gh"
}

land() {
  (cd "$REPO" && env PATH="$FAKE/bin:$PATH" GITHUB_REPOSITORY=owner/repo "$LAND" "$@" 2>&1)
}
calls() { cat "$FAKE/calls"; }
group() { git -C "$FAKE/remote" "$@"; }

echo "== ready pull requests go on one branch, a commit each =="

setup
pull 1 "ready to land" success $'One\n\nWhy one.\n\nRelease-notes: none\nCo-Authored-By: B <b@example.invalid>' "one=1\n" "$NOTES=top\n- one\n\nend\n"
pull 2 "ready to land,p1" pending "Two" "two=2\n" "$NOTES=top\n- two\n\nend\n"
pull 3 "p1" success "Three" "three=3\n"
out="$(land open)"
expect "it succeeds" 0 $?
branch=land-1-2
expect "one commit for each that is labeled, in order" $'Change 1 (#1)\nChange 2 (#2)' \
  "$(group log --reverse --format=%s "main..$branch")"
expect "by its own author" "Writer 1 <w1@example.invalid>" \
  "$(group log -1 --format='%an <%ae>' "$branch^")"
contains "with its message" $'Why one.\n\nRelease-notes: none\nCo-Authored-By: B <b@example.invalid>' \
  "$(group log -1 --format=%b "$branch^")"
expect "and only its change" "$NOTES two" "$(group diff --name-only "$branch^" "$branch" | xargs)"
expect "both release notes are kept" $'top\n- one\n- two\n\nend' "$(group show "$branch:$NOTES")"
contains "a pull request is opened from it" "POST pulls [title=Land #1, #2] [head=$branch] [base=main]" "$(calls)"
contains "which closes their issues" $'Closes #101\nCloses #102' "$(calls)"
contains "and asks for the full tests" "POST issues/90/labels [labels[]=full tests]" "$(calls)"

echo "== several commits become one =="

setup
pull 1 "ready to land" success $'First\n\nRelease-notes: none' "one=1\n"
git -C "$REPO" checkout -q pr-1
echo 2 >"$REPO/one"
git -C "$REPO" commit -qam $'Second\n\nRelease-notes: none'
sha="$(git -C "$REPO" rev-parse HEAD)"
git -C "$REPO" push -q origin "HEAD:refs/pull/1/head"
git -C "$REPO" checkout -q main
cp "$FAKE/statuses/$(jq -r .head.sha "$FAKE/pulls/1")" "$FAKE/statuses/$sha"
edit 1 ".head.sha = \"$sha\""
pull 2 "ready to land" success "Two" "two=2\n"
out="$(land open)"
expect "named for the pull request, listing each, trailers once" \
  $'Change 1 (#1)\n\n- First\n- Second\n\nRelease-notes: none\nPull-request-head: '"$sha" \
  "$(group log -1 --format=%B land-1-2^)"

echo "== what can't share the run is left out, and said =="

setup
pull 1 "ready to land" success "One" "shared=1\n"
pull 2 "ready to land" success "Two" "shared=2\n"
pull 3 "ready to land" failure "Three" "three=3\n"
pull 4 "ready to land" success "Four" "$SERIES=4\n"
pull 5 "ready to land" success "Five" "five=5\n"
edit 5 '.draft = true'
pull 6 "ready to land" success "Six" "six=6\n"
pull 7 "ready to land" success "Seven" "seven=7\n"
edit 7 '.base.ref = "stable"'
out="$(land open)"
expect "it succeeds" 0 $?
expect "the rest are grouped" $'Change 1 (#1)\nChange 6 (#6)' \
  "$(group log --reverse --format=%s main..land-1-6)"
contains "a conflict" "#2 conflicts" "$out"
contains "one the gate holds" "#3 needs a signature" "$out"
contains "an engine change" "#4 changes the engine" "$out"
contains "a draft" "#5 is a draft" "$out"
contains "one into another branch" "#7 isn't into main" "$out"

echo "== one alone lands as itself =="

setup
pull 1 "ready to land" success "One" "one=1\n"
out="$(land open)"
expect "it succeeds" 0 $?
expect "it is given the full tests" "POST issues/1/labels [labels[]=full tests]" "$(calls)"
expect "and no branch is pushed" main "$(group for-each-ref --format='%(refname:short)' refs/heads)"

echo "== none ready is not an error =="

setup
pull 1 "p1" success "One" "one=1\n"
out="$(land open)"
expect "it succeeds" 0 $?
contains "and says so" "nothing is ready to land" "$out"
expect "and changes nothing" "" "$(calls)"

echo "== one group at a time =="

setup
pull 1 "ready to land" success "One" "one=1\n"
pull 2 "ready to land" success "Two" "two=2\n"
pull 8 "" success "Land" "eight=8\n"
edit 8 '.head.ref = "land-3-4"'
out="$(land open)"
expect "a second is refused" 1 $?
contains "naming the first" "#8 is open" "$out"
expect "and nothing is changed" "" "$(calls)"

echo "== landing keeps each commit and closes each pull request =="

setup_group() {
  setup
  pull 1 "ready to land" success "One" "one=1\n"
  pull 2 "ready to land" success "Two" "two=2\n"
  land open >/dev/null
  : >"$FAKE/calls"
  head="$(group rev-parse land-1-2)"
  group update-ref refs/pull/90/head "$head"
  jq -n --arg sha "$head" '{number: 90, head: {sha: $sha}}' >"$FAKE/pulls/90"
}
setup_group
out="$(land land 90)"
expect "it succeeds" 0 $?
expect "rebased onto main at the tested head, then each closed" \
  "PUT pulls/90/merge [merge_method=rebase] [sha=$head]
PATCH pulls/1 [state=closed]
PATCH pulls/2 [state=closed]" "$(calls)"

setup_group
out="$(FAKE_UNMERGEABLE=1 land land 90)"
expect "a group GitHub won't merge is refused" 1 $?
contains "with GitHub's reason" "Required status check is expected" "$out"
expect "and its pull requests stay open" "" "$(grep PATCH "$FAKE/calls")"

setup_group
edit 2 '.head.sha = "0000000000000000000000000000000000000000"'
out="$(land land 90)"
expect "a pull request pushed since is not closed over" 1 $?
contains "naming it" "#2 was pushed" "$out"
expect "and nothing is merged" "" "$(calls)"

setup
pull 1 "" success "One" "one=1\n"
out="$(land land 1)"
expect "a pull request that is no group is refused" 1 $?
contains "saying so" "#1 is not a group" "$out"

if [ "$FAILED" -gt 0 ]; then
  echo "$FAILED failed"
  exit 1
fi
echo "all ok"
