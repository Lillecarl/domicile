#!/usr/bin/env bash
# Checks that on Ozone-DRM the browser answers whether a CPU-mappable NV12
# pixmap can be allocated, and the GPU process skips its own probe.
#
# The GPU process probes during initialization, before it binds the DRM device
# the browser sends, so with --enable-native-gpu-memory-buffers the probe
# waited forever and the watchdog killed the GPU process every 30 s. Guards:
#   - Ozone-DRM marking its pixmaps as allocated after GPU initialization
#   - the GPU process skipping its probe there
#   - the browser's answer, from GBM on the card's render node, probed once
#     at start-up and preferred
#
# Reads `patches/` instead of a Chromium tree, so it runs in the shell group.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
PATCHES="$ROOT/platform/core/engine/patches"
[ -d "$PATCHES" ] || { echo "no patch series at $PATCHES" >&2; exit 1; }

FAILED=0
ok()   { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n    %s\n' "$1" "$2"; FAILED=$((FAILED + 1)); }

# Lines the series adds to the file whose path ends in $1.
added_to() {
  awk -v file="$1" '
    /^diff --git a\// { in_file = (substr($3, length($3) - length(file) + 1) == file); next }
    in_file && /^\+[^+]/ { print }
  ' "$PATCHES"/*.patch
}

check() {
  case "$(added_to "$2")" in
    (*"$3"*) ok "$1" ;;
    (*) fail "$1" "$4" ;;
  esac
}

check "Ozone-DRM allocates pixmaps only after GPU initialization" \
  ui/ozone/platform/drm/ozone_platform_drm.cc \
  'platform_properties_.allocates_native_pixmaps_after_gpu_initialization =' \
  "OzonePlatformDrm leaves allocates_native_pixmaps_after_gpu_initialization unset"
check "the GPU process skips its probe there" \
  components/viz/service/gl/gpu_service_impl.cc \
  '.allocates_native_pixmaps_after_gpu_initialization) {' \
  "the GPU process probes for NV12 during initialization on Ozone-DRM"
check "Ozone-DRM answers in the browser" \
  ui/ozone/platform/drm/ozone_platform_drm.cc \
  'return display_manager_->IsNV12CpuMappablePixmapSupported();' \
  "OzonePlatformDrm has no browser-side answer"
check "the browser allocates NV12 on the card's render node" \
  ui/ozone/platform/drm/host/drm_display_host_manager.cc \
  'DRM_FORMAT_NV12, gfx::Size(2, 2), BufferUsageToGbmFlags(kUsage));' \
  "DrmDisplayHostManager never tries an NV12 GBM buffer"
check "the browser probes once, when it opens the card" \
  ui/ozone/platform/drm/host/drm_display_host_manager.cc \
  'ProbeNV12CpuMappablePixmap(primary_graphics_card_path_);' \
  "nothing probes in DrmDisplayHostManager's constructor"
check "a card without NV12 says so" \
  ui/ozone/platform/drm/host/drm_display_host_manager.cc \
  '" allocates no CPU-mappable NV12 buffer";' \
  "the probe answers no without a log line"
check "the browser's answer comes first" \
  content/browser/gpu/gpu_data_manager_impl_private.cc \
  '->IsNV12CpuMappablePixmapSupportedInBrowser()) {' \
  "IsGpuMemoryBufferNV12Supported reads only the GPU process's answer"

[ "$FAILED" -eq 0 ] || exit 1
