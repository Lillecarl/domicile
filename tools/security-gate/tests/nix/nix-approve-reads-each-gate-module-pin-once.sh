#!/usr/bin/env bash
# `approve` fetches the gate's modules at the versions bun.lock pins (from
# approve.nix). Checks it reads only each module's one entry line: a second
# entry fails the build, a version with characters no version has matches
# nothing, and a commented line is ignored, so bun.lock text bun skips can't
# steer what approve runs.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
# shellcheck source=SCRIPTDIR/../../../../distro/lib/nix-check.sh
. "$ROOT/distro/lib/nix-check.sh"
require_nix

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
FAILED=0

# approve's program, evaluated from a copy of the tree with bun.lock edited by
# the sed script $1. Prints the error, or `ok`.
evaluate() {
  rm -rf "$WORK/tree"
  mkdir -p "$WORK/tree"
  (cd "$ROOT" && git ls-files -z | xargs -0 cp -r --parents -t "$WORK/tree")
  sed -i "$1" "$WORK/tree/bun.lock"
  local system
  system="$(nix eval --raw --impure --expr builtins.currentSystem)"
  if out="$(nix eval --raw "path:$WORK/tree#apps.$system.approve.program" 2>&1)"; then
    echo ok
  else
    grep -o 'bun.lock has [0-9]* entries for [^,]*' <<<"$out" || echo "$out"
  fi
}

check() {
  local name="$1" want="$2" got="$3"
  if [ "$got" = "$want" ]; then
    printf '  ok    %s\n' "$name"
  else
    printf '  FAIL  %s\n    want: %s\n    got:  %s\n' "$name" "$want" "$got"
    FAILED=$((FAILED + 1))
  fi
}

zod="$(grep -n '^    "zod": \["zod@' "$ROOT/bun.lock" | cut -d: -f1)"
[ -n "$zod" ] || { echo "no zod entry in bun.lock" >&2; exit 1; }

check "the tree's bun.lock reads" ok "$(evaluate '')"
check "a second entry fails" "bun.lock has 2 entries for zod" \
  "$(evaluate "${zod}a\\    \"zod\": [\"zod@1.0.0\", \"\", {}, \"sha512-AAAA\"],")"
check "a version that is a path matches nothing" "bun.lock has 0 entries for zod" \
  "$(evaluate "${zod}s|\"zod@\\([^\"]*\\)\"|\"zod@\\1/../../evil/-/evil-1.0.0\"|")"
check "a commented entry is ignored" ok \
  "$(evaluate "${zod}i\\    // \"zod\": [\"zod@1.0.0\", \"\", {}, \"sha512-AAAA\"],")"

exit "$FAILED"
