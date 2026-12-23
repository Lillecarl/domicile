//! Whether the screens are asleep because somebody asked, as
//! `domicile sleep-displays` does. See `docs/IDLE.md#sleeping-on-demand`.

use std::time::{Duration, Instant};

use domicile_config::Desk;
use domicile_protocol::DisplayTransform;

use crate::engine::{Connector, Display};
use crate::screens::name_of;

/// How long input after sleeping is ignored.
///
/// Whoever asked is still letting go: of the chord a keybinding ran it from,
/// or of a terminal's Enter. That release must not light the screens again.
pub const GRACE: Duration = Duration::from_secs(1);

/// Whether the screens sleep, and since when, and which monitors sleep by
/// name.
#[derive(Debug, Default)]
pub struct DisplaySleep {
    since: Option<Instant>,
    /// `wl_output` names. These sleep through input while another monitor is
    /// lit, so one can stay off while the others are in use.
    named: Vec<String>,
    /// When a monitor was last put to sleep by name.
    named_at: Option<Instant>,
}

impl DisplaySleep {
    /// Whether the screens are asleep.
    pub fn asleep(&self) -> bool {
        self.since.is_some()
    }

    /// Put the screens to sleep at `now`. Returns whether they were awake.
    /// Asking again restarts the [`GRACE`].
    pub fn sleep(&mut self, now: Instant) -> bool {
        self.since.replace(now).is_none()
    }

    /// Wake every screen, those slept by name too. Returns whether any slept.
    pub fn wake(&mut self) -> bool {
        let named = !self.named.is_empty();
        self.named.clear();
        self.since.take().is_some() || named
    }

    /// The monitors slept by name.
    pub fn sleeping(&self) -> &[String] {
        &self.named
    }

    /// Whether every one of the monitors `named` sleeps: all at once, or
    /// each by name. No monitor is not every one asleep.
    pub fn sleeps_every(&self, named: impl Iterator<Item = String>) -> bool {
        self.asleep() || self.names_every(named)
    }

    /// Whether every one of the monitors `named` sleeps by name.
    fn names_every(&self, mut named: impl Iterator<Item = String>) -> bool {
        let mut any = false;
        named.all(|name| {
            any = true;
            self.named.contains(&name)
        }) && any
    }

    /// Put the monitor named `name` to sleep at `now` until it is woken by
    /// name or with every other. Returns whether it was awake. Asking again
    /// restarts the [`GRACE`].
    pub fn sleep_one(&mut self, name: &str, now: Instant) -> bool {
        self.named_at = Some(now);
        let awake = !self.named.iter().any(|named| named == name);
        if awake {
            self.named.push(name.to_owned());
        }
        awake
    }

    /// Wake the monitor named `name`. Returns whether it slept by name.
    pub fn wake_one(&mut self, name: &str) -> bool {
        let before = self.named.len();
        self.named.retain(|named| named != name);
        self.named.len() != before
    }

    /// Input arrived at `now`, with the monitors `displays` in use.
    /// Returns whether it woke the screens: it does once the [`GRACE`] is over.
    /// Monitors slept by name stay asleep, unless that leaves none lit: then
    /// nothing on screen shows how to wake one.
    pub fn stirred(&mut self, now: Instant, displays: impl Iterator<Item = String>) -> bool {
        let every_by_name = self.names_every(displays);
        let asked = if every_by_name {
            self.since.max(self.named_at)
        } else {
            self.since
        };
        let woken = asked.is_some_and(|asked| now.duration_since(asked) >= GRACE);
        if woken {
            self.since = None;
            if every_by_name {
                self.named.clear();
            }
        }
        woken
    }
}

/// The names of the `displays` that `scanout` does not turn off, as a profile
/// or `domicile configure-display` does.
pub fn in_use<'a>(
    displays: &'a [Display],
    scanout: &'a [Connector],
) -> impl Iterator<Item = String> + 'a {
    displays
        .iter()
        .filter(|display| {
            !scanout
                .iter()
                .any(|connector| connector.id == display.id && !connector.enabled)
        })
        .map(name_of)
}

