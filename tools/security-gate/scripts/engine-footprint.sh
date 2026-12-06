#!/usr/bin/env bash
# Prints the Chromium directories the engine's patch series edits, sorted, one
# per line: what engine-footprint.json's `directories` holds.
#
#   tools/security-gate/scripts/engine-footprint.sh [patches directory]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
PATCHES="${1:-$ROOT/platform/core/engine/patches}"
grep -h '^diff --git ' "$PATCHES"/*.patch | awk '{ sub(/^a\//, "", $3); print $3 }' \
  | xargs -n1 dirname | LC_ALL=C sort -u
