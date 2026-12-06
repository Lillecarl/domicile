#!/usr/bin/env bash
# Runs the VM test `tty-on-a-card-with-no-3d.nix`; see its header.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/../../../../../tools/testing/harnesses/e2e/lib/nix-test.sh"
run_vm_test "$HERE/tty-on-a-card-with-no-3d.nix"
