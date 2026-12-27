//! Whether every monitor sleeps on demand, and the pages listening for it
//! across every chrome connection. The compositor says; a page listens with
//! `SystemRequest::DisplaysAsleep`. See `docs/IDLE.md#sleeping-on-demand`.

use std::sync::{Arc, Mutex};

use domicile_protocol::SystemEvent;

use crate::fanout::{Fanout, Hear, Listener, Telling};

/// Whether the monitors sleep, and every page listening. Clones share both,
/// so every connection's [`crate::system::System`] holds a clone of one.
#[derive(Clone, Default)]
pub struct DisplaysAsleep {
    asleep: Arc<Mutex<bool>>,
    hearing: Fanout<bool>,
}

impl DisplaysAsleep {
    /// Sets whether every monitor sleeps. Returns what tells every listener,
    /// if it changed.
    #[must_use = "the pages hear nothing until it runs"]
    pub fn set(&self, asleep: bool) -> Option<Telling> {
        {
            let mut current = self.asleep.lock().unwrap();
            if *current == asleep {
                return None;
            }
            *current = asleep;
        }
        Some(self.hearing.telling(asleep))
    }

    /// Whether every monitor sleeps.
    pub fn asleep(&self) -> bool {
        *self.asleep.lock().unwrap()
    }

    /// Calls `hear` with every change until the [`Listener`] drops.
    pub(crate) fn listen(&self, hear: Hear<bool>) -> Listener {
        self.hearing.listen(hear)
    }
}

/// The event a listening page is told.
pub(crate) fn event(asleep: bool) -> SystemEvent {
    SystemEvent::DisplaysAsleep { asleep }
}
