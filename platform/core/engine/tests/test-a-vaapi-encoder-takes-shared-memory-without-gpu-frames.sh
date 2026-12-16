#!/usr/bin/env bash
# Checks that a VA-API encoder gets shared-memory frames where the GPU cannot
# allocate the mappable NV12 frames it asks for, and uploads them.
#
# On Linux the encoder adapter copies every frame into a CPU-mappable NV12
# shared image. Stock Mesa crocus (Haswell) allocates no NV12 buffer, so a
# Cast from a Surface Pro 3 offered H.264 and sent no video. Guards:
#   - the adapter probing one GPU frame and falling back to shared memory
#   - each fallback saying why it was taken
#   - VaapiWrapper uploading NV12 from shared memory, which the fallback sends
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
adapter="$(added_to media/video/video_encode_accelerator_adapter.cc)"
wrapper="$(added_to media/gpu/vaapi/vaapi_wrapper.cc)"

check() {
  case "$2" in
    (*"$3"*) ok "$1" ;;
    (*) fail "$1" "$4" ;;
  esac
}

check "the adapter probes for a mappable GPU frame" "$adapter" \
  'if (!CanCreateMappableGpuFrame()) {' \
  "VideoEncodeAcceleratorAdapter always asks for GPU frames"
check "without one, the adapter takes shared memory" "$adapter" \
  'input_buffer_preference_ = InputBufferKind::CpuMemBuf;' \
  "nothing switches the adapter to shared-memory input"
check "a failed probe says why the encoder takes shared memory" "$adapter" \
  ' frame; encoding from shared memory.";' \
  "the adapter falls back to shared memory without a log line"
check "VaapiWrapper uploads NV12 from shared memory" "$wrapper" \
  '} else if (frame.format() == PIXEL_FORMAT_NV12) {' \
  "UploadVideoFrameToSurface converts only I420"
check "the NV12 planes copy as they are" "$wrapper" \
  'ret = libyuv::NV12Copy(' \
  "no libyuv::NV12Copy into the VA image"

[ "$FAILED" -eq 0 ] || exit 1
