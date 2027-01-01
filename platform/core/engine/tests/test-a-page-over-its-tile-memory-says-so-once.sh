#!/usr/bin/env bash
# Whether a page over its tile memory limit says so once, not every frame.
#
# See patch 0583. The line names its process, the memory in use and the limits.
#
# Reads the series rather than a build, so it runs on every push.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
PATCHES="$ROOT/platform/core/engine/patches"
[ -d "$PATCHES" ] || { echo "no patch series at $PATCHES" >&2; exit 1; }

# The lines the series adds to one file.
added_to() {
  awk -v want="$1" '
    FNR == 1 { in_file = 0 }
    /^diff --git a\// { in_file = (index($0, want) > 0); next }
    !in_file { next }
    /^(\+\+\+|---) / { next }
    /^\+/ { print substr($0, 2) }
  ' "$PATCHES"/*.patch
}

tiles="$(added_to cc/tiles/tile_manager.cc)"

fails=0
want() {
  if grep -qF -- "$2" <<<"$1"; then return; fi
  echo "    missing: $2"
  fails=$((fails + 1))
}

want "$tiles" 'kDomicileOutOfMemoryLogEvery) {'
want "$tiles" 'domicile_out_of_memory_logged_ = now;'
want "$tiles" '"domicile: tile memory limits exceeded in process "'
want "$tiles" '<< " bytes in use, limit "'

if [ "$fails" -gt 0 ]; then
  echo "FAIL: $fails parts of the one line for tiles over their memory limit are missing"
  exit 1
fi
echo "ok: a page over its tile memory limit says so once"
