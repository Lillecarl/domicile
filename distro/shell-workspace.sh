#!/usr/bin/env bash
# Lays out the workspace the shell builder and `electron-host` run from: the
# builder, manganese, `electron-host` and the sandbox they run in, the
# workspace packages they link, and their production modules.
# `distro/stage.sh` and the flake's `distro/nix/workspace.nix` both run it.
#
#   distro/shell-workspace.sh modules <bun> <workspace> <out>
#   distro/shell-workspace.sh files <bun> <workspace> <out>
#
# - `modules`: installs the production modules into <out> from <workspace>'s
#   manifests and `bun.lock`. Reads no source, so the flake runs it in a
#   derivation that editing source does not rebuild.
# - `files`: copies each shipped package's published files from <workspace>,
#   built, into <out> after `modules`.
set -euo pipefail

[ "$#" -eq 4 ] || {
  echo "usage: shell-workspace.sh modules|files <bun> <workspace> <out>" >&2
  exit 2
}
STEP="$1"
BUN="$2"
WORKSPACE="$3"
OUT="$4"

ROOTS=(tools/builder shells/manganese/shell platform/app-runtimes/electron platform/core/sandbox)

# Every manifest is copied because the frozen install checks the lockfile
# against all of them.
modules() {
  mkdir -p "$OUT"
  cp "$WORKSPACE/package.json" "$WORKSPACE/bun.lock" "$WORKSPACE/bunfig.toml" "$OUT/"
  # The install checks every patch the manifest names, installed or not.
  cp -r "$WORKSPACE/patches" "$OUT/"
  bash "$(dirname "$0")/workspace-manifests.sh" "$BUN" "$WORKSPACE" |
    while IFS= read -r manifest; do
      mkdir -p "$OUT/$(dirname "$manifest")"
      cp "$WORKSPACE/$manifest" "$OUT/$manifest"
    done
  (cd "$OUT" && "$BUN" install --production --frozen-lockfile --ignore-scripts \
    --no-progress "${ROOTS[@]/#/--filter=./}")
  find "$OUT/node_modules" -type f \( -name '*.map' -o -iname 'README*' \) -delete
  # bun installs native modules for both C libraries; the packages need glibc.
  rm -rf "$OUT"/node_modules/.bun/*-musl@*
}

# Each package's published files: what `bun pm pack` would pack. Then drops
# the links left dangling by `modules`.
files() {
  for package in "${ROOTS[@]}" $(linked); do
    (cd "$WORKSPACE/$package" && "$BUN" pm pack --dry-run --ignore-scripts) |
      sed -n 's/^packed [^ ]* //p' |
      while IFS= read -r file; do
        install -D -m 644 "$WORKSPACE/$package/$file" "$OUT/$package/$file"
      done
  done
  find "$OUT" -xtype l -delete
}

# The workspace packages the install linked, by their directory under <out>.
linked() {
  local out target
  out="$(cd "$OUT" && pwd -P)"
  find "$out" -path "$out/node_modules" -prune -o -type d -name node_modules -prune -print0 |
    xargs -0 -I{} find {} -type l -print0 |
    while IFS= read -r -d '' link; do
      target="$(readlink -f "$link")"
      case "$target" in
        "$out"/node_modules/*) ;;
        "$out"/*) [ ! -f "$target/package.json" ] || echo "${target#"$out"/}" ;;
      esac
    done | sort -u
}

case "$STEP" in
  modules) modules ;;
  files) files ;;
  *)
    echo "shell-workspace.sh: no step $STEP" >&2
    exit 2
    ;;
esac
