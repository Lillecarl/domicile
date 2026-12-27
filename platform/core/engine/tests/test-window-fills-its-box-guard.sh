#!/usr/bin/env bash
# Tests the verdict of `guard-window-fills-its-box.sh`: which states pass, for
# the guard and for its control.
#
# The guard runs for real against stand-ins: an engine that opens the broker
# socket, a compositor that says it is up, and a client that says it was told
# the states a case gives.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GUARD="$ROOT/platform/core/engine/scripts/guard-window-fills-its-box.sh"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/chromium/out/Domicile" "$WORK/built"

cat >"$WORK/chromium/out/Domicile/chrome" <<'ENGINE'
#!/usr/bin/env bash
for switch in "$@"; do
  case "$switch" in
    --domicile-broker-socket=*)
      python3 -c 'import socket, sys; socket.socket(socket.AF_UNIX).bind(sys.argv[1])' \
        "${switch#*=}" ;;
  esac
done
exec sleep 60
ENGINE
cat >"$WORK/built/domicile-compositor" <<'COMPOSITOR'
#!/usr/bin/env bash
echo "wayland-1 up; chrome protocol socket up; app-1 appeared"
exec sleep 60
COMPOSITOR
cat >"$WORK/built/test-client" <<'CLIENT'
#!/usr/bin/env bash
case "$*" in
  *--xdg-wm-base-v1*) echo "xdg_toplevel.states($OLD)" ;;
  *) echo "xdg_toplevel.states($NEW)" ;;
esac
exec sleep 60
CLIENT
chmod +x "$WORK/chromium/out/Domicile/chrome" "$WORK/built/"*

FAILED=0
expect() { # what, wanted, environment...
  local what="$1" want="$2" got="fail"
  shift 2
  env "$@" LOOKS=4 BUILT="$WORK/built" "$GUARD" "$WORK/chromium" \
    >/dev/null 2>&1 && got="pass"
  if [ "$got" = "$want" ]; then
    printf '  ok    %s\n' "$what"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$what" "$want" "$got"
    FAILED=$((FAILED + 1))
  fi
}

TILED="tiled_left tiled_right tiled_top tiled_bottom"

echo "the claim:"
expect "tiled and maximized pass" pass NEW="$TILED" OLD=maximized
expect "no states fail" fail NEW="" OLD=maximized
expect "one edge fails" fail NEW="tiled_left" OLD=maximized
expect "an old client told nothing fails" fail NEW="$TILED" OLD=""

echo "the control:"
expect "no states pass" pass NEGATIVE=1 NEW="" OLD=""
expect "tiled fails" fail NEGATIVE=1 NEW="$TILED" OLD=""

[ "$FAILED" -eq 0 ] || { echo "$FAILED failed"; exit 1; }
