#!/usr/bin/env bash
# Finishes a Renovate pull request so its checks can pass and Renovate can
# automerge it.
#
#   .github/scripts/renovate-fixup.sh <branch>
#
# Run from a checkout of <branch>. Renovate edits the manifests; this:
#
#   - writes bun.lock with the bun on PATH, which renovate-fixup.yml installs
#     from `packageManager`. Renovate's own bun writes a different lockfile.
#   - regenerates the SDK's generated files, the engine layer among them,
#     which bundle dependencies such as zod.
#   - adds an empty changeset when the branch has none.
#
# It commits as domicile CI, which renovate.json lists in `gitIgnoredAuthors`,
# so Renovate still rebases and automerges the branch. It pushes with
# DOMICILE_WRITEBACK_TOKEN when set, because a GITHUB_TOKEN push starts no
# checks. A branch that needs nothing is left alone.
set -euo pipefail

[ "$#" -eq 1 ] || {
  echo "usage: renovate-fixup.sh <branch>" >&2
  exit 2
}
BRANCH="$1"

bun install --lockfile-only
bun install --frozen-lockfile
(cd platform/sdk/core && bun run generate)

# `renovate/all` gets `.changeset/renovate-all.md`, or one named for its tip
# when main already holds that name (rewriting it would add nothing).
if git diff --quiet origin/main...HEAD -- .changeset/ &&
  [ -z "$(git status --porcelain -- .changeset/)" ]; then
  changeset=".changeset/renovate-${BRANCH##*/}.md"
  if [ -e "$changeset" ]; then
    changeset=".changeset/renovate-${BRANCH##*/}-$(git rev-parse --short HEAD).md"
  fi
  printf -- '---\n---\n' >"$changeset"
fi

if [ -z "$(git status --porcelain)" ]; then
  echo "$BRANCH needs no fixing up"
  exit 0
fi

export GIT_AUTHOR_NAME="domicile CI"
export GIT_AUTHOR_EMAIL="ci@domicile.invalid"
export GIT_COMMITTER_NAME="domicile CI"
export GIT_COMMITTER_EMAIL="ci@domicile.invalid"
git add -A
git commit -q -m "Fix up the dependency updates" -m "Release-notes: none"

"$(dirname "$0")/writeback-push.sh" "$BRANCH"
echo "fixed up $BRANCH"
