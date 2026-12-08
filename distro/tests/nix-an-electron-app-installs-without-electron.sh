#!/usr/bin/env bash
# Builds the check `nix/without-electron.nix`; see its header.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/../../tools/testing/harnesses/e2e/lib/nix-test.sh"
run_nix_test "$HERE/nix/without-electron.nix"
