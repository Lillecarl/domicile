#!/usr/bin/env bash
# A desktop that starts before its network does fetches its block lists once the
# network comes up, and blocks with them.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-block-lists-once-online.sh /build/chromium/src
#
# Headless and software-composited like the other <webview> guards. It reads the
# pages' console lines and the blocker's from the engine's log, so it needs no
# pixels and no client.
#
# WHY THIS EXISTS. The engine fetches the config's `https:` lists as it starts,
# then checks them every hour. On a first run no copy of them is kept, so a
# desktop that joins Wi-Fi after it starts would block nothing for that hour,
# while its shield says Standard. AdBlocking hears each change of the network
# (OnConnectionChanged in domicile_ad_blocking.cc) and fetches what it lacks.
#
# HOW THE NETWORK COMES UP. The guard runs itself in a user and network
# namespace of its own, which needs no root. That has a loopback interface
# alone, which Chromium counts as no network, and the guard's servers are on
# it. guard-block-lists-once-online-network.py, which makes the namespace, then
# adds a virtual Ethernet pair, and Chromium hears of it from the kernel as it
# does of Wi-Fi.
#
# The list, guard-ad-blocking.sh's, is on a server that fails each request until
# the list is there. In order, and asserted of a page opened at each `page`, as
# third first mine allowed ok (see guard-ad-blocking-server.py):
#
#   the first fetch fails       the desktop started without its network
#   the list is there
#   page before: L L B L L      the control: only the user's rule blocks, so
#                               nothing has fetched the list
#   the network comes up
#   page after: B L B L L       the list was fetched and blocks
#
# This doesn't cover the retry a minute after a fetch that failed on a network
# that is up: the engine's minute is a real one.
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
  annotate "guard-block-lists-once-online: no path to chromium/src was given"
  exit 1
fi

OUT="${OUT:-out/Domicile}"
BROKER="${BROKER:-/tmp/domicile-once-online-broker}"
CONTROL="${CONTROL:-/tmp/domicile-once-online-control}"
COMMAND="${COMMAND:-/tmp/domicile-once-online-command}"
PROFILE="${PROFILE:-/tmp/domicile-once-online-profile}"
LIST="${LIST:-/tmp/domicile-once-online-list.txt}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-once-online-engine.log}"
SOCKET_LOG="${SOCKET_LOG:-/tmp/domicile-once-online-socket.log}"
HTTP_LOG="${HTTP_LOG:-/tmp/domicile-once-online-http.log}"
LIST_LOG="${LIST_LOG:-/tmp/domicile-once-online-list.log}"
FOR_SECONDS="${FOR_SECONDS:-60}"
# Without a size the headless window's viewport is empty, so the <webview>s are
# out of it.
WIDTH="${WIDTH:-1024}"
HEIGHT="${HEIGHT:-768}"

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-block-lists-once-online: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}
for TOOL in python3 openssl; do
  command -v "$TOOL" >/dev/null || {
    skip "guard-block-lists-once-online: no $TOOL, which it serves its list, makes its network or its certificate with"
    exit 77
  }
done

# 0. The rest runs in a network of its own, as that network's root.
NETWORK="$SCRIPTS/guard-block-lists-once-online-network.py"
if [ "${2:-}" != "in-own-network" ]; then
  REFUSED="$(python3 "$NETWORK" enter true 2>&1)" || {
    skip "guard-block-lists-once-online: this machine lets no user make a network, and one must come up while the engine runs: ${REFUSED##*$'\n'}"
    exit 77
  }
  exec python3 "$NETWORK" enter "$0" "$CHROMIUM" in-own-network
fi

STARTED=()
CERTS=""
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
  rm -f "$LIST" "$COMMAND"
  [ -n "$CERTS" ] && rm -rf "$CERTS"
}
trap cleanup EXIT

fresh_broker
rm -f "$CONTROL" "$COMMAND" "$LIST"
rm -rf "$PROFILE"; mkdir -p "$PROFILE"

wait_for_line() { # $1 tries, $2 pattern, $3 file
  for _ in $(seq 1 "$1"); do
    grep -qF -- "$2" "$3" 2>/dev/null && return 0
    sleep 0.25
  done
  return 1
}

