#!/usr/bin/env bash
# Checks that the TypeScript sides of the chrome socket are what
# `domicile-protocol`'s JSON Schema generates: the e2e harness's `src/wire.ts`,
# and the SDK's `src/desktop/portal-wire-schemas.ts` and
# `src/desktop/portal-wire-types.ts`.
#
# The schema itself is checked against the Rust types by
# `domicile-protocol/tests/schema.rs`. A protocol change that is not
# regenerated leaves these reading lines the compositor no longer writes. Fix
# with `bun run generate` in `packages/chrome-sdk`.
set -u

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
CHECKED_IN=(
  "$ROOT/packages/e2e-harness/src/wire.ts"
  "$ROOT/packages/chrome-sdk/src/desktop/portal-wire-schemas.ts"
  "$ROOT/packages/chrome-sdk/src/desktop/portal-wire-types.ts"
)
for f in "${CHECKED_IN[@]}"; do
  [ -f "$f" ] || { echo "no $f" >&2; exit 1; }
done
command -v bun >/dev/null 2>&1 || {
  echo "SKIP: no bun to run the generator with"
  exit 77
}

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

if ! bun "$ROOT/packages/chrome-sdk/codegen/generate-wire.ts" "$WORK"; then
  echo "  FAIL  the generator runs"
  exit 1
fi

FAILED=0
for f in "${CHECKED_IN[@]}"; do
  what="${f#"$ROOT"/packages/} is what the protocol's schema generates"
  if diff -u "$f" "$WORK/$(basename "$f")"; then
    printf '  ok    %s\n' "$what"
  else
    printf '  FAIL  %s\n' "$what"
    FAILED=$((FAILED + 1))
  fi
done

if [ "$FAILED" -gt 0 ]; then
  echo "    run \`bun run generate\` in packages/chrome-sdk"
  echo "$FAILED failed"
  exit 1
fi
echo "all ok"
