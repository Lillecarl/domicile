#!/usr/bin/env bash
# Tests that `run_vm_test` builds the VM before it runs the test, says how
# long each took, and names the test's slowest steps from the driver's log.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
LIB="$ROOT/test/harnesses/e2e/lib/nix-test.sh"
[ -f "$LIB" ] || { echo "no $LIB" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# shellcheck source=test/runner/src/skip-assertions.sh
. "$ROOT/test/runner/src/skip-assertions.sh"

# A `nix` that records each build, and logs six finished steps.
STUB="$WORK/stub-bin"
mkdir -p "$STUB"
cat >"$STUB/nix" <<'STAND_IN'
#!/usr/bin/env bash
case "$1" in
  (build) echo "build ${*: -1}" >>"$CALLS" ;;
  (log)
    echo 'machine # (finished: waiting for unit multi-user.target, in 12.34 seconds)'
    echo '(finished: subtest: a pinch, in 104.02 seconds)'
    echo 'noise'
    echo '(finished: run the VM test script, in 300.10 seconds)'
    echo '(finished: subtest: a swipe, in 7.00 seconds)'
    echo '(finished: subtest: a tap, in 3.50 seconds)'
    echo '(finished: subtest: a key, in 1.99 seconds)' ;;
esac
STAND_IN
chmod +x "$STUB/nix"
touch "$WORK/kvm"

output="$(drive "$LIB" "CALLS='$WORK/calls' PATH='$STUB:$PATH' NIX_TEST_KVM='$WORK/kvm' run_vm_test /a.nix")"

calls="$(cat "$WORK/calls" 2>/dev/null)"
if [ "$calls" = "build driver
build /a.nix" ]; then
  ok "builds the VM, then runs the test"
else
  fail "builds the VM, then runs the test" "it built: ${calls:-nothing}"
fi

case "$output" in
  (*"PASS: built its VM in "*"s, and ran the test in "*s*) ok "says how long each took" ;;
  (*) fail "says how long each took" "it said: $output" ;;
esac

steps="$(grep 'PASS: took' <<<"$output")"
if [ "$steps" = "  PASS: took 300s: run the VM test script
  PASS: took 104s: subtest: a pinch
  PASS: took 12s: waiting for unit multi-user.target
  PASS: took 7s: subtest: a swipe
  PASS: took 3s: subtest: a tap" ]; then
  ok "names the five slowest steps, slowest first"
else
  fail "names the five slowest steps, slowest first" "it said: $steps"
fi

skip_assertions_end
