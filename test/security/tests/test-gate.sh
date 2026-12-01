#!/usr/bin/env bash
# Runs the security gate end to end on a scratch repository: a clean change
# passes, a change to CI fails, and a signature of its head lets it pass, or of
# the commit under a stamped write-back that needs no approval of its own.
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
export GNUPGHOME="$WORK/gnupg"
trap 'gpgconf --kill all; rm -rf "$WORK"' EXIT
mkdir -m 700 "$GNUPGHOME"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t

FAILED=0
expect() {
  if [ "$3" = "$2" ]; then
    printf '  ok    %s\n' "$1"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}

gpg --batch --quiet --passphrase "" --quick-gen-key approver@t ed25519 sign never 2>/dev/null
gpg --batch --armor --export approver@t > "$WORK/keys.asc" 2>/dev/null
gpg --with-colons --fingerprint approver@t 2>/dev/null | awk -F: '$1 == "fpr" { print $10; exit }' > "$WORK/approvers.txt"

git init -q "$WORK/repo"
cd "$WORK/repo"
echo '{"dependencies":{"zod":"^3"}}' > package.json
git add . && git commit -q -m base
base="$(git rev-parse HEAD)"
mkdir -p src
echo x > src/a.ts
# A version bump is no new dependency.
echo '{"dependencies":{"zod":"^4"}}' > package.json
git add . && git commit -q -m clean
clean="$(git rev-parse HEAD)"
mkdir -p .github/workflows
echo x > .github/workflows/ci.yml
git add . && git commit -q -m ci
ci="$(git rev-parse HEAD)"

# Write-backs on top of ci: one that needs no approval, one that does.
echo y > src/b.ts
git add . && git commit -q -m "write back"
writeback="$(git rev-parse HEAD)"
echo y > .github/workflows/ci.yml
git add . && git commit -q -m "write back CI"
writeback_ci="$(git rev-parse HEAD)"

gate() { # head comments-json [stamped commit...]
  printf '%s' "$2" > "$WORK/comments.json"
  head="$1"
  shift 2
  printf '%s\n' "$@" | jq -R 'select(. != "")' | jq -s . > "$WORK/stamps.json"
  bun "$ROOT/src/main.ts" --repository o/r --pull-request 7 --base "$base" --head "$head" \
    --comments "$WORK/comments.json" --writeback-stamps "$WORK/stamps.json" \
    --keys-url "file://$WORK/keys.asc" --keys-url "file://$WORK/missing.asc" \
    --approvers "$WORK/approvers.txt" --summary "$WORK/summary.md"
}

expect "a clean change passes" \
  '{"description":"Nothing needs approval","state":"success"}' "$(gate "$clean" '[[]]')"
expect "a change to CI needs approval" \
  '{"description":"1 finding needs a signed approval","state":"failure"}' "$(gate "$ci" '[[]]')"
expect "findings names the head, the finding and what to check" "$ci sensitive-path .github/workflows/ci.yml yes" \
  "$(bun "$ROOT/src/findings.ts" --checkout "$ROOT/../.." --base "$base" --head "$ci" \
    | jq -r '"\(.head) \(.findings[0].rule) \(.findings[0].path) \(.findings[0].verify | test("Read every changed line") | if . then "yes" else "no" end)"')"

printf 'domicile-gate approve\nrepository o/r\npull-request 7\nhead %s\n' "$ci" \
  | gpg --batch --armor --detach-sign > "$WORK/sig.asc"
comments="$(jq -n --rawfile sig "$WORK/sig.asc" '[[{body: "lgtm"}], [{body: $sig}]]')"
expect "a signature of its head approves it, with one key source down" \
  '{"description":"Approved: 1 finding","state":"success"}' "$(gate "$ci" "$comments" 2>/dev/null)"

expect "an approval carries over to a stamped write-back that needs none" \
  '{"description":"Approved: 1 finding","state":"success"}' \
  "$(gate "$writeback" "$comments" "$writeback" 2>/dev/null)"
expect "but not to the same commit unstamped" \
  '{"description":"1 finding needs a signed approval","state":"failure"}' \
  "$(gate "$writeback" "$comments" 2>/dev/null)"
expect "nor to a stamped write-back that needs approval itself" \
  '{"description":"1 finding needs a signed approval","state":"failure"}' \
  "$(gate "$writeback_ci" "$comments" "$writeback_ci" "$writeback" 2>/dev/null)"

# An approval of what the findings judged, by fingerprint, rather than a head.
held_of() { # head
  bun "$ROOT/src/findings.ts" --checkout "$ROOT/../.." --base "$base" --head "$1" | jq -r .fingerprint
}
signed_held() { # fingerprint [pull request]
  printf 'domicile-gate approve\nrepository o/r\npull-request %s\nheld %s\n' "${2:-7}" "$1" \
    | gpg --batch --armor --detach-sign > "$WORK/held.asc"
  jq -n --rawfile sig "$WORK/held.asc" '[[{body: $sig}]]'
}
git checkout -q -B held "$ci"
held="$(signed_held "$(held_of "$ci")")"
expect "a signature of the findings approves the head it was made at" \
  '{"description":"Approved: 1 finding","state":"success"}' "$(gate "$ci" "$held" 2>/dev/null)"
echo z > src/c.ts
git add . && git commit -q -m "more code"
expect "and a later head whose findings judged the same" \
  '{"description":"Approved: 1 finding","state":"success"}' "$(gate "$(git rev-parse HEAD)" "$held" 2>/dev/null)"
git checkout -q -B moved-base "$base"
mkdir -p src && echo w > src/main-moved.ts
git add . && git commit -q -m "main moves on"
moved="$(git rev-parse HEAD)"
git checkout -q held
git merge -q --no-edit "$moved"
expect "and a merge of the base branch, once it moved on" \
  '{"description":"Approved: 1 finding","state":"success"}' \
  "$(base="$moved" gate "$(git rev-parse HEAD)" "$held" 2>/dev/null)"
echo z > .github/workflows/ci.yml
git add . && git commit -q -m "change the workflow"
expect "but not one that changes what a finding judged" \
  '{"description":"1 finding needs a signed approval","state":"failure"}' "$(gate "$(git rev-parse HEAD)" "$held" 2>/dev/null)"
expect "nor another pull request with the same findings" \
  '{"description":"1 finding needs a signed approval","state":"failure"}' \
  "$(gate "$ci" "$(signed_held "$(held_of "$ci")" 8)" 2>/dev/null)"
git checkout -q -B other-base "$base"
mkdir -p .github/workflows && echo v > .github/workflows/ci.yml
git add . && git commit -q -m "the base has the workflow already"
other_base="$(git rev-parse HEAD)"
git checkout -q -B carried "$other_base"
echo x > .github/workflows/ci.yml
git add . && git commit -q -m "the same workflow, onto another base"
expect "nor the same file carried onto a base where it changes something else" \
  '{"description":"1 finding needs a signed approval","state":"failure"}' \
  "$(base="$other_base" gate "$(git rev-parse HEAD)" "$held" 2>/dev/null)"

mv "$WORK/keys.asc" "$WORK/gone.asc"
gate "$ci" "$comments" > /dev/null 2>&1
expect "every key source down fails the gate" "1" "$?"

exit "$FAILED"
