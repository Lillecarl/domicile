#!/usr/bin/env bash
# Checks that <app> exists in the shell and nowhere else, and that a site in a
# <webview> cannot nest a <webview>.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-app-only-in-shell.sh /build/chromium/src
#
# The shell and a web page in its <webview> each report whether they have
# <app>, its interface, canvas.embedExternalSurface(), <webview> and its
# interface. The page must have none of them: an <app> there could embed any
# window and take its pixels from the shell, and a nested <webview> is a page
# no framing header applies to. The shell having all five is the control, so a
# page reporting none means the features are gated rather than broken.
#
# The page then puts a <webview> of its own at the server's /nested, which must
# never be asked for: the element is unknown there, and the browser binds a
# guest only for the shell and an app's own document. Its own <webview> loading
# /page is the control for that.
#
# Control: NEGATIVE=1 turns DomicileWebView on everywhere with
# --enable-blink-features, so the page has <webview> and really asks for a
# guest. The browser must refuse it (the WebViewGuestHost binder's bad
# message), and /nested must still never be asked for: the browser, not only
# the missing element, keeps a site from nesting a page.
#
# Headless, with no compositor or client.
set -u

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=platform/core/engine/scripts/lib-annotate.sh
. "$SCRIPTS/lib-annotate.sh"
# shellcheck source=platform/core/engine/scripts/lib-ports.sh
. "$SCRIPTS/lib-ports.sh"
# shellcheck source=platform/core/engine/scripts/lib-profile.sh
. "$SCRIPTS/lib-profile.sh"
# shellcheck source=platform/core/engine/scripts/lib-broker.sh
. "$SCRIPTS/lib-broker.sh"

CHROMIUM="${1:-}"
if [ -z "$CHROMIUM" ]; then
  annotate "guard-app-only-in-shell: no path to chromium/src was given"
  exit 1
fi

NEGATIVE="${NEGATIVE:-0}"
MODE="gated"
WHICH=""
FLAGS=()
if [ "$NEGATIVE" = "1" ]; then
  MODE="open"
  WHICH="-negative"
  FLAGS=(--enable-blink-features=DomicileWebView)
fi

OUT="${OUT:-out/Domicile}"
# Not any other guard's paths: CI runs the guards in one job.
BROKER="${BROKER:-/tmp/domicile-app-only-in-shell$WHICH-broker}"
PROFILE="${PROFILE:-/tmp/domicile-app-only-in-shell$WHICH-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-app-only-in-shell$WHICH-engine.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-app-only-in-shell$WHICH-http.log}"
FOR_SECONDS="${FOR_SECONDS:-60}"
# How long to watch for the page's nested <webview> to load after it asks for
# it. Bounded because it expects an absence.
WATCH_SECONDS="${WATCH_SECONDS:-5}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-app-only-in-shell: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-app-only-in-shell: no python3, and the page this checks is served by one"
  exit 77
}

rm -f "$HTTP_LOG"
python3 "$SCRIPTS/guard-app-only-in-shell-server.py" --port 0 >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
for _ in $(seq 1 60); do
  grep -q "serving" "$HTTP_LOG" 2>/dev/null && break
  sleep 0.25
done
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-app-only-in-shell: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}

fresh_broker
rm -rf "$PROFILE"; mkdir -p "$PROFILE"

rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --app="domicile://shell/?src=http://127.0.0.1:$PORT/page" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-app-only-in-shell.js" \
  "${FLAGS[@]}" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

# No early exit when it never comes: the verdict below says why, with the
# engine's log.
for _ in $(seq 1 $((FOR_SECONDS * 4))); do
  grep -qF "GUARD guest " "$ENGINE_LOG" 2>/dev/null && break
  sleep 0.25
done
# The absence is watched for from the page's nested request, or its renderer's
# death for making it (the control): either comes a second after the report.
for _ in $(seq 1 $((FOR_SECONDS * 4))); do
  grep -qE "GUARD guest nested-asked|Terminating render process" "$ENGINE_LOG" 2>/dev/null && break
  sleep 0.25
done
grep -qE "GUARD guest nested-asked|Terminating render process" "$ENGINE_LOG" 2>/dev/null &&
  sleep "$WATCH_SECONDS"

