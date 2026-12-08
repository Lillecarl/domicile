#!/usr/bin/env bash
# Pushes a write-back a pull request's run bundled
# (.github/scripts/writeback-push.sh) onto that pull request's branch.
#
#   .github/scripts/writeback-apply.sh <dir> <branch> <run-commit>
#
# <branch> and <run-commit> are the triggering run's head branch and commit,
# from GitHub, not from the bundle. The bundle is the pull request's own data,
# so it is held to what a write-back is:
#
#   - its branch file names <branch>, and <branch> is not one the repository
#     releases from;
#   - it holds one commit, whose parent is <run-commit>: the commit whose code
#     the run ran, and so made it;
#   - <run-commit> is still <branch>'s tip on origin. A branch that moved
#     since is left alone: its new run writes back again.
#
# The security gate carries an approval of <run-commit> over to the pushed
# commit when the commit changes nothing that needs one
# (tools/security-gate/README.md), so the parent check is what lets it: a run of
# code nobody approved can't name an approved commit as its parent.
#
# Pushes with DOMICILE_WRITEBACK_TOKEN, so the commit's checks run, and writes
# `commit=<sha>` to GITHUB_OUTPUT when it pushed.
set -euo pipefail

[ "$#" -eq 3 ] || { echo "usage: $(basename "$0") <dir> <branch> <run-commit>" >&2; exit 2; }
DIR="$1"
BRANCH="$2"
RAN="$3"

case "$BRANCH" in
  main | stable | site | release | release-* | changeset-release/*)
    echo "::error::$BRANCH is not a pull request branch a write-back may change" >&2
    exit 1
    ;;
esac
named="$(cat "$DIR/branch")"
[ "$named" = "$BRANCH" ] || {
  echo "::error::the write-back names $named, but the run was on $BRANCH" >&2
  exit 1
}
base="$(cat "$DIR/base")"
[[ "$base" =~ ^[0-9a-f]{40}$ ]] || { echo "::error::the write-back's base is not a commit" >&2; exit 1; }
[ "$base" = "$RAN" ] || {
  echo "::error::the write-back is on ${base:0:12}, but the run ran ${RAN:0:12}" >&2
  exit 1
}

git fetch -q --no-tags origin "+refs/heads/$BRANCH:refs/writeback/tip"
tip="$(git rev-parse refs/writeback/tip)"
if [ "$tip" != "$base" ]; then
  echo "::notice::$BRANCH moved from ${base:0:12} to ${tip:0:12} since the run; its new run writes back"
  exit 0
fi

git bundle verify -q "$DIR/commit.bundle" >/dev/null
git fetch -q --no-tags "$DIR/commit.bundle" "+refs/writeback/commit:refs/writeback/commit"
commit="$(git rev-parse refs/writeback/commit)"
[ "$(git rev-list --count "$base..$commit")" = 1 ] && [ "$(git rev-parse "$commit^")" = "$base" ] || {
  echo "::error::the write-back is not one commit on top of $BRANCH" >&2
  exit 1
}

: "${DOMICILE_WRITEBACK_TOKEN:?the write-back token is only in the publish environment}"
auth="$(printf 'x-access-token:%s' "$DOMICILE_WRITEBACK_TOKEN" | base64 | tr -d '\n')"
git -c http.https://github.com/.extraheader= \
  -c "http.https://github.com/.extraheader=AUTHORIZATION: basic $auth" \
  push -q --force-with-lease="refs/heads/$BRANCH:$base" origin "$commit:refs/heads/$BRANCH"
echo "pushed ${commit:0:12} to $BRANCH"
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "commit=$commit" >>"$GITHUB_OUTPUT"
fi
