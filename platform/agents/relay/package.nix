# The relay that passes web agents' connections to desks. It runs on a
# server, not a desk. Without Nix: `cargo build --release -p domicile-relay`.
{ pkgs }:
pkgs.rustPlatform.buildRustPackage {
  pname = "domicile-relay";
  version = "0.0.0";
  src = import ../../../distro/nix/rust-source.nix { inherit pkgs; };
  cargoLock = import ../../../distro/nix/cargo-lock.nix;
  cargoBuildFlags = [ "-p" "domicile-relay" "--bin" "domicile-relay" ];
  doCheck = false;
  meta.mainProgram = "domicile-relay";
}
