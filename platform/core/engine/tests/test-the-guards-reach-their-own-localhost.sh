#!/usr/bin/env bash
# Tests that every guard whose pages name `localhost` maps it to its server.
#
# The servers bind only 127.0.0.1, on a port the kernel picks without looking
# at ::1. Chromium answers `localhost` as ::1 first, so another process on
# `crux` that holds the port there would serve the page instead.
# `test-the-find-guards-frame-reaches-its-server.sh` runs the flag; this holds
# every guard to it.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SCRIPTS="$ROOT/platform/core/engine/scripts"
NAMES='(//|%2F%2F)localhost(:|%3A)'
FLAG='--host-resolver-rules="MAP localhost 127.0.0.1"'
# The rule alone, or first of a guard's rules.
GIVEN='--host-resolver-rules="MAP localhost 127\.0\.0\.1(, |")'

FAILED=0
FOUND=0
for guard in "$SCRIPTS"/guard-*.sh; do
  # The guard, and the servers and shells it names.
  files=("$guard")
  while IFS= read -r file; do
    [ -f "$SCRIPTS/$file" ] && files+=("$SCRIPTS/$file")
  done < <(grep -oE 'guard-[a-z0-9-]+\.(py|js)' "$guard" | sort -u)
  grep -qE "$NAMES" "${files[@]}" || continue
  FOUND=$((FOUND + 1))
  name="$(basename "$guard" .sh)"
  if grep -qE -- "$GIVEN" "$guard"; then
    printf '  ok    %s\n' "$name"
  else
    printf '  FAIL  %s loads localhost and does not pass %s\n' "$name" "$FLAG"
    FAILED=$((FAILED + 1))
  fi
done

if [ "$FOUND" -eq 0 ]; then
  echo "no guard names localhost: this test looks for the wrong thing" >&2
  exit 1
fi
[ "$FAILED" -eq 0 ] || {
  echo "$FAILED guard(s) can load another process's page" >&2
  exit 1
}
echo "every guard that loads localhost loads its own server's"
