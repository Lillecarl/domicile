//! `domicile-engine-abi-diff RELEASED CURRENT`: names every change in the
//! headers under `CURRENT` that an engine built from those under `RELEASED`
//! could not take, and exits 1 if there is one. Each is an engine source tree,
//! `packages/domicile-engine/src`, holding at least
//! [`domicile_engine_abi::HEADERS`]. See [`domicile_engine_abi::regressions`].
//!
//! `packages/rust-checks/tests/rust-engine-abi-only-grows.sh` runs it against
//! the headers of the engine the base commit pins.

use std::io::Write as _;
use std::path::PathBuf;
use std::process::ExitCode;

fn main() -> ExitCode {
    let args: Vec<PathBuf> = std::env::args_os().skip(1).map(PathBuf::from).collect();
    let [released, current] = args.as_slice() else {
        return fail("usage: domicile-engine-abi-diff RELEASED CURRENT");
    };
    let read = |source: &PathBuf| {
        domicile_engine_abi::bindings_to_compare(source).map_err(|why| {
            format!(
                "bindgen cannot read the headers under {}: {why}",
                source.display()
            )
        })
    };
    let (released, current) = match (read(released), read(current)) {
        (Ok(released), Ok(current)) => (released, current),
        (Err(why), _) | (_, Err(why)) => return fail(&why),
    };
    let found = match domicile_engine_abi::regressions(&released, &current) {
        Ok(found) => found,
        Err(why) => return fail(&why.to_string()),
    };
    let mut out = std::io::stdout().lock();
    for regression in &found {
        // A closed stdout leaves the exit status to say it.
        let _ = writeln!(out, "{regression}");
    }
    if found.is_empty() {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}

fn fail(why: &str) -> ExitCode {
    // A closed stdout leaves the exit status to say it.
    let _ = writeln!(std::io::stdout(), "{why}");
    ExitCode::from(2)
}
