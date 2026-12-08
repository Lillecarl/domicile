#!/usr/bin/env bash
# Tests that `lib/nix-build.sh` fails a script naming the build and nix's error
# when a build fails, and gives the first out path when it builds.
set -u

ROOT="$(cd "$(dirname "$0")/../../../../.." && pwd)"
LIB="$ROOT/tools/testing/harnesses/e2e/lib/nix-build.sh"
[ -f "$LIB" ] || { echo "no $LIB" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# shellcheck source=tools/testing/runner/src/skip-assertions.sh
. "$ROOT/tools/testing/runner/src/skip-assertions.sh"

# A `nix` that fails, and one that builds a package with two outputs.
mkdir -p "$WORK/fails" "$WORK/builds"
printf '#!/bin/sh\necho "error: builder for broken.drv failed" >&2\nexit 1\n' \
  >"$WORK/fails/nix"
printf '#!/bin/sh\necho /nix/store/a-out\necho /nix/store/a-man\n' \
  >"$WORK/builds/nix"
chmod +x "$WORK/fails/nix" "$WORK/builds/nix"

line="PATH='$WORK/fails:$PATH' nix_build DESK .#manganese; echo \"went on with '\$DESK'\""
status="$(drive_status "$LIB" "$line")"
output="$(drive "$LIB" "$line")"
if [ "$status" -ne 1 ]; then
  fail "a failed build fails the script" "it exited $status: $output"
else
  ok "a failed build fails the script"
fi
case "$output" in
  (*"FAIL: nix build .#manganese failed"*"error: builder for broken.drv failed"*)
    ok "a failed build names the build and nix's error" ;;
  (*) fail "a failed build names the build and nix's error" "it printed: $output" ;;
esac

output="$(drive "$LIB" "PATH='$WORK/builds:$PATH' nix_build DESK .#manganese; echo \"built '\$DESK'\"")"
case "$output" in
  ("built '/nix/store/a-out'") ok "a build gives its first out path" ;;
  (*) fail "a build gives its first out path" "it printed: $output" ;;
esac

skip_assertions_end