/// The connector list that turns the displays `asleep` off and keeps the
/// rest as they are.
///
/// - Each sleeping display keeps its `desk`, so the engine keeps its place on
///   the desk page and its windows stay where they were.
/// - With a profile, that is `scanout` with those connectors dark.
/// - With none (`scanout` empty), it is the engine's own row, unscaled, as
///   the empty list would light it. The list names every display, since the
///   engine turns off any connector a non-empty list leaves out.
pub fn asleep_in(displays: &[Display], scanout: &[Connector], asleep: &[i64]) -> Vec<Connector> {
    let laid_out: Vec<Connector> = if scanout.is_empty() {
        displays
            .iter()
            .map(|display| Connector {
                id: display.id,
                enabled: true,
                origin: display.position,
                transform: DisplayTransform::Normal,
                scale: 1.0,
                desk: Some(Desk {
                    position: display.position,
                    size: display.size,
                }),
                mode: None,
                refresh_mhz: None,
                adaptive_sync: false,
                hdr: false,
                sdr_white: domicile_config::DEFAULT_SDR_WHITE,
            })
            .collect()
    } else {
        scanout.to_vec()
    };
    laid_out
        .into_iter()
        .map(|connector| Connector {
            enabled: connector.enabled && !asleep.contains(&connector.id),
            ..connector
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, Instant};

    use domicile_config::Desk;
    use domicile_protocol::DisplayTransform;

    use super::{asleep_in, in_use, DisplaySleep, GRACE};
    use crate::engine::{AdaptiveSync, Connector, Display};

    /// A laptop's panel and an external monitor.
    fn both() -> impl Iterator<Item = String> {
        ["DP-1", "eDP-1"].map(String::from).into_iter()
    }

    #[test]
    fn a_desktop_starts_awake() {
        assert!(!DisplaySleep::default().asleep());
    }

    #[test]
    fn sleeping_turns_the_screens_off_once() {
        let mut sleep = DisplaySleep::default();
        let now = Instant::now();
        assert!(sleep.sleep(now));
        assert!(sleep.asleep());
        assert!(!sleep.sleep(now + GRACE * 2));
    }

    #[test]
    fn input_wakes_the_screens() {
        let mut sleep = DisplaySleep::default();
        let now = Instant::now();
        sleep.sleep(now);
        assert!(sleep.stirred(now + GRACE, both()));
        assert!(!sleep.asleep());
    }

    #[test]
    fn input_right_after_sleeping_does_not_wake_the_screens() {
        // Letting go of the key that asked, or of a terminal's Enter.
        let mut sleep = DisplaySleep::default();
        let now = Instant::now();
        sleep.sleep(now);
        assert!(!sleep.stirred(now + GRACE - Duration::from_millis(1), both()));
        assert!(sleep.asleep());
    }

    #[test]
    fn asking_again_restarts_the_grace() {
        let mut sleep = DisplaySleep::default();
        let now = Instant::now();
        sleep.sleep(now);
        sleep.sleep(now + GRACE);
        assert!(!sleep.stirred(now + GRACE * 3 / 2, both()));
    }

    #[test]
    fn input_while_awake_changes_nothing() {
        assert!(!DisplaySleep::default().stirred(Instant::now(), both()));
    }

    #[test]
    fn a_display_slept_by_name_sleeps_through_input() {
        // An external monitor left off while the laptop is in use.
        let mut sleep = DisplaySleep::default();
        let now = Instant::now();
        assert!(sleep.sleep_one("DP-1", now));
        assert!(!sleep.sleep_one("DP-1", now));
        assert!(!sleep.stirred(now + GRACE, both()));
        assert!(!sleep.asleep());
        assert_eq!(sleep.sleeping(), ["DP-1"]);
    }

    #[test]
    fn input_wakes_a_display_slept_by_name_when_no_other_is_lit() {
        // A laptop's panel left off beside an external monitor, which is then
        // unplugged.
        let mut sleep = DisplaySleep::default();
        let now = Instant::now();
        let laptop = || std::iter::once("eDP-1".to_string());
        sleep.sleep_one("eDP-1", now);
        assert!(!sleep.stirred(now + GRACE, both()), "DP-1 is lit");
        assert!(!sleep.stirred(now + GRACE / 2, laptop()), "in the grace");
        assert!(sleep.stirred(now + GRACE, laptop()));
        assert!(sleep.sleeping().is_empty());
    }

    #[test]
    fn sleeping_the_last_lit_display_by_name_starts_the_grace() {
        let mut sleep = DisplaySleep::default();
        let now = Instant::now();
        sleep.sleep_one("DP-1", now);
        sleep.sleep_one("eDP-1", now + GRACE);
        assert!(!sleep.stirred(now + GRACE, both()));
        assert!(sleep.stirred(now + GRACE * 2, both()));
    }

    #[test]
    fn every_display_slept_by_name_is_every_display_asleep() {
        let mut sleep = DisplaySleep::default();
        let now = Instant::now();
        sleep.sleep_one("DP-1", now);
        assert!(!sleep.sleeps_every(both()), "eDP-1 is lit");
        sleep.sleep_one("eDP-1", now);
        assert!(sleep.sleeps_every(both()));
        assert!(!sleep.sleeps_every(std::iter::empty()), "no display");
        sleep.wake();
        sleep.sleep(now);
        assert!(sleep.sleeps_every(both()), "all at once");
    }

    #[test]
    fn waking_a_display_by_name_wakes_only_it() {
        let mut sleep = DisplaySleep::default();
        let now = Instant::now();
        sleep.sleep_one("DP-1", now);
        sleep.sleep_one("eDP-1", now);
        assert!(sleep.wake_one("DP-1"));
        assert!(!sleep.wake_one("DP-1"));
        assert_eq!(sleep.sleeping(), ["eDP-1"]);
    }

    #[test]
    fn waking_every_display_wakes_those_slept_by_name() {
        let mut sleep = DisplaySleep::default();
        let now = Instant::now();
        sleep.sleep_one("DP-1", now);
        assert!(sleep.wake());
        assert!(sleep.sleeping().is_empty());
    }

    #[test]
    fn a_display_the_layout_turns_off_is_not_in_use() {
        // Or a laptop's panel slept beside it would never wake on input.
        let displays = [monitor(1, (0, 0)), monitor(2, (1920, 0))];
        let external_off = Connector {
            enabled: false,
            ..lit(2, (1920, 0))
        };
        let names = |scanout: &[Connector]| in_use(&displays, scanout).collect::<Vec<_>>();
        assert_eq!(names(&[lit(1, (0, 0)), external_off]), ["drm-1"]);
        assert_eq!(names(&[]), ["drm-1", "drm-2"], "the engine's own row");
    }

    #[test]
    fn a_sleeping_display_keeps_its_place_in_a_profile() {
        let laptop = lit(1, (0, 0));
        let external = lit(2, (1920, 0));
        assert_eq!(
            asleep_in(&[], &[laptop, external], &[2]),
            vec![
                laptop,
                Connector {
                    enabled: false,
                    ..external
                }
            ]
        );
    }

    #[test]
    fn a_sleeping_display_keeps_the_place_the_hardware_gave_it() {
        // With no profile the engine lays the monitors out in a row, unscaled.
        // Naming one means naming all of them, or the rest go dark.
        assert_eq!(
            asleep_in(&[monitor(1, (0, 0)), monitor(2, (1920, 0))], &[], &[2]),
            vec![
                lit(1, (0, 0)),
                Connector {
                    enabled: false,
                    ..lit(2, (1920, 0))
                }
            ]
        );
    }

    fn lit(id: i64, position: (i32, i32)) -> Connector {
        Connector {
            id,
            enabled: true,
            origin: position,
            transform: DisplayTransform::Normal,
            scale: 1.0,
            desk: Some(Desk {
                position,
                size: (1920, 1080),
            }),
            mode: None,
            refresh_mhz: None,
            adaptive_sync: false,
            hdr: false,
            sdr_white: domicile_config::DEFAULT_SDR_WHITE,
        }
    }

    fn monitor(id: i64, position: (i32, i32)) -> Display {
        Display {
            id,
            description: String::new(),
            connector: String::new(),
            position,
            size: (1920, 1080),
            physical_mm: (600, 340),
            refresh_mhz: 60_000,
            modes: Vec::new(),
            adaptive_sync: AdaptiveSync::Unsupported,
            hdr: Default::default(),
        }
    }

    #[test]
    fn waking_lights_the_screens_at_once() {
        let mut sleep = DisplaySleep::default();
        let now = Instant::now();
        sleep.sleep(now);
        assert!(sleep.wake());
        assert!(!sleep.asleep());
        assert!(!sleep.wake());
    }
}
