#!/usr/bin/env bash
# Checks the dev shell's biome is the one `bun.lock` pins.
#
# Two biome versions can format the same file differently. CI runs the
# lockfile's, so another one in the flake fails lint only for Nix users, and
# its fixer undoes the tree's formatting.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
. "$ROOT/distro/lib/nix-check.sh"
require_nix
cd "$ROOT"

locked="$(sed -n 's/^ *"@biomejs\/biome": \["@biomejs\/biome@\([^"]*\)".*/\1/p' bun.lock)"
# Only biome's own line, since the shell prints a greeting first.
shipped="$(nix develop --command sh -c '"$BIOME_BINARY" --version' | grep '^Version: ')"

if [ "$shipped" != "Version: $locked" ]; then
  echo "the dev shell's biome is '$shipped'; bun.lock pins '$locked'" >&2
  exit 1
fi
echo "the dev shell ships biome $locked, as bun.lock pins"
