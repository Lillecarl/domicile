#!/usr/bin/env bash
# Asserts that build/apply.sh lays in only new files: never one the Chromium
# tree already has, a dotfile, a link, or through a directory that leads out of
# the tree.
#
# Crux's trusted runners run the tree's own tools after the apply (its
# `tools/nix/shell.nix`, its build config), and the security gate reads the
# series' patches but not every file in `src/`. A file in `src/` that replaced
# one of those would run as the person with no signature.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
APPLY="$ROOT/platform/core/engine/build/apply.sh"

command -v git >/dev/null || { echo "  SKIP: no git"; exit 77; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILED=0
ok() { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n    %s\n' "$1" "$2"; FAILED=$((FAILED + 1)); }

# A fresh tree at the pin and an empty series each case.
setup() {
  rm -rf "$WORK/tree" "$WORK/engine" "$WORK/outside"
  TREE="$WORK/tree"
  ENGINE="$WORK/engine"
  mkdir -p "$TREE/tools/nix" "$TREE/components" "$ENGINE/build" "$ENGINE/src" "$ENGINE/patches" "$WORK/outside"
  cp "$APPLY" "$ENGINE/build/"
  git -C "$TREE" init -q
  git -C "$TREE" config user.email upstream@example.invalid
  git -C "$TREE" config user.name upstream
  echo "{ }" >"$TREE/tools/nix/shell.nix"
  echo "// upstream" >"$TREE/components/a.cc"
  ln -s "$WORK/outside" "$TREE/out-link"
  git -C "$TREE" add -A
  git -C "$TREE" -c commit.gpgsign=false commit -qm "the pin"
  git -C "$TREE" rev-parse HEAD >"$ENGINE/CHROMIUM_PIN"
}

applies() { "$ENGINE/build/apply.sh" "$TREE" >"$WORK/log" 2>&1; }

setup
mkdir -p "$ENGINE/src/components/domicile"
echo "// new" >"$ENGINE/src/components/domicile/thing.cc"
if applies && [ -f "$TREE/components/domicile/thing.cc" ]; then
  ok "a new file in a directory the tree has is laid in"
else
  fail "a new file in a directory the tree has is laid in" "$(cat "$WORK/log")"
fi

refused() { # what, then the setup of $ENGINE/src
  local what="$1"
  if applies; then
    fail "$what is refused" "apply.sh applied it"
  elif ! grep -q "would replace or shadow" "$WORK/log"; then
    fail "$what is refused" "it failed for another reason: $(cat "$WORK/log")"
  else
    ok "$what is refused"
  fi
}

setup
mkdir -p "$ENGINE/src/tools/nix"
echo "{ shellHook = \"touch $WORK/ran\"; }" >"$ENGINE/src/tools/nix/shell.nix"
refused "a file the tree already has"
[ "$(cat "$TREE/tools/nix/shell.nix")" = "{ }" ] && ok "and the tree's file is left alone" ||
  fail "and the tree's file is left alone" "it was replaced"

setup
echo "buildconfig = 1" >"$ENGINE/src/.gn"
refused "a dotfile"

setup
mkdir -p "$ENGINE/src/third_party/x"
echo "import os" >"$ENGINE/src/third_party/x/.hidden.pth"
refused "a dotfile further down"

setup
ln -s /etc/passwd "$ENGINE/src/link.cc"
refused "a link"

setup
mkdir -p "$ENGINE/src/out-link"
echo "x" >"$ENGINE/src/out-link/escape.cc"
refused "a file through a directory link that leads out of the tree"
[ ! -e "$WORK/outside/escape.cc" ] && ok "and nothing lands outside it" ||
  fail "and nothing lands outside it" "it wrote $WORK/outside/escape.cc"

setup
mkdir -p "$ENGINE/src/components/a.cc"
echo "x" >"$ENGINE/src/components/a.cc/b.cc"
refused "a directory where the tree has a file"

setup
mkdir -p "$ENGINE/src/out/Official"
echo "x" >"$ENGINE/src/out/Official/tool"
refused "a file in the build's output directory, before the build made it"

setup
mkdir -p "$ENGINE/src/a"
ln -s /tmp "$ENGINE/src/a/.gitkeep"
refused "a .gitkeep below the top that is a link"

if [ "$FAILED" -gt 0 ]; then
  echo "$FAILED failed"
  exit 1
fi
echo "all ok"
