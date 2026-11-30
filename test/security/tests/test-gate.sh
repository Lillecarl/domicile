#!/usr/bin/env bash
# Runs the security gate end to end on a scratch repository: a clean change
# passes, a change to CI fails, and a signature of its head lets it pass.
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

gate() { # head comments-json
  printf '%s' "$2" > "$WORK/comments.json"
  bun "$ROOT/src/main.ts" --repository o/r --pull-request 7 --base "$base" --head "$1" \
    --comments "$WORK/comments.json" \
    --keys-url "file://$WORK/keys.asc" --keys-url "file://$WORK/missing.asc" \
    --approvers "$WORK/approvers.txt" --summary "$WORK/summary.md" --report "$WORK/report.json"
}

expect "a clean change passes" \
  '{"description":"Nothing needs approval","state":"success"}' "$(gate "$clean" '[[]]')"
expect "a change to CI needs approval" \
  '{"description":"1 finding needs a signed approval","state":"failure"}' "$(gate "$ci" '[[]]')"
expect "the report names the head, the finding and what to check" "$ci sensitive-path .github/workflows/ci.yml yes" \
  "$(jq -r '"\(.head) \(.findings[0].rule) \(.findings[0].path) \(.findings[0].verify | test("Read every changed line") | if . then "yes" else "no" end)"' "$WORK/report.json")"

printf 'domicile-gate approve\nrepository o/r\npull-request 7\nhead %s\n' "$ci" \
  | gpg --batch --armor --detach-sign > "$WORK/sig.asc"
comments="$(jq -n --rawfile sig "$WORK/sig.asc" '[[{body: "lgtm"}], [{body: $sig}]]')"
expect "a signature of its head approves it, with one key source down" \
  '{"description":"Approved: 1 finding","state":"success"}' "$(gate "$ci" "$comments" 2>/dev/null)"

mv "$WORK/keys.asc" "$WORK/gone.asc"
gate "$ci" "$comments" > /dev/null 2>&1
expect "every key source down fails the gate" "1" "$?"

exit "$FAILED"
