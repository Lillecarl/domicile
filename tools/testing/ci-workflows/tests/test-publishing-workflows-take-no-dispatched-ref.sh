#!/usr/bin/env bash
# Tests that the workflows that build a commit they are handed, and then use
# `publish`'s keys, can't be dispatched by hand.
#
# A dispatch runs on main, so it passes `publish`'s main-only branch rule, and
# its `ref` input could name any pushed commit, whose scripts would then run
# with the keys. Only their callers, which name a commit on main, may run them.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
WORKFLOWS="$ROOT/.github/workflows"

FAILED=0
ok() { printf '  ok    %s\n' "$1"; }
fail() {
  printf '  FAIL  %s\n    %s\n' "$1" "$2"
  FAILED=$((FAILED + 1))
}

# Prints the events of a workflow's top-level `on:` block, one per line.
events() { # workflow
  awk '/^on:/ { on = 1; next } on && /^[^[:space:]#]/ { exit }
    on && /^  [a-z_]+:/ { sub(/^  /, ""); sub(/:.*/, ""); print }' "$1"
}

echo "workflows that build a handed commit with publish's keys"

for name in nix-cache distro-packages; do
  workflow="$WORKFLOWS/$name.yml"
  [ -f "$workflow" ] || { echo "no $workflow" >&2; exit 1; }
  # The premise: it builds a commit it is handed, with publish's keys.
  grep -q '^    environment: publish$' "$workflow" &&
    grep -q 'ref: \${{ inputs.ref }}' "$workflow" || {
    echo "$name.yml no longer checks out inputs.ref with publish's keys;" >&2
    echo "update this test to what it does now." >&2
    exit 1
  }
  on="$(events "$workflow")"
  if grep -qx workflow_call <<<"$on" && ! grep -qx workflow_dispatch <<<"$on"; then
    ok "$name.yml is only called, never dispatched"
  else
    fail "$name.yml is only called, never dispatched" "its events: $(tr '\n' ' ' <<<"$on")"
  fi
done

exit $((FAILED > 0))
