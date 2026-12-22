#!/usr/bin/env bash
# engine-proof.sh: a proved tree is not proved again.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
PROOF="$ROOT/.github/scripts/engine-proof.sh"
[ -x "$PROOF" ] || { echo "no $PROOF" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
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

git init -q --bare "$WORK/origin.git"
git init -q "$WORK/repo"
cd "$WORK/repo"
git remote add origin "$WORK/origin.git"
mkdir -p platform/core/engine platform/core/compositor
echo pin >platform/core/engine/CHROMIUM_PIN
echo old >platform/core/engine/engine-release.nix
echo fn >platform/core/compositor/lib.rs
echo doc >README.md
git add -A && git commit -qm one && git push -q origin HEAD:main 2>/dev/null

key() { "$PROOF" key; }
commit() { git add -A && git commit -qm "$1"; }
base="$(key)"

echo new >platform/core/engine/engine-release.nix; commit repin
expect "writing engine-release.nix back is the same tree" "$base" "$(key)"

echo more >>README.md; commit docs
expect "markdown is the same tree" "$base" "$(key)"

echo fn2 >platform/core/compositor/lib.rs; commit compositor
changed="$(key)"
[ "$changed" != "$base" ] && r=differs || r=same
expect "the compositor is part of what is proved" differs "$r"

"$PROOF" has "$changed"
expect "an unproved tree is not proved" 1 "$?"

"$PROOF" record "$changed" >/dev/null 2>&1
expect "recording succeeds" 0 "$?"
# The same tree from another commit, as when main's squash or a dispatch
# proves a tree a pull request already proved.
git commit -q --allow-empty -m "same tree"
"$PROOF" record "$changed" >/dev/null 2>&1
expect "recording a tree already proved succeeds" 0 "$?"

"$PROOF" has "$changed"
expect "a recorded tree is proved" 0 "$?"

# GitHub refuses the job's token any ref whose commit edits a workflow, so a
# pull request that changes engine.yml cannot tag its proof. The tree is
# proved again once it is on main.
cat >"$WORK/origin.git/hooks/pre-receive" <<'EOF'
#!/bin/sh
echo 'refusing to allow a GitHub App to create or update workflow `.github/workflows/engine.yml` without `workflows` permission' >&2
exit 1
EOF
chmod +x "$WORK/origin.git/hooks/pre-receive"
echo y >>platform/core/compositor/lib.rs; commit workflow-edit
out="$("$PROOF" record "$(key)" 2>&1)"
expect "a tree GitHub will not let the job tag is not a failure" 0 "$?"
case "$out" in *::warning::*) r=warned ;; *) r=silent ;; esac
expect "but it says why it is not proved" warned "$r"
sed -i 's/`workflows` permission/a reason/' "$WORK/origin.git/hooks/pre-receive"
"$PROOF" record "$(key)" >/dev/null 2>&1
rc=$?
[ "$rc" -ne 0 ] && r=fails || r=passes
expect "any other refusal still fails" fails "$r"
rm "$WORK/origin.git/hooks/pre-receive"
git reset -q --hard HEAD~1

"$PROOF" has "$base"
expect "and no other" 1 "$?"

gate() { # event, pinned check exit status
  : >"$WORK/out"
  GITHUB_OUTPUT="$WORK/out" GITHUB_EVENT_NAME="$1" \
    DOMICILE_PINNED_ENGINE_CHECK="$(command -v "$2")" "$PROOF" gate >/dev/null
  grep '^proved=' "$WORK/out" | cut -d= -f2
}
expect "a proved tree whose engine-release.nix names it is skipped" true "$(gate push true)"
expect "one whose engine-release.nix does not is not" false "$(gate push false)"
expect "a dispatch always runs" false "$(gate workflow_dispatch true)"
: >"$WORK/out"
GITHUB_OUTPUT="$WORK/out" GITHUB_EVENT_NAME=push DOMICILE_PINNED_ENGINE_CHECK="$(command -v true)" \
  "$PROOF" gate >/dev/null
expect "the gate hands on the key" "key=$changed" "$(grep '^key=' "$WORK/out")"
echo x >>platform/core/compositor/lib.rs; commit unproved
expect "an unproved tree is not skipped" false "$(gate push true)"

# A changeset version bump changes only `version` in the engine's
# package.json, which no build or check reads: the series is the same.
cat >platform/core/engine/package.json <<'EOF2'
{
  "scripts": { "test:engine": "./scripts/run-checks.sh" },
  "version": "0.1.0"
}
EOF2
commit manifest
"$PROOF" record "$(key)" >/dev/null 2>&1
sed -i 's/"0.1.0"/"0.1.1"/' platform/core/engine/package.json
echo y >>platform/core/compositor/lib.rs; commit version-bump
expect "an engine version bump is skipped" true "$(gate push true)"
expect "unless engine-release.nix does not name the series" false "$(gate push false)"
expect "a dispatch still runs" false "$(gate workflow_dispatch true)"
sed -i 's/run-checks/run-other-checks/' platform/core/engine/package.json; commit scripts
expect "any other change to the manifest runs" false "$(gate push true)"
sed -i 's/run-other-checks/run-checks/' platform/core/engine/package.json
sed -i 's/"0.1.1"/"0.1.2"/' platform/core/engine/package.json
echo pin2 >platform/core/engine/CHROMIUM_PIN; commit bump-and-pin
expect "a version bump alongside an engine change runs" false "$(gate push true)"
sed -i 's/"0.1.2"/"0.1.3"/' platform/core/engine/package.json; commit bump-after-unproved
expect "a version bump after an unproved engine commit runs, so that commit does" false "$(gate push true)"
expect "but a pull request's run of it is skipped: it replaces none of main's" true "$(gate pull_request true)"
expect "a pull request's bump still needs engine-release.nix to name the series" false "$(gate pull_request false)"
python3 - platform/core/engine/package.json <<'EOF2'
import sys
p = sys.argv[1]
s = open(p).read().rstrip().rstrip("}")
open(p, "w").write(s + '\t,"scripts": { "test:engine": "true" }\n}\n')
EOF2
sed -i 's/"0.1.3"/"0.1.4"/' platform/core/engine/package.json; commit tab-hidden-scripts
expect "a scripts change hidden by a tab and a duplicate key runs" false "$(gate pull_request true)"

git remote set-url origin "$WORK/nowhere.git"
"$PROOF" has "$changed" 2>/dev/null
rc=$?
[ "$rc" -ne 0 ] && [ "$rc" -ne 1 ] && r=error || r="$rc"
expect "an unreachable remote is an error, not an answer" error "$r"

# The tests above stand a fake in for the pinned-engine check; the real one
# must be where the gate looks, or no tree is ever proved.
default="$(sed -n 's/.*DOMICILE_PINNED_ENGINE_CHECK:-\([^}]*\)}.*/\1/p' "$PROOF")"
[ -n "$default" ] && [ -f "$ROOT/$default" ] && r=found || r="missing: $default"
expect "the gate's pinned-engine check is where it looks" found "$r"

[ "$FAILED" -eq 0 ] || { echo "$FAILED failed"; exit 1; }
echo "all ok"
