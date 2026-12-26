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
#   manifests and `bun.lock`, without what nothing here runs. Reads no source,
#   so the flake runs it in a derivation that editing source does not rebuild.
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
  # bun installs native modules for both C libraries; the packages need glibc.
  rm -rf "$OUT"/node_modules/.bun/*-musl@*
  drop_unused_modules
  drop_unused_files
}

# Modules the lockfile names and nothing here runs:
# - Panda and its presets: every package ships the CSS it wrote.
# - Types.
# - esbuild and yaml, which Vite only uses if asked: the sandbox stops esbuild,
#   and the builder refuses the `postcss.config` that yaml is for.
# - usocket, native code that D-Bus does without and no install compiles.
UNUSED_MODULES=(@pandacss/* @types/* esbuild yaml usocket)

# Unlinks UNUSED_MODULES from the packages that name them, then removes each
# module no package reaches any more.
drop_unused_modules() {
  local store name module link
  store="$(cd "$OUT/node_modules/.bun" && pwd -P)"
  for name in "${UNUSED_MODULES[@]}"; do
    find "$OUT" -type l -path "*/node_modules/$name" -delete
  done

  local -A reached=()
  local -a queue=()
  mapfile -t queue < <(find "$OUT" -path "$OUT/node_modules" -prune -o \
    -type l -path '*/node_modules/*' -not -path '*/.bin/*' -print)
  while [ "${#queue[@]}" -gt 0 ]; do
    link="${queue[-1]}"
    unset 'queue[-1]'
    module="$(readlink -m "$link")"
    case "$module" in
      "$store"/*) module="${module#"$store"/}" module="${module%%/*}" ;;
      *) continue ;;
    esac
    # A link may name a module for another platform, which isn't installed.
    [ -z "${reached[$module]:-}" ] && [ -d "$store/$module" ] || continue
    reached[$module]=1
    mapfile -t -O "${#queue[@]}" queue < <(
      find "$store/$module/node_modules" -maxdepth 2 -type l -not -path '*/.bin/*'
    )
  done

  for module in "$store"/*; do
    module="${module##*/}"
    # `node_modules` links every module, for one that imports what it doesn't
    # name.
    [ "$module" = node_modules ] || [ -n "${reached[$module]:-}" ] ||
      rm -rf "${store:?}/$module"
  done
  find "$store" -xtype l -delete
}

# Files nothing loads: source maps, types, prose other than licenses, zod's
# sources, and the builds of Phosphor's icons other than the one the packages
# import (docs/guidelines/ICONS.md).
drop_unused_files() {
  local modules="$OUT/node_modules/.bun"
  find "$modules" -type f \( -name '*.map' -o -name '*.d.ts' -o -name '*.d.mts' \
    -o -name '*.d.cts' -o -iname 'README*' -o -name '*.md' \) \
    -not -iname 'LICEN[CS]E*' -not -iname 'NOTICE*' -not -iname 'COPYING*' -delete
  rm -rf "$modules"/zod@*/node_modules/zod/src \
    "$modules"/@phosphor-icons+react@*/node_modules/@phosphor-icons/react/dist/{csr,index.*}
}

# Each package's published files, what `bun pm pack` would pack, but the types,
# which no build here reads. Then drops the links left dangling by `modules`.
files() {
  for package in "${ROOTS[@]}" $(linked); do
    (cd "$WORKSPACE/$package" && "$BUN" pm pack --dry-run --ignore-scripts) |
      sed -n -e '/\.d\.ts$/d' -e 's/^packed [^ ]* //p' |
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
