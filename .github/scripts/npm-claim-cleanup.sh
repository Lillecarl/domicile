#!/usr/bin/env bash
# Remove the placeholders `.github/scripts/npm-claim.sh` published, once
# `publish-packages.yml` has published an alpha: point `latest` at the alpha on
# `next`, as on the other packages, then drop the `placeholder` dist-tag and
# unpublish `0.0.0-0` and the `0.0.0-stage` npm adds when it creates a package.
# Skips what is already gone, so it can run again.
#
# Run as an owner of the scope, logged in (`npm login`):
#   nix run .#npm-claim-cleanup -- [--otp <code>] @domicile-desktop/<name>...
# One OTP (`--otp` or `NPM_CONFIG_OTP`) covers every package, so npm asks for
# none. If it expires partway, the run stops and names the packages it did not
# clean up; rerun with those and a fresh code.
set -euo pipefail

USAGE="usage: npm-claim-cleanup [--otp <code>] @domicile-desktop/<name>..."
if [ "${1:-}" = --otp ]; then
  export NPM_CONFIG_OTP="${2:?$USAGE}"
  shift 2
fi
[ "$#" -gt 0 ] || { echo "$USAGE" >&2; exit 1; }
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
# On a failure (an expired OTP, say), name what is left to rerun.
trap '[ "${#LEFT[@]}" -eq 0 ] || echo "stopped; not cleaned up: ${LEFT[*]} (rerun them, with a fresh --otp if it expired)" >&2' EXIT
for pkg in "$@"; do
  npm dist-tag add "$pkg@${NEXT[$pkg]}" latest
  if [ -n "$(npm view "$pkg" dist-tags.placeholder)" ]; then
    npm dist-tag rm "$pkg" placeholder
  fi
  # `npm view --json` gives one version as a string, several as an array.
  versions="$(npm view "$pkg" versions --json | jq -r 'if type == "array" then .[] else . end')"
  for version in "$PLACEHOLDER" 0.0.0-stage; do
    if grep -qxF "$version" <<<"$versions"; then
      npm unpublish "$pkg@$version"
    fi
  done
  LEFT=("${LEFT[@]:1}")
  echo "$pkg: latest is ${NEXT[$pkg]}, placeholders removed"
done
