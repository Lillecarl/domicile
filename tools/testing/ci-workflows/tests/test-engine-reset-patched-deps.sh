#!/usr/bin/env bash
# engine-reset.sh puts back the deps another branch patched in their own
# checkouts, and leaves the ones this branch patches. engine-node.sh (V8 and
# BoringSSL, for Node) and engine-deps.sh (the engine's own, such as WebRTC)
# commit patches over the pin's revision and `submodule.<path>.ignore all`
# hides that from git status, so without this a release links V8 against
# BoringSSL headers that name RIPEMD160 it doesn't build, or keeps an old
# branch's WebRTC change.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/../../../.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

git_() { git -c user.name=t -c user.email=t@t -c init.defaultBranch=main "$@"; }

# A Chromium checkout in $1 whose pin names $2 as a gitlink, with the dep
# checked out the way the patch scripts leave it: a patch committed over the
# pin's revision, the stamp beside it, and the gitlink ignored. Prints the pin
# and the dep's pinned revision.
make_chromium() {
  local chromium="$1" path="$2" dep="$1/$2"
  mkdir -p "$dep"
  git_ init -q "$dep"
  printf 'pinned\n' > "$dep/digest.cc"
  git_ -C "$dep" add -A
  git_ -C "$dep" commit -qm pinned
  local dep_rev
  dep_rev="$(git -C "$dep" rev-parse HEAD)"

  git_ init -q "$chromium"
  printf 'top\n' > "$chromium/README"
  git_ -C "$chromium" add README
  git_ -C "$chromium" update-index --add --cacheinfo "160000,$dep_rev,$path"
  git_ -C "$chromium" commit -qm pin

  printf 'patched\n' > "$dep/digest.cc"
  git_ -C "$dep" commit -qam "patch"
  printf 'stamp\n' > "$(git -C "$dep" rev-parse --absolute-git-dir)/domicile-node-stamp"
  git -C "$chromium" config "submodule.$path.ignore" all
  printf '%s %s\n' "$(git -C "$chromium" rev-parse HEAD)" "$dep_rev"
}

# run_reset <case> <dep path> <claims...>: runs a copy of engine-reset.sh on a
# checkout made for the case, from a repository whose claims are "node" (it
# builds Node) and "deps:<path>" (engine-deps.sh patches <path>). Prints the
# dep's checkout.
run_reset() {
  local name="$1" path="$2" root="$work/root-$1" chromium="$work/$1/src" pin claim
  shift 2
  mkdir -p "$root/.github/scripts" "$root/platform/core/engine/src" "$chromium"
  cp "$REPO/.github/scripts/engine-reset.sh" \
    "$REPO/.github/scripts/engine-keep-mtimes.sh" \
    "$REPO/.github/scripts/lib-patch-checkout.sh" "$root/.github/scripts/"
  read -r pin _ < <(make_chromium "$chromium" "$path")
  printf '%s\n' "$pin" > "$root/platform/core/engine/CHROMIUM_PIN"
  # The pin is on Chromium's main, as engine-reset.sh requires.
  git -C "$chromium" update-ref refs/remotes/origin/main "$pin"
  for claim in "$@"; do
    case "$claim" in
      (node)
        mkdir -p "$root/platform/core/engine/node"
        printf 'url x\ncommit y\n' > "$root/platform/core/engine/node/NODE_PIN" ;;
      (deps:*)
        mkdir -p "$root/platform/core/engine/deps/dep"
        printf '%s\n' "${claim#deps:}" > "$root/platform/core/engine/deps/dep/PATH" ;;
    esac
  done
  if ! "$root/.github/scripts/engine-reset.sh" "$chromium" > "$work/out" 2>&1; then
    cat "$work/out" >&2
    echo "FAIL ($name): engine-reset.sh refused the tree" >&2
    exit 1
  fi
  printf '%s\n' "$chromium/$path"
}

# expect_reset <case> <dep checkout>: the dep is back on the pin, unhidden.
expect_reset() {
  local chromium="${2%/*/*}"
  [ "$(cat "$2/digest.cc")" = pinned ] ||
    { echo "FAIL ($1): the dep still carries the other branch's patch" >&2; exit 1; }
  [ ! -e "$(git -C "$2" rev-parse --absolute-git-dir)/domicile-node-stamp" ] ||
    { echo "FAIL ($1): the dep's stamp survived" >&2; exit 1; }
  dirty="$(git -C "$chromium" status --porcelain --untracked-files=all)"
  [ -z "$dirty" ] || { printf 'FAIL (%s): tree still dirty:\n%s\n' "$1" "$dirty" >&2; exit 1; }
}

# expect_kept <case> <dep checkout>: the dep keeps this branch's patch.
expect_kept() {
  [ "$(cat "$2/digest.cc")" = patched ] ||
    { echo "FAIL ($1): this branch's patched dep was put back" >&2; exit 1; }
}

expect_reset no-claims "$(run_reset no-claims third_party/dep)"
expect_kept node-v8 "$(run_reset node-v8 v8 node)"
expect_reset node-other "$(run_reset node-other third_party/dep node)"
expect_kept deps "$(run_reset deps third_party/webrtc deps:third_party/webrtc)"
expect_reset deps-other "$(run_reset deps-other third_party/dep deps:third_party/webrtc)"

echo "ok: deps another branch patched go back to the pin; this branch's stay patched"
