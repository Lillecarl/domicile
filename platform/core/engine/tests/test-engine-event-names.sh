#!/usr/bin/env bash
# Checks that DomicileHost's event names live in the fork's own list,
# not Blink's.
#
# Blink's core/events/event_type_names.json5 generates a header most of Blink
# includes, so adding a name there recompiles most of Blink (79 minutes on
# engine run 36179223074). The names live in
# modules/domicile/domicile_event_names.h, which only that directory includes.
#
# Without a build, this checks that no patch touches the global list, the
# fork's code names no event through it, and the fork's list, the IDL's
# `on<name>` handlers, DomicileHost's handlers and the windows-state guard's
# list match. The guard checks that each name fires.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
ENGINE="$ROOT/platform/core/engine"
DOMICILE="$ENGINE/src/third_party/blink/renderer/modules/domicile"
NAMES_H="$DOMICILE/domicile_event_names.h"

FAILED=0
expect() {
  if [ "$3" = "$2" ]; then
    printf '  ok    %s\n' "$1"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}
sorted() { tr ' ' '\n' | sed '/^$/d' | sort | tr '\n' ' '; }

touching="$(grep -l 'event_type_names.json5' "$ENGINE"/patches/*.patch 2>/dev/null | xargs -r -n1 basename | tr '\n' ' ')"
expect "no patch adds to Blink's global event names" "" "$touching"

# Platform events the fork listens to are Blink's to name: `resize` on the
# shell's window reports desktop size changes (DomicileHost::ReportGeometry),
# `keydown` a chord grabbed by name (DomicileHost::PageKeyDown),
# `DOMContentLoaded` when DomicileShell runs the shell, and the page input it
# routes (DomicileHost::RouteInput): `keyup`, `pointerdown`, `blur`,
# `pagehide`, `focusin` and `wheel`.
# Listed individually so a fork event dispatched through Blink's list fails.
LISTENED_TO="kResize kKeydown kDOMContentLoaded kKeyup kPointerdown kBlur kPagehide kFocusin kWheel"
global="$(grep -oE 'event_type_names::k[A-Za-z]+' "$DOMICILE"/* 2>/dev/null |
  grep -vE "::($(echo "$LISTENED_TO" | tr ' ' '|'))\$" |
  cut -d: -f1 | xargs -r -n1 basename | sort -u | tr '\n' ' ')"
expect "the fork's code names no event through Blink's list" "" "$global"

[ -f "$NAMES_H" ]
expect "the fork's names are in domicile_event_names.h" 0 "$?"

grep -q '"domicile_event_names.cc"' "$DOMICILE/BUILD.gn" &&
  grep -q '"domicile_event_names.h"' "$DOMICILE/BUILD.gn"
expect "and it is built" 0 "$?"

NAMES_CC="$DOMICILE/domicile_event_names.cc"
HOST_H="$DOMICILE/domicile_host.h"

# Each function the fork's list defines, as `Function name`.
defined="$(tr '\n' ' ' <"$NAMES_CC" |
  grep -oE '[A-Za-z]+\(\) \{ +static const base::NoDestructor<AtomicString> name\( *"[a-z]+"' |
  sed -E 's/^([A-Za-z]+).*"([a-z]+)"$/\1 \2/')"
ours="$(echo "$defined" | cut -d' ' -f2 | sorted)"
declared="$(grep -oE '^(const AtomicString& )?[A-Za-z]+\(\);' "$NAMES_H" | sed 's/.* //; s/();//' | sorted)"
expect "the header declares each name the list defines" \
  "$(echo "$defined" | cut -d' ' -f1 | sorted)" "$declared"
for line in $(echo "$defined" | tr ' ' ':'); do
  function="${line%%:*}" name="${line#*:}"
  lower="$(echo "$function" | tr 'A-Z' 'a-z')"
  [ "$lower" = "$name" ] || expect "$function names its own event" "$lower" "$name"
done

idl="$(sed -n 's/^ *attribute EventHandler on\([a-z]*\);.*/\1/p' "$DOMICILE/domicile_host.idl" | sorted)"
guard="$(sed -n '/^const EVENT_NAMES = \[/,/^\];/p' "$ENGINE/scripts/guard-windows-state.js" |
  grep -o '"[a-z]*"' | tr -d '"' | sorted)"

[ -n "$idl" ]
expect "the IDL declares handlers to compare against" 0 "$?"
expect "every on<name> in the IDL has a name in the fork's list" "$idl" "$ours"
expect "and the guard fires every one of them in a real engine" "$idl" "$guard"

# Each on<name> handler gets and sets the listener of its own name.
handlers="$(awk '/(EventListener\* on|void setOn)[a-z]+\(/ { h = $0; sub(/.*(EventListener\* on|void setOn)/, "", h); sub(/\(.*/, "", h) }
  /domicile_event_names::[A-Za-z]+\(\)/ && h != "" { f = $0; sub(/.*domicile_event_names::/, "", f); sub(/\(.*/, "", f); print h, f; h = "" }' "$HOST_H")"
expect "the host gets and sets every name's listener" \
  "$(echo "$idl $idl" | tr ' ' '\n' | sed '/^$/d' | sort | tr '\n' ' ')" \
  "$(echo "$handlers" | cut -d' ' -f1 | sort | tr '\n' ' ')"
mismatched="$(echo "$handlers" | while read -r handler function; do
  [ "$handler" = "$(echo "$function" | tr 'A-Z' 'a-z')" ] || printf '%s ' "$handler"
done)"
expect "each handler uses its own name's listener" "" "$mismatched"
grep -q 'DEFINE_ATTRIBUTE_EVENT_LISTENER(' "$DOMICILE/domicile_host.h"
expect "and none still comes from Blink's macro" 1 "$?"

[ "$FAILED" -eq 0 ] || { echo "$FAILED failed"; exit 1; }
echo "all ok"
