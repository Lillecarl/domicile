#!/usr/bin/env bash
# Checks that capabilities.json gives each package exactly the capabilities its
# shipped code uses. Code that reaches for a new one adds it here, which the
# security gate holds for approval.
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
want="$(bun "$ROOT/src/tree-capabilities.ts" | jq -S .)"
have="$(jq -S . "$ROOT/capabilities.json")"
if [ "$want" = "$have" ]; then
  echo "ok: capabilities.json matches the $(jq length "$ROOT/capabilities.json") packages' code"
else
  echo "FAIL: capabilities.json differs from the code (< code, > file):"
  diff <(printf '%s\n' "$want") <(printf '%s\n' "$have")
  echo "Regenerate: bun test/security/src/tree-capabilities.ts > test/security/capabilities.json"
  exit 1
fi
