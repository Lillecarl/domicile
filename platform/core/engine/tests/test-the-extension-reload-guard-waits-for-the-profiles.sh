#!/usr/bin/env bash
# Tests that `guard-extension-reload.js` opens its windows only once the desk's
# browser profiles are known, so `localhost` opens in `work`.
#
# The engine routes a window by the profiles it has when the window opens
# (ProfileForUrl), and the default profile before the compositor's list
# arrives. The first window list can come first: on CI the control opened both
# windows in `default` (job 143844548810) and failed as if routing were broken.
#
# Runs the guard's own `HostShell` under bun, against a fake host that routes
# as the engine does and lists the profiles before, or after, the first
# window list.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SHELL_JS="$ROOT/platform/core/engine/scripts/guard-extension-reload.js"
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

const FIRST = "http://127.0.0.1:1/page";
const SECOND = "http://localhost:1/page";
const PROFILES = [{ id: "default" }, { id: "work" }, { id: "private" }];

// argv: the order the host's events come in, each `windows` (a window list)
// or `profiles` (the desk's profiles). Prints the profiles the shell logged.
const order = process.argv.slice(2);

const said = [];
globalThis.console = {
  log: (line) => {
    said.push(line);
  },
};
globalThis.location = { search: `?first=${FIRST}&second=${SECOND}` };
globalThis.setInterval = () => undefined;
globalThis.document = {
  body: { append: () => undefined },
  createElement: () =>
    Object.assign(new EventTarget(), { style: {}, setAttribute: () => {} }),
};

// Routes as ProfileForUrl does: `localhost` to `work` once the profiles are
// known, and everything to `default` before.
const host = new EventTarget();
host.browserProfiles = null;
host.browserWindows = [];
const opened = [];
host.openBrowserWindow = (url) => {
  const routed = host.browserProfiles !== null && url === SECOND;
  opened.push({ id: String(opened.length + 1), profile: routed ? "work" : "default" });
};

HostShell(undefined, host);
for (const event of order) {
  if (event === "profiles") {
    host.browserProfiles = PROFILES;
    host.dispatchEvent(new Event("browserprofileschanged"));
  } else {
    host.browserWindows = [...opened];
    host.dispatchEvent(new Event("browserwindowschanged"));
  }
}
process.stdout.write(
  said
    .filter((line) => line.startsWith("GUARD profile="))
    .map((line) => line.slice("GUARD profile=".length))
    .join(",") || "none",
);
process.stdout.write("\n");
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

expect "the profiles after the first window list still route localhost to work" \
  "default,work" "$(bun "$WORK/run.mjs" windows profiles windows)"
expect "the profiles before the first window list route localhost to work" \
  "default,work" "$(bun "$WORK/run.mjs" profiles windows windows)"
expect "later lists of either open no more windows" \
  "default,work" \
  "$(bun "$WORK/run.mjs" windows profiles windows profiles windows)"

if [ "$FAILED" -eq 0 ]; then
  echo "the extension-reload guard opens its windows once the profiles are known"
else
  echo "$FAILED case(s) wrong" >&2
  exit 1
fi
