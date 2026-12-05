#!/usr/bin/env bash
# Tests that `run-checks.sh`'s compositor build keeps its cargo target across
# runs.
#
# Checkout wipes `target/` every run. With DOMICILE_CARGO_TARGET set, the build
# links `target` to that directory first.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILED=0
expect() {
  if [ "$3" = "$2" ]; then printf '  ok    %s\n' "$1"; else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}

mkdir -p "$WORK/repo/platform/core/engine/scripts" "$WORK/bin" \
  "$WORK/tree/out/Release"
cp "$ROOT/platform/core/engine/scripts/build-the-compositor.sh" \
  "$ROOT/platform/core/engine/scripts/lib-engine-guard.sh" \
  "$ROOT/platform/core/engine/scripts/lib-annotate.sh" \
  "$WORK/repo/platform/core/engine/scripts/"
printf '#!/bin/sh\necho built >>"%s/cargo-ran"\n' "$WORK" >"$WORK/bin/cargo"
chmod +x "$WORK/bin/cargo"

build() {
  rm -f "$WORK/cargo-ran"
  PATH="$WORK/bin:$PATH" DOMICILE_CHROMIUM="$WORK/tree" \
    DOMICILE_ENGINE_OUT=out/Release \
    "$WORK/repo/platform/core/engine/scripts/build-the-compositor.sh" >"$WORK/out" 2>&1
}

DOMICILE_CARGO_TARGET="$WORK/kept" build
expect "target is linked to the kept directory" "$WORK/kept" \
  "$(readlink "$WORK/repo/target")"
expect "and cargo builds into it" built "$(cat "$WORK/cargo-ran" 2>/dev/null)"

rm -f "$WORK/repo/target"
build
expect "without one, target is left alone" absent \
  "$([ -e "$WORK/repo/target" ] || [ -L "$WORK/repo/target" ] && echo present || echo absent)"

mkdir "$WORK/repo/target"
DOMICILE_CARGO_TARGET="$WORK/kept" build
expect "a real target directory is not replaced" directory \
  "$([ -d "$WORK/repo/target" ] && [ ! -L "$WORK/repo/target" ] && echo directory || echo replaced)"

[ "$FAILED" -eq 0 ] && { echo "all ok"; exit 0; }
echo "$FAILED failed"; exit 1
