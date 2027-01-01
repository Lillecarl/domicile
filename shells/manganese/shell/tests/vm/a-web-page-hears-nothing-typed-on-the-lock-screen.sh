#!/usr/bin/env bash
# Runs the VM test `a-web-page-hears-nothing-typed-on-the-lock-screen.nix`; see its header.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/../../../../../tools/testing/harnesses/e2e/lib/nix-test.sh"
run_vm_test "$HERE/a-web-page-hears-nothing-typed-on-the-lock-screen.nix"
