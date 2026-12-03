#!/usr/bin/env bash
# Tests that every workflow reading Domicile's Nix cache (`accept-flake-config`)
# resumes a stalled download after 30 s: a stall there has cost a run 5-10 min
# at nix's default of 300.
set -u

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"

FAILED=0
found=0
for workflow in "$ROOT"/.github/workflows/*.yml; do
  grep -q 'accept-flake-config = true' "$workflow" || continue
  found=$((found + 1))
  name="$(basename "$workflow")"
  if grep -qE '^ +stalled-download-timeout = 30$' "$workflow"; then
    printf '  ok    %s resumes a stalled download after 30 s\n' "$name"
  else
    printf '  FAIL  %s resumes a stalled download after 30 s\n    it has no stalled-download-timeout = 30\n' "$name"
    FAILED=$((FAILED + 1))
  fi
done

if [ "$found" -gt 0 ]; then
  printf '  ok    workflows that read the cache were found at all (%s)\n' "$found"
else
  printf '  FAIL  workflows that read the cache were found at all\n'
  FAILED=$((FAILED + 1))
fi

[ "$FAILED" -eq 0 ]
