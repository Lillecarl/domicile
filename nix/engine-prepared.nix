/**
  The engine's tree in two layers, for an edit build that keeps the first
  across edits (`nix/native.nix`, `cached = true`). Opt-in: nothing in the
  engine's own packaging reads this file.

  `prepared`
  : Chromium at the pin as nixpkgs' recipe prepares it: unpacked, nixpkgs'
    patches, postPatch, preConfigure and `replace_gn_files.py`, with no
    domicile file in it. Rebuilt only when the pin or the recipe changes.

  `layer`, `d3Layer`
  : shell that writes domicile's files over `prepared` into an overlay

  `layerCheck`
  : fails unless `prepared` under `layer` is the engine's own tree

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

  prepared = chromium.browser.overrideAttrs (old: {
    pname = "chromium-prepared";
    outputs = [ "out" ];
    configurePhase = (splitConfigure old.configurePhase).prepare;
    dontBuild = true;
    # The tree is unpacked in $out, not copied there. A copy is 17 GB of new
    # inodes: a reflink on XFS keeps none of the page cache unpack and patch
    # filled, so the store's first read of the output (reference scan, NAR
    # hash) reads 1.08 M files cold, 691 s on aws-arm-big's EBS volume.
    preUnpack = (old.preUnpack or "") + ''
      mkdir "$out"
      cd "$out"
    '';
    installPhase = ''
      cd "$out"
      mv "$sourceRoot" .prepared-tree
      shopt -s dotglob
      mv .prepared-tree/* .
      rmdir .prepared-tree
    '';
    dontFixup = true;
    postFixup = "";
    doCheck = false;
    doInstallCheck = false;
  });

  /**
    Shell that writes domicile's files over the tree `base` into the empty
    directory `overlay`: each file the engine's prePatch, patches and postPatch
    change, as they change it. `base` is `prepared`, so the series goes on
    after nixpkgs' changes; `layerCheck` proves the order does not matter.
    The executable fixes nixpkgs' postPatch makes run on the series' files
    only, as in the engine they run after the series and before the rest.
  */
  layer = base: overlay: ''
    (
      set -euo pipefail
      base=${base}
      o=${overlay}
      mkdir -p "$o"
      # Copies each path on stdin, relative to $1, from the base unless the overlay has it.
      fromBase() {
        local f
        while IFS= read -r f; do
          f="$1$f"
          if { [ -e "$base/$f" ] || [ -L "$base/$f" ]; } && [ ! -e "$o/$f" ]; then
            mkdir -p "$o/$(dirname "$f")"
            cp -P "$base/$f" "$o/$f"
          fi
        done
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
    compares it with `prepared` under `layer` (the series last): file types,
    contents, executable bits and link targets. Fails on any difference.
  */
  layerCheck = engine.overrideAttrs (old: {
    pname = "domicile-engine-layer-check";
    outputs = [ "out" ];
    configurePhase = (splitConfigure old.configurePhase).prepare;
    dontBuild = true;
    installPhase = ''
      ${layer prepared "$TMPDIR/overlay"}
      # `*.orig`: patch's backups where a hunk lands at an offset, which differs by order. Nothing reads them.
      ${pkgs.python3}/bin/python3 ${./compare-trees.py} --ignore-suffix .orig "$PWD" ${prepared} "$TMPDIR/overlay" | tee $out
    '';
    dontFixup = true;
    postFixup = "";
    doCheck = false;
    doInstallCheck = false;
  });
in
{
  inherit
    prepared
    layer
    d3Layer
    layerCheck
    splitConfigure
    ;
}
