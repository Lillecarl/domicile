#!/usr/bin/env bash
# Tests what `guard-client-window.sh` does with `GPU_RESTART=1`: it kills the
# engine's GPU process and passes only if the client's color comes back.
#
# The guard runs for real against a stand-in engine, which starts a GPU process
# and another when that one goes, and a stand-in compositor, which logs what
# the page shows: the client's color, and after the restart what each case
# says.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SCRIPTS="$ROOT/platform/core/engine/scripts"

if [ ! -r "/proc/self/task/$$/children" ]; then
  echo "SKIP: no /proc/<pid>/task/<pid>/children, so the GPU process cannot be found"
  exit 77
fi

FAILED=0
expect() { # what, wanted, got
  if [ "$2" = "$3" ]; then
    printf '  ok    %s\n' "$1"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# A checkout with the real guard, so `ROOT` in the guard finds the stand-in
# compositor.
REPO="$WORK/repo"
mkdir -p "$REPO/platform/core/engine/scripts" "$REPO/target/debug" \
  "$WORK/chromium/out/Domicile" "$WORK/bin"
cp "$SCRIPTS"/guard-client-window.sh "$SCRIPTS"/lib-*.sh \
  "$REPO/platform/core/engine/scripts/"

# The engine: the broker socket the guard waits for, then one GPU process after
# another. `$RUN/restarts` holds a line for each that went.
cat >"$WORK/chromium/out/Domicile/chrome" <<'ENGINE'
#!/usr/bin/env bash
if [ "${1:-}" = "--type=gpu-process" ]; then
  while :; do sleep 0.1; done
fi
for switch in "$@"; do
  case "$switch" in
    --domicile-broker-socket=*)
      python3 -c 'import socket, sys; socket.socket(socket.AF_UNIX).bind(sys.argv[1])' \
        "${switch#*=}" ;;
  esac
done
trap 'kill "$gpu" 2>/dev/null; exit' TERM
while :; do
  "$0" --type=gpu-process &
  gpu=$!
  wait "$gpu"
  echo went >>"$RUN/restarts"
done
ENGINE
touch "$WORK/chromium/out/Domicile/libdomicile_engine.so"
# The compositor: the client's color until the GPU process goes, then each of
# $AFTER in turn, the last one for ever.
cat >"$REPO/target/debug/domicile-compositor" <<'COMPOSITOR'
#!/usr/bin/env bash
echo "chrome protocol socket up"
read -ra later <<<"$AFTER"
while :; do
  drew=FF3366CC
  if [ -e "$RUN/restarts" ]; then
    drew="${later[0]}"
    [ "${#later[@]}" -gt 1 ] && later=("${later[@]:1}")
  fi
  echo "engine drew #$drew at the center of the browser's window"
  sleep 0.2
done
COMPOSITOR
printf '#!/usr/bin/env bash\n' >"$WORK/bin/kitty"
chmod +x "$WORK/chromium/out/Domicile/chrome" \
  "$REPO/target/debug/domicile-compositor" "$WORK/bin/kitty"

# Prints the guard's status and how many GPU processes went.
run_guard() { # environment...
  local run status; run="$(mktemp -d "$WORK/run.XXXXXX")"
  env "$@" RUN="$run" PATH="$WORK/bin:$PATH" RESTART_LOOKS=3 \
    BROKER="$run/broker" PROFILE="$run/profile" \
    DOMICILE_CONTROL_BUDGET_DIR="$run/budgets" \
    LOG_COPY="$run/comp.log" ENGINE_LOG_COPY="$run/engine.log" \
    XDG_RUNTIME_DIR="$run" \
    "$REPO/platform/core/engine/scripts/guard-client-window.sh" \
    "$WORK/chromium" >"$run/said" 2>&1
  status=$?
  echo "$status $(cat "$run/restarts" 2>/dev/null | wc -l)"
}

INDIGO=FF3F51B5
CLIENT=FF3366CC
expect "a window that comes back passes" "0 1" \
  "$(run_guard GPU_RESTART=1 AFTER="$INDIGO $INDIGO $INDIGO $CLIENT")"
expect "a window that stays blank fails" "1 1" \
  "$(run_guard GPU_RESTART=1 AFTER="$INDIGO")"
expect "a reading from before the restart does not count" "1 1" \
  "$(run_guard GPU_RESTART=1 AFTER="$CLIENT $INDIGO")"
expect "without GPU_RESTART the GPU process is left alone" "0 0" \
  "$(run_guard AFTER="$INDIGO")"

[ "$FAILED" -eq 0 ] || { echo "$FAILED failed"; exit 1; }
echo "all passed"
