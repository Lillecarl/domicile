# Verdict helpers for the e2e scripts. See
# tools/testing/harnesses/e2e/docs/SCRIPT-VERDICTS.md.
#
# Sourced so `tools/testing/harnesses/e2e/src/verdicts.test.ts` covers the one copy.
# The helpers check whether the compositor is alive when they fire, so a
# compositor crash is never reported as a harness fault.
#
# The helpers exit. In a pipeline or command substitution that ends only the
# subshell, so call them directly.

# Exits 99 if no pid was passed. `kill -0 ""` fails, so an empty pid would
# otherwise read as a dead compositor.
_pid_or_bail() {
  if [ -z "$1" ]; then
    echo "ERROR: no compositor pid was passed to $2."
    echo "  That is this script's own bookkeeping, not the compositor."
    exit 99
  fi
}

# Sets ENDED to how a compositor that is gone ended, as ", with status N" or
# ", killed by signal NAME", when it was this shell's child, and to nothing
# otherwise. Not in a $(...): a subshell can't wait for this shell's child.
#
#   _exit_status <pid>
_exit_status() {
  local status=0
  ENDED=""
  wait "$1" 2>/dev/null || status=$?
  if [ "$status" -eq 127 ]; then
    return
  elif [ "$status" -gt 128 ]; then
    ENDED=", killed by signal $(kill -l $((status - 128)) 2>/dev/null || echo $((status - 128)))"
  else
    ENDED=", with status $status"
  fi
}

# The last lines of the log a script named in COMPOSITOR_LOG, once its
# compositor is gone: its own words on why, where its assertions are. Nothing
# when the script named none.
#
#   COMPOSITOR_LOG=<path>; … _last_words
_last_words() {
  [ -n "${COMPOSITOR_LOG:-}" ] && [ -s "$COMPOSITOR_LOG" ] || return 0
  if grep -aqE "$_CRASH_LINES" "$COMPOSITOR_LOG"; then
    echo "  What it said of crashes, the first ones first:"
    grep -aE -B3 -A12 "$_CRASH_LINES" "$COMPOSITOR_LOG" | head -n 80 |
      cut -c1-300 | sed 's/^/    /'
  fi
  echo "  Its log's last lines ($COMPOSITOR_LOG):"
  tail -n 40 "$COMPOSITOR_LOG" | cut -c1-300 | sed 's/^/    /'
}

# Lines in a desk's log that say a process crashed and where: Chromium's
# CHECKs and fatal logs, Rust panics, crash signals, and the supervisor's
# word on how an engine or compositor exited.
_CRASH_LINES='Check failed|FATAL:|panicked at|Received signal|Out of memory|exited \(signal'

# Exits 99 for a failure in the script's own machinery. If the compositor has
# exited, fails it instead (exit 1), since a crash is a verdict on the code.
#
#   harness_fault <pid> <what it was doing> <line>...
harness_fault() {
  local pid="${1:-}" doing="${2:-}"
  shift 2 2>/dev/null || true
  if [ -z "$doing" ]; then
    echo "ERROR: harness_fault was not told what the compositor was doing."
    echo "  That is this script's own bookkeeping, not the compositor."
    exit 99
  fi
  _pid_or_bail "$pid" "harness_fault"
  if ! kill -0 "$pid" 2>/dev/null; then
    _exit_status "$pid"
    echo "FAIL: the compositor exited before $doing$ENDED."
    echo "  Not this script's harness — a compositor that is gone advertised"
    echo "  nothing because it is gone. Its own assertions are the first place"
    echo "  to look."
    _last_words
    exit 1
  fi
  for line in "$@"; do echo "$line"; done
  echo "  That is this script's harness, not the compositor's advertising."
  exit 99
}

# Fails the compositor with the given lines. If it has exited, reports that
# instead, since the lines describe a running compositor.
#
#   compositor_verdict <pid> <line>...
compositor_verdict() {
  local pid="${1:-}"
  shift 2>/dev/null || true
  _pid_or_bail "$pid" "compositor_verdict"
  if ! kill -0 "$pid" 2>/dev/null; then
    _exit_status "$pid"
    echo "FAIL: the compositor exited$ENDED."
    echo "  Not what the lines below would have said — a compositor that is"
    echo "  gone advertised nothing because it is gone. Its own assertions are"
    echo "  the first place to look."
    _last_words
    exit 1
  fi
  for line in "$@"; do echo "$line"; done
  exit 1
}

# Returns non-zero unless the pass count is N. Use as the first arm of each
# later decision, so a skipped earlier check cannot lead to a verdict on the
# compositor.
#
#   if ! after 1; then harness_fault …
after() {
  if [ "$PASSED" -ne "$1" ]; then
    echo "  ($1 checks should have passed before this one; $PASSED did.)"
    return 1
  fi
}

# Records a passing decision for `after` and `every_check_ran`.
PASSED=0
passed() {
  echo "PASS: $1"
  PASSED=$((PASSED + 1))
}

# Fails unless the pass count is N. Call it last, so a decision that was
# skipped instead of passed fails the run. A wrong count says nothing about the
# compositor, so it exits 1 directly instead of using a verdict helper.
#
#   every_check_ran <how many>
every_check_ran() {
  if [ "$PASSED" -ne "$1" ]; then
    echo "FAIL: $PASSED of $1 checks reached a verdict."
    if [ "$PASSED" -lt "$1" ]; then
      echo "  A decision was skipped rather than passed, which means something"
      echo "  in this script's own machinery did not run."
    else
      echo "  More decisions passed than this script has, so the count and the"
      echo "  decisions have drifted apart."
    fi
    echo "  Nothing here is a statement about the compositor."
    exit 1
  fi
}
