#!/usr/bin/env bash
# Make each package's npm trusted publisher `publish-packages.yml` in the
# `publish` environment, which only main may use, so no branch's copy of the
# workflow can publish. Revokes any other trusted publisher first: npm takes
# one per package. Skips a package that already has just that one, so it can
# run again.
#
# Run as an owner of the scope; it runs `npm login` if you are not logged in:
#   nix run .#npm-trust-env                 every published package
#   nix run .#npm-trust-env -- @domicile-desktop/<name>...
# It asks for an npm one-time code, uses it until npm turns it down, then asks
# for a fresh one (tools/auth).
set -euo pipefail

# shellcheck source=/dev/null # tools/auth/lib/auth.sh, in the tree or the store
source "${DOMICILE_AUTH_LIB:-$(dirname "$0")/../../auth/lib/auth.sh}"

REPO=cprussin/domicile
FILE=publish-packages.yml
ENV=publish

if [ "$#" -eq 0 ]; then
  if [ -n "${NPM_TRUST_PACKAGES:-}" ]; then
    read -r -a packages <<<"$NPM_TRUST_PACKAGES"
  else
    # From the tree: the names of the directories publish-packages.sh publishes.
    root="$(cd "$(dirname "$0")/../../.." && pwd)"
    mapfile -t packages < <(grep -v '^#' "$root/.github/scripts/published-packages" | grep . |
      while IFS= read -r dir; do jq -r .name "$root/$dir/package.json"; done)
  fi
  set -- "${packages[@]}"
fi
[ "$#" -gt 0 ] || { echo "no packages" >&2; exit 1; }
for pkg in "$@"; do
  [[ "$pkg" == @domicile-desktop/* ]] || { echo "$pkg is not in @domicile-desktop" >&2; exit 1; }
done
npm_login

# trusted <pkg>: the package's trusted publishers, as a JSON array, in
# CONFIGS, asking the registry rather than npm's cache. Not in a subshell,
# which would lose the one-time code.
OUT="$(mktemp)"
trusted() {
  npm_write trust list "$1" --json --prefer-online >"$OUT"
  CONFIGS="$(jq -s . "$OUT")"
}
# right <configs>: true when there is just the one wanted.
right() {
  jq -e --arg repo "$REPO" --arg file "$FILE" --arg env "$ENV" \
    'length == 1 and (.[0] | .type == "github" and .repository == $repo and .file == $file and .environment == $env)' \
    <<<"$1" >/dev/null
}

LEFT=("$@")
# On a failure, name what is left to rerun.
trap 'rm -f "$OUT"; [ "${#LEFT[@]}" -eq 0 ] || echo "stopped; not done: ${LEFT[*]}" >&2' EXIT
for pkg in "$@"; do
  trusted "$pkg"
  if right "$CONFIGS"; then
    echo "$pkg: already $FILE in $ENV"
  else
    for id in $(jq -r '.[].id' <<<"$CONFIGS"); do
      npm_write trust revoke "$pkg" --id="$id"
    done
    npm_write trust github "$pkg" --repo "$REPO" --file "$FILE" --env "$ENV" --allow-publish --yes
    # The registry can take a few seconds to show the change.
    for wait in 1 2 4 8 16 0; do
      trusted "$pkg"
      right "$CONFIGS" && break
      [ "$wait" -gt 0 ] || {
        echo "$pkg: npm doesn't show $FILE in $ENV 30 s after setting it; it shows: $CONFIGS" >&2
        exit 1
      }
      sleep "$wait"
    done
    echo "$pkg: now $FILE in $ENV"
  fi
  LEFT=("${LEFT[@]:1}")
done
