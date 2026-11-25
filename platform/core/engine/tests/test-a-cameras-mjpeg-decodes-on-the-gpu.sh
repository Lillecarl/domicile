#!/usr/bin/env bash
# Checks that a USB camera's MJPEG decodes on the GPU with VA-API on desktop
# Linux, through ChromeOS's MjpegDecodeAccelerator path.
#
# Without it the video capture service decodes MJPEG with libyuv: 50-75% of a
# core for a 1080p30 camera on a Surface Pro 3. Guards:
#   - the MJPEG decoder building on Linux with VA-API
#   - kAcceleratedMjpegDecodeLinux turning the GPU decoder on
#   - the browser handing the capture service the GPU's accelerator factory
#   - the decode service keeping each output buffer's mapping, until the
#     output size changes
#   - with --video-capture-use-gpu-memory-buffer, the GPU writing the picture
#     into the frame's NV12 DMA-buf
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

check "the MJPEG decoder builds on Linux with VA-API" \
  components/chromeos_camera/BUILD.gn \
  'assert(is_chromeos || (is_linux && use_vaapi))' \
  "components/chromeos_camera still asserts is_chromeos"
check "the GPU process builds the VA-API MJPEG decoder" \
  media/gpu/vaapi/BUILD.gn \
  '"vaapi_mjpeg_decode_accelerator.cc",' \
  "vaapi_mjpeg_decode_accelerator.cc builds only on ChromeOS"
check "kAcceleratedMjpegDecodeLinux is on by default" \
  media/base/media_switches.cc \
  'BASE_FEATURE(kAcceleratedMjpegDecodeLinux, base::FEATURE_ENABLED_BY_DEFAULT);' \
  "no kAcceleratedMjpegDecodeLinux feature"
check "the feature turns on accelerated MJPEG decoding" \
  media/base/media_switches.cc \
  'return base::FeatureList::IsEnabled(kAcceleratedMjpegDecodeLinux);' \
  "IsVideoCaptureAcceleratedJpegDecodingEnabled is false on Linux"
check "the browser hands the capture service the GPU's factory" \
  content/browser/renderer_host/media/service_video_capture_provider.cc \
  '#if BUILDFLAG(IS_CHROMEOS) || (BUILDFLAG(IS_LINUX) && BUILDFLAG(USE_VAAPI))' \
  "InjectGpuDependencies runs only on ChromeOS"
check "a new output size lets the old buffers' mappings go" \
  components/chromeos_camera/mojo_mjpeg_decode_accelerator_service.cc \
  'output_mappings_.Clear();' \
  "the mapping cache keeps a released buffer pool alive"
check "the decode service keeps each output buffer's mapping" \
  components/chromeos_camera/mojo_mjpeg_decode_accelerator_service.cc \
  'MapOutput(output_region, output_buffer_size);' \
  "the decode service maps every output buffer afresh"
check "V4L2 hands MJPEG to the GPU decoder with GPU memory buffers" \
  media/capture/video/linux/v4l2_capture_delegate.cc \
  'client_->DecodeMjpegIntoGpuMemoryBuffer(' \
  "V4L2CaptureDelegateGpuHelper decodes MJPEG with libyuv"
check "a GPU memory buffer gets the picture in its DMA-buf" \
  media/capture/video/chromeos/video_capture_jpeg_decoder_impl.cc \
  'const bool out_is_dmabuf = out_gmb_handle.type == gfx::NATIVE_PIXMAP;' \
  "VideoCaptureJpegDecoderImpl decodes only into shared memory"
check "the decoder client sends the output planes" \
  components/chromeos_camera/mojo_mjpeg_decode_accelerator.cc \
  'jpeg_decoder_->DecodeWithDmaBuf(' \
  "MojoMjpegDecodeAccelerator never calls DecodeWithDmaBuf"

[ "$FAILED" -eq 0 ] || exit 1
