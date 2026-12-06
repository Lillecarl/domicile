#!/usr/bin/env bash
# Tests that `lib/nix-test.sh` skips a nix check without nix, and a VM test
# without KVM, and runs each when they are there.
set -u

ROOT="$(cd "$(dirname "$0")/../../../../.." && pwd)"
LIB="$ROOT/tools/testing/harnesses/e2e/lib/nix-test.sh"
[ -f "$LIB" ] || { echo "no $LIB" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# shellcheck source=tools/testing/runner/src/skip-assertions.sh
. "$ROOT/tools/testing/runner/src/skip-assertions.sh"

# A `nix` that builds anything, so this runs on machines without nix.
STUB="$WORK/stub-bin"
mkdir -p "$STUB"
printf '#!/bin/sh\nexit 0\n' >"$STUB/nix"
chmod +x "$STUB/nix"
touch "$WORK/kvm"

expect_skip "no nix skips a nix check" \
  "$LIB" "PATH='$WORK/nowhere' run_nix_test /a.nix"
expect_skip "no nix skips a VM test" \
  "$LIB" "PATH='$WORK/nowhere' NIX_TEST_KVM='$WORK/kvm' run_vm_test /a.nix"
expect_skip "no KVM skips a VM test" \
  "$LIB" "PATH='$STUB' NIX_TEST_KVM='$WORK/no-kvm' run_vm_test /a.nix"

for each in "a nix check|run_nix_test" "a VM test|run_vm_test"; do
  what="${each%%|*}"
  status="$(drive_status "$LIB" "PATH='$STUB' NIX_TEST_KVM='$WORK/kvm' ${each#*|} /a.nix")"
  if [ "$status" -eq 0 ]; then
    ok "$what runs with nix and KVM"
  else
    fail "$what runs with nix and KVM" "it exited $status, so it would never run"
  fi
done

skip_assertions_end
