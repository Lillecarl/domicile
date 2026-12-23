//! `domicile configure-display`: a monitor's mode, scale, position, rotation
//! and more, changed until the desktop restarts, like `swaymsg output`.
//!
//! The changes are kept as [`DisplayOverride`]s and laid over the config's
//! profiles ([`OutputConfig::overridden`]) whenever the desktop is laid out,
//! so a hotplug or a config reload keeps them. A config that describes the
//! desktop with `output.displays` sets its monitors there, so it refuses them.

use std::sync::mpsc;

use domicile_config::{ConfigError, DisplayOverride, OutputConfig};
use domicile_protocol::DisplayChange;

use crate::screens::{every_display, name_of, overridden, Screens};
use crate::DomicileCompositor;

/// Where the Wayland thread tells a chrome connection thread whether a
/// [`ClientRequest::ConfigureDisplay`](crate::client_requests::ClientRequest::ConfigureDisplay)
/// was done.
pub struct Answer(mpsc::SyncSender<Result<(), String>>);

impl Answer {
    /// An answer, and where to wait for it.
    pub fn new() -> (Answer, mpsc::Receiver<Result<(), String>>) {
        let (answer, answered) = mpsc::sync_channel(1);
        (Answer(answer), answered)
    }

    /// Tell the waiting thread. It may have stopped waiting.
    pub fn give(self, answer: Result<(), String>) {
        let _ = self.0.send(answer);
    }
}

impl std::fmt::Debug for Answer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Answer")
    }
}

/// Requests are compared by what they ask, so any two answers are equal.
impl PartialEq for Answer {
    fn eq(&self, _: &Answer) -> bool {
        true
    }
}

/// `change` as an override of the monitor `display`, or `None` when it
/// changes nothing.
pub fn override_of(display: &str, change: &DisplayChange) -> Option<DisplayOverride> {
    let changed = DisplayOverride {
        display: display.to_string(),
        enabled: change.enabled,
        mode: change.mode,
        refresh: change.refresh,
        adaptive_sync: change.adaptive_sync,
        hdr: change.hdr,
        sdr_white: change.sdr_white,
        position: change.position,
        scale: change.scale,
        transform: change.transform,
    };
    (changed
        != DisplayOverride {
            display: display.to_string(),
            ..DisplayOverride::default()
        })
    .then_some(changed)
}

/// `overrides` with `change` to `display` laid over them: a reset drops
/// that monitor's earlier ones, and a change merges into them.
pub fn changed(
    mut overrides: Vec<DisplayOverride>,
    display: &str,
    change: &DisplayChange,
) -> Vec<DisplayOverride> {
    if change.reset {
        overrides.retain(|earlier| earlier.display != display);
    }
    if let Some(later) = override_of(display, change) {
        match overrides
            .iter()
            .position(|earlier| earlier.display == display)
        {
            Some(index) => {
                let earlier = std::mem::take(&mut overrides[index]);
                overrides[index] = earlier.and_then(later);
            }
            None => overrides.push(later),
        }
    }
    overrides
}

/// Whether `change` turns the monitor with engine id `monitor` off and
/// `screens`, laid out with it, still light it: it is the last one lit. See
/// [`OutputConfig::overridden`].
fn keeps_lit(change: &DisplayChange, monitor: i64, screens: &Screens) -> bool {
    change.enabled == Some(false)
        && screens
            .scanout()
            .iter()
            .any(|connector| connector.id == monitor && connector.enabled)
}

impl DomicileCompositor {
    /// The output settings the desktop is laid out by: the config's, with
    /// `domicile configure-display`'s changes over them.
    pub fn output_settings(&self) -> Result<OutputConfig, ConfigError> {
        overridden(
            &self.config.current().output,
            &self.display_overrides,
            &self.engine_displays,
            &self.vendors,
        )
    }

