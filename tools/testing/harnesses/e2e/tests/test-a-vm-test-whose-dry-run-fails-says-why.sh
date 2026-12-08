#!/usr/bin/env bash
# Tests that `run_vm_test` prints nix's error and fails when the dry run that
# plans its VM's build fails, rather than ending with an empty log.
set -u

ROOT="$(cd "$(dirname "$0")/../../../../.." && pwd)"
LIB="$ROOT/tools/testing/harnesses/e2e/lib/nix-test.sh"
[ -f "$LIB" ] || { echo "no $LIB" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# shellcheck source=tools/testing/runner/src/skip-assertions.sh
. "$ROOT/tools/testing/runner/src/skip-assertions.sh"

# A `nix` whose dry run fails, and which records any other build.
STUB="$WORK/stub-bin"
mkdir -p "$STUB"
cat >"$STUB/nix" <<'STAND_IN'
#!/usr/bin/env bash
case " $* " in
  (*" --dry-run "*)
    echo "error: cannot query path info from 'https://cache.example'" >&2
    exit 1 ;;
  (" build "*) echo "build ${*: -1}" >>"$CALLS" ;;
esac
STAND_IN
chmod +x "$STUB/nix"
touch "$WORK/kvm"

# Run under `set -euo pipefail`, as each VM test's script does.
line="set -eo pipefail; CALLS='$WORK/calls' PATH='$STUB:$PATH' NIX_TEST_KVM='$WORK/kvm' run_vm_test /a.nix"
status="$(drive_status "$LIB" "$line")"
output="$(drive "$LIB" "$line")"

if [ "$status" -ne 0 ] && [ ! -e "$WORK/calls" ]; then
  ok "a failed dry run fails the test before it builds"
else
  fail "a failed dry run fails the test before it builds" \
    "it exited $status and built: $(cat "$WORK/calls" 2>/dev/null)"
fi

case "$output" in
  (*"error: cannot query path info from 'https://cache.example'"*)
    ok "a failed dry run prints nix's error" ;;
  (*) fail "a failed dry run prints nix's error" "it printed: ${output:-nothing}" ;;
esac

skip_assertions_end
