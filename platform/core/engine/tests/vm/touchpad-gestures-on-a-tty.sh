#!/usr/bin/env bash
# Runs the VM test `touchpad-gestures-on-a-tty.nix`; see its header.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/../../../../../tools/testing/harnesses/e2e/lib/nix-test.sh"
run_vm_test "$HERE/touchpad-gestures-on-a-tty.nix"
