#!/usr/bin/env bash
# Runs the pixel guard, and a native module in `chrome` run as Node, against a
# packaged release. The checks run against out/Release, so a file the release
# manifest leaves out would otherwise go unnoticed, and only the official
# build turns on cfi-icall, which a native module's calls must pass.
#
#   LOCK_OWNER=<who> check-the-packaged-release.sh <chromium/src> <tarball>
#
# Unpacks the tarball into out/Release-staged and builds the compositor first,
# each under the render-node lock as `$LOCK_OWNER`. The guard keeps its
# control: nothing here sets `DOMICILE_GUARD_CONTROL`.
set -euo pipefail

CHROMIUM="${1:?usage: check-the-packaged-release.sh <chromium/src> <tarball>}"
TARBALL="${2:?usage: check-the-packaged-release.sh <chromium/src> <tarball>}"
: "${LOCK_OWNER:?set LOCK_OWNER to who holds the render-node lock}"

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
LOCK="$ROOT/.github/scripts/engine-render-node-lock.sh"
STAGED=out/Release-staged
cd "$ROOT"

rm -rf "${CHROMIUM:?}/$STAGED"
mkdir -p "$CHROMIUM/$STAGED"
tar -xf "$TARBALL" -C "$CHROMIUM/$STAGED" --strip-components=1

"$LOCK" noisy "$LOCK_OWNER" -- \
  nix develop .#full --command cargo build -p domicile-compositor
DOMICILE_CHROMIUM="$CHROMIUM" DOMICILE_ENGINE_OUT="$STAGED" \
  "$LOCK" noisy "$LOCK_OWNER" -- \
  nix develop .#full --command platform/core/engine/scripts/run-checks.sh guard-client-window
DOMICILE_CHROMIUM="$CHROMIUM" DOMICILE_ENGINE_OUT="$STAGED" \
  nix develop .#full --command platform/core/engine/scripts/run-checks.sh native-modules-load-on-the-engine
