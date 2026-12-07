#!/usr/bin/env bash
# Lays out the `/usr` tree every distribution package is made from.
#
#   distro/stage.sh <binaries> <engine> <bun> <workspace> <rev> <stage>
#
# - <binaries>: the Rust binaries `distro/binaries.sh` builds.
# - <engine>: the engine release, unpacked: the directory holding `chrome`.
# - <bun>: the bun binary the shell builder runs with. It also installs the
# - <workspace>: a checkout after `distro/build.sh`'s workspace build.
# - <rev>: <workspace>'s commit, whose version the shipped packages carry,
#   unless `DOMICILE_RELEASE=1`, when they carry their own.
# - <stage>: created; `<stage>/usr` is the tree.
#
# `domicile` finds every part beside itself in this layout
# (docs/architecture/THE-DOMICILE-BINARY.md). The distribution packages and
# the flake's `.#domicile` (`distro/nix/package.nix`) are both this tree.
# Machine configuration (PAM, limits, AppArmor) differs by distribution and is
# in `distro/nfpm.yaml`.
#
# What the flake sets, and the default without it:
#
# - `DOMICILE_PREFIX`: where the tree is installed, so the paths written into
#   it are right. `/usr`; the flake's is its store path. The tree is
#   `<stage><prefix>`.
# - `DOMICILE_LINK_ENGINE=1`: links <engine> instead of copying it. The flake's
#   engine is its own store path.
# - `DOMICILE_WORKSPACE_MODULES`: the builder's production modules, installed
#   already. Without it they are installed here, which needs the network the
#   flake's build has not got.
# - `DOMICILE_DOCS_FROM`: a `domicile` this machine runs, which writes the man
#   pages and tab completion. The staged one; a cross build's cannot run here.
# - `DOMICILE_BUILD_BUN`: a bun this machine runs, which lays out the
#   workspace. <bun>, which is shipped; a cross build's cannot run here.
set -euo pipefail

[ "$#" -eq 6 ] || {
  echo "usage: stage.sh <binaries> <engine> <bun> <workspace> <rev> <stage>" >&2
  exit 2
}
BINARIES="$1"
ENGINE="$2"
BUN="$3"
WORKSPACE="$4"
REV="$5"
STAGE="$6"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

mapfile -t PROGRAMS < <(grep -v '^#' "$ROOT/distro/programs")
SHELLS=(manganese simple splash)
# Where shell `name` lives: manganese's is one of its packages.
shell_dir() { # name
  case "$1" in
    manganese) echo shells/manganese/shell ;;
    *) echo "shells/$1" ;;
  esac
}
APP_MODULES=(settings history scanner)
# The entry of each process the workspace ships: the builder's on Bun, the
# Electron host's on the engine's Node.
SANDBOXED=(
  tools/builder/src/main.ts
  platform/app-runtimes/electron/src/main.ts
  platform/app-runtimes/electron/src/ask-message-box.ts
  platform/app-runtimes/electron/src/choose-file.ts
  platform/app-runtimes/electron/src/safe-storage-password.ts
  platform/app-runtimes/electron/src/utility-process-child.ts
)

# What `domicile` resolves at run time, and where `PREFIX` puts it.
PREFIX="${DOMICILE_PREFIX:-/usr}"
USR="$STAGE$PREFIX"
LIBEXEC="$USR/libexec/domicile"
ICONS="$PREFIX/share/domicile/icons"

# Fails naming `what` if `path` is missing.
need() { # path, what
  [ -e "$1" ] || {
    echo "stage.sh: no $2 at $1" >&2
    exit 1
  }
}

for program in "${PROGRAMS[@]}"; do
  need "$BINARIES/$program" "binary $program"
done
# The files the flake's engine (`distro/nix/engine.nix`) checks for.
for file in chrome libdomicile_engine.so; do
  need "$ENGINE/$file" "engine file $file"
done
for shell in "${SHELLS[@]}"; do
  need "$WORKSPACE/$(shell_dir "$shell")/.vite/renderer/main_window/shell.js" \
    "built $shell shell"
done
for module in "${APP_MODULES[@]}"; do
  need "$WORKSPACE/apps/$module/.vite/app/$module.js" "built $module app"
done
need "$BUN" "bun"
BUILD_BUN="${DOMICILE_BUILD_BUN:-$BUN}"

rm -rf "$STAGE"
mkdir -p "$USR/bin" "$LIBEXEC/shells" "$LIBEXEC/app-modules"

# Copies, not symlinks: `domicile` finds its siblings from `current_exe`.
for program in "${PROGRAMS[@]}"; do
  install -m 755 "$BINARIES/$program" "$USR/bin/$program"
done

# `man domicile` and `man domicile-<command>`.
DOCS_FROM="${DOMICILE_DOCS_FROM:-$USR/bin/domicile}"
"$DOCS_FROM" help --man "$USR/share/man/man1"

# Tab completion for each shell.
"$ROOT/distro/install-completions.sh" "$DOCS_FROM" "$USR/share"

# Unmodified. On a distribution, `libEGL.so.1` and the GSettings schemas are on
# the default paths, so the engine needs no wrapper. The flake's engine has one
# (`distro/nix/engine.nix`).
if [ "${DOMICILE_LINK_ENGINE:-}" = 1 ]; then
  ln -s "$ENGINE" "$LIBEXEC/engine"
