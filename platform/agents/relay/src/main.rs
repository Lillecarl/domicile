//! `domicile-relay`: see [`domicile_relay`].

use std::io::Read;
use std::net::TcpListener;
use std::process::ExitCode;

use domicile_drop_privileges::{drop_privileges, Privilege};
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
    // Desks and clients come to the listeners. It opens no connection itself.
    if let Err(why) = drop_privileges(&[
        Privilege::Network,
        Privilege::Connecting,
        Privilege::Programs,
    ]) {
        eprintln!("domicile-relay: {why}");
        return ExitCode::FAILURE;
    }
    eprintln!(
        "domicile-relay: desks under {} on {}, dialing in on {}",
        options.zone, options.public, options.desks
    );
    let timings: Option<Says> = match options.timings {
        true => Some(Box::new(|said: &str| eprintln!("domicile-relay: {said}"))),
        false => None,
    };
    // Held open, so secrets never wait on a free file descriptor.
    let mut random = match std::fs::File::open("/dev/urandom") {
        Ok(random) => random,
        Err(why) => {
            eprintln!("domicile-relay: could not open /dev/urandom: {why}");
            return ExitCode::FAILURE;
        }
    };
    let relay = Relay::timed(
        &options.zone,
        move || {
            let mut bytes = [0; 32];
            random
                .read_exact(&mut bytes)
                .expect("/dev/urandom gives secrets");
            bytes
        },
        timings,
    );
    relay.serve(public, desks);
    ExitCode::SUCCESS
}
