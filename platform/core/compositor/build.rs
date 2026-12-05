//! Generates the engine's C ABI from its headers, so the compositor's
//! structs, callbacks and function signatures are the headers'. See
//! `src/engine/abi.rs`.

use std::path::PathBuf;

/// What bindgen writes to open the library, for libloading 0.8, unformatted
/// (see `domicile_engine_abi::builder`). Version 0.9, which the compositor
/// uses, takes only a filename-like type, which a `&OsStr` is.
const OPEN_08: &str = ":: libloading :: Library :: new (path) ?";
const OPEN_09: &str = ":: libloading :: Library :: new (path . as_ref ()) ?";

fn main() {
    let root = PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").expect("cargo sets it"));
    let repository = root
        .ancestors()
        .nth(3)
        .expect("the crate is three directories under the repository's root");
    let source = repository.join(domicile_engine_abi::SOURCE);
    for input in domicile_engine_abi::inputs(&source) {
        println!("cargo::rerun-if-changed={}", input.display());
    }
    let bindings = domicile_engine_abi::builder(&source)
        // The library is `dlopen`ed, so `cargo build` needs no Chromium
        // build. Each function is looked up once, at load; one an older
        // engine lacks is an `Err` the caller decides about.
        .dynamic_library_name("EngineLibrary")
        .dynamic_link_require_all(false)
        .generate()
        .unwrap_or_else(|why| {
            panic!(
                "bindgen cannot read the headers under {}: {why}",
                source.display()
            )
        })
        .to_string();
    assert_eq!(
        bindings.matches(OPEN_08).count(),
        1,
        "bindgen no longer opens the library with `{OPEN_08}`; update this build script"
    );
    let out = PathBuf::from(std::env::var_os("OUT_DIR").expect("cargo sets it"));
    std::fs::write(
        out.join("engine_abi.rs"),
        bindings.replace(OPEN_08, OPEN_09),
    )
    .unwrap_or_else(|why| panic!("cannot write the engine's bindings: {why}"));
}