else
  cp -a "$ENGINE" "$LIBEXEC/engine"
fi

# What `domicile --version` prints first.
"$ROOT/distro/version-file.sh" "$WORKSPACE" "$REV" >"$LIBEXEC/version"

install -m 755 "$BUN" "$LIBEXEC/bun"
install -m 755 "$ROOT/distro/builder" "$LIBEXEC/builder"
install -m 755 "$ROOT/distro/electron-host" "$LIBEXEC/electron-host"

# What the builder and `electron-host` need.
if [ -n "${DOMICILE_WORKSPACE_MODULES:-}" ]; then
  cp -a "$DOMICILE_WORKSPACE_MODULES" "$LIBEXEC/workspace"
  chmod -R u+w "$LIBEXEC/workspace"
else
  "$ROOT/distro/shell-workspace.sh" modules "$BUILD_BUN" "$WORKSPACE" "$LIBEXEC/workspace"
fi
"$ROOT/distro/shell-workspace.sh" files "$BUILD_BUN" "$WORKSPACE" "$LIBEXEC/workspace"
# A release ships the versions changesets gave the packages.
if [ "${DOMICILE_RELEASE:-}" != 1 ]; then
  mapfile -t SHIPPED < <("$ROOT/distro/workspace-manifests.sh" "$BUILD_BUN" "$LIBEXEC/workspace")
  "$ROOT/distro/stamp-version.sh" "$REV" "${SHIPPED[@]/#/$LIBEXEC/workspace/}" >/dev/null
fi

# Each package of the processes the workspace ships runs in its own
# compartment, from this graph (platform/core/sandbox). The checkout's
# compiler, since the shipped workspace has only what runs.
"$BUN" "$WORKSPACE/platform/core/sandbox/src/compile.ts" "$LIBEXEC/workspace" "${SANDBOXED[@]}"

for shell in "${SHELLS[@]}"; do
  cp -a "$WORKSPACE/$(shell_dir "$shell")/.vite/renderer/main_window" \
    "$LIBEXEC/shells/$shell"
done
for module in "${APP_MODULES[@]}"; do
  cp -a "$WORKSPACE/apps/$module/.vite/app" "$LIBEXEC/app-modules/$module"
done

# Fills `@bin@`, `@icon@` and `@preview@` in a template from `distro/share/`.
fill() { # template, destination, icon name
  local icon="${3:-}"
  mkdir -p "$(dirname "$2")"
  sed -e "s|@bin@|$PREFIX/bin|g" \
    -e "s|@icon@|$ICONS/$icon.svg|g" \
    -e "s|@preview@|$ICONS/$icon-preview.svg|g" \
    "$1" >"$2"
}

fill "$ROOT/distro/share/domicile-session.desktop" "$USR/share/wayland-sessions/domicile.desktop"
fill "$ROOT/distro/share/domicile-open-url.desktop" "$USR/share/applications/domicile-open-url.desktop"
install -D -m 644 "$ROOT/distro/share/domicile-mimeapps.list" \
  "$USR/share/applications/domicile-mimeapps.list"

# The launcher's entries for Domicile's own programs.
mkdir -p "$STAGE$ICONS"
launcher() { # id, directory holding <id>.svg and <id>-preview.svg
  cp "$2/$1.svg" "$2/$1-preview.svg" "$STAGE$ICONS/"
  fill "$ROOT/distro/share/launcher/domicile-$1.desktop" \
    "$USR/share/applications/domicile-$1.desktop" "$1"
}
launcher history "$WORKSPACE/apps/history/icons"
launcher settings "$WORKSPACE/apps/settings/icons"
launcher scanner "$WORKSPACE/apps/scanner/icons"
launcher screenshot "$ROOT/distro/share/launcher"
launcher screen-record "$ROOT/distro/share/launcher"
launcher shutdown "$ROOT/distro/share/launcher"
launcher reboot "$ROOT/distro/share/launcher"
launcher logout "$ROOT/distro/share/launcher"

fill "$ROOT/distro/share/com.domicile_desktop.Miracast.service" \
  "$USR/share/dbus-1/services/com.domicile_desktop.Miracast.service"
fill "$ROOT/distro/share/domicile-miracast.service" \
  "$USR/lib/systemd/user/domicile-miracast.service"

install -D -m 644 "$ROOT/distro/share/domicile.portal" \
  "$USR/share/xdg-desktop-portal/portals/domicile.portal"
install -D -m 644 "$ROOT/distro/share/domicile-portals.conf" \
  "$USR/share/xdg-desktop-portal/domicile-portals.conf"
install -D -m 644 "$ROOT/distro/share/domicile-session.target" \
  "$USR/lib/systemd/user/domicile-session.target"
install -D -m 644 "$ROOT/distro/share/domicile-session-shutdown.target" \
  "$USR/lib/systemd/user/domicile-session-shutdown.target"
install -D -m 644 "$ROOT/distro/sysusers.conf" "$USR/lib/sysusers.d/domicile.conf"

install -D -m 644 "$ROOT/LICENSE" "$USR/share/doc/domicile/LICENSE"
install -D -m 644 "$ROOT/platform/core/engine/LICENSE.chromium" \
  "$USR/share/doc/domicile/LICENSE.chromium"
