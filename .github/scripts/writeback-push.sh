#!/usr/bin/env bash
# Hands the commit at HEAD, made on top of <branch>'s tip, to <branch>.
#
#   .github/scripts/writeback-push.sh <branch>
#
# With DOMICILE_WRITEBACK_OUT set, as a pull request's run sets it, writes a
# bundle of that one commit there instead of pushing. writeback.yml, which runs
# main's code where DOMICILE_WRITEBACK_TOKEN is, pushes it
# (.github/scripts/writeback-apply.sh). So no pull request's own workflow ever
# holds the token.
#
# Otherwise pushes: with DOMICILE_WRITEBACK_TOKEN when set, since runs a
# GITHUB_TOKEN push starts wait for an approval.
set -euo pipefail

BRANCH="${1:-}"
[ -n "$BRANCH" ] || { echo "usage: $(basename "$0") <branch>" >&2; exit 2; }

if [ -n "${DOMICILE_WRITEBACK_OUT:-}" ]; then
  mkdir -p "$DOMICILE_WRITEBACK_OUT"
  git update-ref refs/writeback/commit HEAD
  git bundle create -q "$DOMICILE_WRITEBACK_OUT/commit.bundle" refs/writeback/commit ^HEAD^
  git update-ref -d refs/writeback/commit
  printf '%s\n' "$BRANCH" >"$DOMICILE_WRITEBACK_OUT/branch"
  git rev-parse HEAD^ >"$DOMICILE_WRITEBACK_OUT/base"
  echo "bundled $(git rev-parse --short HEAD) for $BRANCH; writeback.yml pushes it"
elif [ -n "${DOMICILE_WRITEBACK_TOKEN:-}" ]; then
  # The empty value clears the checkout's header before this one is added.
  auth="$(printf 'x-access-token:%s' "$DOMICILE_WRITEBACK_TOKEN" | base64 | tr -d '\n')"
  git -c http.https://github.com/.extraheader= \
    -c "http.https://github.com/.extraheader=AUTHORIZATION: basic $auth" \
    push -q origin "HEAD:refs/heads/$BRANCH"
  echo "pushed $(git rev-parse --short HEAD) to $BRANCH"
else
  git push -q origin "HEAD:refs/heads/$BRANCH"
  echo "pushed $(git rev-parse --short HEAD) to $BRANCH"
fi
