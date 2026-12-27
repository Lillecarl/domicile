# Domicile, laid out so that `domicile` can find the rest of itself: the tree
# `distro/stage.sh` lays out for the distribution packages, with the store
# path as its prefix. docs/architecture/THE-DOMICILE-BINARY.md describes it.
#
# Only what a store needs is added here: the engine and the bun modules come
# from their own derivations, and the programs Domicile runs are found by
# store path.
#
# `buildPackages`: what a cross build runs on the build machine: `domicile`
# for the man pages and tab completion, and bun to lay out the workspace.
{ pkgs, self, engine, binaries, workspace, buildPackages ? null }:
let
  rev = self.rev or self.dirtyRev;

  xdgUtils = import ./xdg-utils.nix { inherit pkgs; };
  # `wl-copy` asks `xdg-mime` what it copies.
  wlClipboard = pkgs.wl-clipboard.override { xdg-utils = xdgUtils; };
  gstreamerPlugins = import ./gstreamer-plugins.nix { inherit pkgs; };

  # Loads graphics libraries as the compositor and the engine do, with this
  # flake's glibc. The NixOS module runs it on the system's driver.
  graphicsProbe = pkgs.writeCBin "domicile-graphics-probe"
    (builtins.readFile ../graphics-probe.c);
in
pkgs.stdenv.mkDerivation {
  pname = "domicile";
  version = "0.0.0";
  # Without docs/media's captures, which GitHub's source archives leave out
  # (.gitattributes): the binary cache is filled from a checkout, which has
  # them, and what `nix run github:…` asks it for is built from an archive.
  src = pkgs.lib.cleanSourceWith {
    src = self;
    filter = path: _: builtins.match ".*/docs/media/[^/]*\\.(mp4|png|webm)" path == null;
  };
  nativeBuildInputs = [ pkgs.bun workspace.bunAsNode pkgs.jq pkgs.makeWrapper ];

  configurePhase = workspace.configure;

  buildPhase = ''
    runHook preBuild
    patchShebangs distro
    distro/build-workspace.sh
    runHook postBuild
  '';

  # `stage.sh` writes `<stage><prefix>`, so the tree lands at `$out`'s path
  # under the stage.
  installPhase = ''
    runHook preInstall
    DOMICILE_PREFIX="$out" \
      DOMICILE_LINK_ENGINE=1 \
      DOMICILE_WORKSPACE_MODULES=${workspace.shellModules} \
      ${pkgs.lib.optionalString (buildPackages != null) "DOMICILE_DOCS_FROM=${buildPackages.binaries}/bin/domicile DOMICILE_BUILD_BUN=${buildPackages.bun}/bin/bun"} \
      distro/stage.sh ${binaries}/bin ${engine} ${pkgs.bun}/bin/bun "$PWD" ${rev} "$TMPDIR/stage"
    mv "$TMPDIR/stage$out" "$out"
    # Its own store path, as the engine is: 103 MB that each new Domicile would
    # write and send again.
    ln -sf ${pkgs.bun}/bin/bun "$out/libexec/domicile/bun"
    # What `domicile trace` records the engine with. A distribution package
    # leaves it to the user to install.
    ln -s ${pkgs.perfetto} "$out/libexec/domicile/perfetto"
    install -m 755 ${graphicsProbe}/bin/domicile-graphics-probe \
      "$out/libexec/domicile/graphics-probe"
    # `wl-copy` and `wl-paste`, which an Electron app's `clipboard` runs
    # (`platform/app-runtimes/electron/src/electron/clipboard.ts`), and
    # `xdg-mime` and `xdg-settings`, which its `app` asks for link handlers
    # (`platform/app-runtimes/electron/src/electron/app.ts`). After the
    # user's own. A distribution package depends on them instead.
    wrapProgram "$out/libexec/domicile/electron-host" \
      --suffix PATH : ${pkgs.lib.makeBinPath [ wlClipboard xdgUtils ]}
    # The programs that need an environment, wrapped here: a wrapper made in
    # `binaries` runs the program there, and both copies stay installed.
    #
    # Tesseract reads the text on scanned pages, and Poppler draws the pages of
    # an added PDF. After PATH, so the user's own Tesseract, with more
    # languages, comes first.
    wrapProgram "$out/bin/domicile-scanner" \
      --suffix PATH : "${pkgs.lib.makeBinPath [
        (pkgs.tesseract.override { enableLanguages = [ "eng" "osd" ]; })
        pkgs.poppler-utils
      ]}"
    # - `LD_LIBRARY_PATH`: `/run/opengl-driver/lib` first, so NixOS uses the
    #   EGL matching its kernel driver.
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
    wrapProgram "$out/bin/domicile-compositor" \
      --prefix LD_LIBRARY_PATH : "/run/opengl-driver/lib" \
      --set-default DOMICILE_PNP_IDS "${pkgs.hwdata}/share/hwdata/pnp.ids" \
      --suffix PATH : "${pkgs.lib.makeBinPath [ pkgs.pulseaudio pkgs.curl pkgs.iproute2 ]}"
    # `gst-launch-1.0` and the plugins a Miracast cast's pipeline uses
    # (`platform/media/miracast/src/stream.rs`).
    wrapProgram "$out/bin/domicile-miracast" \
      --suffix PATH : "${pkgs.lib.makeBinPath [ pkgs.gst_all_1.gstreamer ]}" \
      --set-default GST_PLUGIN_SYSTEM_PATH_1_0 "${pkgs.gst_all_1.gstreamer.out}/lib/gstreamer-1.0:${gstreamerPlugins}/lib/gstreamer-1.0"
    # The plugins the recorder's pipeline names: `pipewiresrc`, VA-API and
    # VP8, Opus and WebM.
    wrapProgram "$out/bin/domicile-recorder" \
      --prefix GST_PLUGIN_SYSTEM_PATH_1_0 : "${pkgs.gst_all_1.gstreamer.out}/lib/gstreamer-1.0:${gstreamerPlugins}/lib/gstreamer-1.0"
    runHook postInstall
  '';

  # The binaries are copied and already fixed up, and stripping would not
  # reach the engine, which is linked.
  dontStrip = true;
  dontPatchELF = true;
  # As the distribution packages ship them.
  dontGzipMan = true;

  passthru = {
    # The login session, `distro/share/domicile-session.desktop`. NixOS's
    # `sessionPackages` requires `providedSessions`.
    providedSessions = [ "domicile" ];
  };

  meta = {
    description = "Run a Domicile desktop from a shell you built yourself";
    license = pkgs.lib.licenses.mit;
    mainProgram = "domicile";
    platforms = [ "x86_64-linux" ];
  };
}
