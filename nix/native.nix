/**
  Domicile built natively, every derivation in the Nix sandbox (experiment).

  For a machine of `system` itself, such as a Graviton builder for
  aarch64-linux: no cross compiling, no `__noChroot`. The engine comes from
  nixpkgs' Chromium recipe at its own pin
  (`platform/core/engine/nix/engine.nix`), staged as
  `.github/scripts/engine-release-package.sh` stages a release; the rest
  from the flake's nixpkgs.

  nix build --file nix/native.nix --argstr system aarch64-linux domicile
*/
{
  system ? "aarch64-linux",
  rev ? "native",
}:
let
  lock = builtins.fromJSON (builtins.readFile ../flake.lock);
  locked = lock.nodes.nixpkgs.locked;
  nixpkgsSrc = builtins.fetchTarball {
    url = "https://github.com/${locked.owner}/${locked.repo}/archive/${locked.rev}.tar.gz";
    sha256 = locked.narHash;
  };
  pkgs = import nixpkgsSrc {
    inherit system;
    config = { };
    overlays = [ (import ../distro/nix/bun.nix) ];
  };
  inherit (pkgs) lib;

  enginePkgs = import (import ../platform/core/engine/nix/nixpkgs.nix) {
    inherit system;
    config = { };
    overlays = [ ];
  };
  engineParts = import ../platform/core/engine/nix/engine.nix { pkgs = enginePkgs; };
  built = engineParts.engine;
  prepParts = import ./engine-prepared.nix { pkgs = enginePkgs; };

  # The recipe's buildPath with the files a release tarball holds, as one
  # directory in a tarball, which `distro/nix/engine.nix` unpacks.
  engineBuild = built.overrideAttrs (old: {
    pname = "domicile-engine-build";
    buildTargets = [ "chrome" "domicile_engine" "third_party/electron_node:node" ];
    buildPhase = ''
      runHook preBuild
      # -k 0: one failed step does not hide the others in a 2-hour build.
      TERM=dumb ninja -C out/Release -k 0 -j$NIX_BUILD_CORES chrome domicile_engine third_party/electron_node:node
      runHook postBuild
    '';
    outputs = [ "out" ];
    installPhase = ''
      runHook preInstall
      stage=$TMPDIR/stage/engine
      mkdir -p "$stage/locales" "$stage/dictionaries" $out
      (
        cd out/Release
        cp chrome icudtl.dat resources.pak chrome_100_percent.pak libdomicile_engine.so "$stage/"
        for file in chrome_200_percent.pak v8_context_snapshot.bin snapshot_blob.bin \
          chrome_crashpad_handler libEGL.so libGLESv2.so libvulkan.so.1 \
          libvk_swiftshader.so vk_swiftshader_icd.json node; do
          if [ -e "$file" ]; then cp "$file" "$stage/"; fi
        done
        cp locales/*.pak "$stage/locales/"
        cp dictionaries/*.bdic "$stage/dictionaries/" || true
        cp -r ../../out/Release/siso_metrics.json $out/ 2>/dev/null || true
      )
      tar -C $TMPDIR/stage --zstd -cf $out/engine.tar.zst engine
      runHook postInstall
    '';
    dontFixup = true;
    postFixup = "";
    doCheck = false;
    doInstallCheck = false;
  });

  # nixpkgs' recipe links libpulse (`link_pulseaudio`) and the system
  # libFLAC; the release engine `dlopen`s the one and bundles the other.
  engine = (import ../distro/nix/engine.nix { inherit pkgs; }).overrideAttrs (old: {
    version = "native";
    src = "${engineBuild}/engine.tar.zst";
    buildInputs = old.buildInputs ++ [ pkgs.libpulseaudio pkgs.flac ];
  });

  self = {
    outPath = builtins.path {
      name = "domicile-source";
      path = ../.;
      filter =
        path: _type:
        !(builtins.elem (baseNameOf path) [
          ".git"
          ".jj"
          "node_modules"
          "result"
          "target"
        ]);
    };
    inherit rev;
  };

  workspace = import ../distro/nix/workspace.nix { inherit pkgs; };
  binaries = import ../distro/nix/binaries.nix { inherit pkgs; };
  domicile =
    (import ../distro/nix/package.nix {
      inherit pkgs self engine binaries workspace;
    }).overrideAttrs
      (old: {
        meta = old.meta // {
          platforms = [ system ];
        };
      });
in
{
  inherit
    pkgs
    engineBuild
    engine
    binaries
    workspace
    domicile
    ;
  inherit (engineParts) configured;
  inherit (prepParts) prepared layerCheck;
}
