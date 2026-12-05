#!/usr/bin/env bash
# A page a shell loads before the compositor's `browser_profiles` arrive is
# blocked as one loaded after: its requests wait for the blocker the config
# names.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-ad-blocking-before-config.sh /build/chromium/src
#
# Headless and software-composited like the other <webview> guards. It reads
# the page's console line and the blocker's from the engine's log, so it needs
# no pixels and no client.
#
# WHY THIS EXISTS. A shell runs once its document parses, which can be before
# the compositor's handshake reaches the engine: a desk's first pages, such as
# its inboxes, load then. With a control socket, AdBlocking holds each request
# (WhenReady) from the start until the config's first blocker is built
# (domicile_ad_blocking.cc). Without that, the page's requests were checked by
# no blocker and its ads loaded (guard-site-privacy.sh's first page, CI jobs
# 143911637863 and 144065774274).
#
# The list and the rule are guard-ad-blocking.sh's. The stand-in compositor
# sends the profiles, the list and the rule PROFILES_AFTER seconds after its
# welcome; the shell (guard-ad-blocking-before-config.js) loads the page at
# once. Asserted:
#
#   the shell page ran                or nothing was set up
#   requests waited for the blocker   the page loaded before the config, or
#                                     this guard proves nothing
#   early: B L B L L                  third first mine allowed ok, as on a
#                                     page loaded after the config
set -u

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=platform/core/engine/scripts/lib-annotate.sh
. "$SCRIPTS/lib-annotate.sh"
# shellcheck source=platform/core/engine/scripts/lib-last-words.sh
. "$SCRIPTS/lib-last-words.sh"
# shellcheck source=platform/core/engine/scripts/lib-ports.sh
. "$SCRIPTS/lib-ports.sh"
# shellcheck source=platform/core/engine/scripts/lib-profile.sh
. "$SCRIPTS/lib-profile.sh"
# shellcheck source=platform/core/engine/scripts/lib-broker.sh
. "$SCRIPTS/lib-broker.sh"

CHROMIUM="${1:-}"
if [ -z "$CHROMIUM" ]; then
  annotate "guard-ad-blocking-before-config: no path to chromium/src was given"
  exit 1
fi

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-before-config-broker}"
CONTROL="${CONTROL:-/tmp/domicile-before-config-control}"
PROFILE="${PROFILE:-/tmp/domicile-before-config-profile}"
LIST="${LIST:-/tmp/domicile-before-config-list.txt}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-before-config-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-before-config-socket.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-before-config-http.log}"
FOR_SECONDS="${FOR_SECONDS:-60}"
# Long enough that the shell's page asks for its scripts first.
PROFILES_AFTER="${PROFILES_AFTER:-3}"
# Without a size the headless window's viewport is empty, so the <webview> is
# out of it.
WIDTH="${WIDTH:-1024}"
HEIGHT="${HEIGHT:-768}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
  rm -f "$LIST"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-ad-blocking-before-config: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
command -v python3 >/dev/null || {
  skip "guard-ad-blocking-before-config: no python3, which serves the page and the compositor's end of the socket"
  exit 77
}

fresh_broker
rm -f "$CONTROL"
rm -rf "$PROFILE"; mkdir -p "$PROFILE"

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF -- "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# 1. The list, as a path: a guard fetches nothing from the internet.
printf '! a list for guard-ad-blocking-before-config.sh\n/ads/*\n@@/ads/allowed.js\n' >"$LIST"

# 2. The page, on its own server like every <webview> guard's.
rm -f "$HTTP_LOG"
python3 "$SCRIPTS/guard-ad-blocking-server.py" --port 0 >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "serving" "$HTTP_LOG" || {
  annotate_from "guard-ad-blocking-before-config: its page server never came up" "$HTTP_LOG"
  exit 1
}
PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-ad-blocking-before-config: its page server never said which port it took" "$HTTP_LOG"
  exit 1
}

# 3. The compositor's end, slow with the profiles, the list and the rule.
PROFILES="{\"profiles\": [\
{\"id\": \"default\", \"name\": \"Default\", \"color\": \"#0d9488\", \
\"private\": false, \"extensions\": null}, \
{\"id\": \"private\", \"name\": \"Private\", \"color\": \"#a78bfa\", \
\"private\": true, \"extensions\": null}], \
\"default_profile\": \"default\", \"default_private_profile\": \"private\", \
\"sites\": {}, \"block_lists\": [\"$LIST\"], \"block_rules\": [\"/mine/*\"]}"
rm -f "$SOCKET_LOG"
python3 "$SCRIPTS/guard-extension-installer-compositor.py" \
  --socket "$CONTROL" --browser-profiles "$PROFILES" \
  --profiles-after "$PROFILES_AFTER" >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "guard-ad-blocking-before-config: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  exit 1
}

