#!/usr/bin/env bash
# Checks a harness stopped by a signal dies of it, with its browser, rather
# than failing its check as though the page had closed. Turbo stops its other
# tasks so once one fails, and a stopped harness that exits 1 reads as a second
# failure (test-bar-popovers-fit-the-screen, 2026-12-04).
# DOMICILE_POPOVER_CHROMIUM names a Chromium in place of Playwright's own.
set -u
cd "$(dirname "$0")/.."

FAILED=0
ok() { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n' "$1"; FAILED=$((FAILED + 1)); }

stopped_by() { # signal
  local signal="$1" marker out harness status
  marker="stopped-harness-check-$$-$signal"
  out="$(mktemp)"
  bun src/stopped-fixture.ts "$marker" \
    ${DOMICILE_POPOVER_CHROMIUM:+--chromium "$DOMICILE_POPOVER_CHROMIUM"} \
    >"$out" 2>&1 &
  harness=$!
  for _ in $(seq 300); do
    grep -qx waiting "$out" && break
    kill -0 "$harness" 2>/dev/null || break
    sleep 0.1
  done
  if grep -q '^SKIP:' "$out"; then
    wait "$harness"
    echo "SKIP: $(sed -n 's/^SKIP: *//p' "$out")"
    rm -f "$out"; exit 77
  fi
  if ! grep -qx waiting "$out"; then
    fail "$signal: the harness never waited on its page"; cat "$out"
    kill -9 "$harness" 2>/dev/null; rm -f "$out"; return
  fi
  kill "-$signal" "$harness"
  wait "$harness"
  status=$?
  expected=$((128 + $(kill -l "$signal")))
  if [ "$status" -eq "$expected" ]; then
    ok "$signal: the harness dies of it"
  else
    fail "$signal: the harness exited $status, not $expected (died of $signal)"
    cat "$out"
  fi
  if grep -q "test-harness-popovers: stopped by SIG$signal, before a verdict" "$out"; then
    ok "$signal: the harness says it was stopped"
  else
    fail "$signal: the harness did not say it was stopped"
  fi
  if grep -q "has been closed" "$out"; then
    fail "$signal: the check failed on a closed page"; cat "$out"
  fi
  for _ in $(seq 100); do
    pgrep -f -- "--$marker" >/dev/null || break
    sleep 0.1
  done
  if pgrep -f -- "--$marker" >/dev/null; then
    fail "$signal: the browser outlived the harness"
    pkill -9 -f -- "--$marker"
  else
    ok "$signal: the browser goes with it"
  fi
  rm -f "$out"
}

for signal in INT TERM HUP; do
  stopped_by "$signal"
done

[ "$FAILED" -eq 0 ] && echo "PASS: a harness stopped by SIGINT, SIGTERM or SIGHUP dies of it, with its browser"
[ "$FAILED" -eq 0 ]
