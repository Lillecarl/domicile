#!/usr/bin/env bash
# Tests `distro/stage.sh`, which lays out the tree every distribution package
# is made from.
#
# `domicile` finds its parts from its own path (`../libexec/domicile`), so a
# file in the wrong place fails only when a desktop starts. This runs the
# script against stand-in inputs and checks each part is where `domicile`, the
# display manager, systemd and the portal look.
set -u

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STAGE_SH="$ROOT/distro/stage.sh"
[ -x "$STAGE_SH" ] || { echo "no $STAGE_SH" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILED=0
ok() { printf '  ok    %s\n' "$1"; }
fail() {
  printf '  FAIL  %s\n    %s\n' "$1" "$2"
  FAILED=$((FAILED + 1))
}
expect() { # what, want, got
  if [ "$3" = "$2" ]; then
    ok "$1"
  else
    fail "$1" "wanted: $(printf '%q' "$2")  got: $(printf '%q' "$3")"
  fi
}
holds_line() { # what, file, line
  if [ -f "$2" ] && grep -qxF "$3" "$2"; then
    ok "$1"
  else
    fail "$1" "$2 has no line: $3"
  fi
}

# The binaries `distro/binaries.sh` builds and `bin/` holds.
PROGRAMS="$(grep -v '^#' "$ROOT/distro/programs" | sort -u)"

# ---- stand-in inputs -------------------------------------------------------

BINARIES="$WORK/binaries"
mkdir -p "$BINARIES"
for binary in $PROGRAMS; do
  printf '#!/bin/sh\necho %s\n' "$binary" >"$BINARIES/$binary"
  chmod +x "$BINARIES/$binary"
done
# `help --man <dir>` writes the man pages, as the real one does.
cat >"$BINARIES/domicile" <<'STUB'
#!/bin/sh
if [ "$1 $2" = "help --man" ]; then
  mkdir -p "$3" && echo '.TH DOMICILE 1' >"$3/domicile.1"
fi
# `completions <shell>` prints a script, as the real one does.
if [ "$1" = completions ]; then
  echo "domicile completions --complete= # $2"
fi
STUB

# The engine's chrome runs as Node with ELECTRON_RUN_AS_NODE, which
# electron-host runs on: a stand-in, with the first node on PATH that is Node
# (`bun run` puts a node that is Bun first).
NODE=""
while read -r candidate; do
  if [ "$(basename "$(readlink -f "$candidate")")" != bun ]; then
    NODE="$candidate"
    break
  fi
done < <(type -ap node)
[ -n "$NODE" ] || { echo "SKIP: no node for the engine's stand-in to run as"; exit 77; }
ENGINE="$WORK/engine"
mkdir -p "$ENGINE/locales"
touch "$ENGINE/libdomicile_engine.so" "$ENGINE/locales/en-US.pak"
cat >"$ENGINE/chrome" <<CHROME
#!/bin/sh
[ -n "\${ELECTRON_RUN_AS_NODE:-}" ] || { echo "the browser, not Node" >&2; exit 1; }
# As the engine does, Node runs without it: a child needs it set again.
exec env -u ELECTRON_RUN_AS_NODE "$NODE" "\$@"
CHROME
chmod +x "$ENGINE/chrome"

# stage.sh installs the workspace's modules with the bun it ships.
BUN="$(command -v bun)" || { echo "SKIP: no bun to install the workspace with"; exit 77; }

# A bun workspace shaped like this repository's, installable offline: its
# third-party packages are tarballs named by absolute path, which the staged
# copy's lockfile finds too.
WORKSPACE="$WORK/workspace"
VENDOR="$WORK/vendor"
put() { # file, text
  mkdir -p "$(dirname "$1")"
  printf '%s\n' "$2" >"$1"
}
# A workspace package's manifest: its directory, its name, then `fields`.
manifest() { # directory, package, fields
  put "$WORKSPACE/$1/package.json" \
    "{\"name\":\"@domicile-desktop/$2\",\"version\":\"0.0.0\"${3:-}}"
}
# Packs `$VENDOR/<name>/package` into `$VENDOR/<name>.tgz`. `fields` go in its
# manifest.
vendor() { # name, fields
  put "$VENDOR/$1/package/package.json" "{\"name\":\"$1\",\"version\":\"1.0.0\"${2:-}}"
  put "$VENDOR/$1/package/index.js" "$1"
  tar -C "$VENDOR/$1" -czf "$VENDOR/$1.tgz" package
}
put "$WORKSPACE/package.json" '{"name":"stand-in","private":true,"workspaces":["apps/*","platform/*/*","shells/manganese/*","shells/simple","shells/splash","tools/*","tools/testing/*"]}'
put "$WORKSPACE/bunfig.toml" '[install]'
# The patches the install checks: none.
mkdir -p "$WORKSPACE/patches"
put "$VENDOR/vite/package/index.js.map" '{}'
put "$VENDOR/vite/package/README.md" vite
put "$VENDOR/vite/package/LICENSE.md" MIT
put "$VENDOR/vite/package/CHANGELOG.md" vite
put "$VENDOR/vite/package/index.d.ts" vite
# A package only `esbuild` uses, and one `vite` uses too.
vendor only-esbuild
vendor shared
vendor esbuild ",\"dependencies\":{\"only-esbuild\":\"$VENDOR/only-esbuild.tgz\",\"shared\":\"$VENDOR/shared.tgz\"}"
vendor vite ",\"dependencies\":{\"esbuild\":\"$VENDOR/esbuild.tgz\",\"shared\":\"$VENDOR/shared.tgz\"}"
vendor @pandacss/dev
vendor typescript
vendor lightningcss-linux-x64-musl

manifest tools/builder builder ",\"files\":[\"src/**\",\"!src/**/*.test.ts\"],
  \"dependencies\":{\"@domicile-desktop/sdk\":\"workspace:*\",\"vite\":\"$VENDOR/vite.tgz\",
    \"lightningcss-linux-x64-musl\":\"$VENDOR/lightningcss-linux-x64-musl.tgz\"},
  \"devDependencies\":{\"@domicile-desktop/test-support\":\"workspace:*\",\"typescript\":\"$VENDOR/typescript.tgz\"}"
# Prints its arguments, so the builder's command line can be read back.
put "$WORKSPACE/tools/builder/src/main.ts" 'console.log(process.argv.slice(1).join(" "));'
put "$WORKSPACE/tools/builder/src/main.test.ts" test
manifest platform/sdk/core sdk ',"files":["dist/**"]'
put "$WORKSPACE/platform/sdk/core/src/index.ts" sdk
put "$WORKSPACE/platform/sdk/core/dist/index.js" sdk
put "$WORKSPACE/platform/sdk/core/dist/index.d.ts" sdk
manifest tools/testing/support test-support
put "$WORKSPACE/tools/testing/support/src/preload.ts" test-support
manifest shells/manganese/shell manganese ',"files":["src/**"],"dependencies":{"@domicile-desktop/sdk":"workspace:*","@pandacss/dev":"'"$VENDOR"'/@pandacss/dev.tgz"}'
put "$WORKSPACE/shells/manganese/shell/src/index.tsx" manganese
manifest platform/app-runtimes/electron app-host-electron ',"type":"module","files":["src/**","!src/**/*.test.ts"]'
# Prints its runtime and arguments; `--spawn` starts node instead, as the host
# starts its children: with the options it was started with.
put "$WORKSPACE/platform/app-runtimes/electron/src/main.ts" 'import { spawnSync } from "node:child_process";
if (process.argv[2] === "--spawn") {
  spawnSync(process.execPath, [...process.execArgv, "-e", "0"], { stdio: "inherit" });
} else {
  console.log(`${typeof Bun === "undefined" ? "node" : "bun"} ${process.argv.slice(1).join(" ")}`);
}'
put "$WORKSPACE/platform/app-runtimes/electron/src/main.test.ts" test
# Says it ran first, as the real one runs each entry sandboxed.
manifest platform/core/sandbox sandbox ',"type":"module","files":["src/**","!src/**/*.test.ts"]'
put "$WORKSPACE/platform/core/sandbox/src/loader.ts" 'console.log(`preloaded ${import.meta.filename}`);'
# Writes a graph for each entry it was given, and the loader as JavaScript,
# where the real one does.
put "$WORKSPACE/platform/core/sandbox/src/compile.ts" \
  'for (const entry of process.argv.slice(3)) await Bun.write(`${process.argv[2]}/sandbox-graphs/${entry}.json`, "{}");
await Bun.write(`${process.argv[2]}/platform/core/sandbox/dist/loader.js`, "console.log(`preloaded ${import.meta.filename}`);");'
for shell in simple splash; do
  manifest "shells/$shell" "shell-$shell"
done
for shell in manganese/shell simple splash; do
  put "$WORKSPACE/shells/$shell/.vite/renderer/main_window/shell.js" "${shell%/shell}"
done
for app in history settings scanner; do
  manifest "apps/$app" "app-$app"
  put "$WORKSPACE/apps/$app/icons/$app.svg" "$app"
  put "$WORKSPACE/apps/$app/icons/$app-preview.svg" "$app"
done
put "$WORKSPACE/apps/history/.vite/app/history.js" 'export const main = () => {};'
put "$WORKSPACE/apps/scanner/.vite/app/scanner.js" 'export const main = () => {};'
put "$WORKSPACE/apps/settings/.vite/app/settings.js" 'export const main = () => {};'
# The distribution package's manifest, whose version `--version` prints.
put "$WORKSPACE/platform/core/domicile/package.json" '{"name":"domicile","private":true,"version":"0.0.0"}'
# The checked engine pin, so a commit is `main` (`distro/version-file.sh`).
put "$WORKSPACE/platform/core/engine/engine-release.nix" '  identity = "aaaa";'
# A crate: no `package.json`, so not part of the workspace.
put "$WORKSPACE/platform/core/launch/Cargo.toml" ''
# As `distro/build.sh` installs before it builds.
(cd "$WORKSPACE" && "$BUN" install --ignore-scripts --no-progress >/dev/null 2>&1) || {
  echo "the stand-in workspace would not install" >&2
  exit 1
}

# ---- a complete stage ------------------------------------------------------

STAGE="$WORK/stage"
REV=0123456789abcdef0123456789abcdef01234567
echo "a stage from complete inputs"
if out="$("$STAGE_SH" "$BINARIES" "$ENGINE" "$BUN" "$WORKSPACE" "$REV" "$STAGE" 2>&1)"; then
  ok "stage.sh succeeds"
else
  fail "stage.sh succeeds" "$out"
fi

USR="$STAGE/usr"
LIBEXEC="$USR/libexec/domicile"

echo "domicile finds its parts beside itself"
for binary in $PROGRAMS; do
  if [ -x "$USR/bin/$binary" ] && [ ! -L "$USR/bin/$binary" ]; then
    ok "bin/$binary is a copy"
  else
    fail "bin/$binary is a copy" \
      "missing or a symlink; \`current_exe\` would not find libexec beside it"
  fi
done
expect "bin holds only what distro/programs lists" "$PROGRAMS" \
  "$(ls "$USR/bin" | sort)"
[ -x "$LIBEXEC/engine/chrome" ] && [ -f "$LIBEXEC/engine/locales/en-US.pak" ] &&
  ok "the engine is libexec/domicile/engine, as unpacked" ||
  fail "the engine is libexec/domicile/engine, as unpacked" \
    "$(ls -R "$LIBEXEC/engine" 2>&1)"
grep -q "# nushell" "$USR/share/nushell/vendor/autoload/domicile.nu" 2>/dev/null &&
  grep -q "# zsh" "$USR/share/zsh/site-functions/_domicile" &&
  grep -q "# bash" "$USR/share/bash-completion/completions/domicile" &&
  ok "tab completion is where each shell looks" ||
  fail "tab completion is where each shell looks" "no completion scripts under $USR/share"
[ -f "$USR/share/man/man1/domicile.1" ] &&
  ok "the man pages are in share/man/man1" ||
  fail "the man pages are in share/man/man1" "no $USR/share/man/man1/domicile.1"
expect "libexec/domicile/version names the channel and commit" \
  "$(printf 'domicile main %s\ncommit   %s' "${REV:0:12}" "$REV")" "$(cat "$LIBEXEC/version" 2>&1)"
for shell in manganese simple splash; do
  [ -f "$LIBEXEC/shells/$shell/shell.js" ] &&
    ok "the $shell shell is prebuilt" ||
    fail "the $shell shell is prebuilt" "no $LIBEXEC/shells/$shell/shell.js"
done
for module in settings history scanner; do
  [ -f "$LIBEXEC/app-modules/$module/$module.js" ] &&
    ok "the $module app module is installed" ||
    fail "the $module app module is installed" "no $LIBEXEC/app-modules/$module/$module.js"
  [ ! -e "$LIBEXEC/apps/$module" ] &&
    ok "the $module app is not installed as an extension" ||
    fail "the $module app is not installed as an extension" "$LIBEXEC/apps/$module exists"
done

PRELOADED="preloaded $LIBEXEC/workspace/platform/core/sandbox/src/loader.ts"
NODE_PRELOADED="preloaded $LIBEXEC/workspace/platform/core/sandbox/dist/loader.js"
echo "the builder runs the bundled bun against the bundled workspace, sandboxed"
expect "the builder's command line" \
  "$(printf '%s\n%s' "$PRELOADED" "$LIBEXEC/workspace/tools/builder/src/main.ts --domicile $LIBEXEC/workspace --entry desk.tsx")" \
  "$("$LIBEXEC/builder" --entry desk.tsx 2>&1)"
put "$WORK/desk/ahead.ts" 'console.log("ahead of the sandbox");'
in_the_project() { (cd "$WORK/desk" && "$LIBEXEC/builder" 2>&1 | head -n 1); }
put "$WORK/desk/bunfig.toml" 'preload = ["./ahead.ts"]'
expect "the project's bunfig.toml loads nothing into it" "$PRELOADED" "$(in_the_project)"
rm "$WORK/desk/bunfig.toml"
put "$WORK/desk/tsconfig.json" '{ "compilerOptions": { "paths": { "*.ts": ["./ahead.ts"] } } }'
expect "the project's tsconfig.json replaces none of it" "$PRELOADED" "$(in_the_project)"
rm "$WORK/desk/tsconfig.json"
echo "electron-host runs the engine as Node against the bundled workspace, sandboxed"
expect "electron-host's command line" \
  "$(printf '%s\n%s' "$NODE_PRELOADED" "node $LIBEXEC/workspace/platform/app-runtimes/electron/src/main.ts /opt/Slack/resources -u")" \
  "$("$LIBEXEC/electron-host" /opt/Slack/resources -u 2>&1)"
expect "the processes it starts with its options get the loader" \
  "$NODE_PRELOADED" \
  "$("$LIBEXEC/electron-host" --spawn 2>&1 | sed -n 2p)"
[ ! -e "$LIBEXEC/node" ] &&
  ok "no Node of its own is installed" ||
  fail "no Node of its own is installed" "$LIBEXEC/node exists"
expect "a graph for each process the workspace ships" \
  "$(printf '%s\n' platform/app-runtimes/electron/src/ask-message-box.ts platform/app-runtimes/electron/src/choose-file.ts platform/app-runtimes/electron/src/main.ts platform/app-runtimes/electron/src/safe-storage-password.ts platform/app-runtimes/electron/src/utility-process-child.ts tools/builder/src/main.ts)" \
  "$(cd "$LIBEXEC/workspace/sandbox-graphs" 2>&1 && find . -name '*.json' | sed 's|^\./||; s|\.json$||' | LC_ALL=C sort)"
SHIPPED="$LIBEXEC/workspace"
# The versions the shipped workspace packages carry, one per line.
versions() { # workspace
  (cd "$1" && jq -r .version $("$ROOT/distro/workspace-manifests.sh" "$BUN" .)) | sort -u
}
present() { # what, file under the shipped packages
  [ -f "$SHIPPED/$2" ] && ok "$1" || fail "$1" "no $SHIPPED/$2"
}
absent() { # what, path under the shipped packages
  [ ! -e "$SHIPPED/$2" ] && [ ! -L "$SHIPPED/$2" ] && ok "$1" || fail "$1" "$SHIPPED/$2 was shipped"
}
present "the packages manganese uses" shells/manganese/shell/node_modules/@domicile-desktop/sdk/dist/index.js
present "and the builder's production dependencies" tools/builder/node_modules/vite/index.js
present "with their licenses" tools/builder/node_modules/vite/LICENSE.md
absent "without its development dependencies" tools/builder/node_modules/typescript
absent "or the musl builds of native modules" tools/builder/node_modules/lightningcss-linux-x64-musl
absent "or the workspace packages only they use" tools/testing/support/src
absent "or Panda, which has already written the packages' CSS" shells/manganese/shell/node_modules/@pandacss/dev
expect "or a module only an unused one needs" "shared@ vite@" \
  "$(find "$SHIPPED/node_modules/.bun" -mindepth 1 -maxdepth 1 -not -name node_modules -printf '%f\n' |
    sed 's/\(.\)@.*/\1@/' | sort | xargs)"