    /// Change how the monitor `display` is set up, and lay the desktop out
    /// again. Errs, changing nothing, when there is no such monitor or the
    /// change cannot be laid out.
    pub fn configure_display(
        &mut self,
        display: &str,
        change: &DisplayChange,
    ) -> Result<(), String> {
        if self.config.current().output.desktop().is_some() {
            return Err(
                "the config describes the desktop with output.displays, so its monitors are \
                 set there"
                    .to_string(),
            );
        }
        let monitors = every_display(&self.engine_displays, &self.vendors);
        if monitors.is_empty() {
            return Err(
                "no monitors have been read: a desktop in a window takes the window's size"
                    .to_string(),
            );
        }
        let monitor = monitors
            .iter()
            .find(|monitor| monitor.is_named(display))
            .ok_or_else(|| {
                format!("no monitor {display} is plugged in; domicile list-displays lists them")
            })?;
        let id = self
            .engine_displays
            .iter()
            .find(|display| name_of(display) == monitor.name)
            .expect("the monitors are the engine's displays")
            .id;
        let before = self.display_overrides.clone();
        self.display_overrides = changed(before.clone(), &monitor.name, change);
        let laid_out = self.output_settings().and_then(|output| {
            self.screens.replugged_into(
                &self.engine_displays,
                &output,
                &self.vendors,
                &self.virtual_displays,
            )
        });
        match laid_out {
            Ok(Some(screens)) if keeps_lit(change, id, &screens) => {
                self.display_overrides = before;
                Err(format!(
                    "{display} is the last monitor lit; turning it off would leave no desktop to \
                     put a window on"
                ))
            }
            Ok(Some(screens)) => {
                let dh = self.display_handle.clone();
                self.adopt_the_desktop(&dh, screens);
                Ok(())
            }
            // The engine lays out monitors no profile names, and nothing
            // overrides any now.
            Ok(None) => Ok(()),
            Err(err) => {
                self.display_overrides = before;
                Err(err.to_string())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::{AdaptiveSync, Display};
    use crate::pnp_ids::Vendors;
    use domicile_protocol::DisplayTransform;

    const PANEL: i64 = 1;
    const EXTERNAL: i64 = 2;

    fn monitor(id: i64) -> Display {
        Display {
            id,
            description: String::new(),
            connector: String::new(),
            position: ((id as i32 - 1) * 1920, 0),
            size: (1920, 1080),
            physical_mm: (600, 340),
            refresh_mhz: 60_000,
            modes: Vec::new(),
            adaptive_sync: AdaptiveSync::Unsupported,
            hdr: Default::default(),
        }
    }

    fn off() -> DisplayChange {
        DisplayChange {
            enabled: Some(false),
            ..DisplayChange::default()
        }
    }

    /// The desktop `overrides` make of `displays`.
    fn laid_out(overrides: &[DisplayOverride], displays: &[Display]) -> Screens {
        let vendors = Vendors::none();
        let output = overridden(&OutputConfig::default(), overrides, displays, &vendors)
            .expect("the changes should apply");
        Screens::nested()
            .replugged_into(displays, &output, &vendors, &[])
            .expect("the profile should be applicable")
            .expect("the changes make a profile")
    }

    #[test]
    fn turning_off_the_last_lit_monitor_is_refused() {
        let docked = [monitor(PANEL), monitor(EXTERNAL)];
        let panel_off = changed(Vec::new(), "drm-1", &off());
        assert!(!keeps_lit(&off(), PANEL, &laid_out(&panel_off, &docked)));

        let both_off = changed(panel_off, "drm-2", &off());
        assert!(keeps_lit(&off(), EXTERNAL, &laid_out(&both_off, &docked)));
    }

    #[test]
    fn a_monitor_lit_as_the_only_one_can_be_changed() {
        // Turned off while docked, so its override still says so.
        let panel_off = changed(Vec::new(), "drm-1", &off());
        let doubled = changed(panel_off, "drm-1", &scaled(2.0));
        assert!(!keeps_lit(
            &scaled(2.0),
            PANEL,
            &laid_out(&doubled, &[monitor(PANEL)])
        ));
    }

    fn scaled(scale: f64) -> DisplayChange {
        DisplayChange {
            scale: Some(scale),
            ..DisplayChange::default()
        }
    }

    #[test]
    fn a_change_that_changes_nothing_is_no_override() {
        assert_eq!(override_of("DP-1", &DisplayChange::default()), None);
    }

    #[test]
    fn a_later_change_merges_into_the_earlier_one() {
        let turned = DisplayChange {
            transform: Some(DisplayTransform::Rotate90),
            ..DisplayChange::default()
        };
        let overrides = changed(changed(Vec::new(), "DP-1", &scaled(2.0)), "DP-1", &turned);

        assert_eq!(
            overrides,
            vec![DisplayOverride {
                display: "DP-1".to_string(),
                scale: Some(2.0),
                transform: Some(DisplayTransform::Rotate90),
                ..DisplayOverride::default()
            }]
        );
    }

    #[test]
    fn a_reset_drops_only_that_monitors_changes() {
        let overrides = changed(Vec::new(), "DP-1", &scaled(2.0));
        let overrides = changed(overrides, "eDP-1", &scaled(1.5));
        let reset = DisplayChange {
            reset: true,
            ..DisplayChange::default()
        };

        let overrides = changed(overrides, "DP-1", &reset);

        assert_eq!(overrides.len(), 1);
        assert_eq!(overrides[0].display, "eDP-1");
    }

    #[test]
    fn a_reset_with_a_change_starts_over_from_it() {
        let overrides = changed(Vec::new(), "DP-1", &scaled(2.0));
        let over = DisplayChange {
            reset: true,
            hdr: Some(true),
            ..DisplayChange::default()
        };

        let overrides = changed(overrides, "DP-1", &over);

        assert_eq!(overrides[0].scale, None);
        assert_eq!(overrides[0].hdr, Some(true));
    }
}
