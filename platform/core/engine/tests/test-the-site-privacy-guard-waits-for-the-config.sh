#!/usr/bin/env bash
# Tests that `guard-site-privacy.js` loads its first page only once the desk's
# config has reached the engine.
#
# The shell runs once its document parses, which can be before the
# compositor's `browser_profiles`, and so the block list, arrive. A page
# loaded before them is checked by no blocker: on CI the first page loaded
# its listed script and the guard failed as if blocking were broken (jobs
# 143911637863 and 144065774274).
#
# Runs the guard's own `HostShell` under bun, against a fake host that lists
# the engine's own default profiles, then, or never, the config's.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SHELL_JS="$ROOT/platform/core/engine/scripts/guard-site-privacy.js"
[ -f "$SHELL_JS" ] || {
  echo "no guard shell at $SHELL_JS" >&2
  exit 1
}
command -v bun >/dev/null || {
  echo "SKIP: no bun, which runs the guard's shell"
  exit 77
}

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cp "$SHELL_JS" "$WORK/shell.mjs"
cat >"$WORK/run.mjs" <<'JS'
import { HostShell } from "./shell.mjs";

// argv: what the host does, in order, each `config` (the engine lists the
// config's profiles) or `defaults` (it lists its own again). Prints what
// happened, in order: each event, and each page a <webview> was sent to.
const steps = process.argv.slice(2);

const happened = [];
globalThis.console = { log: () => undefined };
globalThis.location = {
  search: "?configured=Guarded&page=http://127.0.0.1:1/page&leavings=1",
};
globalThis.document = {
  body: { style: {}, append: () => undefined },
  createElement: () =>
    Object.assign(new EventTarget(), {
      style: {},
      setAttribute: (name, value) => {
        if (name === "src") {
          happened.push(new URL(value).search);
        }
      },
    }),
};

// As the engine's own defaults name them before the config comes.
const DEFAULTS = [{ id: "default", name: "Default" }, { id: "private", name: "Private" }];
const host = new EventTarget();
host.browserProfiles = DEFAULTS;

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

HostShell(undefined, host);
await settle();
for (const step of steps) {
  happened.push(step);
  host.browserProfiles =
    step === "config"
      ? [{ id: "default", name: "Guarded" }, { id: "private", name: "Private" }]
      : DEFAULTS;
  host.dispatchEvent(new Event("browserprofileschanged"));
  await settle();
}
process.stdout.write(`${happened.join(",") || "none"}\n`);
JS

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

expect "no page loads while the engine lists only its own defaults" \
  "defaults" "$(bun "$WORK/run.mjs" defaults)"
expect "the first page loads once the config's profiles are listed" \
  "defaults,config,?as=a1" "$(bun "$WORK/run.mjs" defaults config)"
expect "a later list loads no other page" \
  "config,?as=a1,defaults,config" \
  "$(bun "$WORK/run.mjs" config defaults config)"

if [ "$FAILED" -eq 0 ]; then
  echo "the site-privacy guard loads its first page once the config is in"
else
  echo "$FAILED case(s) wrong" >&2
  exit 1
fi
