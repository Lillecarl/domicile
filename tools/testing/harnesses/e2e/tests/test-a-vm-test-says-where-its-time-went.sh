#!/usr/bin/env bash
# Tests that `run_vm_test` builds the VM before it runs the test, says what
# that builds and fetches and how long each took, and names the test's
# slowest steps from the driver's log.
set -u

ROOT="$(cd "$(dirname "$0")/../../../../.." && pwd)"
LIB="$ROOT/tools/testing/harnesses/e2e/lib/nix-test.sh"
[ -f "$LIB" ] || { echo "no $LIB" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# shellcheck source=tools/testing/runner/src/skip-assertions.sh
. "$ROOT/tools/testing/runner/src/skip-assertions.sh"

# A `nix` that records each build, plans more than it says, and logs six
# finished steps. The test runs under `pipefail`, as each VM test's script
# does, so cutting the plan short must not end it.
STUB="$WORK/stub-bin"
mkdir -p "$STUB"
cat >"$STUB/nix" <<'STAND_IN'
#!/usr/bin/env bash
case "$1" in
  (build)
    case " $* " in
      (*" --dry-run "*)
        echo 'these 4001 derivations will be built:' >&2
        echo '  /nix/store/0123abcd-nixos-system-machine.drv' >&2
        for i in $(seq 4000); do echo "  /nix/store/0123abcd-crate-$i.drv" >&2; done
        echo 'these 2 paths will be fetched (120.5 MiB download, 400.1 MiB unpacked):' >&2
        echo '  /nix/store/4567efgh-chromium' >&2 ;;
      (*) echo "build ${*: -1}" >>"$CALLS" ;;
    esac ;;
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

output="$(drive "$LIB" "set -eo pipefail; CALLS='$WORK/calls' PATH='$STUB:$PATH' NIX_TEST_KVM='$WORK/kvm' run_vm_test /a.nix")"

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

case "$output" in
  (*"PASS: these 4001 derivations will be built"*"PASS:   builds nixos-system-machine"*"PASS: these 2 paths will be fetched (120.5 MiB download, 400.1 MiB unpacked)"*)
    ok "says what building its VM builds and fetches" ;;
  (*) fail "says what building its VM builds and fetches" "it said: $output" ;;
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
