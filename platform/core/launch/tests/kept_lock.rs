//! The launcher keeps whether the desk is locked while compositors come and
//! go.

use std::io::Write;
use std::os::unix::net::UnixStream;

use domicile_launch::kept_lock::{KeptLock, LockKeeper};

/// A compositor taking over, and whether it starts locked.
fn taking_over(kept: &mut KeptLock) -> (LockKeeper, bool) {
    let socket = UnixStream::from(kept.lend().expect("a socket pair"));
    let (keeper, starts) = LockKeeper::over(socket);
    (keeper, starts.locked())
}

#[test]
fn a_run_starts_open() {
    let mut kept = KeptLock::open();
    let (_compositor, locked) = taking_over(&mut kept);
    assert!(!locked);
}

#[test]
fn a_compositor_after_one_that_died_locked_starts_locked() {
    let mut kept = KeptLock::open();
    let (mut first, _) = taking_over(&mut kept);
    first.tell(true).expect("the launcher hears it");
    drop(first);

    let (second, locked) = taking_over(&mut kept);
    assert!(locked);
    // It died before anyone unlocked it, so the next starts locked as well.
    drop(second);
    assert!(kept.locked());
    assert!(taking_over(&mut kept).1);
}

#[test]
fn a_compositor_after_one_that_was_unlocked_starts_open() {
    let mut kept = KeptLock::open();
    let (mut first, _) = taking_over(&mut kept);
    for locked in [true, false] {
        first.tell(locked).expect("the launcher hears it");
    }
    drop(first);

    assert!(!taking_over(&mut kept).1);
}

/// The launcher keeps reading, so a long session never blocks on it.
#[test]
fn a_desk_locks_any_number_of_times() {
    let mut kept = KeptLock::open();
    let (mut first, _) = taking_over(&mut kept);
    for _ in 0..10_000 {
        first.tell(true).expect("the launcher hears it");
        first.tell(false).expect("the launcher hears it");
    }
    first.tell(true).expect("the launcher hears it");
    drop(first);

    assert!(taking_over(&mut kept).1);
}

/// A compositor that died before reading how the desk starts changed nothing.
#[test]
fn a_compositor_that_never_started_leaves_the_desk_as_it_was() {
    let mut kept = KeptLock::open();
    drop(kept.lend().expect("a socket pair"));
    assert!(!kept.locked());

    taking_over(&mut kept)
        .0
        .tell(true)
        .expect("the launcher hears it");
    drop(kept.lend().expect("a socket pair"));
    assert!(kept.locked());
}

/// Something still holds the last compositor's end: how it left the desk is
/// not known, so it is locked.
#[test]
fn a_desk_whose_state_is_not_known_is_locked() {
    let mut kept = KeptLock::open();
    let _still_held = kept.lend().expect("a socket pair");
    assert!(kept.locked());
}

#[test]
fn a_compositor_told_nothing_clear_starts_locked() {
    let (launcher, compositor) = UnixStream::pair().expect("a socket pair");
    drop(launcher);
    assert!(LockKeeper::over(compositor).1.locked(), "told nothing");

    let (mut launcher, compositor) = UnixStream::pair().expect("a socket pair");
    launcher.write_all(b"?").unwrap();
    assert!(LockKeeper::over(compositor).1.locked(), "told nonsense");
}
