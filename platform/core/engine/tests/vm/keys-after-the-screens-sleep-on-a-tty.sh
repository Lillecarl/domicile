#!/usr/bin/env bash
# Runs the VM test `keys-after-the-screens-sleep-on-a-tty.nix`; see its header.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/../../../../../test/harnesses/e2e/lib/nix-test.sh"
run_vm_test "$HERE/keys-after-the-screens-sleep-on-a-tty.nix"