# 1. The list's server, over https with a certificate the engine is told to
#    trust. It has no list yet.
CERTS="$(mktemp -d)"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=127.0.0.1 \
  -addext subjectAltName=IP:127.0.0.1 \
  -keyout "$CERTS/key.pem" -out "$CERTS/cert.pem" >"$CERTS/openssl.log" 2>&1 || {
  annotate_from "guard-block-lists-once-online: openssl could not make a certificate" "$CERTS/openssl.log"
  exit 1
}
SPKI="$(openssl x509 -in "$CERTS/cert.pem" -pubkey -noout |
  openssl pkey -pubin -outform der |
  openssl dgst -sha256 -binary | base64)"
rm -f "$LIST_LOG" "$HTTP_LOG"
python3 "$SCRIPTS/guard-block-lists-once-online-server.py" --port 0 \
  --list "$LIST" --cert "$CERTS/cert.pem" --key "$CERTS/key.pem" >"$LIST_LOG" 2>&1 &
STARTED+=($!)

# 2. The pages.
python3 "$SCRIPTS/guard-ad-blocking-server.py" --port 0 >"$HTTP_LOG" 2>&1 &
STARTED+=($!)
for LOG in "$LIST_LOG" "$HTTP_LOG"; do
  wait_for_line 240 "serving" "$LOG" || {
    annotate_from "guard-block-lists-once-online: one of its servers never came up" "$LOG"
    exit 1
  }
done
LIST_PORT="$(served_port "$LIST_LOG")" && PORT="$(served_port "$HTTP_LOG")" || {
  annotate_from "guard-block-lists-once-online: one of its servers never said which port it took" "$LIST_LOG"
  exit 1
}

# 3. The compositor's end, with the list and the user's rule.
PROFILES="{\"profiles\": [\
{\"id\": \"default\", \"name\": \"Default\", \"color\": \"#0d9488\", \
\"private\": false, \"extensions\": null}, \
{\"id\": \"private\", \"name\": \"Private\", \"color\": \"#a78bfa\", \
\"private\": true, \"extensions\": null}], \
\"default_profile\": \"default\", \"default_private_profile\": \"private\", \
\"sites\": {}, \"block_lists\": [\"https://127.0.0.1:$LIST_PORT/list.txt\"], \
\"block_rules\": [\"/mine/*\"]}"
rm -f "$SOCKET_LOG"
python3 "$SCRIPTS/guard-extension-installer-compositor.py" \
  --socket "$CONTROL" --browser-profiles "$PROFILES" >"$SOCKET_LOG" 2>&1 &
STARTED+=($!)
wait_for_line 240 "listening on" "$SOCKET_LOG" || {
  annotate_from "guard-block-lists-once-online: the compositor stand-in never listened on $CONTROL" "$SOCKET_LOG"
  exit 1
}

# 4. The engine, with a shell that draws every browser window.
#    `domicile_ad_blocking` at 1 says what was fetched and blocked.
#    It runs as a plain user: Chromium takes user 0 for one that may raise a
#    process's priority, and this network's root may not, which aborts it.
rm -f "$ENGINE_LOG"
python3 "$NETWORK" as-user "$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --host-resolver-rules="MAP localhost 127.0.0.1" \
  --ignore-certificate-errors-spki-list="$SPKI" \
  --window-size="$WIDTH,$HEIGHT" \
  --app="domicile://shell/" \
  --domicile-shell-root="$SCRIPTS" \
  --domicile-shell-module="guard-app-module.js" \
  --domicile-control-socket="$CONTROL" \
  --domicile-command-socket="$COMMAND" \
  --no-sandbox --password-store=basic --no-first-run --disable-component-update \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 --vmodule="domicile_ad_blocking=1" \
  --domicile-broker-socket="$BROKER" >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

# Opens the page as $1 in a browser window, as `domicile open` does, and waits
# for it to say which of its scripts ran.
open_page() {
  python3 - "$COMMAND" "http://127.0.0.1:$PORT/page?as=$1" <<'PY' >&2
import json, socket, sys

connection = socket.socket(socket.AF_UNIX)
connection.settimeout(30)
connection.connect(sys.argv[1])
line = json.dumps({"type": "open_url", "version": 1, "url": sys.argv[2]})
connection.sendall((line + "\n").encode())
print("opening %s: %s" % (sys.argv[2], connection.makefile().readline().strip()))
PY
  wait_for_line "$TRIES" "GUARD ads as=$1" "$ENGINE_LOG"
}