# The closing quote is Chromium's and keeps each match on the message: see
# guard-windows-state.sh.
SHELL_SAID=$(grep -oE '"GUARD shell [^"]*"' "$ENGINE_LOG" | head -1)
GUEST_SAID=$(grep -oE '"GUARD guest [^"]*"' "$ENGINE_LOG" | head -1)
# The server logs each request; one for /nested is the page's own <webview>.
NESTED="unloaded"
grep -qF '"GET /nested ' "$HTTP_LOG" 2>/dev/null && NESTED="loaded"
# The WebViewGuestHost binder's bad-message reason, which only a page that has
# the element (the control) reaches.
REFUSED="no"
grep -qF "only the shell and an app's own document, in its own window, may ask for a guest" \
  "$ENGINE_LOG" 2>/dev/null && REFUSED="yes"
MEASURED="$MODE $SHELL_SAID $GUEST_SAID nested=$NESTED refused=$REFUSED"

# Which end to blame. `platform/core/engine/tests/test-app-only-in-shell-guard.sh`
# runs this block directly.
FAILURE=""
PASSED=""
SHELL_HAS='"GUARD shell element=app interface=defined embed=defined webview=webview webview-interface=defined"'
GUEST_LACKS='"GUARD guest element=unknown interface=undefined embed=undefined webview=unknown webview-interface=undefined"'
GUEST_FLAGGED='"GUARD guest element=unknown interface=undefined embed=undefined webview=webview webview-interface=defined"'
case "$MEASURED" in
"gated $SHELL_HAS $GUEST_LACKS nested=unloaded "*)
  PASSED="the shell has <app> and <webview>, and a web page in a <webview> has neither and cannot nest one"
  ;;
"open $SHELL_HAS $GUEST_FLAGGED nested=unloaded refused=yes")
  PASSED="the control is sharp: a web page given <webview> by a flag asked for a guest, and the browser refused it"
  ;;
*" $SHELL_HAS "*" nested=loaded "*)
  FAILURE="A WEB PAGE IN A <webview> NESTED ONE: the server was asked for /nested. The WebViewGuestHost binder must refuse every document but the shell's and an app's own (IsAppsOwnDocument)"
  ;;
"open $SHELL_HAS $GUEST_FLAGGED nested=unloaded refused=no")
  FAILURE="the control is blunt: the page had <webview> by the flag but the browser never refused its guest. The page did not ask (HTMLWebViewElement::RequestGuest), or the WebViewGuestHost binder's reason changed"
  ;;
"open $SHELL_HAS \"GUARD guest "*)
  FAILURE="the control is blunt: --enable-blink-features=DomicileWebView did not give the page <webview>, or it gave it part of <app> ($GUEST_SAID)"
  ;;
"gated $SHELL_HAS \"GUARD guest "*)
  FAILURE="a web page in a <webview> has part of <app> or <webview> ($GUEST_SAID): DomicileExternalSurface or DomicileWebView is on outside domicile://shell/ and app modules"
  ;;
*" $SHELL_HAS "*)
  FAILURE="the <webview>'s page never reported: the guest was not created, or the page did not load"
  ;;
*' "GUARD shell '*)
  FAILURE="the shell lacks part of <app> or <webview> ($SHELL_SAID), so DomicileShell did not turn DomicileExternalSurface and DomicileWebView on"
  ;;
*)
  FAILURE="the shell never ran, or ran and never said so: DomicileShell did not run the module, or the module was refused"
  ;;
esac

echo "shell:  $SHELL_SAID"
echo "page:   $GUEST_SAID"
echo "nested: $NESTED"
echo "refused: $REFUSED"

if [ -z "$PASSED" ]; then
  annotate_from "guard-app-only-in-shell: $FAILURE" "$ENGINE_LOG"
  echo "guard-app-only-in-shell: $FAILURE" >&2
  echo "the engine said:" >&2
  tail -40 "$ENGINE_LOG" >&2
  echo "what the server was asked for:" >&2
  tail -20 "$HTTP_LOG" >&2
  exit 1
fi
echo "PASS: $PASSED"
