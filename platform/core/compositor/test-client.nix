# `test-client`, a Wayland client that prints every event it gets, for the VM
# tests in packages' `tests/vm/`. Not installed by any desktop. Without Nix:
# `cargo build -p domicile-compositor --bin test-client`.
#
# Built like `distro/nix/binaries.nix`, against the same libraries.
{ binaries }:
binaries.overrideAttrs {
  pname = "test-client";
  buildPhase = ''
    runHook preBuild
    cargo build --release --locked -p domicile-compositor --bin test-client
    runHook postBuild
  '';
  installPhase = ''
    runHook preInstall
    install -D -m 755 target/release/test-client "$out/bin/test-client"
    runHook postInstall
  '';
  postFixup = "";
}
