//! Frame callbacks held for windows the page does not draw.
//!
//! A window on another workspace or behind a tab has no box in the page, and
//! the page reports it with an empty one (`ChromeMessage::SetAppBounds`). Its
//! client would otherwise draw at full rate for nobody, so its
//! `wl_surface.frame` callbacks wait here until the page shows it again. Its
//! popups' and subsurfaces' callbacks wait under the window's id.
//!
//! Held is not stopped. A client that blocks in `eglSwapBuffers` until its
//! callback arrives reads nothing else meanwhile: not a close, and not its
//! other windows' events. So the compositor sends what is held once every
//! [`TRICKLE`] ([`HeldFrames::trickle`]), and before closing a hidden window
//! ([`HeldFrames::take`]). The trickle runs only while a window is hidden
//! ([`HeldFrames::start_trickling`]), so a desk with none never wakes for it.
//!
//! A hidden window a cast shows ([`HeldFrames::cast`]) is not suspended, and
//! its callbacks go out on a [`BEAT`] ([`HeldFrames::beat`]), so the cast keeps
//! its frame rate. Not as the engine reports its frames: viz takes a frame no
//! display draws at once, so a client paced by that draws as fast as it can,
//! hundreds of frames a second, for a cast that reads at most
//! [`MAX_FRAMERATE`]. That load stalls the engine, the compositor and the cast.
//!
//! While every screen is dark, every window holds its callbacks as a hidden
//! one does ([`HeldFrames::set_dark`]), and the trickle runs. Those a cast
//! shows get theirs on the beat, as hidden ones do.

use std::time::Duration;

use crate::casting::MAX_FRAMERATE;

use std::collections::hash_map::Entry;
use std::collections::{HashMap, HashSet};

/// How often a hidden window's held callbacks are sent anyway.
pub const TRICKLE: Duration = Duration::from_secs(1);

/// The most callbacks held for one window. A client that commits without
/// waiting for its callbacks gets the oldest back at once.
pub const HELD_AT_MOST: usize = 16;

/// How often a window a cast shows gets its callbacks while it is hidden or
/// every screen is dark: as often as the fastest cast reads it.
pub const BEAT: Duration = Duration::from_nanos(1_000_000_000 / MAX_FRAMERATE as u64);

/// What a change in the windows cast does to hidden ones.
#[derive(Debug)]
pub struct Recast<C> {
    /// Hidden windows a cast started showing, with the callbacks they held.
    /// They draw again and are no longer suspended.
    pub released: Vec<(String, Vec<C>)>,
    /// Hidden windows no cast shows any more. They are suspended again.
    pub held: Vec<String>,
    /// What shown windows a cast started showing held through the dark, to
    /// send now.
    pub drawn: Vec<C>,
}

/// The callbacks held for each hidden window, by app id.
#[derive(Debug)]
pub struct HeldFrames<C> {
    hidden: HashMap<String, Vec<C>>,
    /// The windows a cast shows. What they hold goes out on the beat.
    cast: HashSet<String>,
    /// Whether the trickle timer is armed.
    trickling: bool,
    /// Whether the beat timer is armed.
    beating: bool,
    /// While every screen is dark, each window's held callbacks, by app id.
    /// `None` while a screen is lit.
    dark: Option<HashMap<String, Vec<C>>>,
}

impl<C> HeldFrames<C> {
    pub fn new() -> Self {
        Self {
            hidden: HashMap::new(),
            cast: HashSet::new(),
            trickling: false,
            beating: false,
            dark: None,
        }
    }

    /// The page stopped drawing `window`. True when it starts holding its
    /// callbacks: it was shown, and no cast shows it.
    pub fn hide(&mut self, window: &str) -> bool {
        match self.hidden.entry(window.to_string()) {
            Entry::Occupied(_) => false,
            Entry::Vacant(vacant) => {
                // What it held through the dark now waits for it to be shown.
                let held = self
                    .dark
                    .as_mut()
                    .and_then(|dark| dark.remove(window))
                    .unwrap_or_default();
                vacant.insert(held);
                !self.cast.contains(window)
            }
        }
    }

