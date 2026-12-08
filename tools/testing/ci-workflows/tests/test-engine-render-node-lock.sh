#!/usr/bin/env bash
# Asserts the render node lock keeps two runners off one GPU.
#
# `crux` has two job slots. `guard-latency.sh` times keystroke-to-pixel rounds
# on the render node, and a second job on the card during those rounds looks
# like a regression. `.github/scripts/engine-render-node-lock.sh` must:
#
# - **Wait.** The tree lock refuses instead, but here a refusal would turn
#   every overlap into a red check.
# - **Give up after a bound**, so a wait cannot hold a runner until GitHub's
#   timeout.
# - **Not leak.** `pinned-engine.yml` cancels superseded runs. The lock is a
#   flock (crux-lock-lib.sh), so a holder that dies lets go of it.
# - **Drop only its own lock.** The drop runs in an `if: always()` step, also
#   reached by runs that never took the lock.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
LOCK_SH="$ROOT/.github/scripts/engine-render-node-lock.sh"
[ -x "$LOCK_SH" ] || { echo "no $LOCK_SH" >&2; exit 1; }

WORK="$(mktemp -d)"
export DOMICILE_RENDER_NODE_LOCK="$WORK/lock"
# This user's notes (crux-lock-lib.sh): the holder note and the noise.
ME_DIR="$WORK/$(id -un)"
# Each registration is a file, $ME_DIR/lock.noise.<id>, holding its owner.
export NOISE_GLOB="$ME_DIR/lock.noise."
owner_now() { sed -n 1p "$ME_DIR/lock.holder" 2>/dev/null; }
held() { flock -n "$WORK/lock" true 2>/dev/null && echo free || echo held; }
# Ends every hold this test left, as a job's end would.
trap 'for h in "$ME_DIR"/lock.held.*; do [ -e "$h" ] && kill "$(cat "$h")" 2>/dev/null; done; rm -rf "$WORK"' EXIT
export DOMICILE_RENDER_NODE_POLL=1

FAILED=0
ok() { printf '  ok    %s\n' "$1"; }
fail() {
  printf '  FAIL  %s\n    %s\n' "$1" "$2"
  FAILED=$((FAILED + 1))
}
expect() { # what, want, got
  if [ "$3" = "$2" ]; then ok "$1"; else
    fail "$1" "wanted: $2
    got:    $3"
  fi
}
contains() { # what, needle, haystack
  case "$3" in
    (*"$2"*) ok "$1" ;;
    (*) fail "$1" "expected to mention: $2
    said: $3" ;;
  esac
}

# Prints status on the first line and output after it, so a case can assert
# on either without running the script twice.
run() {
  local out status
  out="$("$LOCK_SH" "$@" 2>&1)"
  status=$?
  printf '%s\n%s\n' "$status" "$out"
}
status_of() { printf '%s\n' "$1" | head -1; }
output_of() { printf '%s\n' "$1" | tail -n +2; }

# --- a free card -------------------------------------------------------------

r="$(run take engine-run-1)"
expect "taking a free render node succeeds" 0 "$(status_of "$r")"
contains "and says who took it" "engine-run-1" "$(output_of "$r")"
expect "and the lock records its owner" "engine-run-1" \
  "$(owner_now)"

r="$(run who)"
contains "who names the holder" "engine-run-1" "$(output_of "$r")"

# --- a card somebody else has ------------------------------------------------

# The wait is bounded. A zero budget ends on the same code path as a real
# twenty-minute wait.
r="$(DOMICILE_RENDER_NODE_MAX_WAIT=0 run take engine-run-2)"
expect "a held render node is not taken from under its owner" 1 "$(status_of "$r")"
contains "and the failure names who has it" "engine-run-1" "$(output_of "$r")"
contains "and says it frees itself when its holder ends" "frees itself" "$(output_of "$r")"
expect "and the owner is unchanged" "engine-run-1" \
  "$(owner_now)"

# --- a drop that is not the holder's -----------------------------------------

# The `if: always()` case: a step that failed to take the lock still reaches
# the drop, which must not clear another run's lock.
r="$(run drop engine-run-2)"
expect "a non-owner's drop is not an error" 0 "$(status_of "$r")"
contains "and it says whose the lock is" "engine-run-1" "$(output_of "$r")"
expect "and it leaves the lock alone" "engine-run-1" \
  "$(owner_now)"

# --- the owner's drop --------------------------------------------------------

r="$(run drop engine-run-1)"
expect "the owner's drop succeeds" 0 "$(status_of "$r")"
expect "the owner's drop clears the lock" free "$(held)"

