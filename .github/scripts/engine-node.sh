#!/usr/bin/env bash
# Put Electron's Node into the Chromium checkout, where Electron's DEPS puts
# it, with Electron's patches over it and over the deps Node builds against.
#
#   .github/scripts/engine-node.sh <path to chromium/src>
#
# Runs after `apply.sh`. Each is a checkout of its own, patched by `git am` in
# the order its `.patches` gives:
#
#   third_party/electron_node    at the commit `node/NODE_PIN` names, with
#                                `node/patches/node`. Electron's
#                                `build_add_gn_build_files.patch` gives it the
#                                GN files the engine's build reads.
#   v8                           at the pin's commit, with `node/patches/v8`:
#                                the builtins and snapshot fixes Node's
#                                promise hooks and startup snapshot need.
#   third_party/boringssl/src    at the pin's commit, with
#                                `node/patches/boringssl`: the digests and
#                                ciphers Node's crypto offers.
#
# See "Phase 2" in docs/architecture/ELECTRON-APPS.md.
#
# Node's directory goes in `.git/info/exclude`; lib-patch-checkout.sh says how
# the rest stays out of the Chromium checkout's status.
set -euo pipefail

CHROMIUM="${1:-}"
[ -n "$CHROMIUM" ] || {
  echo "usage: engine-node.sh <path to chromium/src>" >&2
  exit 2
}

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
NODE_DIR="$ROOT/platform/core/engine/node"

field() { grep -v '^#' "$NODE_DIR/NODE_PIN" | sed -n "s/^$1 //p" | tr -d '[:space:]'; }

# shellcheck source=lib-patch-checkout.sh
. "$ROOT/.github/scripts/lib-patch-checkout.sh"

url="$(field url)"
commit="$(field commit)"
[ -n "$url" ] && [ -n "$commit" ] || {
  echo "::error::$NODE_DIR/NODE_PIN must name a url and a commit" >&2
  exit 1
}

exclude="$(git -C "$CHROMIUM" rev-parse --absolute-git-dir)/info/exclude"
mkdir -p "$(dirname "$exclude")"
grep -Fxq /third_party/electron_node/ "$exclude" 2>/dev/null ||
  echo /third_party/electron_node/ >>"$exclude"

for dep in $NODE_DEPS; do
  series="${dep%%:*}" path="${dep#*:}"
  base="$(git -C "$CHROMIUM" rev-parse "HEAD:$path" 2>/dev/null)" || {
    echo "::error::the pin records no $path, which Electron's $series patches go on" >&2
    exit 1
  }
  git -C "$CHROMIUM" config "submodule.$path.ignore" all
  patch_checkout "$NODE_DIR/patches/$series" "Electron's $series" "$CHROMIUM" "$path" "$base"
done
patch_checkout "$NODE_DIR/patches/node" "Electron's node" "$CHROMIUM" \
  third_party/electron_node "$commit" "$url"
