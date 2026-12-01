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

mv "$WORK/keys.asc" "$WORK/gone.asc"
gate "$ci" "$comments" > /dev/null 2>&1
expect "every key source down fails the gate" "1" "$?"

exit "$FAILED"
