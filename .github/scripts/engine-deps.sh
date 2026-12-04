#!/usr/bin/env bash
# Put the engine's own patches over the deps Chromium checks out on their own,
# such as WebRTC.
#
#   .github/scripts/engine-deps.sh <path to chromium/src>
#
# Runs after `apply.sh`, whose `git am` can't reach into a nested checkout.
# Each `platform/core/engine/deps/<name>/` holds:
#
#   PATH       the dep's path in the checkout, e.g. third_party/webrtc
#   .patches   the order its patches go on in
#   *.patch    the patches, made against the commit the pin records
#
# See lib-patch-checkout.sh for how the Chromium checkout stays clean and a
# warm run does nothing.
set -euo pipefail

CHROMIUM="${1:-}"
[ -n "$CHROMIUM" ] || {
  echo "usage: engine-deps.sh <path to chromium/src>" >&2
  exit 2
}

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DEPS="$ROOT/platform/core/engine/deps"

# shellcheck source=lib-patch-checkout.sh
. "$ROOT/.github/scripts/lib-patch-checkout.sh"

for dir in "$DEPS"/*/; do
  [ -d "$dir" ] || continue
  name="$(basename "$dir")"
  path="$(tr -d '[:space:]' <"$dir/PATH" 2>/dev/null)" || true
  [ -n "$path" ] || {
    echo "::error::$dir/PATH must name the dep's path in the checkout" >&2
    exit 1
  }
  base="$(git -C "$CHROMIUM" rev-parse "HEAD:$path" 2>/dev/null)" || {
    echo "::error::the pin records no $path, which the engine's $name patches go on" >&2
    exit 1
  }
  git -C "$CHROMIUM" config "submodule.$path.ignore" all
  patch_checkout "$dir" "the engine's $name" "$CHROMIUM" "$path" "$base"
done
