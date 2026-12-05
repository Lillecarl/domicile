#!/usr/bin/env bash
# Fails on a line the engine reads or writes by hand where the generated
# reader (`common/host_lines.cc`, `common/command_lines.cc`,
# `common/electron_lines.cc`) or writer (`common/written_lines.cc`,
# `common/command_replies.cc`, `common/electron_events.cc`) has it: a
# `type == "<read line>"` or a `Set("type", "<written line>")` (or, on the
# Electron socket, an `Event("<written line>"`) in the engine's own C++. One
# schema says what each line is (`domicile-protocol/wire/protocol.schema.json`
# for the chrome socket, `domicile-launch/wire/command.schema.json` for the
# command socket, `electron-host/wire/electron.schema.json` for the Electron
# socket), and a second reading of it drifts from the first.
#
# Add a line to the outputs in `platform/sdk/core/codegen/generate-wire.ts`
# and run `bun run generate` there, rather than spell it out here.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
cd "$ROOT"
COMMON=platform/core/engine/src/components/domicile/common

# The `type`s the reader `$2` names in `$1`'s `$2`.
reads_in() {
  sed -n "/^bool $2/,/^}/p" "$COMMON/$1" |
    grep -oE 'type == "[a-z_]+"' | sed -E 's/.*"([a-z_]+)"/\1/'
}
# The `type`s the writer in `$1` sets.
writes_in() {
  grep -oE 'dict\.Set\("type", "[a-z_]+"\)' "$COMMON/$1" |
    sed -E 's/.*"([a-z_]+)"\)/\1/'
}
for found in "$(reads_in host_lines.cc ReadsHostLine)" \
  "$(reads_in command_lines.cc ReadsCommand)" \
  "$(reads_in electron_lines.cc ReadsRequest)" \
  "$(writes_in written_lines.cc)" "$(writes_in command_replies.cc)" \
  "$(writes_in electron_events.cc)"; do
  [ -n "$found" ] || {
    echo "no lines in one of $COMMON's generated readers or writers — their shape moved. Fix this test with them." >&2
    exit 1
  }
done

ENGINE="$(git ls-files -- 'platform/core/engine/src/*.cc' 'platform/core/engine/src/*.h' |
  grep -v '^platform/core/engine/src/third_party/' |
  grep -vE '_(unit|browser)test\.cc$|/common/(host_lines|written_lines|command_lines|command_replies|electron_lines|electron_events)\.(h|cc)$')"
[ -n "$ENGINE" ] || {
  echo "SKIP: no tracked engine C++ — not a checkout?"
  exit 77
}
# The command socket's names (`set`, `refused`) are other sockets' too, so
# its lines are looked for only where the engine answers it.
COMMAND_SOCKET="$(printf '%s\n' "$ENGINE" |
  grep -E '/(browser/command_protocol\.(h|cc)|domicile_command_socket\.cc)$')"
[ -n "$COMMAND_SOCKET" ] || {
  echo "no command_protocol.cc or domicile_command_socket.cc — they moved. Fix this test with them." >&2
  exit 1
}

# The Electron socket's names (`hello`, `ready`) are other sockets' too, so
# its lines are looked for only where the engine answers it.
ELECTRON_SOCKET="$(printf '%s\n' "$ENGINE" | grep -E '/browser/electron_[a-z_]+\.(h|cc)$')"
printf '%s\n' "$ELECTRON_SOCKET" | grep -q '/browser/electron_protocol\.cc$' || {
  echo "no browser/electron_protocol.cc — it moved. Fix this test with it." >&2
  exit 1
}

# Each `$2` line read and each `$3` line written by hand in the files `$1`.
by_hand() {
  for type in $2; do
    printf '%s\n' "$1" | xargs grep -HnE -- "type == \"$type\"" || true
  done
  for type in $3; do
    printf '%s\n' "$1" | xargs grep -HnF -- "\"type\", \"$type\"" || true
    printf '%s\n' "$1" | xargs grep -HnF -- "Event(\"$type\"" || true
  done
}

READS="$(reads_in host_lines.cc ReadsHostLine)"
WRITES="$(writes_in written_lines.cc)"
COMMAND_READS="$(reads_in command_lines.cc ReadsCommand)"
COMMAND_WRITES="$(writes_in command_replies.cc)"
ELECTRON_READS="$(reads_in electron_lines.cc ReadsRequest)"
ELECTRON_WRITES="$(writes_in electron_events.cc)"
HITS="$(
  by_hand "$ENGINE" "$READS" "$WRITES"
  by_hand "$COMMAND_SOCKET" "$COMMAND_READS" "$COMMAND_WRITES"
  by_hand "$ELECTRON_SOCKET" "$ELECTRON_READS" "$ELECTRON_WRITES"
)"

count() { printf '%s\n' "$1" | wc -l; }
if [ -z "$HITS" ]; then
  echo "PASS: the engine reads $(count "$READS") lines and writes $(count "$WRITES") on the chrome socket, reads $(count "$COMMAND_READS") and writes $(count "$COMMAND_WRITES") on the command socket, and reads $(count "$ELECTRON_READS") and writes $(count "$ELECTRON_WRITES") on the Electron socket, only through the generated code"
  exit 0
fi
echo "Lines read or written by hand that the generated reader or writer has:"
echo
printf '%s\n' "$HITS"
exit 1
