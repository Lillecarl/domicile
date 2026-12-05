#!/usr/bin/env bash
# Says which commit of a branch a release may build, or refuses it.
#
#   release-gated.sh <branch>
#
# A release runs the branch's own scripts with the publishing keys, so only a
# commit the security gate passed may be released: one on main. A branch's
# rules can't stand in: they don't cover tips pushed before them, and the gate
# fails every pull request not into main.
# Prints the commit, read once, so a push to the branch after this can't swap
# what is built. Reads only the API: run before anything is checked out.
set -euo pipefail

[ "$#" -eq 1 ] || { echo "usage: $(basename "$0") <branch>" >&2; exit 2; }
: "${GITHUB_REPOSITORY:?}"
repo="repos/$GITHUB_REPOSITORY"

branch="$(jq -rn --arg b "$1" '$b | @uri')"
commit="$(gh api "$repo/git/ref/heads/$branch" --jq '.object.sha')"
main="$(gh api "$repo/git/ref/heads/main" --jq '.object.sha')"
for sha in "$commit" "$main"; do
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "no commit for a branch: $sha" >&2; exit 1; }
done

case "$(gh api "$repo/compare/$commit...$main" --jq '.status')" in
  identical | ahead) echo "$commit" ;;
  *)
    echo "$1 is not on main: not releasing it" >&2
    exit 1
    ;;
esac
