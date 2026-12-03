#!/usr/bin/env bash
# Runs each check it is given and reports each as passed, failed or skipped.
# See `src/report.sh` for the verdicts and the variables that change them.
#
#   test-runner [--jobs N] tests/*.sh
#
# One at a time by default, because checks may share fixed paths such as
# sockets. `--jobs N` runs up to N at once, for checks that share nothing; a
# check with a `# test-runner: alone` line still runs by itself, after the
# rest. Verdicts print in the order the checks were given. The run ends with
# how long each check took, slowest first, then the tally.
set -u

. "$(dirname "$(realpath "$0")")/../src/report.sh"

JOBS=1
if [ "${1:-}" = --jobs ]; then
  JOBS="$2"
  shift 2
fi

# Each timed line, as "<seconds> <what>".
TOOK=()

# Runs a command and adds how long it took under `what`.
timed() { # what, command...
  local what="$1" started="$SECONDS"
  shift
  "$@"
  TOOK+=("$((SECONDS - started)) $what")
}

# Prints the timed lines, slowest first, as `1m05s` or `42s`.
report_took() {
  [ "${#TOOK[@]}" -gt 0 ] || return 0
  echo
  echo "== how long each took =="
  local line seconds
  printf '%s\n' "${TOOK[@]}" | sort -rn -k1,1 | while read -r seconds line; do
    if [ "$seconds" -ge 60 ]; then
      printf '  %dm%02ds  %s\n' "$((seconds / 60))" "$((seconds % 60))" "$line"
    else
      printf '  %ds  %s\n' "$seconds" "$line"
    fi
  done
}

report_start
if [ "$JOBS" -eq 1 ]; then
  for script in "$@"; do
    name="$(basename "$script" .sh)"
    timed "$name" run "$name" "$script"
  done
else
  together=(); alone=()
  for script in "$@"; do
    if grep -qx '# test-runner: alone' "$script"; then
      alone+=("$script")
    else
      together+=("$script")
    fi
  done
  [ "${#together[@]}" -eq 0 ] ||
    timed "${#together[@]} checks at once" run_together "$JOBS" "${together[@]}"
  for script in "${alone[@]}"; do
    name="$(basename "$script" .sh)"
    timed "$name" run "$name" "$script"
  done
fi
report_took
report_end