r="$(run drop engine-run-1)"
expect "dropping a lock nobody holds is not an error" 0 "$(status_of "$r")"

r="$(run who)"
contains "who says so when the card is free" "nobody" "$(output_of "$r")"

# --- a lock nothing is coming back for ---------------------------------------

# A canceled run's processes end with its job, and so does its hold.
"$LOCK_SH" take engine-that-was-canceled >/dev/null 2>&1
kill "$(cat "$ME_DIR"/lock.held.*)"
r="$(DOMICILE_RENDER_NODE_MAX_WAIT=10 run take engine-run-3)"
expect "a lock whose holder died is taken" 0 "$(status_of "$r")"
expect "and the new owner has it" "engine-run-3" "$(owner_now)"
"$LOCK_SH" drop engine-run-3 >/dev/null 2>&1

# --- a quiet machine ---------------------------------------------------------

# Holding the card is not enough: a Chromium compile on the other runner
# roughly doubled measured latency. Compiles and guards register as noise with
# `noisy`, and `quiet` takes the card only when there is no noise.
noise_count() {
  find "$ME_DIR" -mindepth 1 -maxdepth 1 -name 'lock.noise.*' 2>/dev/null | wc -l | tr -d ' '
}
until_noise() { # up to 5s for a registration to appear
  local n=0
  while [ "$(noise_count)" -eq 0 ] && [ "$n" -lt 50 ]; do
    sleep 0.1; n=$((n + 1))
  done
}

r="$(run noisy build-1 -- sh -c 'cat "$NOISE_GLOB"*; exit 3')"
expect "noise runs its command and hands back its status" 3 "$(status_of "$r")"
contains "and the command runs registered under its owner" "build-1" "$(output_of "$r")"
expect "and the registration goes when the command does" 0 "$(noise_count)"

# The heartbeat's `touch` outlives the heartbeat it was killed with. This one
# holds until the wrapper has cleared the registration, then touches it.
slow="$WORK/slow-touch"
mkdir -p "$slow"
cat >"$slow/touch" <<EOF
#!/bin/sh
echo \$\$ >'$WORK/touch-started'
until [ -e '$WORK/touch-go' ]; do sleep 0.05; done
exec '$(command -v touch)' "\$@"
EOF
chmod +x "$slow/touch"
PATH="$slow:$PATH" "$LOCK_SH" noisy build-7 -- \
  sh -c "until [ -e '$WORK/touch-started' ]; do sleep 0.05; done" >/dev/null 2>&1
touch "$WORK/touch-go"
n=0
while kill -0 "$(cat "$WORK/touch-started")" 2>/dev/null && [ "$n" -lt 50 ]; do
  sleep 0.1; n=$((n + 1))
done
expect "and a heartbeat that ends late does not bring it back" 0 "$(noise_count)"
rm -f "$ME_DIR"/lock.noise.*

r="$(run quiet latency-1)"
expect "a quiet machine's card is taken" 0 "$(status_of "$r")"
expect "and held by the measurement" "latency-1" \
  "$(owner_now)"

# Noise does not start during a measurement.
r="$(DOMICILE_RENDER_NODE_MAX_WAIT=0 run noisy build-2 -- touch "$WORK/build-2-ran")"
expect "noise does not run beside a measurement" 1 "$(status_of "$r")"
contains "and says whose measurement" "latency-1" "$(output_of "$r")"
if [ -e "$WORK/build-2-ran" ]; then
  fail "and its command never ran" "it ran"
else
  ok "and its command never ran"
fi
expect "and it leaves no registration behind" 0 "$(noise_count)"

# It waits, and runs once the measurement ends.
DOMICILE_RENDER_NODE_MAX_WAIT=20 \
  "$LOCK_SH" noisy build-3 -- touch "$WORK/build-3-ran" >/dev/null 2>&1 &
waiting=$!
sleep 2
if [ -e "$WORK/build-3-ran" ]; then
  fail "noise that arrives mid-measurement holds off" "it ran beside latency-1"
else
  ok "noise that arrives mid-measurement holds off"
fi
"$LOCK_SH" drop latency-1 >/dev/null 2>&1
wait "$waiting"
expect "and runs once the measurement drops the card" 0 "$?"
if [ -e "$WORK/build-3-ran" ]; then ok "and its command ran"; else
  fail "and its command ran" "no $WORK/build-3-ran"
fi

