# The GStreamer plugins Domicile's pipelines name, alone: what casts to a TV
# (`platform/media/miracast/src/stream.rs`) and what records
# (`platform/media/recorder/src/pipeline.rs`).
#
# nixpkgs has them in packages of over 250, which bring a speech synthesizer,
# instrument samples, GTK and drivers for capture cards. Copied rather than
# built with the others left out, so an install takes them from nixpkgs' cache.
{ pkgs }:
let
  inherit (pkgs) lib;
  directory = package: "${lib.getLib package}/lib/gstreamer-1.0";
  # Installed anyway: the plugins link their libraries.
  linked = [ pkgs.gst_all_1.gst-plugins-base pkgs.pipewire ];
  copied = with pkgs.gst_all_1; [
    gst-plugins-good
    gst-plugins-bad
    gst-plugins-ugly
    gst-libav
  ];
  plugins = [
    "audioconvert"
    "audiomixer"
    "audioparsers" # aacparse
    "audioresample"
    "audiotestsrc"
    "libav" # avenc_aac
    "matroska" # webmmux
    "mpegtsmux"
    "opus" # opusenc
    "pipewire" # pipewiresrc
    "pulseaudio" # pulsesrc
    "rtp" # rtpmp2tpay
    "udp" # udpsink
    "va" # the GPU's encoders, and vapostproc
    "videoconvertscale" # videoconvert and videoscale
    "videoparsersbad" # av1parse, h264parse and vp9parse
    "videorate"
    "vpx" # vp8enc
    "x264" # x264enc
  ];
  # The libraries the plugins of gst-plugins-bad share.
  bad = "${lib.getLib pkgs.gst_all_1.gst-plugins-bad}/lib";
in
pkgs.runCommand "domicile-gstreamer-plugins" {
  nativeBuildInputs = [ pkgs.patchelf pkgs.removeReferencesTo pkgs.gst_all_1.gstreamer ];
  meta = {
    description = "The GStreamer plugins Domicile casts and records with";
    platforms = lib.platforms.linux;
  };
} ''
  plugins="$out/lib/gstreamer-1.0"
  mkdir -p "$plugins"
  for plugin in ${toString plugins}; do
    # Fails when no package has it.
    cp "$(find ${toString (map directory (linked ++ copied))} \
      -name "libgst$plugin.so" -print -quit)" "$plugins"
  done

  # Until a pass copies nothing: a library may need another.
  more=1
  while [ "$more" = 1 ]; do
    more=0
    for needed in $(find "$out" -type f -exec patchelf --print-needed {} + | sort -u); do
      if [ -e "${bad}/$needed" ] && [ ! -e "$out/lib/$needed" ]; then
        cp -L "${bad}/$needed" "$out/lib/"
        more=1
      fi
    done
  done
  chmod -R u+w "$out"
  find "$out" -type f | while read -r file; do
    patchelf --set-rpath "$out/lib:$(patchelf --print-rpath "$file")" "$file"
    patchelf --shrink-rpath "$file"
    # The folders of their translated errors, which would bring the packages.
    remove-references-to ${toString (map (package: "-t ${lib.getLib package}") copied)} "$file"
  done

  # Each loads from here. The GPU's elements are only there with a GPU, so by
  # plugin.
  export GST_PLUGIN_SYSTEM_PATH_1_0="$plugins" GST_REGISTRY="$TMPDIR/registry"
  for plugin in ${toString plugins}; do
    gst-inspect-1.0 --plugin "$plugin" >/dev/null || {
      echo "GStreamer can't load $plugin" >&2
      exit 1
    }
  done
''
