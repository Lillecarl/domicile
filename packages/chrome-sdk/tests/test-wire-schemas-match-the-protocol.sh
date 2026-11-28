#!/usr/bin/env bash
# Checks that the e2e harness's `src/wire.ts` is what `domicile-protocol`'s
# JSON Schema generates.
#
# The schema itself is checked against the Rust types by
# `domicile-protocol/tests/schema.rs`. A protocol change that is not
# regenerated leaves the harness reading lines the compositor no longer
# writes. Fix with `bun run generate` in `packages/chrome-sdk`.
set -u

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
CHECKED_IN="$ROOT/packages/e2e-harness/src/wire.ts"
[ -f "$CHECKED_IN" ] || { echo "no $CHECKED_IN" >&2; exit 1; }
command -v bun >/dev/null 2>&1 || {
  echo "SKIP: no bun to run the generator with"
  exit 77
}

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

if ! bun "$ROOT/packages/chrome-sdk/codegen/generate-wire.ts" "$WORK/wire.ts"; then
  echo "  FAIL  the generator runs"
  exit 1
fi

if diff -u "$CHECKED_IN" "$WORK/wire.ts"; then
  echo "  ok    e2e-harness/src/wire.ts is what the protocol's schema generates"
  echo "all ok"
else
  echo "  FAIL  e2e-harness/src/wire.ts is what the protocol's schema generates"
  echo "    run \`bun run generate\` in packages/chrome-sdk"
  exit 1
fi
