#!/usr/bin/env bash
# Checks the flake's shell builder ships only its production workspace, and
# still builds a shell from an entry.
#
# The builder's workspace is in every desktop's closure, so a development dependency,
# test or source map in it costs each install. `distro/shell-workspace.sh`
# prunes it; `distro/tests/test-distro-stage.sh` covers the pruning in detail.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
. "$ROOT/distro/lib/nix-check.sh"
require_nix
cd "$ROOT"

builder="$(nix build --no-link --print-out-paths .#builder)"
# `.#builder` runs `.#domicile`'s, which runs the workspace beside it.
workspace="$(sed -n 's|.*exec \(/nix/store/[^ ]*\)/builder .*|\1|p' "$builder")/workspace"
[ -d "$workspace/tools/builder" ] || {
  echo "the builder names no workspace: $(cat "$builder")" >&2
  exit 1
}

FAILED=0
shipped() { # what, find arguments
  local what="$1" found
  shift
  found="$(cd "$workspace" && find . "$@" -print -quit)"
  [ -z "$found" ] || {
    echo "  FAIL  $what: $found" >&2
    FAILED=$((FAILED + 1))
  }
}
shipped "a development dependency" -path './node_modules/.bun/storybook@*'
shipped "a test" -path '*/src/*' -not -path './node_modules/*' -name '*.test.ts*'
shipped "a source map" -name '*.map'
shipped "a module's readme" -path './node_modules/*' -iname 'README*'
shipped "a musl native module" -path './node_modules/.bun/*-musl@*'
shipped "a module's types" -path './node_modules/*' -name '*.d.ts'
shipped "Panda, or a module only it needs" -path './node_modules/.bun/@pandacss+*' \
  -o -path './node_modules/.bun/@parcel+watcher*'
shipped "esbuild" -path './node_modules/.bun/*esbuild*@*'
shipped "a package the builder does not link" -path ./tools/testing/support/src

# `-dirty` when the flake is built from a dirty tree.
commit="0.0.0-alpha-$(git rev-parse --short=12 HEAD)"
mapfile -t manifests < <("$ROOT/distro/workspace-manifests.sh" bun "$workspace")
versions="$(jq -r .version "${manifests[@]/#/$workspace/}" | sort -u)"
case "$versions" in
  "$commit" | "$commit-dirty") ;;
  *)
    echo "  FAIL  the packages are not at $commit: $versions" >&2
    FAILED=$((FAILED + 1))
    ;;
esac

# As `domicile` builds a config's shell.
desk="$(mktemp -d)"
trap 'rm -rf "$desk"' EXIT
cat >"$desk/domicile.tsx" <<'EOF'
import { runManganese } from "@domicile-desktop/manganese";
export const Shell = runManganese();
EOF
built="$("$builder" --entry "$desk/domicile.tsx" --cache "$desk/cache" 2>&1)" || {
  echo "  FAIL  the builder failed: $built" >&2
  exit 1
}
root="$(echo "$built" | sed -n 's/.*"root":"\([^"]*\)".*"step":"built".*/\1/p')"
[ -n "$root" ] && [ -f "$root/shell.js" ] || {
  echo "  FAIL  the builder built no shell: $built" >&2
  FAILED=$((FAILED + 1))
}

[ "$FAILED" -eq 0 ] || exit 1
echo "the builder ships its production workspace and builds a shell"
