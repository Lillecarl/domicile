#!/usr/bin/env bash
# Checks `test-runner` ends with how long each check took, slowest first, so a
# slow run's long poles can be read off its log.
#
# - One at a time, each check's own time.
# - With `--jobs N`, the checks run together as one line, since their times
#   overlap, and each `alone` check on its own line.
# - It comes before the tally, which stays the run's last word.
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUNNER="$ROOT/bin/test-runner.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILED=0
ok() { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n    %s\n' "$1" "$2"; FAILED=$((FAILED + 1)); }
expect() { # what, want, got
  if [ "$3" = "$2" ]; then
    ok "$1"
  else
    fail "$1" "wanted: $(printf '%q' "$2")  got: $(printf '%q' "$3")"
  fi
}

mkdir -p "$WORK/checks"
standin() { # name, body
  printf '#!/usr/bin/env bash\n%s\n' "$2" >"$WORK/checks/$1.sh"
  chmod +x "$WORK/checks/$1.sh"
}
standin check-a-quick 'echo "PASS: quick"'
standin check-b-slow 'sleep 3; echo "PASS: slow"'
standin check-c-fails 'sleep 1; exit 1'

# The lines under the heading, up to the tally.
took() {
  awk '/^== how long each took ==$/ { found = 1; next }
       found && /^== / { exit }
       found && NF { print }' "$WORK/out"
}

echo "test-runner, saying how long each check took"

env -u DOMICILE_CHECK_STRICT DOMICILE_CHECK_LOG_DIR="$WORK/logs" \
  "$RUNNER" "$WORK"/checks/*.sh >"$WORK/out" 2>&1

# Times are whole seconds, rounded down, and a loaded machine stretches them,
# so only what a 3 s gap guarantees is asserted.
expect "each check has a line, failures too" \
  "$(printf 'check-a-quick\ncheck-b-slow\ncheck-c-fails')" \
  "$(took | sed -n 's/^ *\([0-9]*m\)\{0,1\}[0-9]*s  //p' | sort)"
expect "slowest first: the 3 s check heads the list and the instant one ends it" \
  "check-b-slow check-a-quick" \
  "$(took | awk 'NR == 1 { first = $2 } { last = $2 } END { print first, last }')"
expect "and the slow one took at least its sleep" "yes" \
  "$(took | awk '$2 == "check-b-slow" && $1 + 0 >= 3 { print "yes" }')"

expect "the tally is still the last word" "yes" \
  "$(tail -2 "$WORK/out" | grep -qxF '== 2 passed, 1 failed, 0 skipped ==' && echo yes || echo no)"

echo "test-runner --jobs, saying how long the checks took"

standin check-d-alone '# test-runner: alone
sleep 1; echo "PASS: alone"'
env -u DOMICILE_CHECK_STRICT DOMICILE_CHECK_LOG_DIR="$WORK/logs" \
  "$RUNNER" --jobs 4 "$WORK"/checks/*.sh >"$WORK/out" 2>&1

expect "the checks run together share a line, and an alone check has its own" \
  "$(printf '3 checks at once\ncheck-d-alone')" \
  "$(took | sed -n 's/^ *\([0-9]*m\)\{0,1\}[0-9]*s  //p' | sort)"

[ "$FAILED" -eq 0 ] && { echo "all ok"; exit 0; }
echo "$FAILED failed"; exit 1
