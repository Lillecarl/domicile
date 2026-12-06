#!/usr/bin/env bash
# Checks that engine-footprint.json lists every Chromium directory the engine's
# patch series edits, and no other. A patch reaching a new directory adds it
# here, which the security gate holds for approval.
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
want="$("$ROOT/scripts/engine-footprint.sh")"
have="$(jq -r '.directories[]' "$ROOT/engine-footprint.json" | LC_ALL=C sort)"
if [ "$want" = "$have" ]; then
  echo "ok: engine-footprint.json lists the $(printf '%s\n' "$want" | wc -l) directories the series edits"
else
  echo "FAIL: engine-footprint.json differs from the series (< series, > file):"
  diff <(printf '%s\n' "$want") <(printf '%s\n' "$have")
  echo "Regenerate: tools/security-gate/scripts/engine-footprint.sh | jq -R . | jq -s '{directories: .}'"
  exit 1
fi