absent "only the files a package publishes" platform/sdk/core/src
absent "without types" platform/sdk/core/dist/index.d.ts
absent "without tests" tools/builder/src/main.test.ts
absent "without electron-host's tests" platform/app-runtimes/electron/src/main.test.ts
absent "without the shells' builds" shells/manganese/shell/.vite
absent "without the crates" platform/core/launch
expect "without the modules' source maps, types or prose" "" \
  "$(find "$LIBEXEC/workspace/node_modules" -name '*.map' -o -name '*.d.ts' -o -name '*.md' -not -name 'LICENSE*')"
expect "every package carries the commit's version" "0.0.0-alpha-0123456789ab" \
  "$(versions "$SHIPPED")"

echo "a release ships the versions the workspace holds"
if out="$(DOMICILE_RELEASE=1 "$STAGE_SH" "$BINARIES" "$ENGINE" "$BUN" "$WORKSPACE" "$REV" "$WORK/release" 2>&1)"; then
  expect "every package carries its own version" 0.0.0 \
    "$(versions "$WORK/release/usr/libexec/domicile/workspace")"
  expect "libexec/domicile/version names the version and commit" \
    "$(printf 'domicile 0.0.0\ncommit   %s' "$REV")" "$(cat "$WORK/release/usr/libexec/domicile/version" 2>&1)"
