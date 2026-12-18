#!/usr/bin/env bash
# Checks that the build's `node`, and its `chrome` run with
# ELECTRON_RUN_AS_NODE (patch 0339), are Electron's Node on the engine's own V8
# and BoringSSL, with the V8 settings Node needs. See "Phase 2" and "Running an
# app" in docs/architecture/ELECTRON-APPS.md and src/build/args/domicile_node.gn.
#
# - **Node is the version NODE_PIN names**, and `process.versions.v8` is the
#   V8 in the checkout: a `node` built against its own V8 would report
#   another.
# - **Its crypto is BoringSSL with Electron's patches**: `ripemd160`, which
#   only Electron's BoringSSL patch exposes, hashes as it should. Its control
#   is a digest no build has, which must throw, so the check can see one
#   missing.
# - **Promise hooks are on** (`v8_enable_javascript_promise_hooks`): an
#   `AsyncLocalStorage` value survives an `await`.
# - **`chrome` runs as Node only with ELECTRON_RUN_AS_NODE**, as Electron's
#   program does: with it, the checks above hold, and an Electron app's main
#   process gets what it needs there: ICU's data (Intl formats in German),
#   the locale the environment names (LC_ALL), Node's module hooks, an
#   environment without the variable, as Electron's main process has, and a
#   child started from `process.execPath` with the variable is Node again.
#   Without it (the control), `--version` is the browser's.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
. "$ROOT/platform/core/engine/scripts/lib-engine-guard.sh"
require_engine_out

NODE="$ENGINE_OUT/node"
[ -x "$NODE" ] || {
  annotate "the build produced no node in $ENGINE_OUT; build third_party/electron_node:node"
  exit 1
}

VERSION_H="$ENGINE_DIR/v8/include/v8-version.h"
# As V8 writes its version: a patch level of 0 is left off.
v8="$(for part in MAJOR_VERSION MINOR_VERSION BUILD_NUMBER PATCH_LEVEL; do
  sed -n "s/^#define V8_$part \([0-9]*\)$/\1/p" "$VERSION_H"
done | paste -sd. | sed 's/^\([0-9]*\.[0-9]*\.[0-9]*\)\.0$/\1/')"
[ -n "$v8" ] || {
  annotate "cannot read V8's version from $VERSION_H"
  exit 1
}

want_node="$(sed -n 's/^version //p' "$ROOT/platform/core/engine/node/NODE_PIN")"

CHROME="$ENGINE_OUT/chrome"
[ -x "$CHROME" ] || {
  annotate "the build produced no chrome in $ENGINE_OUT"
  exit 1
}

# run_checks <extra> <command...>: the checks above, run by <command>, and the
# Electron app's needs when <extra> is "app".
run_checks() {
  local extra="$1"
  shift
  "$@" - "$want_node" "$v8" "$extra" <<'JS'
const [want_node, v8, extra] = process.argv.slice(2);
const crypto = require("node:crypto");
const { AsyncLocalStorage } = require("node:async_hooks");
const failures = [];
const check = (what, ok) => { if (!ok) failures.push(what); };

check(`Node should be ${want_node} and is ${process.versions.node}`,
  process.versions.node === want_node);
// The engine's V8 reports its embedder string after a dash, if any.
check(`Node should run the engine's V8 ${v8} and runs ${process.versions.v8}`,
  process.versions.v8.split("-")[0] === v8);
check("ripemd160 hashes as it should",
  crypto.createHash("ripemd160").update("").digest("hex") ===
    "9c1185a5c5e9fc54612808977ee8f548b2258d31");
let threw = false;
try { crypto.createHash("no-such-digest"); } catch { threw = true; }
check("the control: a digest no build has throws", threw);

if (extra === "app") {
  check("Intl formats with ICU's data",
    new Intl.NumberFormat("de-DE").format(1234.5) === "1.234,5");
  check("Node's module hooks are there",
    typeof require("node:module").registerHooks === "function");
  const child = require("node:child_process").spawnSync(
    process.execPath, ["-p", "process.versions.node"],
    { encoding: "utf8", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } });
  check("ELECTRON_RUN_AS_NODE is not in Node's environment, as in Electron's main process",
    process.env.ELECTRON_RUN_AS_NODE === undefined);
  check(`a child of process.execPath with ELECTRON_RUN_AS_NODE is Node: ${child.stdout}${child.stderr}`,
    child.status === 0 && child.stdout.trim() === want_node);
  const german = require("node:child_process").spawnSync(
    process.execPath, ["-p", "new Intl.NumberFormat().format(1234.5)"],
    { encoding: "utf8",
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", LC_ALL: "de_DE.UTF-8" } });
  check(`ICU's locale is the environment's: ${german.stdout}${german.stderr}`,
    german.status === 0 && german.stdout.trim() === "1.234,5");
}

const storage = new AsyncLocalStorage();
storage.run("kept", async () => {
  await new Promise((resolve) => setTimeout(resolve, 1));
  check("AsyncLocalStorage keeps its value across an await",
    storage.getStore() === "kept");
  if (failures.length) {
    console.log(failures.join("\n"));
    process.exit(1);
  }
  console.log(`Node ${process.versions.node} on V8 ${process.versions.v8}`);
});
JS
}

out="$(run_checks node "$NODE" 2>&1)" || {
  annotate "the engine's node failed: $(printf '%s' "$out" | tr '\n' ';')"
  exit 1
}
echo "node: $out"

out="$(run_checks app env ELECTRON_RUN_AS_NODE=1 "$CHROME" 2>&1)" || {
  annotate "the engine's chrome did not run as Node with ELECTRON_RUN_AS_NODE: $(printf '%s' "$out" | tr '\n' ';')"
  exit 1
}
echo "chrome as Node: $out"

# The control: without the variable, chrome is the browser, which prints its
# four-part version.
version="$(env -u ELECTRON_RUN_AS_NODE "$CHROME" --version 2>&1)" || {
  annotate "the engine's chrome --version failed without ELECTRON_RUN_AS_NODE: $version"
  exit 1
}
[[ "$version" =~ [0-9]+\.[0-9]+\.[0-9]+\.[0-9]+ && "$version" != v* ]] || {
  annotate "the engine's chrome without ELECTRON_RUN_AS_NODE is not the browser: $version"
  exit 1
}
echo "chrome without ELECTRON_RUN_AS_NODE: $version"
