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
    # libclang, for the `pipewire` crate's bindings and the engine's
    # (`domicile-compositor`'s build script).
    pkgs.rustPlatform.bindgenHook
  ];
  # libxkbcommon and libpipewire are linked. Smithay's winit and EGL code
  # probes for the rest at build time; `postFixup` makes them loadable at run
  # time. GStreamer is linked by `domicile-recorder`. AWS-LC is rustls's
  # crypto in `domicile-mcp`, and SQLite reads other browsers' history in
  # `domicile-app-host`; nixpkgs has their crates link both, not build them.
  buildInputs = with pkgs; [ libxkbcommon wayland libGL libgbm pipewire gst_all_1.gstreamer aws-lc sqlite ];

  # `Cargo.toml` gives each crate one codegen unit, so one core. The
  # compositor's 110,000 lines then compile for as long as all other crates
  # together, and no number of cores helps: 332 s on 16 cores, and 201 s with
  # these two in 4 units. A change of the compositor alone: 174 s and 64 s. The
  # program grows by 7%. More units, or more crates with 4, gain nothing.
  preBuild = ''
    mkdir -p .cargo
    cat > .cargo/config.toml <<'CARGO'
    [profile.release.package.domicile-compositor]
    codegen-units = 4
    [profile.release.package.domicile-launch]
    codegen-units = 4
    CARGO
  '';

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
  # Wayland and X11 client libraries winit probes, libpam for the lock screen
  # and libsane for the scanner service. `distro/nix/package.nix` wraps the
  # programs that need an environment too.
  postFixup = ''
    patchelf --add-rpath "${pkgs.lib.makeLibraryPath (with pkgs; [
      libGL mesa libgbm wayland libxkbcommon
      libx11 libxcursor libxrandr libxi
      pam
    ])}" "$out/bin/domicile-compositor"
    patchelf --add-rpath "${pkgs.lib.makeLibraryPath [ pkgs.sane-backends ]}" "$out/bin/domicile-scanner"
  '';
}
