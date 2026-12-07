# The Rust programs `distro/programs` lists, built by `distro/binaries.sh` as
# for the distribution packages, then made to run from the store.
{ pkgs }:
let
  inherit (pkgs.stdenv) buildPlatform hostPlatform;
  rust = pkgs.rust.envVars;
  build = buildPlatform.rust.cargoEnvVarTarget;
  host = hostPlatform.rust.cargoEnvVarTarget;
in
pkgs.rustPlatform.buildRustPackage {
  pname = "domicile-binaries";
  version = "0.0.0";

  # For another platform: what nixpkgs' cargoBuildHook passes cargo, which the
  # buildPhase below replaces. Without it cargo builds for this machine, and
  # links build scripts with a `cc` the cross stdenv does not have. As env, not
  # on the command line, so it reaches nix/local-build.nix's runner job too.
  env = pkgs.lib.optionalAttrs (buildPlatform.config != hostPlatform.config) {
    CARGO_BUILD_TARGET = rust.rustHostPlatformSpec;
    "CC_${build}" = rust.ccForBuild;
    "CXX_${build}" = rust.cxxForBuild;
    "CARGO_TARGET_${build}_LINKER" = rust.ccForBuild;
    HOST_CC = rust.ccForBuild;
    HOST_CXX = rust.cxxForBuild;
    "CC_${host}" = rust.ccForHost;
    "CXX_${host}" = rust.cxxForHost;
    "CARGO_TARGET_${host}_LINKER" = rust.ccForHost;
  };
  # Include everything cargo can reach, not only `.rs` files: `include_str!`
  # reads shaders. A narrower filter breaks with only "file missing".
  src = import ./rust-source.nix {
    inherit pkgs;
    extra = [ ../binaries.sh ../programs ];
  };
  cargoLock = import ./cargo-lock.nix;

  nativeBuildInputs = [
    pkgs.pkg-config
    pkgs.makeWrapper
    # libclang, for the `pipewire` crate's bindings and the engine's
    # (`domicile-compositor`'s build script).
    pkgs.rustPlatform.bindgenHook
  ];
  # libxkbcommon and libpipewire are linked. Smithay's winit and EGL code
  # probes for the rest at build time; `postFixup` makes them loadable at run
  # time. GStreamer is linked by `domicile-recorder`. AWS-LC is rustls's
  # crypto in `domicile-mcp`; nixpkgs has `aws-lc-sys` link it, not build it.
  buildInputs = with pkgs; [ libxkbcommon wayland libGL libgbm pipewire gst_all_1.gstreamer aws-lc ];

  buildPhase = ''
    runHook preBuild
    bash distro/binaries.sh "$out/bin"
    runHook postBuild
  '';
  # `distro/binaries.sh` installed them.
  installPhase = ''
    runHook preInstall
    runHook postInstall
  '';

  # CI's `cargo-test` job runs the tests on every push; repeating them per
  # install only costs time.
  doCheck = false;

  # Add `dlopen`ed libraries to the rpath: libEGL for dmabuf import, the
  # Wayland and X11 client libraries winit probes, and libpam for the lock
  # screen. `/run/opengl-driver/lib` comes first so NixOS uses the EGL
  # matching its kernel driver.
  #
  # - `DOMICILE_PNP_IDS`: hwdata's EDID vendor table. Read at run time, not
  #   vendored, because it is GPL-2+.
  # - `PATH`, after the user's own: PulseAudio's `pactl` and `parec`, which
  #   the shell's mixer spawns (PipeWire systems may have none), and `curl`,
  #   which shells spawn to fetch bookmark icons
  #   (`@domicile-desktop/system-apps/curl`) and check for a captive portal
  #   (`@domicile-desktop/system-network/portal`), and `ip`, for the network
  #   panel's addresses (`@domicile-desktop/system-network/interfaces`).
  #
  # `--set-default` and `--suffix` so a user's own value wins. A distribution
  # package depends on these instead (`distro/nfpm.yaml`).
  postFixup = ''
    patchelf --add-rpath "${pkgs.lib.makeLibraryPath (with pkgs; [
      libGL mesa libgbm wayland libxkbcommon
      libx11 libxcursor libxrandr libxi
      pam
    ])}" "$out/bin/domicile-compositor"
    wrapProgram "$out/bin/domicile-compositor" \
      --prefix LD_LIBRARY_PATH : "/run/opengl-driver/lib" \
      --set-default DOMICILE_PNP_IDS "${pkgs.hwdata}/share/hwdata/pnp.ids" \
      --suffix PATH : "${pkgs.lib.makeBinPath [ pkgs.pulseaudio pkgs.curl pkgs.iproute2 ]}"
    # `gst-launch-1.0` and the plugins a Miracast cast's pipeline uses
    # (`platform/media/miracast/src/stream.rs`).
    wrapProgram "$out/bin/domicile-miracast" \
      --suffix PATH : "${pkgs.lib.makeBinPath [ pkgs.gst_all_1.gstreamer ]}" \
      --set-default GST_PLUGIN_SYSTEM_PATH_1_0 "${pkgs.lib.makeSearchPathOutput "lib" "lib/gstreamer-1.0" (with pkgs.gst_all_1; [
        gstreamer gst-plugins-base gst-plugins-good gst-plugins-bad gst-plugins-ugly gst-libav pkgs.pipewire
      ])}"
    # The plugins the recorder's pipeline names: `pipewiresrc`, VA-API and
    # VP8, Opus and WebM.
    wrapProgram "$out/bin/domicile-recorder" \
      --prefix GST_PLUGIN_SYSTEM_PATH_1_0 : "${pkgs.lib.makeSearchPath "lib/gstreamer-1.0" (with pkgs; [
        gst_all_1.gstreamer.out gst_all_1.gst-plugins-base gst_all_1.gst-plugins-good gst_all_1.gst-plugins-bad pipewire
      ])}"
  '';
}