    /// The page draws `window` again: the callbacks held for it, or `None`
    /// when it was not hidden. While every screen is dark they keep waiting,
    /// for a screen to light, unless a cast shows it.
    pub fn show(&mut self, window: &str) -> Option<Vec<C>> {
        let held = self.hidden.remove(window)?;
        Some(self.keep_in_the_dark(window, held))
    }

    /// `held`, for `window`, to send now; while every screen is dark and no
    /// cast shows it, nothing: they wait with its other callbacks for a screen
    /// to light.
    fn keep_in_the_dark(&mut self, window: &str, held: Vec<C>) -> Vec<C> {
        match self.dark.as_mut() {
            Some(dark) if !self.cast.contains(window) => {
                dark.entry(window.to_string()).or_default().extend(held);
                Vec::new()
            }
            _ => held,
        }
    }

    pub fn is_hidden(&self, window: &str) -> bool {
        self.hidden.contains_key(window)
    }

    /// The windows in `boxes` the page draws, with their boxes.
    ///
    /// A hidden window keeps its last box, for its displays and scale, but is
    /// not there: a hidden tab's box is the shown tab's. Input and casts look
    /// here.
    pub fn shown<'a, B>(
        &'a self,
        boxes: &'a HashMap<String, B>,
    ) -> impl Iterator<Item = (&'a String, &'a B)> {
        boxes.iter().filter(|(window, _)| !self.is_hidden(window))
    }

    /// `window`'s box in `boxes`, unless the page hides it. See
    /// [`shown`](Self::shown).
    pub fn shown_box<'a, B>(&self, boxes: &'a HashMap<String, B>, window: &str) -> Option<&'a B> {
        if self.is_hidden(window) {
            None
        } else {
            boxes.get(window)
        }
    }

    /// The page draws every window again, as after a new page's hello: each
    /// hidden window and its held callbacks, which keep waiting while every
    /// screen is dark.
    pub fn show_all(&mut self) -> Vec<(String, Vec<C>)> {
        let hidden: Vec<_> = self.hidden.drain().collect();
        hidden
            .into_iter()
            .map(|(window, held)| {
                let held = self.keep_in_the_dark(&window, held);
                (window, held)
            })
            .collect()
    }

    /// The callbacks a commit by `window`, or by a popup or subsurface of it, may
    /// send now. While it is hidden only those over [`HELD_AT_MOST`], oldest
    /// first: the rest wait for [`show`](Self::show), the
    /// [`trickle`](Self::trickle), or the [`beat`](Self::beat) while a cast
    /// shows it.
    ///
    /// While every screen is dark, a shown window holds them too.
    pub fn pass(&mut self, window: &str, callbacks: Vec<C>) -> Vec<C> {
        let held = match (self.hidden.get_mut(window), self.dark.as_mut()) {
            (Some(held), _) => held,
            (None, Some(dark)) => dark.entry(window.to_string()).or_default(),
            _ => return callbacks,
        };
        held.extend(callbacks);
        let over = held.len().saturating_sub(HELD_AT_MOST);
        held.drain(..over).collect()
    }

    /// Whether every screen is dark. While it is, every window's callbacks
    /// wait as a hidden window's do: nobody sees them draw. Returns the
    /// callbacks held through the dark, to send now, when a screen lights.
    pub fn set_dark(&mut self, dark: bool) -> Vec<C> {
        match (dark, self.dark.is_some()) {
            (true, false) => {
                self.dark = Some(HashMap::new());
                Vec::new()
            }
            (false, true) => self
                .dark
                .take()
                .into_iter()
                .flat_map(HashMap::into_values)
                .flatten()
                .collect(),
            _ => Vec::new(),
        }
    }

    /// Whether to arm the trickle timer: a window is hidden or every screen is
    /// dark, and none is armed.
    pub fn start_trickling(&mut self) -> bool {
        let start = !self.trickling && (!self.hidden.is_empty() || self.dark.is_some());
        self.trickling |= start;
        start
    }

    /// Every callback held, to send now. The windows stay hidden. `None` once
    /// no window is hidden and a screen is lit: the timer stops, until
    /// [`start_trickling`](Self::start_trickling) arms it again.
    pub fn trickle(&mut self) -> Option<Vec<C>> {
        self.trickling = !self.hidden.is_empty() || self.dark.is_some();
        self.trickling.then(|| {
            self.hidden
                .values_mut()
                .chain(self.dark.iter_mut().flat_map(HashMap::values_mut))
                .flat_map(std::mem::take)
                .collect()
        })
    }

    /// Whether to arm the beat timer: a cast shows a window that holds its
    /// callbacks and none is armed.
    pub fn start_beating(&mut self) -> bool {
        let start = !self.beating && self.any_cast_held();
        self.beating |= start;
        start
    }

    /// The callbacks held by windows a cast shows, to send now. `None` once no
    /// cast shows one that holds them: the timer stops, until
    /// [`start_beating`](Self::start_beating) arms it again.
    pub fn beat(&mut self) -> Option<Vec<C>> {
        self.beating = self.any_cast_held();
        let cast = &self.cast;
        self.beating.then(|| {
            self.hidden
                .iter_mut()
                .chain(self.dark.iter_mut().flatten())
                .filter(|(window, _)| cast.contains(*window))
                .flat_map(|(_, held)| std::mem::take(held))
                .collect()
        })
    }

    /// Whether a cast shows a window that is hidden, or any in the dark.
    fn any_cast_held(&self) -> bool {
        (self.dark.is_some() && !self.cast.is_empty())
            || self.hidden.keys().any(|window| self.cast.contains(window))
    }

    /// The callbacks held for `window`, to send before it is closed. It stays
    /// hidden.
    pub fn take(&mut self, window: &str) -> Vec<C> {
        let mut taken = self
            .hidden
            .get_mut(window)
            .map(std::mem::take)
            .unwrap_or_default();
        if let Some(held) = self.dark.as_mut().and_then(|dark| dark.get_mut(window)) {
            taken.append(held);
        }
        taken
    }

    /// The windows a cast shows: hidden, they draw on. What changes for the
    /// hidden ones among them, and those no cast shows any more.
    pub fn cast(&mut self, windows: HashSet<String>) -> Recast<C> {
        let drawn = windows
            .difference(&self.cast)
            .filter_map(|window| self.dark.as_mut()?.remove(window))
            .flatten()
            .collect();
        let released = windows
            .difference(&self.cast)
            .filter_map(|window| {
                let held = self.hidden.get_mut(window)?;
                Some((window.clone(), std::mem::take(held)))
            })
            .collect();
        let held = self
            .cast
            .difference(&windows)
            .filter(|window| self.hidden.contains_key(*window))
            .cloned()
            .collect();
        self.cast = windows;
        Recast {
            released,
            held,
            drawn,
        }
    }

    /// `window` closed. Its held callbacks go with its client's surface.
    pub fn forget(&mut self, window: &str) {
        self.hidden.remove(window);
        if let Some(dark) = self.dark.as_mut() {
            dark.remove(window);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_dark_desk_holds_every_windows_callbacks() {
        let mut held = HeldFrames::new();
        assert!(held.set_dark(true).is_empty());
        assert!(held.pass("term", vec![1, 2]).is_empty());
        let mut released = held.set_dark(false);
        released.sort_unstable();
        assert_eq!(released, vec![1, 2]);
        assert_eq!(held.pass("term", vec![3]), vec![3], "lit again, it draws");
    }

    #[test]
    fn a_dark_desk_trickles_and_keeps_trickling() {
        let mut held = HeldFrames::new();
        held.set_dark(true);
        assert!(
            held.start_trickling(),
            "nothing is hidden, but the desk is dark"
        );
        held.pass("term", vec![1]);
        assert_eq!(held.trickle(), Some(vec![1]));
        assert_eq!(held.trickle(), Some(vec![]), "still dark, still armed");
        held.set_dark(false);
        assert_eq!(held.trickle(), None, "lit, the timer stops");
    }

    #[test]
    fn a_cast_window_draws_on_the_beat_through_the_dark() {
        let mut held = HeldFrames::new();
        held.cast(HashSet::from(["term".to_string()]));
        held.set_dark(true);
        assert!(held.start_beating());
        assert!(held.pass("term", vec![1]).is_empty());
        assert_eq!(held.beat(), Some(vec![1]));
        held.set_dark(false);
        assert_eq!(held.beat(), None);
        assert_eq!(held.pass("term", vec![2]), vec![2]);
    }

    #[test]
    fn a_cast_started_and_ended_in_the_dark_starts_and_ends_the_beat() {
        let mut held = HeldFrames::new();
        held.set_dark(true);
        assert!(!held.start_beating(), "no cast shows a window");
        held.cast(HashSet::from(["term".to_string()]));
        assert!(held.start_beating());
        assert!(held.pass("term", vec![1]).is_empty());
        held.cast(HashSet::new());
        assert_eq!(held.beat(), None);
        assert_eq!(held.trickle(), Some(vec![1]), "it waits as the others do");
    }

    #[test]
    fn a_window_hidden_before_the_dark_stays_hidden_after_it() {
        let mut held = HeldFrames::new();
        held.hide("term");
        held.set_dark(true);
        held.pass("term", vec![1]);
        assert!(
            held.set_dark(false).is_empty(),
            "its callbacks wait for show"
        );
        assert_eq!(held.show("term"), Some(vec![1]));
    }

    #[test]
    fn a_cast_started_in_the_dark_sends_what_a_shown_window_held() {
        let mut held = HeldFrames::new();
        held.set_dark(true);
        held.pass("term", vec![1]);
        let recast = held.cast(HashSet::from(["term".to_string()]));
        assert_eq!(recast.drawn, vec![1]);
        assert!(held.set_dark(false).is_empty(), "nothing is left to send");
    }

    #[test]
    fn a_window_hidden_in_the_dark_keeps_what_it_held_until_shown() {
        let mut held = HeldFrames::new();
        held.set_dark(true);
        held.pass("term", vec![1]);
        held.hide("term");
        held.pass("term", vec![2]);
        assert!(held.set_dark(false).is_empty(), "still hidden when lit");
        assert_eq!(held.show("term"), Some(vec![1, 2]));
    }

    #[test]
    fn a_window_shown_in_the_dark_waits_for_a_screen_to_light() {
        let mut held = HeldFrames::new();
        held.hide("term");
        held.hide("web");
        held.pass("term", vec![1]);
        held.pass("web", vec![2]);
        held.set_dark(true);
        assert_eq!(held.show("term"), Some(vec![]));
        assert_eq!(held.show_all(), vec![("web".to_string(), vec![])]);
        let mut released = held.set_dark(false);
        released.sort_unstable();
        assert_eq!(released, vec![1, 2]);
    }

    #[test]
    fn a_window_closed_in_the_dark_hands_back_what_it_held() {
        let mut held = HeldFrames::new();
        held.set_dark(true);
        held.pass("term", vec![1]);
        assert_eq!(held.take("term"), vec![1]);
    }

    #[test]
    fn a_hidden_window_a_cast_shows_keeps_the_beat_in_the_dark() {
        let mut held = HeldFrames::new();
        held.cast(HashSet::from(["term".to_string()]));
        held.hide("term");
        held.set_dark(true);
        held.pass("term", vec![1]);
        assert_eq!(held.beat(), Some(vec![1]));
        held.pass("term", vec![2]);
        assert_eq!(held.show("term"), Some(vec![2]), "cast, it draws on");
    }

    #[test]
    fn a_window_shown_all_along_sends_its_callbacks_at_once() {
        let mut held = HeldFrames::new();
        assert_eq!(held.pass("term", vec![1, 2]), vec![1, 2]);
    }

    #[test]
    fn a_hidden_window_holds_its_callbacks_until_it_is_shown() {
        let mut held = HeldFrames::new();
        assert!(held.hide("term"));
        assert_eq!(held.pass("term", vec![1]), Vec::<u32>::new());
        assert_eq!(held.pass("term", vec![2]), Vec::<u32>::new());
        // Other windows still draw.
        assert_eq!(held.pass("editor", vec![3]), vec![3]);
        assert_eq!(held.show("term"), Some(vec![1, 2]));
        assert_eq!(held.pass("term", vec![4]), vec![4]);
    }

    #[test]
    fn showing_a_window_that_was_not_hidden_releases_nothing() {
        let mut held = HeldFrames::<u32>::new();
        assert_eq!(held.show("term"), None);
    }

    #[test]
    fn hiding_a_hidden_window_again_keeps_what_it_held() {
        let mut held = HeldFrames::new();
        assert!(held.hide("term"));
        held.pass("term", vec![1]);
        assert!(!held.hide("term"));
        assert_eq!(held.show("term"), Some(vec![1]));
    }

    #[test]
    fn a_hidden_window_keeps_only_the_newest_callbacks() {
        let mut held = HeldFrames::new();
        held.hide("term");
        let flood: Vec<u32> = (0..HELD_AT_MOST as u32 + 3).collect();
        // A client that commits without waiting gets the oldest back now.
        assert_eq!(held.pass("term", flood), vec![0, 1, 2]);
        assert_eq!(
            held.show("term"),
            Some((3..HELD_AT_MOST as u32 + 3).collect())
        );
    }

    #[test]
    fn a_trickle_sends_what_hidden_windows_hold_and_keeps_them_hidden() {
        let mut held = HeldFrames::new();
        held.hide("term");
        held.hide("editor");
        held.pass("term", vec![1]);
        held.pass("editor", vec![2]);
        let mut trickled = held.trickle().expect("windows are hidden");
        trickled.sort();
        assert_eq!(trickled, vec![1, 2]);
        assert!(held.is_hidden("term"));
        assert_eq!(held.pass("term", vec![3]), Vec::<u32>::new());
    }

    #[test]
    fn the_trickle_starts_when_a_window_is_first_hidden() {
        let mut held = HeldFrames::<u32>::new();
        assert!(!held.start_trickling());
        held.hide("term");
        assert!(held.start_trickling());
        // One timer, however many windows hide.
        held.hide("editor");
        assert!(!held.start_trickling());
    }

    #[test]
    fn the_trickle_stops_once_no_window_is_hidden_and_starts_again() {
        let mut held = HeldFrames::<u32>::new();
        held.hide("term");
        held.start_trickling();
        held.show("term");
        assert_eq!(held.trickle(), None);
        assert!(!held.start_trickling());
        held.hide("term");
        assert!(held.start_trickling());
        assert_eq!(held.trickle(), Some(vec![]));
    }

    #[test]
    fn a_window_about_to_close_gets_its_callbacks_and_stays_hidden() {
        let mut held = HeldFrames::new();
        held.hide("term");
        held.pass("term", vec![1]);
        assert_eq!(held.take("term"), vec![1]);
        assert!(held.is_hidden("term"));
        assert_eq!(held.take("editor"), Vec::<u32>::new());
    }

    #[test]
    fn showing_everything_names_each_hidden_window_once() {
        let mut held = HeldFrames::new();
        held.hide("term");
        held.pass("term", vec![1]);
        held.hide("editor");
        let mut shown = held.show_all();
        shown.sort();
        assert_eq!(
            shown,
            vec![
                ("editor".to_string(), vec![]),
                ("term".to_string(), vec![1])
            ]
        );
        assert!(!held.is_hidden("term"));
        assert!(held.show_all().is_empty());
    }

    /// A hidden tab keeps the box of the tab over it, so input and casts must
    /// not find it there.
    #[test]
    fn a_hidden_window_has_no_box_on_screen() {
        let mut held = HeldFrames::<u32>::new();
        let boxes = HashMap::from([("term".to_string(), 1), ("editor".to_string(), 1)]);
        held.hide("editor");
        assert_eq!(
            held.shown(&boxes).collect::<Vec<_>>(),
            vec![(&"term".to_string(), &1)]
        );
        assert_eq!(held.shown_box(&boxes, "editor"), None);
        assert_eq!(held.shown_box(&boxes, "term"), Some(&1));
        held.show("editor");
        assert_eq!(held.shown_box(&boxes, "editor"), Some(&1));
    }

    #[test]
    fn a_closed_window_is_no_longer_hidden() {
        let mut held = HeldFrames::new();
        held.hide("term");
        held.pass("term", vec![1]);
        held.forget("term");
        assert!(!held.is_hidden("term"));
        assert_eq!(held.show("term"), None);
    }

    #[test]
    fn a_hidden_window_draws_on_the_beat_while_a_cast_shows_it() {
        let mut held = HeldFrames::new();
        held.hide("term");
        held.pass("term", vec![1]);

        let recast = held.cast(HashSet::from(["term".to_string()]));
        assert_eq!(recast.released, vec![("term".to_string(), vec![1])]);
        assert!(recast.held.is_empty());
        // Not as the engine takes its frames, which is at once: on the beat.
        assert_eq!(held.pass("term", vec![2]), Vec::<u32>::new());
        assert_eq!(held.beat(), Some(vec![2]));
        assert_eq!(held.beat(), Some(vec![]));
        // Input still finds no box for it.
        assert!(held.is_hidden("term"));

        let recast = held.cast(HashSet::new());
        assert!(recast.released.is_empty());
        assert_eq!(recast.held, vec!["term".to_string()]);
        assert_eq!(held.pass("term", vec![3]), Vec::<u32>::new());
        assert_eq!(held.beat(), None, "no cast shows a hidden window");
    }

    #[test]
    fn the_beat_sends_only_what_cast_windows_hold() {
        let mut held = HeldFrames::new();
        held.hide("term");
        held.hide("editor");
        held.cast(HashSet::from(["term".to_string()]));
        held.pass("term", vec![1]);
        held.pass("editor", vec![2]);
        assert_eq!(held.beat(), Some(vec![1]));
        assert_eq!(held.show("editor"), Some(vec![2]));
    }

    #[test]
    fn the_beat_starts_once_a_cast_shows_a_hidden_window_and_stops_after() {
        let mut held = HeldFrames::<u32>::new();
        held.cast(HashSet::from(["term".to_string()]));
        assert!(!held.start_beating(), "the cast window is shown");
        held.hide("term");
        assert!(held.start_beating());
        // One timer, however many windows.
        held.hide("editor");
        held.cast(HashSet::from(["term".to_string(), "editor".to_string()]));
        assert!(!held.start_beating());

        held.show("term");
        held.show("editor");
        assert_eq!(held.beat(), None);
        held.hide("term");
        assert!(held.start_beating());
    }

    #[test]
    fn a_cast_window_hidden_and_shown_is_never_suspended() {
        let mut held = HeldFrames::new();
        held.cast(HashSet::from(["term".to_string()]));

        assert!(!held.hide("term"), "a cast window is not suspended");
        assert!(held.is_hidden("term"));
        assert_eq!(held.pass("term", vec![1]), Vec::<u32>::new());
        assert_eq!(held.show("term"), Some(vec![1]));
        assert!(!held.is_hidden("term"));
        assert_eq!(held.pass("term", vec![2]), vec![2]);
        // A cast that ends on a shown window holds nothing.
        assert!(held.cast(HashSet::new()).held.is_empty());
    }

    #[test]
    fn the_beat_is_as_fast_as_the_fastest_cast() {
        assert_eq!(BEAT, Duration::from_secs(1) / MAX_FRAMERATE);
    }
}
