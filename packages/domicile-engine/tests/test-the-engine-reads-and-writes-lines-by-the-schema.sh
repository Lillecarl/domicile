#!/usr/bin/env bash
# Fails on a line the engine reads or writes by hand where the generated
# reader (`common/host_lines.cc`) or writer (`common/written_lines.cc`) has
# it: a `type == "<read line>"` or a `Set("type", "<written line>")` in the
# engine's own C++. One schema, `domicile-protocol/wire/protocol.schema.json`,
# says what each line is, and a second reading of it drifts from the first.
#
# Add a line to `HOST_LINES` or `WRITTEN_LINES` in
# `packages/chrome-sdk/codegen/generate-wire.ts` and run `bun run generate`
# there, rather than spell it out here.
set -u

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$ROOT"
COMMON=packages/domicile-engine/src/components/domicile/common

READS="$(sed -n '/^bool ReadsHostLine/,/^}/p' "$COMMON/host_lines.cc" |
  grep -oE 'type == "[a-z_]+"' | sed -E 's/.*"([a-z_]+)"/\1/')"
WRITES="$(grep -oE 'dict\.Set\("type", "[a-z_]+"\)' "$COMMON/written_lines.cc" |
  sed -E 's/.*"([a-z_]+)"\)/\1/')"
[ -n "$READS" ] && [ -n "$WRITES" ] || {
  echo "no lines in $COMMON/host_lines.cc or written_lines.cc — their shape moved. Fix this test with them." >&2
  exit 1
}

FILES="$(git ls-files -- 'packages/domicile-engine/src/*.cc' 'packages/domicile-engine/src/*.h' |
  grep -v '^packages/domicile-engine/src/third_party/' |
  grep -vE '_(unit|browser)test\.cc$|/common/(host|written)_lines\.(h|cc)$')"
[ -n "$FILES" ] || {
  echo "SKIP: no tracked engine C++ — not a checkout?"
  exit 77
}

HITS="$(
  for type in $READS; do
    printf '%s\n' "$FILES" | xargs grep -HnE -- "type == \"$type\"" || true
  done
  for type in $WRITES; do
    printf '%s\n' "$FILES" | xargs grep -HnF -- "\"type\", \"$type\"" || true
  done
)"

if [ -z "$HITS" ]; then
  echo "PASS: the engine reads $(printf '%s\n' "$READS" | wc -l) lines and writes $(printf '%s\n' "$WRITES" | wc -l) only through the generated code"
  exit 0
fi
echo "Lines read or written by hand that the generated reader or writer has:"
echo
printf '%s\n' "$HITS"
exit 1
