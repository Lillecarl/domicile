#!/usr/bin/env bash
# Checks that the service sandbox lets a service sync a dma-buf it maps.
#
# The Cast mirroring service encodes in the service sandbox. When the GPU
# allocates CPU-writable NV12 buffers, its encoder copies each frame into one
# and brackets the write with DMA_BUF_IOCTL_SYNC. The service policy allowed
# only TCGETS and FIONREAD, so seccomp killed the service on its first frame.
#
# Reads `patches/` instead of a Chromium tree, so it runs in the shell group.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
PATCHES="$ROOT/platform/core/engine/patches"
[ -d "$PATCHES" ] || { echo "no patch series at $PATCHES" >&2; exit 1; }

FAILED=0
ok()   { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n    %s\n' "$1" "$2"; FAILED=$((FAILED + 1)); }

# Lines the series adds to the service process's seccomp policy.
added="$(awk '
  /^diff --git a\// { in_file = ($0 ~ /sandbox\/policy\/linux\/bpf_service_policy_linux\.cc$/); next }
  in_file && /^\+[^+]/ { print }
' "$PATCHES"/*.patch)"

check() {
  case "$added" in
    (*"$2"*) ok "$1" ;;
    (*) fail "$1" "$3" ;;
  esac
}

check "the service policy allows DMA_BUF_IOCTL_SYNC" \
  'static_cast<unsigned long>(DMA_BUF_IOCTL_SYNC)},' \
  "a service syncing a dma-buf is killed by seccomp"
check "ioctl goes through the service's own restriction" \
  'return RestrictIoctlForService();' \
  "ioctl still takes the shared RestrictIoctl()"
check "any other ioctl still crashes the service" \
  '.Default(CrashSIGSYSIoctl());' \
  "the service policy allows more ioctls than it names"

[ "$FAILED" -eq 0 ] || exit 1