# A measurement that cannot get a quiet machine exits 77 ("did not run"), which
# strict mode fails. The noise outlives the stale bound here, so this also
# checks that the heartbeat keeps a live registration.
DOMICILE_RENDER_NODE_NOISE_BEAT=1 DOMICILE_RENDER_NODE_NOISE_STALE=2 \
  "$LOCK_SH" noisy build-4 -- \
  sh -c "sleep 5; date +%s.%N >'$WORK/build-4-ended'" >/dev/null 2>&1 &
noisy_pid=$!
until_noise
sleep 3
r="$(DOMICILE_RENDER_NODE_NOISE_STALE=2 DOMICILE_RENDER_NODE_QUIET_WAIT=0 \
  run quiet latency-2)"
expect "no measurement is taken beside noise" 77 "$(status_of "$r")"
contains "and it says it did not run" "SKIP:" "$(output_of "$r")"
contains "and names the noise" "build-4" "$(output_of "$r")"
expect "and it leaves the card free" free "$(held)"

r="$(DOMICILE_RENDER_NODE_NOISE_STALE=2 DOMICILE_RENDER_NODE_QUIET_WAIT=30 \
  run quiet latency-3)"
took="$(date +%s.%N)"
expect "a measurement waits the noise out" 0 "$(status_of "$r")"
ended="$(cat "$WORK/build-4-ended" 2>/dev/null || echo 0)"
if awk "BEGIN { exit !($ended > 0 && $took >= $ended) }"; then
  ok "and takes the card only after it ended"
else
  fail "and takes the card only after it ended" "ended $ended, took $took"
fi
wait "$noisy_pid"
"$LOCK_SH" drop latency-3 >/dev/null 2>&1

# A card another job holds is also waited for.
"$LOCK_SH" take pinned-1 >/dev/null 2>&1
r="$(DOMICILE_RENDER_NODE_QUIET_WAIT=0 run quiet latency-4)"
expect "a measurement does not take a card somebody holds" 77 "$(status_of "$r")"
contains "and names who holds it" "pinned-1" "$(output_of "$r")"
"$LOCK_SH" drop pinned-1 >/dev/null 2>&1

# --- noise that steps aside --------------------------------------------------

# The production build is noise for hours. A waiting measurement marks the
# machine wanted, and noise that can pause (engine-yielding-build.sh) checks
# for that.
r="$(run wanted build-6)"
expect "nobody waiting for quiet is not wanted" 1 "$(status_of "$r")"
DOMICILE_RENDER_NODE_NOISE_BEAT=1 "$LOCK_SH" noisy build-6 -- sleep 4 \
  >/dev/null 2>&1 &
noisy_pid=$!
until_noise
DOMICILE_RENDER_NODE_QUIET_WAIT=2 "$LOCK_SH" quiet latency-6 >/dev/null 2>&1 &
quiet_pid=$!
sleep 1.5
r="$(run wanted build-6)"
expect "a measurement waiting on noise makes the machine wanted" 0 "$(status_of "$r")"
contains "and is named" "latency-6" "$(output_of "$r")"
wait "$quiet_pid"
r="$(run wanted build-6)"
expect "a measurement that gave up no longer wants it" 1 "$(status_of "$r")"
wait "$noisy_pid"

# --- noise nothing is keeping alive ------------------------------------------

# A registration whose heartbeat stopped belongs to a killed run. Waiting on
# it would turn every later measurement into a skip.
mkdir -p "$ME_DIR"
echo "engine-run-that-was-killed" >"${NOISE_GLOB}abandoned"
touch -d '1 hour ago' "${NOISE_GLOB}abandoned"
r="$(DOMICILE_RENDER_NODE_QUIET_WAIT=0 run quiet latency-5)"
expect "noise with no heartbeat does not hold off a measurement" 0 "$(status_of "$r")"
contains "and clearing it is said out loud" "::warning::" "$(output_of "$r")"
contains "and names who left it" "engine-run-that-was-killed" "$(output_of "$r")"
"$LOCK_SH" drop latency-5 >/dev/null 2>&1

# The heartbeat stops with its wrapper, since a wrapper killed outright never
# runs its cleanup.
DOMICILE_RENDER_NODE_NOISE_BEAT=1 "$LOCK_SH" noisy build-5 -- \
  sh -c "echo \$\$ >'$WORK/build-5-pid'; exec sleep 30" >/dev/null 2>&1 &
killed=$!
until_noise
kill -9 "$killed"
wait "$killed" 2>/dev/null
n=0
while [ "$(noise_count)" -gt 0 ] && [ "$n" -lt 50 ]; do
  sleep 0.1; n=$((n + 1))
