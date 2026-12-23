/**
  The compilers the pin itself names, for nixpkgs' Chromium recipe.

  Chromium builds with a clang and a Rust newer than any nixpkgs release:
  `CLANG_REVISION` in tools/clang/scripts/update.py and `RUST_REVISION` in
  tools/rust/update_rust.py. nixpkgs' clang 23 and Rust 1.99 each needed
  patches at 161, and one Crubit crate needs a std feature that 1.99 lacks.

  - LLVM: nixpkgs' `llvmPackages_git` at Chromium's commit, built from
    source.
  - Rust: rust-lang's CI build of Chromium's exact commit
    (ci-artifacts.rust-lang.org keeps one per merge), unpacked as nixpkgs'
    binary Rust is. A nightly a day later is not close enough: Crubit's
    cc_bindings_from_rs uses rustc's internal API, which moves between
    merges.

  When the pin moves, update both from those two files.
*/
{ pkgs }:
let
  inherit (pkgs) lib stdenv;

  # An overlay, not `llvmPackages_git.override { gitRelease = ...; }` or a
  # second set: the set splices llvm-tblgen and compiler-rt from the global
  # `llvmPackages_git` (generateSplicesForMkScope), so anything short of
  # replacing that attribute builds them from nixpkgs' own revision.
  llvmPackages =
    (pkgs.appendOverlays [
      (final: _: {
        llvmPackages_git =
          (final.callPackages "${final.path}/pkgs/development/compilers/llvm" {
            llvmVersions."24.0.0-git".gitRelease = {
              # CLANG_REVISION llvmorg-24-init-22876-g87a9299d, committed 2026-11-27.
              rev = "87a9299d09d9eed3c6f2c3d652b231ae208b8a13";
              rev-version = "24.0.0-unstable-2026-11-27";
              sha256 = "sha256-HdpiuqYCLgRxfp4dK4AllgIvBw+ANCojdu3+9mL1mr8=";
            };
          }).git.overrideScope
            (_: prev: lib.optionalAttrs stdenv.hostPlatform.isx86_64 (x86Fixes prev));
      })
    ]).llvmPackages_git;

  # Two failures at this LLVM commit on x86_64, neither in what Chromium uses.
  x86Fixes = prev: {
    # The bootstrap compiler-rt builds with GCC, and csan (x86_64 only) calls
    # the clang builtin __builtin_readcyclecounter. The list is the commit's
    # ALL_SANITIZERS (compiler-rt/cmake/config-ix.cmake) without csan.
    compiler-rt-libc = prev.compiler-rt-libc.overrideAttrs (old: {
      cmakeFlags = old.cmakeFlags ++ [
        (lib.cmakeFeature "COMPILER_RT_SANITIZERS_TO_BUILD" "asan;rtsan;dfsan;msan;hwasan;tsan;tysan;safestack;cfi;scudo_standalone;ubsan_minimal;gwp_asan;nsan;asan_abi")
      ];
    });
    # The test links for PowerPC with the host's ld.bfd, which nixpkgs builds
    # for x86 emulations only.
    libllvm = prev.libllvm.overrideAttrs (old: {
      postPatch = (old.postPatch or "") + ''
        rm test/tools/gold/PowerPC/mtriple.ll
      '';
    });
  };

  # RUST_REVISION in tools/rust/update_rust.py, committed 2026-11-27.
  commit = "b8794ab3b96cbe1cd0698ecec35b7ffcedc9e995";
  artifacts = "https://ci-artifacts.rust-lang.org/rustc-builds/${commit}";
  version = "1.102.0-nightly-${builtins.substring 0 9 commit}";
  target = stdenv.hostPlatform.rust.rustcTarget;
  dist = {
    aarch64-unknown-linux-gnu = "sha256-bHxIInXW+jTzQkiHOLrgJ54u4Q7PilnIEAgsjcB799Q=";
    x86_64-unknown-linux-gnu = "sha256-+9msz/XCQH+IT8t6IsnXAMaigzS1Cy13x/PfUBWkVnI=";
  };

  src = pkgs.fetchurl {
    url = "${artifacts}/rustc-nightly-src.tar.xz";
    hash = "sha256-XGxFf52KoNo98FvBjJM69fRGQaHbF9gJ+wSlHnFcdYM=";
  };

  # Crubit's cc_bindings_from_rs is a rustc driver: it links rustc's own
  # crates (rustc_session, rustc_span), which ship only in rustc-dev.
  rustcDev = {
    aarch64-unknown-linux-gnu = "sha256-M/5660DqfjZao2qlodBWEtRc77uJG6J/PkA53ZI4Uro=";
    x86_64-unknown-linux-gnu = "sha256-mo9vmfSD0YV+JIzdhDXLU2OVQcL9cJIGOPTwoeMd6dk=";
  };

  rust = stdenv.mkDerivation {
    pname = "rust-nightly";
    inherit version;
    src = pkgs.fetchurl {
      url = "${artifacts}/rust-nightly-${target}.tar.xz";
      hash = dist.${target};
    };
    # Not `dev`: lib.getDev would take the tarball for the package's dev output.
    rustcDevSrc = pkgs.fetchurl {
      url = "${artifacts}/rustc-dev-nightly-${target}.tar.xz";
      hash = rustcDev.${target};
    };
    nativeBuildInputs = [ pkgs.autoPatchelfHook ];
    buildInputs = [
      stdenv.cc.cc.lib
      pkgs.zlib
    ];
    postPatch = "patchShebangs .";
    installPhase = ''
      runHook preInstall
      ./install.sh --prefix=$out --disable-ldconfig \
        --components=rustc,cargo,rustfmt-preview,rust-std-${target}
      mkdir ../dev
      tar -xJf $rustcDevSrc -C ../dev --strip-components=1
      patchShebangs ../dev
      ../dev/install.sh --prefix=$out --disable-ldconfig
      # A rustc driver (Crubit's cc_bindings_from_rs) links librustc_driver,
      # which needs Rust's own libLLVM; cargo searches only rustlib/<target>/lib.
      ln -s $out/lib/libLLVM* $out/lib/rustlib/${target}/lib/
      runHook postInstall
    '';
    dontStrip = true;
    passthru = {
      inherit src llvmPackages;
      targetPlatforms = lib.platforms.all;
      badTargetPlatforms = [ ];
      tier1TargetPlatforms = lib.platforms.all;
    };
    meta.mainProgram = "rustc";
  };

  rustPlatform = pkgs.makeRustPlatform {
    rustc = rust;
    cargo = rust;
  };

  # The prebuilt rustc links x86_64-unknown-linux-gnu with its own rust-lld,
  # past the Nix ld wrapper, so a cargo build gets no RPATH (gnrt then cannot
  # load libssl). nixpkgs passes the same flags to its own rustc and cargo.
  linkerRustflags = lib.optionals (target == "x86_64-unknown-linux-gnu") [
    "-Clinker-features=-lld"
    "-Clink-self-contained=-linker"
  ];
in
{
  inherit llvmPackages rust linkerRustflags;
  rustc = rust;
  cargo = rust;
  rustfmt = rust;
  rustPlatform = rustPlatform // {
    # What the recipe copies into third_party/rust-toolchain for Chromium's
    # own std build: the library sources and the crates they vendor.
    # std's crates sit in library/vendor, apart from the compiler's in the
    # top-level vendor/, which holds other versions (cfg-if 1.0.5 beside
    # std's 1.0.4). The recipe links rustVendorSrc in as library/vendor.
    rustcSrc = pkgs.runCommand "rust-src-${version}" { } ''
      mkdir $out
      tar -xJf ${src} -C $out --strip-components=1 \
        --exclude='rustc-nightly-src/src/llvm-project' --exclude='rustc-nightly-src/tests' \
        --exclude='rustc-nightly-src/vendor' --exclude='rustc-nightly-src/library/vendor'
    '';
    rustVendorSrc = pkgs.runCommand "rust-vendor-src-${version}" { } ''
      mkdir $out
      tar -xJf ${src} -C $out --strip-components=3 rustc-nightly-src/library/vendor
    '';
  };
}