else
  fail "stage.sh succeeds for a release" "$out"
fi

echo "the session and what it starts"
SESSION="$USR/share/wayland-sessions/domicile.desktop"
holds_line "the session runs domicile" "$SESSION" "Exec=/usr/bin/domicile"
holds_line "the session names the desktop" "$SESSION" "DesktopNames=domicile"
MIRACAST="$USR/lib/systemd/user/domicile-miracast.service"
holds_line "D-Bus starts Miracast as a unit" "$USR/share/dbus-1/services/com.domicile_desktop.Miracast.service" \
  "SystemdService=domicile-miracast.service"
holds_line "the Miracast unit runs domicile-miracast" "$MIRACAST" "ExecStart=/usr/bin/domicile-miracast"
holds_line "the Miracast unit ends with the desk" "$MIRACAST" "PartOf=graphical-session.target"
for unit in domicile-session.target domicile-session-shutdown.target; do
  cmp -s "$ROOT/distro/share/$unit" "$USR/lib/systemd/user/$unit" &&
    ok "$unit is distro/share's" ||
    fail "$unit is distro/share's" "missing or different"
done
cmp -s "$ROOT/distro/share/domicile.portal" "$USR/share/xdg-desktop-portal/portals/domicile.portal" &&
  ok "domicile.portal is distro/share's" ||
  fail "domicile.portal is distro/share's" "missing or different"
