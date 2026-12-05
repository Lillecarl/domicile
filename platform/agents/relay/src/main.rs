//! `domicile-relay`: see [`domicile_relay`].

use std::io::Read;
use std::net::TcpListener;
use std::process::ExitCode;

use domicile_relay::options::{options, USAGE};
use domicile_relay::{Relay, Says};

#[expect(
    clippy::print_stderr,
    reason = "the relay runs apart from any desktop, with no leveled logger; its host reads its stderr, which says it started, why it stopped, and, opted into with --timings, each connection's timings"
)]
fn main() -> ExitCode {
    let options = match options(std::env::args().skip(1)) {
        Ok(options) => options,
        Err(why) => {
            eprintln!("domicile-relay: {why}\n\n{USAGE}");
            return ExitCode::from(2);
        }
    };
    let listening = TcpListener::bind(options.public)
        .and_then(|public| Ok((public, TcpListener::bind(options.desks)?)));
    let (public, desks) = match listening {
        Ok(listeners) => listeners,
        Err(why) => {
            eprintln!("domicile-relay: could not listen: {why}");
            return ExitCode::FAILURE;
        }
    };
    eprintln!(
        "domicile-relay: desks under {} on {}, dialing in on {}",
        options.zone, options.public, options.desks
    );
    let timings: Option<Says> = match options.timings {
        true => Some(Box::new(|said: &str| eprintln!("domicile-relay: {said}"))),
        false => None,
    };
    let relay = Relay::timed(
        &options.zone,
        || {
            let mut bytes = [0; 32];
            std::fs::File::open("/dev/urandom")
                .and_then(|mut random| random.read_exact(&mut bytes))
                .expect("/dev/urandom gives secrets");
            bytes
        },
        timings,
    );
    match relay.serve(public, desks) {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            eprintln!("domicile-relay: {why}");
            ExitCode::FAILURE
        }
    }
}
