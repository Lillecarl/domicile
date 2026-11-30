//! `BROWSER` inside a desktop: opens its one address, or a path as a `file://`
//! URL, in a browser window of the running desktop.
//!
//! It always browses. `domicile open` would hand an HTML file back to its
//! type's default, which is this. Many programs run `BROWSER` as one word, so
//! it cannot hold a subcommand. See `domicile_launch::spawn`.

#![allow(
    clippy::print_stderr,
    reason = "a command: what it says on stderr is for the person or program that ran it"
)]

use std::process::ExitCode;

use domicile_control::socket::{advertised, ask, PATIENCE, VARIABLE};
use domicile_control::Request;
use domicile_launch::address::url_for;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [target] = args.as_slice() else {
        eprintln!(
            "domicile-open-url: takes one address to open, and was given {}",
            args.len()
        );
        return ExitCode::FAILURE;
    };
    match browsed(target) {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            eprintln!("domicile-open-url: {why}");
            ExitCode::FAILURE
        }
    }
}

/// Asks the running desktop to open `target` in a browser window.
fn browsed(target: &str) -> Result<(), String> {
    let here =
        std::env::current_dir().map_err(|why| format!("cannot tell where this was run: {why}"))?;
    let socket = advertised(
        std::env::var(VARIABLE).ok().as_deref(),
        std::env::var("XDG_RUNTIME_DIR").ok().as_deref(),
    )
    .map_err(|why| why.to_string())?;
    let url = url_for(target, &here);
    ask(
        &socket,
        &Request::OpenUrl {
            url,
            profile: None,
            agent: None,
        },
        Some(PATIENCE),
    )
    .map(|_| ())
    .map_err(|why| why.to_string())
}
