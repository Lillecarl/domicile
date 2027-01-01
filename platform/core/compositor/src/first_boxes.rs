//! When a new window hears its first `<app>` box.
//!
//! The box and the states the shell sets come on two sockets, in either order,
//! and a client hears them in one configure. A client such as mpv that hears
//! the size alone picks a size of its own inside it, and keeps it when it is
//! then told it is tiled at the same size.
//!
//! So the first box waits for the shell's states, for [`STATES_GRACE`]. A
//! shell that sets none has its windows tiled: they then take the box's size
//! rather than keep their own shape, stretched over it. Until a shell sets a
//! window's states, its windows are taken to be such, and nothing waits.

use std::collections::HashMap;
use std::time::Duration;

/// How long after a window's first `<app>` box its shell may still set its
/// states. Its first states come within a frame or two of the box.
pub const STATES_GRACE: Duration = Duration::from_millis(250);

/// What to do with a window's box. See [`FirstBoxes::laid_out`].
#[derive(Debug, PartialEq, Eq)]
pub enum Laid {
    /// Tell the client now.
    Tell,
    /// Tell the client now, tiled.
    TellTiled,
    /// The shell's states may still come. Call [`FirstBoxes::grace_over`]
    /// after [`STATES_GRACE`].
    AwaitStates,
    /// A box came while the first waited, and waits in its place.
    Replaced,
}

/// The windows with a box, and the first boxes, each a `T`, that wait for the
/// shell's states.
#[derive(Debug)]
pub struct FirstBoxes<T> {
    shell_sets_states: bool,
    /// Each window's waiting box. `None` once its states are known.
    windows: HashMap<String, Option<T>>,
}

impl<T> FirstBoxes<T> {
    pub fn new() -> Self {
        Self {
            shell_sets_states: false,
            windows: HashMap::new(),
        }
    }

    /// The page laid window `app_id` out at `at`.
    pub fn laid_out(&mut self, app_id: &str, at: T) -> Laid {
        match self.windows.get_mut(app_id) {
            Some(None) => Laid::Tell,
            Some(waiting) => {
                *waiting = Some(at);
                Laid::Replaced
            }
            None if self.shell_sets_states => {
                self.windows.insert(app_id.to_owned(), Some(at));
                Laid::AwaitStates
            }
            None => {
                self.windows.insert(app_id.to_owned(), None);
                Laid::TellTiled
            }
        }
    }

    /// The shell set `app_id`'s states. The box that waited for them, to tell
    /// the client with them.
    pub fn states_set(&mut self, app_id: &str) -> Option<T> {
        self.shell_sets_states = true;
        match self.windows.get_mut(app_id) {
            Some(waiting) => waiting.take(),
            None => {
                self.windows.insert(app_id.to_owned(), None);
                None
            }
        }
    }

    /// [`STATES_GRACE`] is over for `app_id`. The box that still waits, to
    /// tell the client as tiled.
    pub fn grace_over(&mut self, app_id: &str) -> Option<T> {
        self.windows.get_mut(app_id).and_then(Option::take)
    }

    /// Window `app_id` closed.
    pub fn forget(&mut self, app_id: &str) {
        self.windows.remove(app_id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// [`FirstBoxes`] of a shell that sets its windows' states.
    fn stated() -> FirstBoxes<u32> {
        let mut boxes = FirstBoxes::new();
        boxes.states_set("another");
        boxes
    }

    #[test]
    fn a_shell_that_sets_no_states_has_its_windows_tiled_at_their_first_box() {
        let mut boxes = FirstBoxes::new();
        assert_eq!(boxes.laid_out("mpv", 1), Laid::TellTiled);
        assert_eq!(boxes.laid_out("mpv", 2), Laid::Tell);
        assert_eq!(boxes.laid_out("second", 3), Laid::TellTiled);
    }

    #[test]
    fn a_first_box_goes_with_the_states_the_shell_sets_after_it() {
        let mut boxes = stated();
        assert_eq!(boxes.laid_out("dialog", 1), Laid::AwaitStates);
        assert_eq!(boxes.states_set("dialog"), Some(1));
        assert_eq!(boxes.grace_over("dialog"), None, "it was tiled after all");
        assert_eq!(boxes.laid_out("dialog", 2), Laid::Tell);
    }

    #[test]
    fn a_first_box_after_the_states_waits_for_nothing() {
        let mut boxes = stated();
        assert_eq!(boxes.states_set("dialog"), None);
        assert_eq!(boxes.laid_out("dialog", 1), Laid::Tell);
    }

    #[test]
    fn a_first_box_whose_states_never_come_is_told_once_the_grace_is_over() {
        let mut boxes = stated();
        assert_eq!(boxes.laid_out("mpv", 1), Laid::AwaitStates);
        assert_eq!(boxes.grace_over("mpv"), Some(1));
        assert_eq!(boxes.states_set("mpv"), None, "it was told twice");
        assert_eq!(boxes.laid_out("mpv", 2), Laid::Tell);
    }

    #[test]
    fn only_the_newest_box_waits() {
        let mut boxes = stated();
        assert_eq!(boxes.laid_out("mpv", 1), Laid::AwaitStates);
        assert_eq!(boxes.laid_out("mpv", 2), Laid::Replaced);
        assert_eq!(boxes.states_set("mpv"), Some(2));
    }

    #[test]
    fn a_closed_window_is_told_nothing() {
        let mut boxes = stated();
        assert_eq!(boxes.laid_out("mpv", 1), Laid::AwaitStates);
        boxes.forget("mpv");
        assert_eq!(boxes.grace_over("mpv"), None);
        assert_eq!(boxes.laid_out("mpv", 2), Laid::AwaitStates);
    }
}
