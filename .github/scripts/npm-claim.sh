#!/usr/bin/env bash
# Claim new `@domicile-desktop/*` npm packages so `publish-packages.yml` can
# publish them: publish a placeholder `0.0.0-0` under the `placeholder`
# dist-tag, then name the workflow its trusted publisher. npm attaches a
# trusted publisher only to a package it has.
#
# Run as an owner of the scope, logged in (`npm login`):
#   nix run .#npm-claim -- [--otp <code>] @domicile-desktop/<name>...
# One OTP (`--otp` or `NPM_CONFIG_OTP`) covers every package, so npm asks for
# none. If it expires partway, the run stops and names the packages it did not
# claim; rerun with those and a fresh code.
# Once CI has published an alpha, remove the placeholder with `.#npm-claim-cleanup`.
set -euo pipefail

USAGE="usage: npm-claim [--otp <code>] @domicile-desktop/<name>..."
if [ "${1:-}" = --otp ]; then
  export NPM_CONFIG_OTP="${2:?$USAGE}"
  shift 2
fi
[ "$#" -gt 0 ] || { echo "$USAGE" >&2; exit 1; }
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
# On a failure (an expired OTP, say), name what is left to rerun.
trap 'rm -rf "$DIR"; [ "${#LEFT[@]}" -eq 0 ] || echo "stopped; not claimed: ${LEFT[*]} (rerun them, with a fresh --otp if it expired)" >&2' EXIT
for pkg in "$@"; do
  jq -n --arg name "$pkg" --arg version "$PLACEHOLDER" \
    '{name: $name, version: $version, publishConfig: {access: "public"}}' >"$DIR/package.json"
  (cd "$DIR" && npm publish --access public --tag placeholder)
  npm trust github "$pkg" --repo cprussin/domicile --file publish-packages.yml --allow-publish --yes
  LEFT=("${LEFT[@]:1}")
  echo "claimed $pkg"
done
echo "publish-packages.yml publishes them on the next merge to main"
