#!/usr/bin/env bash
# Tests `scripts/judge.sh`, which judges one pull request against main's
# checkout. `gh` and `bun` are stubs; the pull request's objects come from a
# local repository standing in for GitHub's.
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
JUDGE="$ROOT/scripts/judge.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILED=0
expect() {
  if [ "$3" = "$2" ]; then
    printf '  ok    %s\n' "$1"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}

mkdir "$WORK/bin"
# `gh`: the pull request from $WORK/pr.json, the comments from
# $WORK/comments.json (pages, as --slurp reads them), no stamps.
cat >"$WORK/bin/gh" <<'GH'
#!/usr/bin/env bash
case "$*" in
*"/pulls/"*) cat "$WORK/pr.json" ;;
*"/comments"*) cat "$WORK/comments.json" ;;
*"/statuses"*) echo false ;;
*) echo "stub gh: unexpected: $*" >&2; exit 1 ;;
esac
GH
# `bun`: the gate itself, which passes everything it's asked.
cat >"$WORK/bin/bun" <<'BUN'
#!/usr/bin/env bash
echo '{"state":"success","description":"No findings"}'
BUN
chmod +x "$WORK/bin/gh" "$WORK/bin/bun"

# GitHub's repository: main, and pull request 7's head on top of it.
git init -q -b main "$WORK/github"
git -C "$WORK/github" -c user.name=t -c user.email=t@t commit -q --allow-empty -m base
TIP="$(git -C "$WORK/github" rev-parse HEAD)"
head_with() { # message
  git -C "$WORK/github" -c user.name=t -c user.email=t@t commit-tree -p "$TIP" -m "$1" \
    "$(git -C "$WORK/github" rev-parse "HEAD^{tree}")"
}
echo '[[]]' >"$WORK/comments.json"
# The checkout judging it.
git clone -q "$WORK/github" "$WORK/checkout"

judge() { # head title body [pr]
  git -C "$WORK/github" update-ref refs/pull/7/head "$1"
  jq -n --arg h "$1" --arg t "$2" --arg b "$3" '{head: {sha: $h}, base: {ref: "main"}, title: $t, body: $b}' >"$WORK/pr.json"
  (cd "$WORK/checkout" && PATH="$WORK/bin:$PATH" WORK="$WORK" \
    GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0="url.$WORK/github.insteadOf" \
    GIT_CONFIG_VALUE_0=https://github.com/o/r \
    GITHUB_REPOSITORY=o/r GITHUB_SHA="$TIP" GITHUB_STEP_SUMMARY=/dev/null \
    GH_TOKEN=t DEFAULT_BRANCH=main KEY=k "$JUDGE" "${4:-7}" 2>/dev/null)
}
state() { jq -r '.verdict | fromjson | .state'; }

echo "a pull request"
plain="$(head_with "a change")"
line="$(judge "$plain" "A change" "")"
expect "is judged" success "$(state <<<"$line")"
expect "naming its number, base, head and target" \
  "7 $TIP $plain main" "$(jq -r '"\(.number) \(.base) \(.head) \(.target)"' <<<"$line")"

expect "with no comments, naming comment 0 as the newest read" 0 "$(jq .comment <<<"$line")"
echo '[[{"id":4,"body":"a"},{"id":31,"body":"b"}],[{"id":17,"body":"c"}]]' >"$WORK/comments.json"
expect "naming the newest comment read, across pages" 31 "$(judge "$plain" "A change" "" | jq .comment)"
echo '[[]]' >"$WORK/comments.json"

echo "a pull request that skips CI"
expect "by its title fails" failure "$(judge "$plain" "A change [skip ci]" "" | state)"
expect "by its body fails" failure "$(judge "$plain" "A change" "$(printf 'Why\n\n[ci skip]')" | state)"
expect "by a commit fails" failure "$(judge "$(head_with "$(printf 'x\n\nskip-checks: true')")" "A change" "" | state)"

echo "a pull request that can't be judged here"
expect "with a number that isn't one, prints nothing" "" "$(judge "$plain" "A change" "" "7;x")"
expect "whose head moved as it was read, prints nothing" "" \
  "$(git -C "$WORK/github" update-ref refs/pull/7/head "$TIP" && jq -n --arg h "$plain" '{head: {sha: $h}, base: {ref: "main"}, title: "t", body: ""}' >"$WORK/pr.json" &&
    cd "$WORK/checkout" && PATH="$WORK/bin:$PATH" WORK="$WORK" GIT_CONFIG_COUNT=1 \
    GIT_CONFIG_KEY_0="url.$WORK/github.insteadOf" GIT_CONFIG_VALUE_0=https://github.com/o/r \
    GITHUB_REPOSITORY=o/r GITHUB_SHA="$TIP" GITHUB_STEP_SUMMARY=/dev/null GH_TOKEN=t \
    DEFAULT_BRANCH=main KEY=k "$JUDGE" 7 2>/dev/null)"
git -C "$WORK/github" -c user.name=t -c user.email=t@t commit -q --allow-empty -m "main moves"
expect "once main moved on, prints nothing" "" "$(judge "$plain" "A change" "")"
# A run can wait long enough for main to move before its checkout: its event
# names the old tip, its rules are the new one's.
git -C "$WORK/checkout" pull -q
expect "from a checkout of the new main is judged, whatever main its event named" \
  "$(git -C "$WORK/github" rev-parse HEAD)" "$(judge "$plain" "A change" "" | jq -r .base)"

if [ "$FAILED" -gt 0 ]; then
  echo "$FAILED case(s) wrong"
  exit 1
fi
echo "judge judges a pull request only against the main it runs on"
