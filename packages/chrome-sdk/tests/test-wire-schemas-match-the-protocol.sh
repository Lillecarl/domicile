#!/usr/bin/env bash
# Checks that the other sides of the chrome socket are what
# `domicile-protocol`'s JSON Schema generates: the e2e harness's `src/wire.ts`,
# the SDK's `src/desktop/portal-wire-schemas.ts`,
# `src/desktop/portal-wire-types.ts`, `src/wire-enums.ts` and
# `src/shell-wire-enums.ts`, the engine's
# lists of the same names (`wire_enums.h`, `wire_enums.mojom` and two `.idl`
# files), its reader of the compositor's lines (`host_lines.{h,cc}`) and its
# writer of its own (`written_lines.{h,cc}`), and its side of the command
# socket, from `domicile-launch`'s schema (`command_lines.{h,cc}`,
# `command_replies.{h,cc}`), and the app host's client's
# `src/wire-schemas.ts` and `src/wire-types.ts`, from its schema.
#
# The schemas themselves are checked against the Rust types by
# `domicile-protocol/tests/schema.rs` and `domicile-launch/tests/command_schema.rs` and
# `domicile-app-host/tests/app_host_schema.rs`. A protocol change that is not
# regenerated leaves these reading lines the compositor no longer writes, or
# the engine refusing a name the compositor sends. Fix
# with `bun run generate` in `packages/chrome-sdk`.
set -u

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
CHECKED_IN=(
  "$ROOT/packages/test-harness-e2e/src/wire.ts"
  "$ROOT/packages/chrome-sdk/src/desktop/portal-wire-schemas.ts"
  "$ROOT/packages/chrome-sdk/src/desktop/portal-wire-types.ts"
  "$ROOT/packages/chrome-sdk/src/wire-enums.ts"
  "$ROOT/packages/chrome-sdk/src/shell-wire-enums.ts"
  "$ROOT/packages/app-host-client/src/wire-schemas.ts"
  "$ROOT/packages/app-host-client/src/wire-types.ts"
  "$ROOT/packages/domicile-engine/src/components/domicile/common/wire_enums.h"
  "$ROOT/packages/domicile-engine/src/components/domicile/mojom/wire_enums.mojom"
  "$ROOT/packages/domicile-engine/src/components/domicile/common/host_lines.h"
  "$ROOT/packages/domicile-engine/src/components/domicile/common/host_lines.cc"
  "$ROOT/packages/domicile-engine/src/components/domicile/common/written_lines.h"
  "$ROOT/packages/domicile-engine/src/components/domicile/common/written_lines.cc"
  "$ROOT/packages/domicile-engine/src/components/domicile/common/command_lines.h"
  "$ROOT/packages/domicile-engine/src/components/domicile/common/command_lines.cc"
  "$ROOT/packages/domicile-engine/src/components/domicile/common/command_replies.h"
  "$ROOT/packages/domicile-engine/src/components/domicile/common/command_replies.cc"
  "$ROOT/packages/domicile-engine/src/third_party/blink/renderer/modules/domicile/domicile_cursor_shape.idl"
  "$ROOT/packages/domicile-engine/src/third_party/blink/renderer/modules/domicile/domicile_theme.idl"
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
