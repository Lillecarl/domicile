//! `domicile_engine.h`, as bindgen reads it: the build script writes these
//! from the header, so no struct, callback or signature is restated by hand.
//!
//! `domicile-engine-abi` holds the bindgen configuration, and
//! `packages/rust-checks/tests/rust-engine-abi-only-grows.sh` checks that the
//! header keeps what the released engine has.

#![allow(
    dead_code,
    non_camel_case_types,
    non_snake_case,
    non_upper_case_globals,
    unsafe_op_in_unsafe_fn,
    clippy::all,
    clippy::pedantic
)]

include!(concat!(env!("OUT_DIR"), "/engine_abi.rs"));

impl std::fmt::Debug for EngineLibrary {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("EngineLibrary").finish_non_exhaustive()
    }
}