# 5. The first fetch fails; then the list is there, and later the network. Each
#    step waits on the one before, and the verdict names the first that failed.
TRIES=$((FOR_SECONDS * 4))
if wait_for_line "$TRIES" "GUARD shell-loaded" "$ENGINE_LOG" &&
  wait_for_line "$TRIES" "list.txt could not be fetched" "$ENGINE_LOG"; then
  printf '! a list for guard-block-lists-once-online.sh\n/ads/*\n@@/ads/allowed.js\n' >"$LIST"
  open_page before
  python3 "$NETWORK" link || {
    annotate "guard-block-lists-once-online: the kernel would not bring up a network, so nothing here was tested"
    exit 1
  }
  # Built again with the list, once it is kept.
  wait_for_line 80 "building from 1 of 1 block lists" "$ENGINE_LOG"
  open_page after
fi

# Whether the shell ran, whether the first fetch failed, then each page as
# third first mine allowed ok, a letter each (B blocked, L loaded, ? no report).
READ="$(awk '
  /GUARD shell-loaded/ { shell = 1 }
  /list\.txt could not be fetched/ { failed = 1 }
  match($0, /GUARD ads as=[a-z]+( [a-z]+=[a-z]+)+/) {
    n = split(substr($0, RSTART + 10, RLENGTH - 10), f, / /)
    split(f[1], as, /=/)
    for (i = 2; i <= n; i++) {
      split(f[i], kv, /=/)
      ran[as[2], kv[1]] = kv[2]
    }
  }
  function page(as,    w, i, r, out) {
    split("third first mine allowed ok", w, / /)
    for (i = 1; i <= 5; i++) {
      r = ran[as, w[i]]
      out = out (r == "blocked" ? "B" : r == "loaded" ? "L" : "?")
    }
    return out
  }
  END { printf "%d %d %s %s\n", shell, failed, page("before"), page("after") }
  ' "$ENGINE_LOG" 2>/dev/null)"

MEASURED="$READ"
echo
echo "measured: $MEASURED"
echo "  (shell, the first fetch failed, then the page before and after the"
echo "   network came up, as third first mine allowed ok)"

# Which end to blame. `platform/core/engine/tests/test-block-lists-once-online-guard.sh`
# runs the reading and this block directly.
FAILURE=""
PASSED=""
read -r RAN FAILED BEFORE AFTER <<<"$MEASURED"
if [ "$RAN" != 1 ]; then
  FAILURE="the shell page never ran, so nothing here was set up: the module \
did not load, or it threw, and the engine log has its console"
elif [ "$FAILED" != 1 ]; then
  FAILURE="the first fetch of the list never failed, so the engine did not \
start without its list: the list server's log says what it was asked for"
elif [ "$BEFORE" != LLBLL ]; then
  FAILURE="the page before the network came up was not blocked by the user's \
rule alone ($BEFORE, for LLBLL as third first mine allowed ok): the list was \
fetched already, or no blocker was built, and this guard proved nothing"
elif [ "$AFTER" = LLBLL ]; then
  FAILURE="THE LIST WAS NOT FETCHED ONCE THE NETWORK CAME UP: the page after \
it loaded what the list names, and the next check is an hour away \
(AdBlocking::OnConnectionChanged)"
elif [ "$AFTER" != BLBLL ]; then
  FAILURE="the page after the network came up was not blocked by the list and \
the user's rule ($AFTER, for BLBLL as third first mine allowed ok)"
else
  PASSED="a desktop that started with no network fetched its block list once \
the network came up, and blocked with it"
fi

if [ -n "$PASSED" ]; then
  echo "PASS: $PASSED"
  exit 0
fi

annotate_from "guard-block-lists-once-online: $FAILURE" "$ENGINE_LOG"
echo "the compositor stand-in said:" >&2
tail -20 "$SOCKET_LOG" >&2
echo "the list server said:" >&2
tail -20 "$LIST_LOG" >&2
echo "the pages' reports, and the blocker's, in order:" >&2
grep -E "GUARD |domicile: ad blocking|domicile: block list" "$ENGINE_LOG" >&2
echo "the engine's last words:" >&2
last_words "$ENGINE_LOG" >&2
# Again last: the check prints only a failed guard's tail.
echo "measured: $MEASURED" >&2
echo "guard-block-lists-once-online: $FAILURE" >&2
exit 1
