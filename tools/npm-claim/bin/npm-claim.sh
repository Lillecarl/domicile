#!/usr/bin/env bash
# Claim new `@domicile-desktop/*` npm packages so `publish-packages.yml` can
# publish them: publish a placeholder `0.0.0-0` under the `placeholder`
# dist-tag, then name the workflow, in the `publish` environment, its trusted
# publisher. npm attaches a trusted publisher only to a package it has.
#
# Run as an owner of the scope; it runs `npm login` if you are not logged in:
#   nix run .#npm-claim -- @domicile-desktop/<name>...
# It asks for an npm one-time code, and for a fresh one whenever npm turns
# the last down.
# Once CI has published an alpha, remove the placeholder with `.#npm-claim-cleanup`.
set -euo pipefail

[ "$#" -gt 0 ] || { echo "usage: npm-claim @domicile-desktop/<name>..." >&2; exit 1; }
# shellcheck source=/dev/null # tools/auth/lib/auth.sh, in the tree or the store
source "${DOMICILE_AUTH_LIB:-$(dirname "$0")/../../auth/lib/auth.sh}"
npm_login
# npm reserves `0.0.0-stage` for staged publishes.
PLACEHOLDER=0.0.0-0

# Check every name before claiming any, so a bad one stops the run untouched.
for pkg in "$@"; do
  [[ "$pkg" == @domicile-desktop/* ]] || { echo "$pkg is not in @domicile-desktop" >&2; exit 1; }
  if npm view "$pkg" version >/dev/null 2>&1; then
    echo "$pkg is on npm already" >&2
    exit 1
  fi
done

DIR="$(mktemp -d)"
LEFT=("$@")
# On a failure, name what is left to rerun.
trap 'rm -rf "$DIR"; [ "${#LEFT[@]}" -eq 0 ] || echo "stopped; not claimed: ${LEFT[*]}" >&2' EXIT
for pkg in "$@"; do
  jq -n --arg name "$pkg" --arg version "$PLACEHOLDER" \
    '{name: $name, version: $version, publishConfig: {access: "public"}}' >"$DIR/package.json"
  npm_write publish "$DIR" --access public --tag placeholder
  npm_write trust github "$pkg" --repo cprussin/domicile --file publish-packages.yml --env publish --allow-publish --yes
  LEFT=("${LEFT[@]:1}")
  echo "claimed $pkg"
done
echo "publish-packages.yml publishes them on the next merge to main"
