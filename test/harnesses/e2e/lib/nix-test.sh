# Builds a package's nix tests: a check in `tests/nix/<name>.nix` or a NixOS
# VM test in `tests/vm/<name>.nix`. Sourced by the script that runs each.
#
# The flake is the checkout's committed and modified tracked files, as
# `nix flake check` reads it, so a new file must be `git add`ed first.

NIX_TEST_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
readonly NIX_TEST_ROOT

# Builds the nix test at the absolute path $1, streaming its log. Exits with a
# skip when nix is missing.
run_nix_test() {
  local test="$1"
  command -v nix >/dev/null || {
    echo "  SKIP: no nix on PATH, so no nix test can be built"
    exit 77
  }
  nix build --print-build-logs --no-link --impure \
    --file "$NIX_TEST_ROOT/test/harnesses/e2e/lib/nix-test.nix" \
    --argstr root "$NIX_TEST_ROOT" \
    --argstr test "$test"
}

# Runs the NixOS VM test at the absolute path $1. Exits with a skip when this
# machine cannot run a VM: it has no KVM device, `$NIX_TEST_KVM` or
# `/dev/kvm`.
run_vm_test() {
  local kvm="${NIX_TEST_KVM:-/dev/kvm}"
  [ -e "$kvm" ] || {
    echo "  SKIP: no $kvm, so the VM cannot run"
    exit 77
  }
  run_nix_test "$1"
}
