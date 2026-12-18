#!/usr/bin/env bash
# Asserts that `engine-linked-hash.sh` changes when a linked binary does and
# fails when one is missing, so main's checks can tell they run the build's
# own binaries.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
HASH_SH="$ROOT/.github/scripts/engine-linked-hash.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILED=0
expect() {
  if [ "$2" = "$3" ]; then printf '  ok    %s\n' "$1"; else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "$2" "$3"; FAILED=$((FAILED + 1)); fi
}

echo old >"$WORK/chrome"
echo lib >"$WORK/libdomicile_engine.so"
first="$("$HASH_SH" "$WORK")"
expect "the same binaries hash the same" "$first" "$("$HASH_SH" "$WORK")"
echo new >"$WORK/chrome"
[ "$("$HASH_SH" "$WORK")" != "$first" ] && changed=yes || changed=no
expect "a relinked chrome changes the hash" yes "$changed"
rm "$WORK/libdomicile_engine.so"
"$HASH_SH" "$WORK" >/dev/null 2>&1 && status=0 || status=1
expect "a missing binary fails" 1 "$status"

[ "$FAILED" -eq 0 ]
