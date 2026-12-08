#!/usr/bin/env bash
# Checks `nix run .#approve` can run the gate's checks: its store copy of
# them loads every module they import, so `approve` shows the findings it
# signs. `test-approve.sh` runs the checks from the checkout and can't see a
# file the store copy leaves out.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
. "$ROOT/distro/lib/nix-check.sh"
require_nix
cd "$ROOT"

system="$(nix eval --raw --impure --expr builtins.currentSystem)"
# An app is not a derivation: build the one its program comes from.
drv="$(nix eval --raw ".#apps.$system.approve.program" --apply \
  'p: builtins.unsafeDiscardStringContext (builtins.head (builtins.attrNames (builtins.getContext p)))')"
approve="$(nix build --no-link --print-out-paths "$drv^out")"
findings="$(sed -n 's/^export DOMICILE_GATE_FINDINGS=//p' "$approve/bin/approve")"
[ -x "$findings" ] || {
  echo "approve names no gate checks: $findings" >&2
  exit 1
}

# With no commits, the checks stop at their arguments, after every import.
said="$("$findings" 2>&1 || true)"
case "$said" in
  *"--checkout, --base and --head are required"*) ;;
  *)
    echo "approve's gate checks did not load:" >&2
    echo "$said" >&2
    exit 1
    ;;
esac
