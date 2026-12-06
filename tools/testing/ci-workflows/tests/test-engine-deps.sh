#!/usr/bin/env bash
# Asserts `engine-deps.sh` puts the engine's patches from
# `platform/core/engine/deps/<name>/` over the dep each one's `PATH` names, on
# the commit the pin records.
#
# - **On the pin's commit, patched**, in `.patches` order.
# - **The Chromium tree stays clean.** `apply.sh` refuses a dirty tree.
# - **Warm runs do nothing**, so ninja's mtimes survive.
# - **A changed series starts again from the pin.**
# - **A patch that doesn't apply fails the run** and leaves no stamp.
# - **A dep with no `PATH` fails the run.**
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
DEPS_SH="$ROOT/.github/scripts/engine-deps.sh"
[ -x "$DEPS_SH" ] || { echo "no $DEPS_SH" >&2; exit 1; }
command -v git >/dev/null || { echo "  SKIP: no git"; exit 77; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILED=0
expect() {
  local what="$1" want="$2" got="$3"
  if [ "$got" = "$want" ]; then
    printf '  ok    %s\n' "$what"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$what" "$want" "$got"
    FAILED=$((FAILED + 1))
  fi
}
gitq() { git -c user.email=t@example.invalid -c user.name=t "$@"; }

FAKE="$WORK/repo"
P="$FAKE/platform/core/engine/deps/webrtc"
mkdir -p "$FAKE/.github/scripts" "$P"
cp "$DEPS_SH" "$ROOT/.github/scripts/lib-patch-checkout.sh" "$FAKE/.github/scripts/"
echo third_party/webrtc >"$P/PATH"

# Chromium, whose pin records WebRTC as a gitlink.
TREE="$WORK/chromium/src"
DEP="$TREE/third_party/webrtc"
mkdir -p "$DEP"
gitq -C "$TREE" init -q
gitq -C "$DEP" init -q
printf 'error\n' >"$DEP/stun_port.cc"
printf 'one\n' >"$DEP/other.cc"
gitq -C "$DEP" add -A && gitq -C "$DEP" commit -qm pinned
pinned="$(git -C "$DEP" rev-parse HEAD)"
gitq -C "$TREE" update-index --add --cacheinfo "160000,$pinned,third_party/webrtc"
printf '[submodule "third_party/webrtc"]\n\tpath = third_party/webrtc\n\turl = https://example.invalid/webrtc\n' >"$TREE/.gitmodules"
gitq -C "$TREE" add .gitmodules && gitq -C "$TREE" commit -qm pin

# The engine's two patches, made against the pin.
gitq -C "$DEP" checkout -q -b engine
printf 'warning\n' >"$DEP/stun_port.cc"
gitq -C "$DEP" commit -qam "log it as a warning"
printf 'two\n' >"$DEP/other.cc"
gitq -C "$DEP" commit -qam "another"
write_patches() {
  rm -f "$P/"*.patch
  git -C "$DEP" format-patch -q -o "$P" "$pinned..$1"
  (cd "$P" && ls ./*.patch | sed 's|^\./||' >.patches)
}
write_patches engine
gitq -C "$DEP" checkout -q --detach "$pinned"

run() { "$FAKE/.github/scripts/engine-deps.sh" "$TREE" 2>&1; }

out="$(run)"
expect "the first run succeeds" 0 $?
expect "WebRTC carries the engine's patches" "warning two" "$(cat "$DEP/stun_port.cc" "$DEP/other.cc" | tr '\n' ' ' | sed 's/ $//')"
expect "every patch is applied on the pin's commit" 2 "$(git -C "$DEP" rev-list --count "$pinned..HEAD")"
expect "the Chromium tree stays clean" "" "$(git -C "$TREE" status --porcelain)"

out="$(run)"
case "$out" in
  (*"already carries"*) printf '  ok    a warm run does nothing\n' ;;
  (*) printf '  FAIL  a warm run does nothing\n    said: %s\n' "$out"; FAILED=$((FAILED + 1)) ;;
esac

# Drop the second patch: the series starts again from the pin.
write_patches engine~1
run >/dev/null
expect "a changed series starts again from the pin" "warning one" "$(cat "$DEP/stun_port.cc" "$DEP/other.cc" | tr '\n' ' ' | sed 's/ $//')"
expect "with only its own patches" 1 "$(git -C "$DEP" rev-list --count "$pinned..HEAD")"

# A patch against something else.
printf 'From 0000000000000000000000000000000000000000 Mon Sep 17 00:00:00 2001\nFrom: t <t@example.invalid>\nSubject: [PATCH] broken\n\n---\n other.cc | 2 +-\n 1 file changed, 1 insertion(+), 1 deletion(-)\n\ndiff --git a/other.cc b/other.cc\n--- a/other.cc\n+++ b/other.cc\n@@ -1 +1 @@\n-nothing like this\n+broken\n' \
  >"$P/zz-broken.patch"
echo zz-broken.patch >>"$P/.patches"
run >/dev/null
expect "a patch that doesn't apply fails the run" 1 $?
out="$(run)"
case "$out" in
  (*"already carries"*) printf '  FAIL  a failed run leaves no stamp\n'; FAILED=$((FAILED + 1)) ;;
  (*) printf '  ok    a failed run leaves no stamp\n' ;;
esac

rm "$P/PATH"
run >/dev/null
expect "a dep with no PATH fails the run" 1 $?

[ "$FAILED" -eq 0 ]