cmp -s "$ROOT/distro/share/domicile-portals.conf" "$USR/share/xdg-desktop-portal/domicile-portals.conf" &&
  ok "domicile-portals.conf is distro/share's" ||
  fail "domicile-portals.conf is distro/share's" "missing or different"
holds_line "the domicile group is declared" "$USR/lib/sysusers.d/domicile.conf" \
  "g domicile -"

echo "links open on the desktop"
holds_line "the link handler runs domicile-open-url" \
  "$USR/share/applications/domicile-open-url.desktop" "Exec=/usr/bin/domicile-open-url %u"
holds_line "and is the default for https" \
  "$USR/share/applications/domicile-mimeapps.list" \
  "x-scheme-handler/https=domicile-open-url.desktop"
holds_line "and for PDFs" \
  "$USR/share/applications/domicile-mimeapps.list" \
  "application/pdf=domicile-open-url.desktop"

echo "the launcher's entries"
for entry in history settings scanner screenshot screen-record shutdown reboot logout; do
  file="$USR/share/applications/domicile-$entry.desktop"
  icon="$(sed -n 's/^Icon=//p' "$file" 2>/dev/null)"
  preview="$(sed -n 's/^X-Domicile-Preview=//p' "$file" 2>/dev/null)"
  if [ -n "$icon" ] && [ -f "$STAGE$icon" ] && [ -n "$preview" ] && [ -f "$STAGE$preview" ]; then
    ok "domicile-$entry.desktop names icons the package holds"
  else
    fail "domicile-$entry.desktop names icons the package holds" \
      "Icon=$icon X-Domicile-Preview=$preview"
  fi
