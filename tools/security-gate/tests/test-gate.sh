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
# No config of the runner's, which may sign commits with a key $GNUPGHOME lacks.
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
# The dev shell sets it, and bun then colors the `error:` looked for below.
unset FORCE_COLOR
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
    --target "${target:-main}" --default-branch main \
    --comments "$WORK/comments.json" --writeback-stamps "$WORK/stamps.json" \
    --keys-url "file://$WORK/keys.asc" --keys-url "file://$WORK/missing.asc" \
    --approvers "$WORK/approvers.txt" --summary "$WORK/summary.md"
}

expect "a clean change passes" \
  '{"description":"Nothing needs approval","state":"success"}' "$(gate "$clean" '[[]]')"
expect "a clean change into another branch fails" \
  '{"description":"Not into main: only pull requests into main can pass","state":"failure"}' \
  "$(target=evil gate "$clean" '[[]]')"
expect "a change to CI needs approval" \
  '{"description":"1 finding needs a signed approval","state":"failure"}' "$(gate "$ci" '[[]]')"
expect "findings names the head and the finding" "$ci sensitive-path .github/workflows/ci.yml 0" \
  "$(bun "$ROOT/src/findings.ts" --checkout "$ROOT/../.." --base "$base" --head "$ci" \
    | jq -r '"\(.head) \(.held[0].rule) \(.held[0].path) \(.refused | length)"')"

# From a subfolder git takes the paths the gate names as relative to it.
mkdir -p below
at_root="run the security gate from the repository's root, not from below/"
expect "it judges nothing from below the repository's root" "1" \
  "$(cd below && gate "$ci" '[[]]' 2>&1 | grep -c "error: $at_root")"
expect "nor does findings" "1" \
  "$(cd below && bun "$ROOT/src/findings.ts" --checkout "$ROOT/../.." --base "$base" --head "$ci" 2>&1 \
    | grep -c "error: $at_root")"
rmdir below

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

# Branches off base, each with one kind of change, and a signature of each head.
branch() { # name
  git checkout -q -B "$1" "$base"
}
commit() { # message
  git add . && git commit -q -m "$1"
  git rev-parse HEAD
}
signed() { # head
  printf 'domicile-gate approve\nrepository o/r\npull-request 7\nhead %s\n' "$1" \
    | gpg --batch --armor --detach-sign > "$WORK/sig-$1.asc"
  jq -n --rawfile sig "$WORK/sig-$1.asc" '[[{body: $sig}]]'
}
policy() { # policy-json
  jq -n --argjson policy "$1" '{name: "pkg", policy: $policy}' > pkg/package.json
}

branch hidden
mkdir -p pkg && policy '{}'
printf 'export const a = "\xe2\x80\xae";\n' > pkg/a.ts
hidden="$(commit hidden)"
expect "hidden text fails, even signed" \
  '{"description":"1 problem to fix: no signature passes it","state":"failure"}' \
  "$(gate "$hidden" "$(signed "$hidden")" 2>/dev/null)"

branch fetch
mkdir -p pkg && policy '{}'
echo 'await fetch(url);' > pkg/a.ts
unallowed="$(commit "fetch, not in the policy")"
expect "code its package's policy does not allow fails, even signed" \
  '{"description":"1 problem to fix: no signature passes it","state":"failure"}' \
  "$(gate "$unallowed" "$(signed "$unallowed")" 2>/dev/null)"
policy '{"network": {"files": {"a.ts": 1}, "why": "It fetches."}}'
allowed="$(commit "fetch, in the policy")"
expect "the same code with its policy entry needs only the policy signed" \
  '{"description":"1 finding needs a signed approval","state":"failure"}' \
  "$(gate "$allowed" '[[]]')"
expect "and passes once it is" \
  '{"description":"Approved: 1 finding","state":"success"}' \
  "$(gate "$allowed" "$(signed "$allowed")" 2>/dev/null)"

