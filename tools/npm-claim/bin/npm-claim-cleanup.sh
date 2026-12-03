#!/usr/bin/env bash
# Remove the placeholders `npm-claim.sh` published, once
# `publish-packages.yml` has published an alpha: point `latest` at the alpha on
# `next` unless a release already holds it, then drop the `placeholder`
# dist-tag and unpublish `0.0.0-0` and the `0.0.0-stage` npm adds when it
# creates a package.
# Skips what is already gone, so it can run again.
#
# Run as an owner of the scope; it runs `npm login` if you are not logged in:
#   nix run .#npm-claim-cleanup -- @domicile-desktop/<name>...
# It asks for an npm one-time code, and for a fresh one whenever npm turns
# the last down.
set -euo pipefail

[ "$#" -gt 0 ] || { echo "usage: npm-claim-cleanup @domicile-desktop/<name>..." >&2; exit 1; }
# shellcheck source=/dev/null # tools/auth/lib/auth.sh, in the tree or the store
source "${DOMICILE_AUTH_LIB:-$(dirname "$0")/../../auth/lib/auth.sh}"
npm_login
PLACEHOLDER=0.0.0-0

# Check every package before cleaning any. Unpublishing a package's only
# version deletes the package and its trusted publisher.
declare -A NEXT
for pkg in "$@"; do
  [[ "$pkg" == @domicile-desktop/* ]] || { echo "$pkg is not in @domicile-desktop" >&2; exit 1; }
  NEXT[$pkg]="$(npm view "$pkg" dist-tags.next)"
  if [ -z "${NEXT[$pkg]}" ] || [ "${NEXT[$pkg]}" = "$PLACEHOLDER" ]; then
    echo "$pkg has no alpha on next yet; wait for publish-packages.yml" >&2
    exit 1
  fi
done

LEFT=("$@")
# On a failure, name what is left to rerun.
trap '[ "${#LEFT[@]}" -eq 0 ] || echo "stopped; not cleaned up: ${LEFT[*]}" >&2' EXIT
for pkg in "$@"; do
  latest="$(npm view "$pkg" dist-tags.latest)"
  if [ -z "$latest" ] || [ "$latest" = "$PLACEHOLDER" ] || [ "$latest" = 0.0.0-stage ]; then
    npm_write dist-tag add "$pkg@${NEXT[$pkg]}" latest
  fi
  if [ -n "$(npm view "$pkg" dist-tags.placeholder)" ]; then
    npm_write dist-tag rm "$pkg" placeholder
  fi
  # `npm view --json` gives one version as a string, several as an array.
  versions="$(npm view "$pkg" versions --json | jq -r 'if type == "array" then .[] else . end')"
  for version in "$PLACEHOLDER" 0.0.0-stage; do
    if grep -qxF "$version" <<<"$versions"; then
      npm_write unpublish "$pkg@$version"
    fi
  done
  LEFT=("${LEFT[@]:1}")
  echo "$pkg: latest is $(npm view "$pkg" dist-tags.latest), placeholders removed"
done
