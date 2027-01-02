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

  # From the flake's nixpkgs: siso needs a newer Go than the engine's has.
  siso = import ../platform/core/engine/nix/siso.nix { inherit pkgs; };

  # The recipe's buildPath with the files a release tarball holds, as one
  # directory in a tarball, which `distro/nix/engine.nix` unpacks.
  engineFromSources = built.overrideAttrs (old: {
    pname = "domicile-engine-build";
    nativeBuildInputs = old.nativeBuildInputs ++ [ siso ];
    buildTargets = [ "chrome" "domicile_engine" "third_party/electron_node:node" ];
    buildPhase = ''
      runHook preBuild
      # -cleandead: a kept tree has what an earlier build made and this one does
      # not. -k 0: one failed step does not hide the others in a 2-hour build.
      # -batch: a builder can have a terminal, and siso then takes shortcuts.
      # GOMAXPROCS: siso's other limits follow the cores that it sees. Its logs
      # are 560 MB, so they stay out of the tree.
      mkdir -p "$TMPDIR/siso"
      TERM=dumb GOMAXPROCS=$NIX_BUILD_CORES siso ninja -C out/Release -offline -batch \
        -cleandead -k 0 -local_jobs "$NIX_BUILD_CORES" -log_dir "$TMPDIR/siso" \
        chrome domicile_engine third_party/electron_node:node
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
        cp dictionaries/*.bdic "$stage/dictionaries/"
      )
      tar -C $TMPDIR/stage --sort=name --mtime=@1 --owner=0 --group=0 --numeric-owner \
        --zstd -cf $out/engine.tar.zst engine
      runHook postInstall
    '';
    dontFixup = true;
    postFixup = "";
    doCheck = false;
    doInstallCheck = false;
  });

  /*
    The engine: one derivation for every builder, so what one builder made is
    what another one finds in a cache.

    `prepare` makes Chromium's source in a build tree, `layer` and
    `build-tree.py` lay domicile's files over it, then gn and siso run there.

    - In the plain Nix sandbox the tree is $TMPDIR/tree, so siso builds all.
    - pynixd can give the build a tree that outlives it, at
      $PYNIXD_IMPURE_CACHE: a rule there names the plugin `impure-cache`
      (`sandbox.plugins`), and nothing here asks for it. The tree has the
      source already, and a file that comes out the same keeps its time, so
      siso builds only what the edit touches. The output then depends on what
      the last build left, as with any build in a checkout.

    `impureCacheKey` names that tree, one build of a key at a time. It covers
    the source as prepared and the toolchain with its environment: gn's commands
    say `clang++` alone, so siso sees no change of either.
  */
  engineBuild = engineFromSources.overrideAttrs (old: {
    dontUnpack = true;
    patches = [ ];
    # `prepare` and the layer are the whole tree: these are the recipe's own way.
    unpackPhase = "";
    prePatch = "";
    postPatch = "";
    # Files: inline, either script outgrows the kernel's 128 KiB limit on one
    # environment variable and the builder cannot start ("Argument list too
    # long").
    patchPhase = ''
      tree="''${PYNIXD_IMPURE_CACHE:-$TMPDIR/tree}"
      source ${prepParts.prepare}
      source ${enginePkgs.writeText "domicile-engine-layer.sh" ''
        ${prepParts.layer "$tree" "$TMPDIR/overlay"}
        ${prepParts.d3Layer "$TMPDIR/overlay"}
      ''}
      ${enginePkgs.python3}/bin/python3 ${./build-tree.py} apply "$tree" "$TMPDIR/overlay" --workers "$NIX_BUILD_CORES"
      # stdenv runs this next, over all 823,000 files. `prepare` and the layer
      # did it to theirs.
      updateAutotoolsGnuConfigScriptsPhase() { :; }
    '';
    preConfigure = "";
    # d3 is in the layer.
    preBuild = "";
    # stdenv gives each program the run path $out/lib, which holds nothing. In
    # a kept tree it would name the output of an earlier build.
    env = old.env // {
      NIX_NO_SELF_RPATH = 1;
    };
    configurePhase = ''
      # preConfigure ran in `prepare`, in a subshell, and with it npmConfigHook's
      # `export HOME=$TMPDIR`. Dawn's tint generator runs Go, which needs a
      # writable cache under HOME.
      export HOME="$TMPDIR"
      cd "$tree/src"
      # Siso's rules load it. Nothing runs elsewhere, so its values say nothing.
      cp --update=none build/config/siso/backend_config/{template,backend}.star
      ${(prepParts.splitConfigure old.configurePhase).generate}
    '';
    impureCacheKey =
      "domicile-engine-${system}-"
      + builtins.substring 0 16 (
        builtins.hashString "sha256" (
          builtins.unsafeDiscardStringContext (
            builtins.toJSON [
              (toString prepParts.prepare)
              (map toString old.nativeBuildInputs)
              (map toString old.buildInputs)
              (toString built.stdenv)
              (lib.mapAttrs (_: toString) old.env)
              old.hardeningDisable
            ]
          )
        )
      );
  });

  # nixpkgs' recipe links libpulse (`link_pulseaudio`) and the system
  # libFLAC; the release engine `dlopen`s the one and bundles the other.
  engine = (import ../distro/nix/engine.nix { inherit pkgs; }).overrideAttrs (old: {
    version = "native";
    src = "${engineBuild}/engine.tar.zst";
    buildInputs = old.buildInputs ++ [ pkgs.libpulseaudio pkgs.flac ];
    # `domicile --version` reads it, in the release tarball's format
    # (.github/scripts/engine-release-package.sh). Written here, not in
    # engineBuild, so a change to it rebuilds no engine. A Nix build has no
    # clock to record. Two values have to stay out, for this package is 1 GB:
    # - the commit, which makes a new package for each commit that leaves the
    #   engine as it is. `bin/domicile` records its own.
    # - the engine build's whole store hash, which Nix takes for a reference, so
    #   each machine with the engine gets its 300 MB archive too. `--version`
    #   prints twelve characters.
    postInstall = (old.postInstall or "") + ''
      cat > "$out/PROVENANCE" <<'PROV'
      domicile engine, built by Nix (nix/native.nix)
      series identity: ${builtins.substring 0 12 (baseNameOf (toString engineBuild))}
      domicile commit: unrecorded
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
          ".turbo"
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
    siso
    engineBuild
    engine
    binaries
    workspace
    domicile
    ;
  inherit (engineParts) configured;
  inherit (prepParts) prepare layerCheck;
}
