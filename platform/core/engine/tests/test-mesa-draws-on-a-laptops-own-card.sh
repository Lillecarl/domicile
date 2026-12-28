#!/usr/bin/env bash
# Checks that the engine prefers every card the launcher names Mesa's EGL for.
#
# On a laptop with an NVIDIA card too, Mesa lists both, and the engine takes the
# first unless it prefers the other's driver (patch 0470). The launcher's list is
# `MESA` in platform/core/launch/src/egl_vendor.rs. Reads the series, as a run
# needs two graphics cards.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
PATCHES="$ROOT/platform/core/engine/patches"

# GetPreferredDrmDrivers' default order at the pin, then what the series adds in
# GetPreferredEGLDevice.
UPSTREAM="i915 amdgpu virtio_gpu"
added="$(cat "$PATCHES"/*.patch |
  sed -n 's/^+ *preferred_drivers.insert(preferred_drivers.end(), {\(.*\)});$/\1/p' |
  tr -d '",')"
named="$(sed -n 's/^const MESA: .* = \[\(.*\)\];$/\1/p' \
  "$ROOT/platform/core/launch/src/egl_vendor.rs" | tr -d '",')"
[ -n "$named" ] || {
  echo "read no drivers from egl_vendor.rs: MESA moved. Fix this test with it." >&2
  exit 1
}

fails=0
for driver in $named; do
  case " $UPSTREAM $added " in
  *" $driver "*) echo "  ok    $driver" ;;
  *)
    echo "  FAIL  $driver: the launcher names Mesa for it, and the engine may take an NVIDIA card first"
    fails=$((fails + 1))
    ;;
  esac
done

[ "$fails" -eq 0 ] && echo "ok: the engine prefers every card the launcher names Mesa for"
[ "$fails" -eq 0 ]
