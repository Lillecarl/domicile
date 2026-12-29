/**
  Domicile built natively, every derivation in the Nix sandbox (experiment).

  For a machine of `system` itself, such as a Graviton builder for
  aarch64-linux: no cross compiling, no `__noChroot`. The engine comes from
  nixpkgs' Chromium recipe at its own pin
  (`platform/core/engine/nix/engine.nix`), staged as
  `.github/scripts/engine-release-package.sh` stages a release; the rest
  from the flake's nixpkgs.

  nix build --file nix/native.nix --argstr system aarch64-linux \
    --argstr rev "$(git rev-parse HEAD)" domicile
*/
{
  system ? "aarch64-linux",
  # The commit the tree is, for `domicile --version`: a full hash, or a
  # flake's `<hash>-dirty` (distro/version-file.sh refuses anything else).
  # Only the `domicile` package reads it; the engine builds without it.
  rev ? throw "nix/native.nix: pass --argstr rev <full commit hash>",
  # Keep the engine's build tree between builds (`engineBuildCached`): needs
  # a builder with pynixd's impure-cache plugin. Without it, the same recipe
  # builds cold in the plain sandbox (`engineBuildLayered`).
  cached ? false,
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
  # The release scripts' pin: the file's one line that is not a comment.
  chromiumPin = lib.trim (
    lib.concatStrings (
      lib.filter (line: !(lib.hasPrefix "#" line)) (
        lib.splitString "\n" (builtins.readFile ../platform/core/engine/CHROMIUM_PIN)
      )
    )
  );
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

  /*
    engineBuild from the prepared pin: one recipe for every builder.

    The pin comes prepared (`prepared`, a store path built once per pin), so
    an engine build does no unpack, patch or preConfigure. It writes
    domicile's files over it into an overlay (`layer`), syncs the two into a
    build tree (`sync-build-tree.py`) and runs gn and ninja there.

    `persistent = false`: the tree is $TMPDIR/tree, so every build is a cold
    ninja build in the plain Nix sandbox (`engineBuildLayered`).

    `persistent = true`: the tree outlives the build. pynixd's impure-cache
    plugin binds it at $PYNIXD_IMPURE_CACHE, one build of a key at a time. A
    series file that comes out the same keeps its mtime, so ninja rebuilds
    only what the edit touches (`engineBuildCached`). The key names
    everything the sync's size shortcut trusts: the prepared pin and the
    toolchain. The output depends on what the last build left; for
    development only. The feature keeps it a separate derivation, so its
    output is never taken for the sandbox build's.
  */
  layeredBuild =
    persistent:
    engineBuild.overrideAttrs (old: {
      pname = if persistent then "domicile-engine-build-cached" else "domicile-engine-build-layered";
      dontUnpack = true;
      patches = [ ];
      # Sourced from a file: inline, the layer script outgrows the kernel's
      # 128 KiB limit on one environment variable and the builder cannot
      # start ("Argument list too long").
      patchPhase = ''
        source ${enginePkgs.writeText "domicile-engine-layer.sh" ''
          ${prepParts.layer prepParts.prepared "$TMPDIR/overlay"}
          ${prepParts.d3Layer "$TMPDIR/overlay"}
        ''}
      '';
      preConfigure = "";
      preBuild = prepParts.prepared.preBuild or "";
      configurePhase = ''
        ${
          if persistent then
            ''
              [ -n "''${PYNIXD_IMPURE_CACHE:-}" ] || { echo "no impure cache: pynixd's impure-cache plugin binds it" >&2; exit 1; }
              tree="$PYNIXD_IMPURE_CACHE"
            ''
          else
            ''tree="$TMPDIR/tree"''
        }
        # preConfigure ran in `prepared`, and with it npmConfigHook's
        # `export HOME=$TMPDIR`. Dawn's tint generator runs Go, which needs a
        # writable cache under HOME.
        export HOME="$TMPDIR"
        # Store files have mtime 1; everything the layer wrote is newer.
        touch -d @2 "$TMPDIR/.prepared"
        ${enginePkgs.python3}/bin/python3 ${./sync-build-tree.py} ${prepParts.prepared} "$tree/src" \
          --overlay "$TMPDIR/overlay" --pristine-before "$TMPDIR/.prepared" --keep out --workers "$NIX_BUILD_CORES"
        cd "$tree/src"
        ${(prepParts.splitConfigure old.configurePhase).generate}
      '';
    }
    // lib.optionalAttrs persistent {
      requiredSystemFeatures = (old.requiredSystemFeatures or [ ]) ++ [ "impure-cache" ];
      impureCacheKey =
        "domicile-engine-${system}-"
        + builtins.substring 0 16 (
          builtins.hashString "sha256" (
            builtins.unsafeDiscardStringContext (
              builtins.toJSON [
                (toString prepParts.prepared)
                (map toString old.nativeBuildInputs)
                (map toString old.buildInputs)
              ]
            )
          )
        );
    });

  engineBuildLayered = layeredBuild false;
  engineBuildCached = layeredBuild true;

  # nixpkgs' recipe links libpulse (`link_pulseaudio`) and the system
  # libFLAC; the release engine `dlopen`s the one and bundles the other.
  engine = (import ../distro/nix/engine.nix { inherit pkgs; }).overrideAttrs (old: {
    version = "native";
    src = "${if cached then engineBuildCached else engineBuildLayered}/engine.tar.zst";
    buildInputs = old.buildInputs ++ [ pkgs.libpulseaudio pkgs.flac ];
    # `domicile --version` reads it, in the release tarball's format
    # (.github/scripts/engine-release-package.sh). Written here, not in
    # engineBuild, so a change to it rebuilds no engine. The series identity
    # is the engine build's store hash; a Nix build has no clock to record.
    postInstall = (old.postInstall or "") + ''
      cat > "$out/PROVENANCE" <<'PROV'
      domicile engine, built by Nix (nix/native.nix)
      series identity: ${builtins.substring 0 32 (baseNameOf (toString (if cached then engineBuildCached else engineBuildLayered)))}
      domicile commit: ${rev}
      chromium pin:    ${chromiumPin}
      built:           in the Nix sandbox
      build:           nix (nixpkgs' Chromium recipe with the domicile patches)
      PROV
    '';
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
    engineBuildLayered
    engineBuildCached
    engine
    binaries
    workspace
    domicile
    ;
  inherit (engineParts) configured;
  inherit (prepParts) prepared layerCheck;
}
