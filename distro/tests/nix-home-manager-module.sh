#!/usr/bin/env bash
# Builds the check `nix/home-manager-module.nix`; see its header.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/../../test/harnesses/e2e/lib/nix-test.sh"
run_nix_test "$HERE/nix/home-manager-module.nix"
