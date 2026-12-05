#!/usr/bin/env bash
# Tests that the framing guard's probe finds libdomicile_engine.so outside a
# component build. Only a component build gives executables an `$ORIGIN`
# rpath, so the guard must put the out dir on LD_LIBRARY_PATH.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-webview-framing.sh"

command -v python3 >/dev/null || {
  echo "SKIP: no python3 to serve the guard's pages"
  exit 77
}

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
OUT=out/Release
mkdir -p "$WORK/src/$OUT"

# Opens the broker socket and waits to be killed.
cat >"$WORK/src/$OUT/chrome" <<'EOF'
#!/usr/bin/env bash
for arg; do
  case "$arg" in --domicile-broker-socket=*) broker="${arg#*=}" ;; esac
done
exec python3 -c 'import socket, sys, time
socket.socket(socket.AF_UNIX).bind(sys.argv[1])
time.sleep(60)' "$broker"
EOF

# Exits as the dynamic loader would without the library.
cat >"$WORK/src/$OUT/domicile_color_probe" <<EOF
#!/usr/bin/env bash
case ":\${LD_LIBRARY_PATH:-}:" in
*":$WORK/src/$OUT:"*) exit 0 ;;
esac
echo "libdomicile_engine.so: cannot open shared object file" >&2
exit 127
EOF
chmod +x "$WORK/src/$OUT/chrome" "$WORK/src/$OUT/domicile_color_probe"

OUT="$OUT" BROKER="$WORK/broker" PROFILE="$WORK/profile" \
  HTTP_LOG="$WORK/http.log" "$GUARD" "$WORK/src" >"$WORK/guard.log" 2>&1
status=$?

if [ "$status" -eq 0 ]; then
  echo "the framing guard's probe finds libdomicile_engine.so in $OUT"
  exit 0
fi
cat "$WORK/guard.log" >&2
echo "the guard exited $status" >&2
exit 1
