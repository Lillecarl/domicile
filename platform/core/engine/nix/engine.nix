/**
  The engine built from source with nixpkgs' Chromium recipe (experiment).

  nixpkgs' recipe (nixpkgs.nix) at the pin's DEPS (chromium-info.json, from
  lock.py), with `src/` laid in, the series applied, Electron's Node placed
  and patched as `.github/scripts/engine-node.sh` does, and domicile's gn
  args after nixpkgs' own. In gn a later scalar assignment replaces an earlier
  one, so domicile's `is_official_build = false` wins.

  # Outputs

  `engine`
  : the unwrapped engine tree

  `configured`
  : stops after `gn gen` and keeps args.gn and the ninja files, to read
*/
{
  pkgs ? import (import ./nixpkgs.nix) {
    config = { };
    overlays = [ ];
  },
}:
let
  inherit (pkgs) lib;
  series = "${import ./series.nix { inherit lib; }}";
  info = lib.importJSON ./chromium-info.json;
  nodeLock = lib.importJSON ./node-info.json;
  # nixpkgs' recipe from nixpkgs.nix, vendored: a version-keyed table in it
  # (crubit) needs a 160 entry, and no override reaches a `let` binding.
  toolchain = import ./toolchain.nix { inherit pkgs; };
  chromium = pkgs.callPackage ./chromium-recipe {
    upstream-info = info;
    inherit toolchain;
  };

  ordered = dir: lib.filter (p: p != "") (lib.splitString "\n" (builtins.readFile "${dir}/.patches"));
  applySeries =
    name: path:
    lib.concatMapStrings (p: ''
      patch -p1 --no-backup-if-mismatch -d ${path} < ${series}/node/patches/${name}/${p}
    '') (ordered "${series}/node/patches/${name}");

  domicilePatches = map (p: "${series}/patches/${p}") (
    lib.sort lib.lessThan (lib.attrNames (builtins.readDir "${series}/patches"))
  );

  # crates/CRATES, as .github/scripts/engine-crates.sh lays each into
  # third_party/rust/chromium_crates_io/vendor: the `.crate` from crates.io,
  # checked against its sha256, unpacked.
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

  # Chromium downloads d3 outside its npm lock
  # (third_party/node/download_npm_deps_manually.sh, D3_VERSION), so the
  # recipe's node_modules lacks it, and //third_party/d3 reads its dist/.
  d3 = pkgs.fetchurl {
    url = "https://registry.npmjs.org/d3/-/d3-7.8.4.tgz";
    hash = "sha256-U/xqLQwxmnSaU/2ritzERcO6DXv6ZZh/v49B7BIaq3s=";
  };

  nodeSrc = pkgs.fetchFromGitHub {
    owner = "nodejs";
    repo = "node";
    inherit (nodeLock) rev hash;
  };

  # `.github/scripts/engine-release-build.sh`'s args, without its compiler cache.
  domicileArgs = ''
    is_official_build = false
    is_debug = false
    is_component_build = false
    dcheck_always_on = false
    symbol_level = 0
    blink_symbol_level = 0
    use_ozone = true
    ozone_auto_platforms = false
    ozone_platform_wayland = true
    ozone_platform_headless = true
    ozone_platform_drm = true
    use_libinput = true
    import("//build/args/domicile_codecs.gn")
    import("//build/args/domicile_trim.gn")
    import("//build/args/domicile_node.gn")
    # A non-official build links with Chromium's prebuilt mold from CIPD,
    # which no Nix build has; nixpkgs' lld links instead.
    use_mold = false
    # siso runs the steps of a pool on top of its -local_jobs, up to twice the
    # processes that the build may have. Depth 0 is no pool.
    action_pool_depth = 0
  '';

  engine = chromium.browser.overrideAttrs (old: {
    pname = "domicile-engine";
    # `use_libinput`, for the DRM platform's touchpads. OpenXR, which a Linux
    # checkout builds and nixpkgs' recipe does not, includes the system's
    # <vulkan/vulkan.h>.
    buildInputs = old.buildInputs ++ [
      pkgs.libinput
      pkgs.vulkan-headers
    ];
    # The series is cut against the bare pin, so it goes on before nixpkgs'.
    patches = domicilePatches ++ old.patches;
    prePatch = (old.prePatch or "") + ''
      cp -r ${series}/src/. .
      chmod -R u+w .
    '';
    # A Linux checkout has OpenXR, and at 160 the VR browser tests need
    # //device/vr:openxr_data on Linux whatever enable_openxr says.
    postPatch = (old.postPatch or "") + ''
      substituteInPlace build/config/gclient_args.gni \
        --replace-fail 'checkout_openxr = false' 'checkout_openxr = true'
      ${applySeries "v8" "v8"}
      ${applySeries "boringssl" "third_party/boringssl/src"}
      cp -r ${nodeSrc} third_party/electron_node
      chmod -R u+w third_party/electron_node
      ${applySeries "node" "third_party/electron_node"}
      ${vendorCrates}
    '';
    # After configure, which installs node_modules from the npm lock.
    preBuild = (old.preBuild or "") + ''
      mkdir -p third_party/node/node_modules/d3
      tar -xzf ${d3} -C third_party/node/node_modules/d3 --strip-components=1
    '';
    # nixpkgs' own configure phase, with domicile's args after nixpkgs' in the
    # one `--args` string; the shell joins the adjacent quoted words.
    configurePhase =
      let
        anchor = " out/Release | tee gn-gen-outputs.txt";
      in
      assert lib.assertMsg (lib.hasInfix anchor old.configurePhase)
        "nixpkgs' configurePhase no longer runs `gn gen ...${anchor}`";
      lib.replaceStrings
        [ anchor ]
        [
          "$'\\n'${lib.escapeShellArg domicileArgs}${anchor}"
        ]
        old.configurePhase;
  });

  configured = engine.overrideAttrs {
    pname = "domicile-engine-configured";
    outputs = [ "out" ];
    buildPhase = ''
      mkdir -p $out
      cp out/Release/args.gn out/Release/toolchain.ninja gn-gen-outputs.txt $out/
      (cd out/Release && find obj/base -name '*.ninja' -exec cp --parents {} $out/ \;)
    '';
    installPhase = ":";
    dontFixup = true;
    postFixup = "";
    doCheck = false;
    doInstallCheck = false;
  };
in
{
  inherit engine configured;
}
