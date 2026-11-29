#!/usr/bin/env bash
# Fails on a zod schema written by hand for a line a generated schema has: a
# `type: z.literal("<line>")` in TypeScript outside the generated files. Each
# socket's schema (`platform/core/protocol/wire/protocol.schema.json`,
# `platform/app-runtimes/electron/wire/electron.schema.json`) says what each
# line is, and a second reading of it drifts from the first. The engine's C++
# has the same check in
# `platform/core/engine/tests/test-the-engine-reads-and-writes-lines-by-the-schema.sh`.
#
# Add the line to an output in `platform/sdk/core/codegen/generate-wire.ts`
# and run `bun run generate` there, rather than spell it out by hand.
#
# `../hand-written-lines.txt` lists the hand-written ones there were when this
# check landed, as `<file> <line type>`. One not in it fails; so does an entry
# for one that is gone, so the list only shrinks.
set -u

PACKAGE="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(cd "$PACKAGE/../.." && pwd)"
cd "$ROOT"

# Generated files say near their top not to edit them.
GENERATED="$(git grep -lE "Do not|Don't" -- '*.ts' '*.tsx' | while read -r file; do
  head -5 "$file" | sed 's|^ *//[/!]* *||' | tr '\n' ' ' | grep -qE "(Do not|Don't) edit" &&
    printf '%s\n' "$file"
done | sort)"
LINES="$(printf '%s\n' "$GENERATED" | xargs grep -ohE 'type: z\.literal\("[a-z_]+"\)' |
  sed -E 's/.*"([a-z_]+)".*/\1/' | sort -u)"
[ -n "$LINES" ] || {
  echo "FAIL: no generated file has a line's \`type: z.literal(...)\`; the generated zod's shape moved. Fix this test with it."
  exit 1
}

# Tests build lines to send; only the code that reads them parses.
HAND="$(git ls-files -- '*.ts' '*.tsx' | grep -vxF -f <(printf '%s\n' "$GENERATED") |
  grep -vE '\.test\.tsx?$|\.stories\.tsx$|/tests/' |
  xargs grep -oHE 'type: z\.literal\("[a-z_]+"\)' |
  sed -E 's/^([^:]+):.*"([a-z_]+)".*/\1 \2/' |
  awk 'NR == FNR { line[$0] = 1; next } $2 in line' <(printf '%s\n' "$LINES") - |
  sort -u)"
KNOWN="$(grep -vE '^(#|$)' "$PACKAGE/hand-written-lines.txt" | sort -u)"

NEW="$(comm -23 <(printf '%s\n' "$HAND" | sed '/^$/d') <(printf '%s\n' "$KNOWN" | sed '/^$/d'))"
GONE="$(comm -13 <(printf '%s\n' "$HAND" | sed '/^$/d') <(printf '%s\n' "$KNOWN" | sed '/^$/d'))"
[ -z "$NEW" ] || {
  printf '%s\n' "$NEW"
  echo "FAIL: a zod schema written by hand for a line a generated schema has (above); generate it instead"
  exit 1
}
[ -z "$GONE" ] || {
  printf '%s\n' "$GONE"
  echo "FAIL: hand-written-lines.txt names lines no longer written by hand (above); take them off it"
  exit 1
}
echo "PASS: $(printf '%s\n' "$LINES" | wc -l) generated lines, $(printf '%s\n' "$KNOWN" | sed '/^$/d' | wc -l) still read by hand as hand-written-lines.txt lists"
