//! `domicile inhibit-idle -- <command>`: run a command and keep the screens
//! on until it exits, like `systemd-inhibit --what=idle`.
//!
//! The hold is an `org.freedesktop.ScreenSaver` `Inhibit`, which the
//! compositor serves for browsers and video players. It names the command, so
//! a shell's list of what holds the desktop awake shows it, and it ends when
//! this process leaves the bus, however it ends. It is taken again from a
//! compositor that restarts meanwhile.

use std::process::{Command, ExitStatus};
use std::sync::{Arc, Mutex};

use zbus::export::ordered_stream::OrderedStreamExt as _;
use zbus::fdo::{DBusProxy, NameOwnerChangedStream};

use crate::notification::session_bus;

const SCREEN_SAVER: &str = "org.freedesktop.ScreenSaver";
const PATH: &str = "/org/freedesktop/ScreenSaver";

/// What a hold for `command` is called: its program's file name, as a shell
/// lists it among what holds the desktop awake.
pub fn holder(command: &[String]) -> String {
    command
        .first()
        .map(|program| {
            std::path::Path::new(program).file_name().map_or_else(
                || program.clone(),
                |name| name.to_string_lossy().into_owned(),
            )
        })
        .unwrap_or_default()
}

/// The exit code a shell gives a command that ended with `status`: its own
/// code, or 128 plus the signal that killed it.
pub fn exit_code(status: ExitStatus) -> u8 {
    use std::os::unix::process::ExitStatusExt as _;
    match (status.code(), status.signal()) {
        (Some(code), _) => code as u8,
        (None, Some(signal)) => (128 + signal) as u8,
        (None, None) => 1,
    }
}

/// `command` as `inhibit-idle` runs it: ended with SIGTERM when this process
/// ends, however it ends, so a killed `inhibit-idle` leaves nothing running.
pub fn held_command(command: &[String]) -> Command {
    let mut held = Command::new(&command[0]);
    held.args(&command[1..]);
    crate::supervise::end_with_this_thread(&mut held);
    held
}

/// Holds the desktop awake, runs `command` until it exits, and returns how
/// it ended. Errs, before running anything, when no desktop holds the
/// screen saver's name on the session bus. `say` is told when a desktop that
/// restarted does not hold it.
pub fn inhibit_idle(command: &[String], say: fn(&str)) -> Result<ExitStatus, String> {
    let bus = session_bus().map_err(|why| format!("could not reach the session bus: {why}"))?;
    inhibit_idle_on(&bus, command, say)
}

/// [`inhibit_idle`], with the hold taken on `bus`.
pub fn inhibit_idle_on(
    bus: &zbus::Connection,
    command: &[String],
    say: fn(&str),
) -> Result<ExitStatus, String> {
    let (program, _) = command
        .split_first()
        .ok_or_else(|| "there is no command to run".to_string())?;
    let holder = holder(command);
    // Before the first hold, so a compositor that restarts right after it is
    // not missed.
    let next = compositors_to_come(bus)
        .map_err(|why| format!("could not watch for the desktop on the session bus: {why}"))?;
    let cookie = hold(bus, &holder).map_err(|why| {
        format!("the desktop did not hold the screens on, so {holder} was not run: {why}")
    })?;
    let cookie = Arc::new(Mutex::new(cookie));
    hold_again(bus.clone(), holder, next, Arc::clone(&cookie), say);
    let ran = held_command(command)
        .status()
        .map_err(|why| format!("could not run {program}: {why}"));
    // Leaving the bus ends the hold anyway; this says so at once.
    let cookie = *cookie.lock().unwrap();
    let _ = zbus::block_on(bus.call_method(
        Some(SCREEN_SAVER),
        PATH,
        Some(SCREEN_SAVER),
        "UnInhibit",
        &(cookie,),
    ));
    ran
}

/// Asks the compositor on `bus` to hold the screens on for `holder`, and
/// returns the hold's cookie.
fn hold(bus: &zbus::Connection, holder: &str) -> zbus::Result<u32> {
    let reason = format!("domicile inhibit-idle is running {holder}");
    zbus::block_on(bus.call_method(
        Some(SCREEN_SAVER),
        PATH,
        Some(SCREEN_SAVER),
        "Inhibit",
        &(holder, reason.as_str()),
    ))?
    .body()
    .deserialize()
}

/// Each change of who serves the screen saver on `bus`.
fn compositors_to_come(bus: &zbus::Connection) -> zbus::Result<NameOwnerChangedStream> {
    let names = zbus::block_on(DBusProxy::new(bus))?;
    zbus::block_on(names.receive_name_owner_changed_with_args(&[(0, SCREEN_SAVER)]))
}

/// Takes the hold for `holder` again from each compositor in `next`, as one
/// that restarted holds nothing. `cookie` becomes the latest hold's, and `say`
/// is told of one refused.
fn hold_again(
    bus: zbus::Connection,
    holder: String,
    mut next: NameOwnerChangedStream,
    cookie: Arc<Mutex<u32>>,
    say: fn(&str),
) {
    std::thread::spawn(move || {
        for changed in std::iter::from_fn(|| zbus::block_on(next.next())) {
            let args = changed
                .args()
                .expect("the bus sends its own signal's arguments");
            if args.new_owner().is_some() {
                match hold(&bus, &holder) {
                    Ok(taken) => *cookie.lock().unwrap() = taken,
                    Err(why) => say(&format!(
                        "the desktop restarted and no longer holds the screens on for {holder}: \
                         {why}"
                    )),
                }
            }
        }
    });
}
