/**
  The engine's tree in two layers, so that a builder can keep the first
  across edits (`nix/native.nix`). Nothing in the engine's own packaging
  reads this file.

  `prepare`
  : a script that makes Chromium's source at the pin in `$tree/src`, as
    nixpkgs' recipe prepares it: unpacked, nixpkgs' patches, postPatch,
    preConfigure and `replace_gn_files.py`, with no domicile file in it. It
    does nothing in a tree that has that source.

  `layer`, `d3Layer`
  : shell that writes domicile's files over that source into an overlay

  `layerCheck`
  : fails unless the prepared source under `layer` is the engine's own tree

  `splitConfigure`
  : nixpkgs' configurePhase cut at `gn gen`

  It lives outside `platform/core/engine`: `engine.nix` takes that whole
  directory as its series (`series = ../.`), so a file added there changes
  the engine's hash. The bindings it shares with `engine.nix` are copies;
  `layerCheck` fails if the two disagree.
*/
{
  pkgs ? import (import ../platform/core/engine/nix/nixpkgs.nix) {
    config = { };
    overlays = [ ];
  },
}:
let
  inherit (pkgs) lib;
  engineNix = ../platform/core/engine/nix;
  # The same store path as `engine.nix`'s `../.`: same directory, same name.
  series = ../platform/core/engine;
  inherit (import (engineNix + "/engine.nix") { inherit pkgs; }) engine;

  # From here to `nodeSrc`: copies of `engine.nix`'s bindings.
  info = lib.importJSON (engineNix + "/chromium-info.json");
  nodeLock = lib.importJSON (engineNix + "/node-info.json");
  toolchain = import (engineNix + "/toolchain.nix") { inherit pkgs; };
  chromium = pkgs.callPackage (engineNix + "/chromium-recipe") {
    upstream-info = info;
    inherit toolchain;
  };
  ordered = dir: lib.filter (p: p != "") (lib.splitString "\n" (builtins.readFile "${dir}/.patches"));
  domicilePatches = map (p: "${series}/patches/${p}") (
    lib.sort lib.lessThan (lib.attrNames (builtins.readDir "${series}/patches"))
  );
  crates = map (line: lib.splitString " " line) (
    lib.filter (line: line != "" && !lib.hasPrefix "#" line) (
      lib.splitString "\n" (builtins.readFile "${series}/crates/CRATES")
    )
  );
  vendorCrates = lib.concatMapStrings (
    crate:
    let
      name = builtins.elemAt crate 0;
      version = builtins.elemAt crate 1;
      dir = builtins.elemAt crate 2;
      file = pkgs.fetchurl {
        name = "${name}-${version}.crate";
        url = "https://static.crates.io/crates/${name}/${name}-${version}.crate";
        sha256 = builtins.elemAt crate 3;
      };
    in
    ''
      tar -xzf ${file} -C third_party/rust/chromium_crates_io/vendor
      mv third_party/rust/chromium_crates_io/vendor/${name}-${version} third_party/rust/chromium_crates_io/vendor/${dir}
    ''
  ) crates;
  d3 = pkgs.fetchurl {
    url = "https://registry.npmjs.org/d3/-/d3-7.8.4.tgz";
    hash = "sha256-U/xqLQwxmnSaU/2ritzERcO6DXv6ZZh/v49B7BIaq3s=";
  };
  nodeSrc = pkgs.fetchFromGitHub {
    owner = "nodejs";
    repo = "node";
    inherit (nodeLock) rev hash;
  };

  # nixpkgs' configurePhase prepares the tree (preConfigure,
  # replace_gn_files.py), then runs `gn gen`.
  gnGen = "gn gen --args=";
  splitConfigure =
    phase:
    let
      parts = lib.splitString gnGen phase;
    in
    assert lib.assertMsg (
      lib.length parts == 2
    ) "nixpkgs' configurePhase no longer runs `${gnGen}` exactly once";
    {
      prepare = builtins.head parts;
      generate = gnGen + lib.last parts;
    };

  # The recipe's hooks as functions of a subshell: stdenv's runHook takes a
  # function before the variable of that name, which is the engine's own.
  # The script's own path marks a tree that has its source.
  prepare = pkgs.writeText "chromium-prepare.sh" (
    let
      inherit (chromium) browser;
      hook = name: ''
        ${name}() {
          :
          ${browser.${name} or ""}
        }
      '';
    in
    ''
      state=$(${pkgs.python3}/bin/python3 ${./build-tree.py} begin "$tree" "''${BASH_SOURCE[0]}")
      if [ "$state" = empty ]; then
        (
          ${hook "prePatch"}
          ${hook "postPatch"}
          ${hook "preConfigure"}
          patches="${lib.concatMapStringsSep " " (patch: "${patch}") browser.patches}"
          cd "$tree"
          ${browser.unpackPhaseSnippet}
          # stdenv's hook takes SOURCE_DATE_EPOCH, which postPatch writes into the tree, from it.
          sourceRoot=src
          runHook postUnpack
          cd src
          patchPhase
          # A phase of its own in stdenv, which only some platforms have.
          if declare -F updateAutotoolsGnuConfigScriptsPhase > /dev/null; then
            updateAutotoolsGnuConfigScriptsPhase
          fi
          ${(splitConfigure browser.configurePhase).prepare}
        )
        ${pkgs.python3}/bin/python3 ${./build-tree.py} end "$tree" "''${BASH_SOURCE[0]}" --workers "$NIX_BUILD_CORES"
      fi
    ''
  );

  /**
    Shell that writes domicile's files over the source in `tree` into the
    empty directory `overlay`: each file the engine's prePatch, patches and
    postPatch change, as they change it. `tree` is one that `prepare` made, so
    the series goes on after nixpkgs' changes; `layerCheck` proves the order
    does not matter.
    The executable fixes nixpkgs' postPatch makes run on the series' files
    only, as in the engine they run after the series and before the rest.
  */
  layer = tree: overlay: ''
    (
      set -euo pipefail
      tree=${tree}
      o=${overlay}
      mkdir -p "$o"
      # Copies each path on stdin, relative to $1, from the source unless the overlay has it.
      fromBase() {
        sed "s|^|$1|" | ${pkgs.python3}/bin/python3 ${./build-tree.py} base "$tree" "$o"
      }
      targets() { sed -n 's|^+++ b/||p' "$@" | sort -u; }
      targets ${lib.escapeShellArgs domicilePatches} | fromBase ""
      cp -r ${series}/src/. "$o/"
      chmod -R u+w "$o"
      ${lib.concatMapStrings (p: ''
        patch -p1 --no-backup-if-mismatch -d "$o" < ${p}
      '') domicilePatches}
      find "$o" -type f -perm -0100 -exec sed -i -e '$a\' {} +
      patchShebangs "$o" > /dev/null
      echo build/config/gclient_args.gni | fromBase ""
      chmod u+w "$o/build/config/gclient_args.gni"
      substituteInPlace "$o/build/config/gclient_args.gni" \
        --replace-fail 'checkout_openxr = false' 'checkout_openxr = true'
      ${layerSeries "v8" "v8"}
      ${layerSeries "boringssl" "third_party/boringssl/src"}
      cp -r ${nodeSrc} "$o/third_party/electron_node"
      chmod -R u+w "$o/third_party/electron_node"
      ${applySeriesIn "$o" "node" "third_party/electron_node"}
      mkdir -p "$o/third_party/rust/chromium_crates_io/vendor"
      ${lib.replaceStrings [ "third_party/" ] [ "\"$o\"/third_party/" ] vendorCrates}
      # stdenv's preConfigure hook, on aarch64: in the engine it runs after node and the crates are in.
      if declare -F updateAutotoolsGnuConfigScriptsPhase > /dev/null; then
        (cd "$o" && updateAutotoolsGnuConfigScriptsPhase > /dev/null)
      fi
    )
  '';
  applySeriesIn =
    root: name: path:
    lib.concatMapStrings (p: ''
      patch -p1 --no-backup-if-mismatch -d ${root}/${path} < ${series}/node/patches/${name}/${p}
    '') (ordered "${series}/node/patches/${name}");
  layerSeries = name: path: ''
    targets ${
      lib.escapeShellArgs (map (p: "${series}/node/patches/${name}/${p}") (ordered "${series}/node/patches/${name}"))
    } | fromBase ${path}/
    mkdir -p "$o/${path}"
    chmod -R u+w "$o/${path}"
    ${applySeriesIn "\"$o\"" name path}
  '';

  # The d3 the engine's preBuild lays in, for a layer: it comes after configure.
  d3Layer = overlay: ''
    mkdir -p ${overlay}/third_party/node/node_modules/d3
    tar -xzf ${d3} -C ${overlay}/third_party/node/node_modules/d3 --strip-components=1
  '';

  /**
    Builds the engine's own tree up to `gn gen` (the series first) and
    compares it with `prepare`'s under `layer` (the series last): file types,
    contents, executable bits and link targets. Fails on any difference.
  */
  layerCheck = engine.overrideAttrs (old: {
    pname = "domicile-engine-layer-check";
    outputs = [ "out" ];
    # Beside the engine's own phases: each tree takes minutes on one core.
    preUnpack = ''
      tree="$TMPDIR/tree"
      (source ${prepare}) > "$TMPDIR/prepare.log" 2>&1 &
      preparing=$!
    '';
    configurePhase = (splitConfigure old.configurePhase).prepare;
    dontBuild = true;
    installPhase = ''
      wait "$preparing" || { cat "$TMPDIR/prepare.log"; exit 1; }
      # A file, as in native.nix: inline it is over the kernel's limit on one variable.
      source ${pkgs.writeText "domicile-engine-layer.sh" (layer "$TMPDIR/tree" "$TMPDIR/overlay")}
      # `*.orig`: patch's backups where a hunk lands at an offset, which differs by order. Nothing reads them.
      ${pkgs.python3}/bin/python3 ${./compare-trees.py} --ignore-suffix .orig "$PWD" "$TMPDIR/tree/src" "$TMPDIR/overlay" | tee $out
    '';
    dontFixup = true;
    postFixup = "";
    doCheck = false;
    doInstallCheck = false;
  });
in
{
  inherit
    prepare
    layer
    d3Layer
    layerCheck
    splitConfigure
    ;
}
