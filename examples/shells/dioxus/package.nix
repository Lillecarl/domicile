# This example built: `shell.js` and the wasm it loads. Run it with
# `domicile <out>/shell.js`. It is its own cargo workspace, so Dioxus stays
# out of Domicile's Cargo.lock. wasm-bindgen-cli must match the
# `wasm-bindgen` version its Cargo.toml pins.
{ pkgs }:
pkgs.rustPlatform.buildRustPackage {
  pname = "dioxus-shell-example";
  version = "0.1.0";
  src = ./.;
  cargoLock.lockFile = ./Cargo.lock;
  nativeBuildInputs = [ pkgs.lld pkgs.wasm-bindgen-cli_0_2_127 ];
  buildPhase = ''
    runHook preBuild
    cargo build --release --offline --target wasm32-unknown-unknown
    runHook postBuild
  '';
  installPhase = ''
    runHook preInstall
    wasm-bindgen --target web --no-typescript --out-dir $out/pkg \
      target/wasm32-unknown-unknown/release/dioxus_shell.wasm
    cp shell.js $out/
    runHook postInstall
  '';
  doCheck = false;
  meta.description = "The quickstart shell in Rust with Dioxus, compiled to WebAssembly";
}