branch binary
mkdir -p pkg && policy '{}'
printf '\0\1\2\3' > pkg/blob.bin
unpinned="$(commit "a binary, not pinned")"
expect "an unpinned binary fails" \
  '{"description":"1 problem to fix: no signature passes it","state":"failure"}' \
  "$(gate "$unpinned" '[[]]')"
policy "$(jq -n --arg sha "$(sha256sum pkg/blob.bin | cut -d' ' -f1)" \
  '{files: {"blob.bin": {sha256: $sha, why: "A fixture."}}}')"
pinned="$(commit "the binary, pinned")"
expect "a binary pinned by its hash needs only the pin signed" \
  '{"description":"1 finding needs a signed approval","state":"failure"}' \
  "$(gate "$pinned" '[[]]')"
printf '\0\1\2\4' > pkg/blob.bin
changed="$(commit "the binary, changed")"
expect "a pinned binary that changed fails" \
  '{"description":"1 problem to fix: no signature passes it","state":"failure"}' \
  "$(gate "$changed" "$(signed "$changed")" 2>/dev/null)"

# A branch made before main dropped a policy entry is held to main's policy as
# it is now, not to the older copy it carries.
branch stale
mkdir -p pkg && policy '{"network": {"files": {"a.ts": 1}, "why": "It fetches."}}'
echo 'export const a = 1;' > pkg/a.ts
listed="$(commit "an entry, before any use")"
git checkout -q -B dropped "$listed"
policy '{}'
dropped="$(commit "main drops the entry")"
git checkout -q -B stale "$listed"
echo 'await fetch(url);' > pkg/a.ts
stale="$(commit "fetch, on the branch that still has the entry")"
expect "a stale branch's use of an entry main dropped fails, even signed" \
  '{"description":"1 problem to fix: no signature passes it","state":"failure"}' \
  "$(base="$dropped" gate "$stale" "$(signed "$stale")" 2>/dev/null)"
expect "and approve shows the same" "new-network 0" \
  "$(bun "$ROOT/src/findings.ts" --checkout "$ROOT/../.." --base "$dropped" --head "$stale" \
    | jq -r '"\(.refused[0].rule) \(.held | length)"')"
expect "while main still has it, it passes" \
  '{"description":"Nothing needs approval","state":"success"}' \
  "$(base="$listed" gate "$stale" '[[]]')"
git checkout -q -B conflicted "$listed"
echo 'export const a = 2;' > pkg/a.ts
conflicted="$(commit "the same line, changed on main")"
expect "a branch that doesn't merge cleanly into main fails" \
  '{"description":"Does not merge cleanly into main: merge main into it","state":"failure"}' \
  "$(base="$conflicted" gate "$stale" '[[]]')"

# What a file says as a package.json is new when it becomes one, or a shell's.
branch renamed
mkdir -p pkg
echo '{"name":"x","scripts":{"build":"true"},"domicile":{"origins":["https://a.example"]}}' > pkg/notes.json
notes="$(commit "notes no tool reads")"
git mv pkg/notes.json pkg/package.json
manifest="$(commit "now a manifest")"
held_from() { # base head
  bun "$ROOT/src/findings.ts" --checkout "$ROOT/../.." --base "$1" --head "$2" \
    | jq -r '[.held[].subject] | join(" ")'
}
expect "a file renamed to package.json is held for its scripts and origins" \
  '[["scripts",null,{"build":"true"}]] {"origins":["\"https://a.example\""]}' \
  "$(held_from "$notes" "$manifest")"
mkdir -p other && git mv pkg/package.json other/package.json
elsewhere="$(commit "another shell's manifest")"
# Its scripts count twice: removed at the old path and added at the new one.
expect "one moved to another directory is held for its scripts and origins" \
  '[["scripts",{"build":"true"},null]] [["scripts",null,{"build":"true"}]] {"origins":["\"https://a.example\""]}' \
  "$(held_from "$manifest" "$elsewhere")"

mv "$WORK/keys.asc" "$WORK/gone.asc"
gate "$ci" "$comments" > /dev/null 2>&1
expect "every key source down fails the gate" "1" "$?"

exit "$FAILED"
