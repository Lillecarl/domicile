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
# `src/wire-schemas.ts` and `src/wire-types.ts`, from its schema, and both
# sides of the Electron socket from electron-host's schema: its
# `src/engine-wire-schemas.ts` and `src/engine-wire-types.ts`, and the
# engine's `electron_lines.{h,cc}` and `electron_events.{h,cc}`. And, from
# the SDK's own lists in `src/webview-element.ts` rather than a schema, the
# engine's copies of the `<webview>` element's names, `web_view_names.mojom`
# and `web_view_names.h`.
#
# The schemas themselves are checked against the Rust types by
# `domicile-protocol/tests/schema.rs` and `domicile-launch/tests/command_schema.rs` and
# `domicile-app-host/tests/app_host_schema.rs`. A protocol change that is not
# regenerated leaves these reading lines the compositor no longer writes, or
# the engine refusing a name the compositor sends. Fix
# with `bun run generate` in `platform/sdk/core`.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
CHECKED_IN=(
  "$ROOT/tools/testing/harnesses/e2e/src/wire.ts"
  "$ROOT/platform/sdk/core/src/desktop/portal-wire-schemas.ts"
  "$ROOT/platform/sdk/core/src/desktop/portal-wire-types.ts"
  "$ROOT/platform/sdk/core/src/wire-enums.ts"
  "$ROOT/platform/sdk/core/src/shell-wire-enums.ts"
  "$ROOT/platform/app-runtimes/client/src/wire-schemas.ts"
  "$ROOT/platform/app-runtimes/client/src/wire-types.ts"
  "$ROOT/platform/app-runtimes/electron/src/engine-wire-schemas.ts"
  "$ROOT/platform/app-runtimes/electron/src/engine-wire-types.ts"
  "$ROOT/platform/core/engine/src/components/domicile/common/wire_enums.h"
  "$ROOT/platform/core/engine/src/components/domicile/mojom/wire_enums.mojom"
  "$ROOT/platform/core/engine/src/components/domicile/mojom/web_view_names.mojom"
  "$ROOT/platform/core/engine/src/components/domicile/common/web_view_names.h"
  "$ROOT/platform/core/engine/src/components/domicile/common/host_lines.h"
  "$ROOT/platform/core/engine/src/components/domicile/common/host_lines.cc"
  "$ROOT/platform/core/engine/src/components/domicile/common/written_lines.h"
  "$ROOT/platform/core/engine/src/components/domicile/common/written_lines.cc"
  "$ROOT/platform/core/engine/src/components/domicile/common/command_lines.h"
  "$ROOT/platform/core/engine/src/components/domicile/common/command_lines.cc"
  "$ROOT/platform/core/engine/src/components/domicile/common/command_replies.h"
  "$ROOT/platform/core/engine/src/components/domicile/common/command_replies.cc"
  "$ROOT/platform/core/engine/src/components/domicile/common/electron_lines.h"
  "$ROOT/platform/core/engine/src/components/domicile/common/electron_lines.cc"
  "$ROOT/platform/core/engine/src/components/domicile/common/electron_events.h"
  "$ROOT/platform/core/engine/src/components/domicile/common/electron_events.cc"
  "$ROOT/platform/core/engine/src/third_party/blink/renderer/modules/domicile/domicile_cursor_shape.idl"
  "$ROOT/platform/core/engine/src/third_party/blink/renderer/modules/domicile/domicile_theme.idl"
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

if ! bun "$ROOT/platform/sdk/core/codegen/generate-wire.ts" "$WORK"; then
  echo "  FAIL  the generator runs"
  exit 1
fi

FAILED=0
for f in "${CHECKED_IN[@]}"; do
  what="${f#"$ROOT"/} is what the protocol's schema generates"
  if diff -u "$f" "$WORK/$(basename "$f")"; then
    printf '  ok    %s\n' "$what"
  else
    printf '  FAIL  %s\n' "$what"
    FAILED=$((FAILED + 1))
  fi
done

if [ "$FAILED" -gt 0 ]; then
  echo "    run \`bun run generate\` in platform/sdk/core"
  echo "$FAILED failed"
  exit 1
fi
echo "all ok"
