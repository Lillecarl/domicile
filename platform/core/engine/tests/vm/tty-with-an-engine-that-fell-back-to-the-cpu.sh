#!/usr/bin/env bash
# Runs the VM test `tty-with-an-engine-that-fell-back-to-the-cpu.nix`; see its header.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/../../../../../tools/testing/harnesses/e2e/lib/nix-test.sh"
run_vm_test "$HERE/tty-with-an-engine-that-fell-back-to-the-cpu.nix"
