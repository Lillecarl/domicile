#!/usr/bin/env bash
# Builds each flake app that is a shell script, which runs shellcheck on it:
# `writeShellApplication` refuses a script shellcheck flags, and nothing else
# builds these before someone runs them. The desktop apps are built by
# nix-the-shells-build.sh, and `site-preview` builds the whole site.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
. "$ROOT/distro/lib/nix-check.sh"
require_nix
cd "$ROOT"

system="$(nix eval --raw --impure --expr builtins.currentSystem)"
for app in approve npm-claim npm-claim-cleanup; do
  # The derivation the app's program comes from, by its string context.
  drv="$(nix eval --raw ".#apps.$system.$app.program" \
    --apply 'program: builtins.head (builtins.attrNames (builtins.getContext program))')"
  nix build --no-link --print-build-logs "$drv^*"
  echo "PASS: the $app app builds, shellcheck included"
done
