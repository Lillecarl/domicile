#!/usr/bin/env bash
# Tests that the find guard's cross-site frame is asked of the guard's own
# page server, whatever else on the machine holds its port on ::1.
#
# The frame is `localhost`, which Chromium answers itself as ::1 first and
# 127.0.0.1 second (`ResolveLocalHostname` in net/dns/dns_util.cc), with or
# without IPv6. The server binds only 127.0.0.1, on a port the kernel picks
# without looking at ::1. When another process on `crux` listens on that port
# on ::1, the frame loads from it, the page's load still fires, and the server
# never sees `GET /framed`: the guard then reads a count of two.
#
# A stand-in engine resolves the frame's host as Chromium does, after the
# guard's `--host-resolver-rules`, on a machine where ::1 at that port is
# another process's. The guard's own `framed-asked` reading is the verdict.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-webview-find.sh"

command -v python3 >/dev/null || {
  echo "SKIP: no python3, which serves the guard's pages and is the stand-in"
  exit 77
}

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

ENGINE="$WORK/chromium"
mkdir -p "$ENGINE/out/Domicile"
cat >"$ENGINE/out/Domicile/chrome" <<'EOF'
#!/usr/bin/env python3
import re, sys, urllib.parse, urllib.request

given = dict(a.split("=", 1) for a in sys.argv[1:] if "=" in a)
shell = urllib.parse.parse_qs(urllib.parse.urlparse(given["--app"]).query)
print("GUARD driving mode=find", flush=True)

page = urllib.request.urlopen(shell["src"][0] + "/words", timeout=5).read()
frame = urllib.parse.urlparse(
    re.search(r'<iframe src="([^"]+)"', page.decode()).group(1))

host = frame.hostname
for rule in given.get("--host-resolver-rules", "").split(","):
    words = rule.split()
    if words[:2] == ["MAP", host]:
        host = words[2]
first = "::1" if host == "localhost" else host

if first == "::1":
    print("GUARD frame answered by whatever holds [::1]:%d" % frame.port,
          flush=True)
else:
    urllib.request.urlopen(
        "http://%s:%d%s" % (first, frame.port, frame.path), timeout=5).read()
print("GUARD done", flush=True)
EOF
chmod +x "$ENGINE/out/Domicile/chrome"

OUTPUT="$(
  BROKER="$WORK/broker" PROFILE="$WORK/profile" \
    ENGINE_LOG="$WORK/engine.log" HTTP_LOG="$WORK/http.log" FOR_SECONDS=20 \
    "$GUARD" "$ENGINE" 2>&1
)"

case "$OUTPUT" in
*"framed-asked=1"*)
  echo "  ok    the frame was asked of the guard's own server"
  ;;
*)
  echo "  FAIL  the frame was asked of whatever holds its port on ::1"
  printf '%s\n' "$OUTPUT" | sed 's/^/    /'
  exit 1
  ;;
esac
