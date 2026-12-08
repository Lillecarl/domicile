#!/usr/bin/env bash
# Tests the write-back hand-off: a pull request's run bundles its commit
# (`writeback-push.sh` with DOMICILE_WRITEBACK_OUT) and writeback.yml, running
# main's code with the token, pushes it (`writeback-apply.sh`). The bundle is
# the pull request's data, so apply takes only one commit on top of the
# commit the run ran, while that is still the branch's tip, to the branch the
# run was on.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
PUSH="$ROOT/.github/scripts/writeback-push.sh"
APPLY="$ROOT/.github/scripts/writeback-apply.sh"

command -v git >/dev/null 2>&1 || { echo "  SKIP: no git"; exit 77; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
export DOMICILE_WRITEBACK_TOKEN=s3cret

FAILED=0
expect() {
  if [ "$3" = "$2" ]; then
    printf '  ok    %s\n' "$1"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}

git init -q --bare -b main "$WORK/remote"
# The local bare remote negotiates oddly; the output stays clean without it.
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=push.negotiate GIT_CONFIG_VALUE_0=false
git init -q -b main "$WORK/run"
git -C "$WORK/run" remote add origin "$WORK/remote"
git -C "$WORK/run" commit -q --allow-empty -m base
git -C "$WORK/run" push -q origin main main:feature
git clone -q "$WORK/remote" "$WORK/main"
tip() { git -C "$WORK/remote" rev-parse "$1"; }

# The pull request's run: one commit on the branch tip, bundled, not pushed.
bundle() {
  rm -rf "$WORK/out"
  git -C "$WORK/run" fetch -q origin feature
  git -C "$WORK/run" checkout -q -B feature origin/feature
  echo "$1" >"$WORK/run/file"
  git -C "$WORK/run" add file
  git -C "$WORK/run" commit -q -m "write back $1"
  (cd "$WORK/run" && DOMICILE_WRITEBACK_OUT="$WORK/out" "$PUSH" feature >/dev/null)
}
# The run ran the branch's tip unless a test says otherwise.
apply() { (cd "$WORK/main" && "$APPLY" "$WORK/out" "$1" "${2:-$(cat "$WORK/out/base")}" 2>&1); }

before="$(tip feature)"
bundle one
expect "the run pushes nothing itself" "$before" "$(tip feature)"
out="$(GITHUB_OUTPUT="$WORK/output" apply feature)"
expect "writeback.yml pushes the commit onto the branch" \
  "$(git -C "$WORK/run" rev-parse HEAD)" "$(tip feature)"
expect "it names the pushed commit for the gate's stamp" \
  "commit=$(tip feature)" "$(cat "$WORK/output")"

# A run of an earlier commit, still going when the branch moved to one a
# person approved, builds its write-back on the approved tip.
bundle stale
ran_earlier="$(git -C "$WORK/run" rev-parse HEAD~2)"
held="$(tip feature)"
apply feature "$ran_earlier" >/dev/null; status=$?
expect "a write-back on a commit the run did not run is refused" "1 $held" "$status $(tip feature)"

bundle two
git -C "$WORK/run" push -q origin feature^:refs/heads/elsewhere
elsewhere="$(tip elsewhere)"
apply elsewhere >/dev/null; status=$?
expect "a bundle naming another branch is refused" "1 $elsewhere" "$status $(tip elsewhere)"
apply main >/dev/null; status=$?
expect "a branch the repository releases from is refused" "1" "$status"

moved="$(git -C "$WORK/run" rev-parse HEAD^)"
git -C "$WORK/main" fetch -q origin feature
git -C "$WORK/main" checkout -q -B feature origin/feature
git -C "$WORK/main" commit -q --allow-empty -m "pushed meanwhile"
git -C "$WORK/main" push -q origin HEAD:refs/heads/feature
mid="$(tip feature)"
apply feature >/dev/null; status=$?
expect "a branch that moved since is left alone" "0 $mid" "$status $(tip feature)"
git -C "$WORK/main" push -q -f origin "$moved:refs/heads/feature"

# Two commits in the bundle: what a write-back never is.
git -C "$WORK/run" fetch -q origin feature
git -C "$WORK/run" checkout -q -B feature origin/feature
git -C "$WORK/run" commit -q --allow-empty -m a
git -C "$WORK/run" commit -q --allow-empty -m b
git -C "$WORK/run" update-ref refs/writeback/commit HEAD
git -C "$WORK/run" bundle create -q "$WORK/out/commit.bundle" refs/writeback/commit ^HEAD~2
git -C "$WORK/run" rev-parse HEAD~2 >"$WORK/out/base"
apply feature >/dev/null; status=$?
expect "more than one commit is refused" "1 $moved" "$status $(tip feature)"

exit "$FAILED"