done
expect "a killed wrapper's registration goes with it" 0 "$(noise_count)"
kill "$(cat "$WORK/build-5-pid")" 2>/dev/null

# --- the other CI user's notes ------------------------------------------------

# crux's pull request runners run as a user of their own. Their noise counts,
# their dead noise is left to them, and nothing of theirs is followed or
# printed raw: the trusted job's log is public.
other="$WORK/domicile-sandbox"
mkdir -p "$other"
echo "pr-12 build" >"$other/lock.noise.live"
r="$(DOMICILE_RENDER_NODE_QUIET_WAIT=0 run quiet latency-7)"
expect "another user's live noise holds off a measurement" 77 "$(status_of "$r")"
contains "and is named" "pr-12 build" "$(output_of "$r")"
rm -f "$other/lock.noise.live"
echo "pr-13 build" >"$other/lock.noise.dead"
touch -d '1 hour ago' "$other/lock.noise.dead"
echo "a secret" >"$WORK/secret"
ln -s "$WORK/secret" "$other/lock.noise.link"
r="$(DOMICILE_RENDER_NODE_QUIET_WAIT=0 run quiet latency-8)"
case "$(output_of "$r")" in (*secret*) v=printed ;; (*) v=not ;; esac
expect "another user's noise that is a link is never read" not "$v"
rm -f "$other/lock.noise.link"
"$LOCK_SH" drop latency-8 >/dev/null 2>&1
r="$(DOMICILE_RENDER_NODE_QUIET_WAIT=0 run quiet latency-9)"
expect "another user's dead noise does not hold off a measurement" 0 "$(status_of "$r")"
expect "and is left for that user to clear" yes "$([ -f "$other/lock.noise.dead" ] && echo yes || echo no)"
"$LOCK_SH" drop latency-9 >/dev/null 2>&1
rm -f "$other/lock.noise.dead"

# A note another user dates in the future is dead: it must not hold every
# measurement off for good.
echo "pr-14 build" >"$other/lock.noise.future"
touch -d '+10 years' "$other/lock.noise.future"
r="$(DOMICILE_RENDER_NODE_QUIET_WAIT=0 run quiet latency-10)"
expect "another user's noise from the future does not count" 0 "$(status_of "$r")"
"$LOCK_SH" drop latency-10 >/dev/null 2>&1
rm -f "$other/lock.noise.future"
echo "pr-17 latency" >"$other/lock.waiting.x"
touch -d '+10 years' "$other/lock.waiting.x"
"$LOCK_SH" take holder-12 >/dev/null 2>&1
r="$("$LOCK_SH" wanted holder-12 2>&1)" && v=wanted || v=not
expect "a waiter's note from the future is not a waiter" not "$v"
"$LOCK_SH" drop holder-12 >/dev/null 2>&1
rm -f "$other/lock.waiting.x"

# Notes are files directly in a writer's directory. A directory inside it
# could be swapped for a link between the listing and the read, so nothing
# in one is read at all.
mkdir -p "$other/lock.waiting" "$other/lock.noise"
echo "pr-19 latency" >"$other/lock.waiting/x"
echo "pr-20 build" >"$other/lock.noise/x"
"$LOCK_SH" take holder-15 >/dev/null 2>&1
r="$("$LOCK_SH" wanted holder-15 2>&1)" && v=wanted || v=not
expect "a note inside a directory is not a waiter" not "$v"
"$LOCK_SH" drop holder-15 >/dev/null 2>&1
r="$(DOMICILE_RENDER_NODE_QUIET_WAIT=0 run quiet latency-16)"
expect "nor noise" 0 "$(status_of "$r")"
"$LOCK_SH" drop latency-16 >/dev/null 2>&1
rm -rf "$other"

# A sandbox runner keeps its notes where crux says, beside the lock.
r="$(DOMICILE_LOCK_NOTES="$WORK/crux-pr" "$LOCK_SH" take holder-13 2>&1)"
expect "DOMICILE_LOCK_NOTES is where this runner's notes go" yes "$([ -f "$WORK/crux-pr/lock.holder" ] && echo yes || echo no)"
DOMICILE_LOCK_NOTES="$WORK/crux-pr" "$LOCK_SH" drop holder-13 >/dev/null 2>&1
r="$(DOMICILE_LOCK_NOTES="$WORK/crux-pr/deeper" "$LOCK_SH" take holder-14 2>&1)" && v=took || v=refused
expect "and only directly beside the lock, where the others look" refused "$v"

if [ "$FAILED" -gt 0 ]; then
  echo "$FAILED failed"
  exit 1
fi
echo "all ok"
