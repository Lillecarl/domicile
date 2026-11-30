# Runs a package's NixOS VM test. Sourced by each `tests/vm/<name>.sh`, which
# calls `run_vm_test` with the `.nix` file beside it.
#
# The flake is the checkout's committed and modified tracked files, as
# `nix flake check` reads it, so a new file must be `git add`ed first.

VM_TEST_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
readonly VM_TEST_ROOT

# Builds the VM test at the absolute path $1, streaming its log. Exits with a
# skip when this machine cannot run a VM test.
run_vm_test() {
  local test="$1"
  command -v nix >/dev/null || {
    echo "  SKIP: no nix on PATH, so no VM test can be built"
    exit 77
  }
  [ -e /dev/kvm ] || {
    echo "  SKIP: no /dev/kvm, so the VM cannot run"
    exit 77
  }
  nix build --print-build-logs --no-link --impure \
    --file "$VM_TEST_ROOT/test/harnesses/e2e/lib/vm-test.nix" \
    --argstr root "$VM_TEST_ROOT" \
    --argstr test "$test"
}
