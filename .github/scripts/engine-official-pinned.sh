#!/usr/bin/env bash
# Whether this commit runs the official engine engine-release.yml built for
# this tree's own series.
#
#   .github/scripts/engine-official-pinned.sh
#
# Exits 0 if so. Otherwise it says why and exits 1.
#
# `stable` (promote-stable.sh) and the packages (distro-packages-publish.sh)
# ship only that engine. The security gate holds neither `engine-official.nix`
# nor `engine-release.nix`, because the nightly repin rewrites the first and
# pull requests the second. So an unsigned pull request could point either at
# any tarball in the builds repository: a checked build made in the sandbox,
# or an old official one. This refuses any pin but the canonical one:
#
# - Both pins and engine-series-stamp.sh agree on the series, so neither pin
#   can name an older series than the tree has.
# - `engine-official.nix` is exactly the file update-engine-release.sh writes:
#   comment lines, then four attributes and nothing else, so no `//`, `let`
#   or second `url` can override what is read here.
# - Its url is the `engine-official-s<series>` release. Only engine-release.yml's
#   publish job, on main with the builds token, makes `engine-official-`
#   releases (engine-release-publish.sh), and it never replaces one.
# - Its hash is the digest that job uploaded beside the tarball.
#
# Both pins are parsed strictly, since engine-pin.nix compares what Nix
# evaluates: a `let` or comment holding the right identity above another
# must not pass here while Nix picks the checked pin.
#
# This guards the pins only. Everything else that builds the packages or the
# flake's engine package is code like the rest of the tree: the gate reads it
# by its own rules, and holds distro/nix/engine.nix and engine-pin.nix.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

CHECKED=platform/core/engine/engine-release.nix
OFFICIAL=platform/core/engine/engine-official.nix
BUILDS_REPO="${DOMICILE_BUILDS_REPO:-cprussin/domicile-builds}"

refuse() { echo "$*" >&2; exit 1; }

[ -f "$OFFICIAL" ] || refuse "there is no $OFFICIAL, so this commit runs the checked engine"

series="$(.github/scripts/engine-series-stamp.sh identity)"
[[ "$series" =~ ^[0-9a-f]{64}$ ]] || refuse "engine-series-stamp.sh gave no series"
short="${series:0:12}"

# A pin's body: everything but whole-line comments, which must be exactly the
# four attributes update-engine-release.sh writes, so that what this reads
# is what Nix evaluates: no `let`, `//`, block comment or second attribute.
# Sets URL and HASH.
pin() { # file
  local body re
  body="$(grep -v '^[[:space:]]*#' "$1" | grep -v '^[[:space:]]*$' || true)"
  re='^\{
  identity = "'"$series"'";
  commit = "[0-9a-f]{40}";
  url = "([^"]*)";
  hash = "sha256-([A-Za-z0-9+/]{43}=)";
\}$'
  [[ "$body" =~ $re ]] || return 1
  URL="${BASH_REMATCH[1]}"
  HASH="${BASH_REMATCH[2]}"
}

# Nix ends a `#` comment at a lone carriage return too, which grep does not.
for file in "$CHECKED" "$OFFICIAL"; do
  ! grep -q $'\r' "$file" || refuse "$file holds a carriage return"
done

pin "$CHECKED" ||
  refuse "$CHECKED is not a pin of this tree's series $short as update-engine-release.sh writes it, so this commit does not run this tree's engine"
pin "$OFFICIAL" ||
  refuse "$OFFICIAL is not the official pin of series $short as update-engine-release.sh writes it, so this commit runs the checked engine"

tarball="domicile-engine-s$short-linux-x64.tar.zst"
url="https://github.com/$BUILDS_REPO/releases/download/engine-official-s$short/$tarball"
[ "$URL" = "$url" ] || refuse "$OFFICIAL fetches $URL, not $url"

# The release's own series, in full: its tag holds only twelve characters,
# and another series could be ground to share them. engine-release-publish.sh
# writes the full identity into the body.
auth=()
[ -z "${GH_TOKEN:-${GITHUB_TOKEN:-}}" ] || auth=(-H "Authorization: Bearer ${GH_TOKEN:-$GITHUB_TOKEN}")
release="$(curl -fsSL --retry 3 --max-time 60 "${auth[@]}" -H "Accept: application/vnd.github+json" \
  "${DOMICILE_GITHUB_API:-https://api.github.com}/repos/$BUILDS_REPO/releases/tags/engine-official-s$short")" ||
  refuse "could not read the engine-official-s$short release"
released="$(printf '%s' "$release" | sed -n 's/.*series identity: `\([0-9a-f]\{64\}\)`.*/\1/p')"
[ "$released" = "$series" ] ||
  refuse "the engine-official-s$short release is of series ${released:-unknown}, not this tree's $series"

# The hash, against the digest engine-release.yml's publish job uploaded
# beside the tarball. Nix fetches the url only when no substituter has a path
# of that name and hash, and unsigned Nix code could put one in the cache
# CI signs, so the pin's hash must be the release's own.
digest="$(curl -fsSL --retry 3 --max-time 60 "${DOMICILE_RELEASES_BASE:-https://github.com}/$BUILDS_REPO/releases/download/engine-official-s$short/$tarball.sha256")" ||
  refuse "could not read $tarball.sha256 from the engine-official-s$short release"
digest="${digest%% *}"
[[ "$digest" =~ ^[0-9a-f]{64}$ ]] || refuse "$tarball.sha256 holds no sha256"
pinned="$(printf '%s' "$HASH" | base64 -d | od -An -v -tx1 | tr -d ' \n')"
[ "$pinned" = "$digest" ] ||
  refuse "$OFFICIAL pins hash sha256-$HASH, not the release's sha256 $digest"

echo "this commit runs the official engine of series $short"