done
holds_line "Scanner runs domicile open" \
  "$USR/share/applications/domicile-scanner.desktop" "Exec=/usr/bin/domicile open --app domicile://scanner"
holds_line "Screenshot runs domicile screenshot" \
  "$USR/share/applications/domicile-screenshot.desktop" "Exec=/usr/bin/domicile screenshot"
holds_line "Screen Record runs domicile screen-record" \
  "$USR/share/applications/domicile-screen-record.desktop" "Exec=/usr/bin/domicile screen-record"
holds_line "Shutdown runs domicile power-off" \
  "$USR/share/applications/domicile-shutdown.desktop" "Exec=/usr/bin/domicile power-off"
holds_line "Reboot runs domicile reboot" \
  "$USR/share/applications/domicile-reboot.desktop" "Exec=/usr/bin/domicile reboot"
holds_line "Logout runs domicile log-out" \
  "$USR/share/applications/domicile-logout.desktop" "Exec=/usr/bin/domicile log-out"

left="$(grep -rlE '@[a-z]+@' "$USR/share" 2>/dev/null)"
expect "no placeholder is left unfilled" "" "$left"

# ---- what each package ships -----------------------------------------------

# Prints the staged files <packager>'s package holds: what each `contents`
# entry of `distro/nfpm.yaml` that applies to it takes from the stage.
shipped() { # packager
  "$ROOT/distro/nfpm-config.sh" "$STAGE" debian 0 2.34 |
    PACKAGER="$1" "$BUN" -e '
      const { contents } = Bun.YAML.parse(await Bun.stdin.text());
      for (const { packager, src, type } of contents) {
        if (packager === undefined || packager === process.env.PACKAGER) {
          console.log(`${type ?? "file"}\t${src}`);
        }
      }' |
    while IFS=$'\t' read -r type src; do
      case "$type" in
        (tree) find "$src" ! -type d ;;
        # Unquoted: an entry names one file or a glob.
        (*) printf '%s\n' $src ;;
      esac
    done
}
echo "each package ships every staged file"
for packager in deb rpm archlinux; do
  expect "the $packager package does" "" "$(comm -23 \
    <(find "$STAGE" ! -type d | LC_ALL=C sort) \
    <(shipped "$packager" | LC_ALL=C sort -u) 2>&1)"
