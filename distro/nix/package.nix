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

  # Loads graphics libraries as the compositor and the engine do, with this
  # flake's glibc. The NixOS module runs it on the system's driver.
  graphicsProbe = pkgs.writeCBin "domicile-graphics-probe"
    (builtins.readFile ../graphics-probe.c);
in
pkgs.stdenv.mkDerivation {
  pname = "domicile";
  version = "0.0.0";
  src = self;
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
      --suffix PATH : ${pkgs.lib.makeBinPath [ pkgs.wl-clipboard pkgs.xdg-utils ]}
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