# 4. The engine, with this guard's shell. `domicile_ad_blocking` at 1 says
#    how many requests waited and what was blocked.
PAGE="http%3A%2F%2F127.0.0.1%3A$PORT%2Fpage"
rm -f "$ENGINE_LOG"
"$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --window-size="$WIDTH,$HEIGHT" \
  --app="domicile://shell/?page=$PAGE" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-ad-blocking-before-config.js" \
  --domicile-control-socket="$CONTROL" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 --vmodule="domicile_ad_blocking=1" \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

# 5. Wait for the page's report and the first blocker, in either order.
wait_for_line $((FOR_SECONDS * 4)) "GUARD ads as=early" "$ENGINE_LOG"
wait_for_line $((FOR_SECONDS * 4)) "ad blocking: blocking;" "$ENGINE_LOG"

# Whether the shell ran; how many requests waited for the first blocker (`?`
# for no build); and the page as third first mine allowed ok, a letter each
# (B blocked, L loaded, ? no report).
READ="$(awk '
  /GUARD shell-loaded/ { shell = 1 }
  match($0, /ad blocking: blocking; [0-9]+ requests waited/) {
    if (waited == "") {
      waited = substr($0, RSTART + 23, RLENGTH - 23)
      sub(/ .*/, "", waited)
    }
  }
  match($0, /GUARD ads as=early( [a-z]+=[a-z]+)+/) {
    n = split(substr($0, RSTART + 10, RLENGTH - 10), f, / /)
    for (i = 2; i <= n; i++) {
      split(f[i], kv, /=/)
      ran[kv[1]] = kv[2]
    }
  }
  END {
    split("third first mine allowed ok", w, / /)
    out = ""
    for (i = 1; i <= 5; i++) {
      out = out (ran[w[i]] == "blocked" ? "B" : ran[w[i]] == "loaded" ? "L" : "?")
    }
    printf "%d %s %s\n", shell, (waited == "" ? "?" : waited), out
  }' "$ENGINE_LOG" 2>/dev/null)"

MEASURED="$READ"
echo
echo "measured: $MEASURED"
echo "  (shell, requests that waited for the first blocker, then the page as"
echo "   third first mine allowed ok)"

# Which end to blame. `platform/core/engine/tests/test-ad-blocking-before-config-guard.sh`
# runs the reading and this block directly.
FAILURE=""
PASSED=""
read -r RAN WAITED EARLY <<<"$MEASURED"
if [ "$RAN" != 1 ]; then
  FAILURE="the shell page never ran, so nothing here was set up: the module \
did not load, or it threw, and the engine log has its console"
elif [ "$WAITED" = "?" ]; then
  FAILURE="the blocker was never built: the stand-in's browser_profiles \
never reached AdBlocking::Configure, and the stand-in's log says whether it \
sent them"
elif [ "$WAITED" = 0 ]; then
  FAILURE="NO REQUEST WAITED FOR THE FIRST BLOCKER ($EARLY): the page's \
requests went to the network before the compositor's config, so AdBlocking \
was ready before any config (ready_ in domicile_ad_blocking.cc), or the page \
loaded after the config and this guard proved nothing"
elif [ "$EARLY" != BLBLL ]; then
  FAILURE="A PAGE LOADED BEFORE THE CONFIG WAS NOT BLOCKED AS ONE AFTER \
($EARLY, for BLBLL as third first mine allowed ok): the requests that waited \
were not checked once the blocker was up (AdBlockingURLLoaderFactory::Start)"
else
  PASSED="a page loaded before the compositor's config waited for its \
blocker ($WAITED requests) and was blocked as one loaded after"
fi

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate_from "guard-ad-blocking-before-config: $FAILURE" "$ENGINE_LOG"
echo "the compositor stand-in said:" >&2
tail -20 "$SOCKET_LOG" >&2
echo "the page server said:" >&2
tail -20 "$HTTP_LOG" >&2
echo "the page's report, and the blocker's, in order:" >&2
grep -E "GUARD |domicile: ad blocking|domicile: block list" "$ENGINE_LOG" >&2
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
# Again last: the check prints only a failed guard's tail.
echo "measured: $MEASURED" >&2
echo "guard-ad-blocking-before-config: $FAILURE" >&2
exit 1