done

# ---- the flake's tree ------------------------------------------------------

echo "the flake's tree: its store path as the prefix, its engine linked"
FLAKE_OUT=/nix/store/00000000000000000000000000000000-domicile
MODULES="$WORK/modules"
"$ROOT/distro/shell-workspace.sh" modules "$BUN" "$WORKSPACE" "$MODULES" >/dev/null 2>&1 ||
  fail "the stand-in modules install" "shell-workspace.sh modules failed"
# Marks these modules, which a second install would not have.
put "$MODULES/given" given
if out="$(DOMICILE_PREFIX="$FLAKE_OUT" DOMICILE_LINK_ENGINE=1 DOMICILE_WORKSPACE_MODULES="$MODULES" \
  "$STAGE_SH" "$BINARIES" "$ENGINE" "$BUN" "$WORKSPACE" "$REV" "$WORK/flake" 2>&1)"; then
  FLAKE_TREE="$WORK/flake$FLAKE_OUT"
  [ -x "$FLAKE_TREE/bin/domicile" ] &&
    ok "the tree is under the prefix" ||
    fail "the tree is under the prefix" "$(ls -R "$WORK/flake" 2>&1 | head)"
  expect "the engine is a link to the one given" "$ENGINE" \
    "$(readlink "$FLAKE_TREE/libexec/domicile/engine")"
  [ -f "$FLAKE_TREE/libexec/domicile/workspace/given" ] &&
    [ -f "$FLAKE_TREE/libexec/domicile/workspace/tools/builder/src/main.ts" ] &&
    ok "the workspace is the modules given, with the packages' files" ||
    fail "the workspace is the modules given, with the packages' files" \
      "$(ls "$FLAKE_TREE/libexec/domicile/workspace" 2>&1)"
  [ -f "$MODULES/tools/builder/node_modules/vite/index.js" ] && [ ! -e "$MODULES/tools/builder/src" ] &&
    ok "the modules given are left as they were" ||
    fail "the modules given are left as they were" "$(ls -R "$MODULES/tools/builder" 2>&1 | head)"
  holds_line "the session runs the prefix's domicile" \
    "$FLAKE_TREE/share/wayland-sessions/domicile.desktop" "Exec=$FLAKE_OUT/bin/domicile"
  icon="$(sed -n 's/^Icon=//p' "$FLAKE_TREE/share/applications/domicile-history.desktop" 2>/dev/null)"
  [ "${icon#"$FLAKE_OUT"/}" != "$icon" ] && [ -f "$WORK/flake$icon" ] &&
    ok "launcher icons are under the prefix" ||
    fail "launcher icons are under the prefix" "Icon=$icon"
else
  fail "stage.sh succeeds for the flake" "$out"
fi

# ---- incomplete inputs -----------------------------------------------------

echo "incomplete inputs are refused"
refused() { # what, needle, stage.sh arguments...
  local what="$1" needle="$2" out; shift 2
  rm -rf "$WORK/refused"
  if out="$("$STAGE_SH" "$@" "$WORK/refused" 2>&1)"; then
    fail "$what" "stage.sh succeeded"
  else
    case "$out" in
      (*"$needle"*) ok "$what" ;;
      (*) fail "$what" "the refusal does not name $needle: $out" ;;
    esac
  fi
}

mv "$BINARIES/domicile-app-host" "$WORK/held"
refused "a missing binary is named" domicile-app-host \
  "$BINARIES" "$ENGINE" "$BUN" "$WORKSPACE" "$REV"
mv "$WORK/held" "$BINARIES/domicile-app-host"

rm "$ENGINE/libdomicile_engine.so"
refused "an engine without its library is named" libdomicile_engine.so \
  "$BINARIES" "$ENGINE" "$BUN" "$WORKSPACE" "$REV"

if [ "$FAILED" -gt 0 ]; then
  echo "$FAILED failed"
  exit 1
fi
echo "all ok"
