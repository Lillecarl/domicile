//! Domicile compositor configuration.
//!
//! - [`Config`] is the schema. [`Config::parse`] applies defaults, expands `~`
//!   against `HOME` and validates.
//! - [`ConfigStore`] holds the live config. A failed reload keeps the last
//!   good config and records the error.
//! - Each type derives `schemars::JsonSchema`. `examples/schema.rs` prints the
//!   schema the SDK ships as `config.schema.json`. Doc comments on config
//!   types become its descriptions, which config authors read, so notes about
//!   this crate's code are `//` comments.
//!
//! The shell generates this JSON file; people do not edit it. See
//! `docs/SHELL-CONFIG.md`.

mod desktop;
mod files;
mod input_devices;
mod overrides;
mod pointers;
mod profile;
mod startup;
mod system_keyboard;

pub use desktop::{Desktop, Display};
pub use files::{FilesConfig, Omit};
pub use input_devices::{
    AccelProfile, ButtonMap, ClickMethod, DisableWhileTyping, MouseConfig, ScrollMethod,
    TouchpadConfig,
};
pub use overrides::{ConfigKey, ConfigOverride};
pub use pointers::{PointerConfig, PointerTarget};
pub use profile::{
    Connected, Desk, DisplayOverride, DisplayPlacement, Layout, Placed, Profile, Scanout,
    CONFIGURED_PROFILE, DEFAULT_SDR_WHITE,
};
pub use startup::StartupConfig;
pub use system_keyboard::SystemKeyboard;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use domicile_protocol::Theme;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use system_keyboard::typed_on_the_systems;

/// The extensions of a config module.
pub const MODULE_EXTENSIONS: [&str; 4] = ["ts", "tsx", "js", "mjs"];

/// Whether the config file at `path` is a module the shell's builder
/// evaluates to this JSON, rather than the JSON itself.
pub fn is_module(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| MODULE_EXTENSIONS.contains(&extension))
}

/// An error loading a config.
///
/// Holds rendered messages, so it is `Clone + PartialEq` and can be stored on
/// [`ConfigStore`] and compared in tests.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ConfigError {
    #[error("could not read config file {path}: {message}")]
    Io { path: String, message: String },

    /// An error in a config file, with the file's path.
    ///
    /// A machine can have several configs, so the path says which one failed.
    #[error("the config at {path} could not be loaded:\n{why}")]
    At { path: String, why: Box<ConfigError> },

    #[error("invalid config syntax: {0}")]
    Parse(String),

    #[error("invalid config: {0}")]
    Validation(String),
}

impl ConfigError {
    /// What is wrong, led by the line and column, for a notification, which
    /// shows about two lines and names the file in its title.
    pub fn reason(&self) -> String {
        match self {
            Self::Io { .. } => self.to_string(),
            Self::At { why, .. } => why.reason(),
            // serde_json ends its message with the place.
            Self::Parse(why) => match why
                .rsplit_once(" at line ")
                .and_then(|(what, place)| Some((what, place.split_once(" column ")?)))
            {
                Some((what, (line, column))) => format!("line {line}, column {column}: {what}"),
                None => why.clone(),
            },
            Self::Validation(why) => why.clone(),
        }
    }
}

/// Keyboard settings, named after SwayWM's `xkb_*` options.
///
/// The string fields go to xkb verbatim, so sway's multi-layout form
/// (`xkb_layout = "us,de"`) works. Empty `xkb_rules` and `xkb_model` use the
/// libxkbcommon defaults. The default layout is `us`.
///
/// To switch between layouts, list them in `keymaps` instead.
// `PartialEq` lets a reload detect a change; see the compositor's
// `Restatement`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct KeyboardConfig {
    pub xkb_rules: String,
    pub xkb_model: String,
    pub xkb_layout: String,
    pub xkb_variant: String,
    pub xkb_options: Vec<String>,
    /// Keymaps to switch between, the first the one the desktop starts on.
    ///
    /// Each is a whole keymap: an entry's unset fields take the defaults, not
    /// the fields above, which must stay unset. The shell switches with
    /// `keymap next` or `keymap <name>`. See `docs/SHELL-CONFIG.md`.
    pub keymaps: Vec<Keymap>,
    /// How a held key repeats, in native windows and in pages.
    pub repeat: KeyRepeat,
}

/// How a held key repeats.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct KeyRepeat {
    /// Milliseconds a key is held before it repeats.
    pub delay_ms: u16,
    /// Repeats a second. 0 turns repeat off.
    pub rate: u16,
}

impl Default for KeyRepeat {
    fn default() -> Self {
        KeyRepeat {
            delay_ms: 500,
            rate: 25,
        }
    }
}

impl Default for KeyboardConfig {
    fn default() -> Self {
        let Keymap {
            xkb_rules,
            xkb_model,
            xkb_layout,
            xkb_variant,
            xkb_options,
            ..
        } = Keymap::default();
        KeyboardConfig {
            xkb_rules,
            xkb_model,
            xkb_layout,
            xkb_variant,
            xkb_options,
            keymaps: Vec::new(),
            repeat: KeyRepeat::default(),
        }
    }
}

impl KeyboardConfig {
    /// The keymaps the desktop switches between, the first its default.
    ///
    /// A keyboard without `keymaps` is one keymap, named for its variant, or
    /// its layout when it has none.
    pub fn keymaps(&self) -> Vec<Keymap> {
        match self.keymaps.is_empty() {
            false => self.keymaps.clone(),
            true => vec![Keymap {
                name: match self.xkb_variant.is_empty() {
                    true => self.xkb_layout.clone(),
                    false => self.xkb_variant.clone(),
                },
                xkb_rules: self.xkb_rules.clone(),
                xkb_model: self.xkb_model.clone(),
                xkb_layout: self.xkb_layout.clone(),
                xkb_variant: self.xkb_variant.clone(),
                xkb_options: self.xkb_options.clone(),
            }],
        }
    }

    fn validate(&self) -> Result<(), ConfigError> {
        if self.keymaps.is_empty() {
            return self.keymaps()[0].validate("input.keyboard");
        }
        if *self
            != (KeyboardConfig {
                keymaps: self.keymaps.clone(),
                repeat: self.repeat,
                ..KeyboardConfig::default()
            })
        {
            return Err(ConfigError::Validation(
                "input.keyboard sets xkb_* fields beside input.keyboard.keymaps; \
                 put them in a keymap"
                    .into(),
            ));
        }
        for (index, keymap) in self.keymaps.iter().enumerate() {
            let at = format!("input.keyboard.keymaps[{index}]");
            keymap.validate(&at)?;
            if keymap.name.trim().is_empty() || keymap.name.trim() != keymap.name {
                return Err(ConfigError::Validation(format!(
                    "{at} needs a name with no padding, got {:?}",
                    keymap.name
                )));
            }
            if keymap.name == "next" {
                return Err(ConfigError::Validation(format!(
                    "{at} is named \"next\", which `keymap next` takes to mean the next keymap"
                )));
            }
            if self.keymaps[..index]
                .iter()
                .any(|earlier| earlier.name == keymap.name)
            {
                return Err(ConfigError::Validation(format!(
                    "{at} is named {:?}, like an earlier keymap; `keymap <name>` needs one each",
                    keymap.name
                )));
            }
        }
        Ok(())
    }
}

/// One keymap the desktop can switch to, in `input.keyboard.keymaps`.
///
/// The `xkb_*` fields are as in `input.keyboard`, with the same defaults.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct Keymap {
    /// What the shell shows and `keymap <name>` selects, such as `dvp`.
    ///
    /// Unique, and not `next`.
    pub name: String,
    pub xkb_rules: String,
    pub xkb_model: String,
    pub xkb_layout: String,
    pub xkb_variant: String,
    pub xkb_options: Vec<String>,
}

impl Default for Keymap {
    fn default() -> Self {
        Keymap {
            name: String::new(),
            xkb_rules: String::new(),
            xkb_model: String::new(),
            // `validate` refuses an empty layout: xkb would fall back to a
            // build-time default this crate cannot name.
            xkb_layout: "us".into(),
            xkb_variant: String::new(),
            xkb_options: Vec::new(),
        }
    }
}

impl Keymap {
    /// The options joined with commas, as xkb expects.
    ///
    /// An empty list yields `""`, which xkb reads as "no options".
    pub fn xkb_options_string(&self) -> String {
        self.xkb_options.join(",")
    }

    /// Checks the `xkb_*` fields of the keymap at config path `at`.
    fn validate(&self, at: &str) -> Result<(), ConfigError> {
        if self.xkb_layout.trim().is_empty() {
            return Err(ConfigError::Validation(format!(
                "{at}.xkb_layout must not be empty"
            )));
        }
        if self.xkb_options.iter().any(|o| o.trim().is_empty()) {
            return Err(ConfigError::Validation(format!(
                "{at}.xkb_options must not contain an empty option"
            )));
        }
        Ok(())
    }
}

/// Input-device settings.
#[derive(Debug, Clone, Default, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct InputConfig {
    pub keyboard: KeyboardConfig,
    pub touchpad: TouchpadConfig,
    pub mouse: MouseConfig,
    /// Tablets and touchscreens, each bound to the display it covers.
    ///
    /// Read on a tty only, on every hotplug. An unbound one covers no
    /// display. See `docs/DISPLAYS.md#tablets-and-touchscreens`.
    pub pointers: Vec<PointerConfig>,
}

impl InputConfig {
    /// Each pointer whose display is in `connected`, with that display's
    /// output name.
    pub fn pointer_targets(&self, connected: &[Connected]) -> Vec<PointerTarget> {
        pointers::targets(&self.pointers, connected)
    }

    fn validate(&self) -> Result<(), ConfigError> {
        self.keyboard.validate()?;
        self.touchpad.validate()?;
        self.mouse.validate()?;
        pointers::validate(&self.pointers)
    }
}

/// One display, described in the config rather than discovered.
///
/// A nested compositor has no monitors to enumerate. Each display becomes a
/// `wl_output` and a region of the chrome page, which the shell addresses by
/// `name`. `position` and `size` are logical units.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DisplayConfig {
    /// The name the chrome and the compositor use for this display.
    ///
    /// Matched exactly, so a name padded with whitespace is rejected.
    pub name: String,
    /// The top-left corner in the config's coordinate space.
    ///
    /// May be negative.
    // [`Desktop`] normalizes it; these values do not leave this crate.
    #[serde(default)]
    pub position: (i32, i32),
    /// The `wl_output` scale for clients on this display.
    ///
    /// `output.max_scale` does not apply to described displays.
    #[serde(default = "one")]
    #[schemars(range(min = 1))]
    pub scale: u32,
    /// Width and height in logical units. The `wl_output` mode is this times
    /// `scale`.
    #[schemars(schema_with = "nonzero_size_schema")]
    pub size: (u32, u32),
}

/// A width and height, each refused at zero.
pub(crate) fn nonzero_size_schema(_: &mut schemars::SchemaGenerator) -> schemars::Schema {
    schemars::json_schema!({
        "type": "array",
        "prefixItems": [nonzero_u32(), nonzero_u32()],
        "minItems": 2,
        "maxItems": 2,
    })
}

/// A width and height, each refused at zero, or `null` for unset.
pub(crate) fn optional_nonzero_size_schema(_: &mut schemars::SchemaGenerator) -> schemars::Schema {
    schemars::json_schema!({
        "type": ["array", "null"],
        "prefixItems": [nonzero_u32(), nonzero_u32()],
        "minItems": 2,
        "maxItems": 2,
    })
}

fn nonzero_u32() -> serde_json::Value {
    serde_json::json!({ "type": "integer", "format": "uint32", "minimum": 1 })
}

fn one() -> u32 {
    1
}

impl DisplayConfig {
    /// Whether this display and `other` overlap.
    fn overlaps(&self, other: &DisplayConfig) -> bool {
        overlap(
            span(self.position.0, self.size.0),
            span(other.position.0, other.size.0),
        ) && overlap(
            span(self.position.1, self.size.1),
            span(other.position.1, other.size.1),
        )
    }

    fn validate(&self, index: usize) -> Result<(), ConfigError> {
        let at = format!("output.displays[{index}]");
        if self.name.trim().is_empty() {
            return Err(ConfigError::Validation(format!("{at} must have a name")));
        }
        if self.name.trim() != self.name {
            return Err(ConfigError::Validation(format!(
                "{at} name {:?} is padded with whitespace; \
                 the name is matched exactly, so the padding would have to be typed everywhere",
                self.name
            )));
        }
        let (width, height) = self.size;
        if width == 0 || height == 0 {
            return Err(ConfigError::Validation(format!(
                "{at} size for {} must be non-zero, got {width}x{height}",
                self.name
            )));
        }
        if self.scale == 0 {
            return Err(ConfigError::Validation(format!(
                "{at} scale for {} must be at least 1",
                self.name
            )));
        }
        // Width times scale can exceed `i32` even when each fits. Check it
        // here: the Smithay backend builds the mode unchecked and would wrap
        // in release.
        //
        // Multiply in `u64`: two `u32`s can overflow `i64`, and a panic here
        // would let a bad config crash the compositor.
        //
        // Scale is at least 1, so this also bounds the logical size, which
        // `Desktop` asserts when it normalizes.
        let mode = (
            u64::from(width) * u64::from(self.scale),
            u64::from(height) * u64::from(self.scale),
        );
        let reach = u64::try_from(i32::MAX).expect("`i32::MAX` is positive");
        if mode.0 > reach || mode.1 > reach {
            return Err(ConfigError::Validation(format!(
                "{at} size for {} is {width}x{height} at scale {}, a mode of \
                 {}x{} — more pixels across or down than a coordinate can \
                 describe",
                self.name, self.scale, mode.0, mode.1
            )));
        }
        let (_, right) = span(self.position.0, width);
        let (_, bottom) = span(self.position.1, height);
        if right > i64::from(i32::MAX) || bottom > i64::from(i32::MAX) {
            return Err(ConfigError::Validation(format!(
                "{at} puts {}'s far corner at ({right}, {bottom}), off the edge of the \
                 coordinate space the desktop is measured in",
                self.name
            )));
        }
        Ok(())
    }
}

/// One display's half-open extent along one axis, in the config's space.
///
/// Widened to `i64` so a far end past `i32` does not wrap;
/// [`DisplayConfig::validate`] rejects it.
fn span(start: i32, length: u32) -> (i64, i64) {
    (i64::from(start), i64::from(start) + i64::from(length))
}

/// Whether two half-open spans intersect.
///
/// Spans that share an endpoint are adjacent, not overlapping.
fn overlap((start, end): (i64, i64), (other_start, other_end): (i64, i64)) -> bool {
    start < other_end && other_start < end
}

/// Output settings.
#[derive(Debug, Clone, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct OutputConfig {
    /// The displays that make up the desktop.
    ///
    /// Empty means one output sized to Domicile's own window.
    pub displays: Vec<DisplayConfig>,
    /// The highest `wl_output` scale to advertise.
    ///
    /// Limits cost: a client at scale N renders N² times the pixels. `1` turns
    /// scaling off. Applies only while `displays` is empty.
    #[schemars(range(min = 1))]
    pub max_scale: u32,
    /// Placements for real monitors, matched against what is connected.
    ///
    /// Re-read on every hotplug. Empty leaves the monitors where the engine
    /// placed them. See `docs/DISPLAYS.md#profiles`.
    // Matched by [`OutputConfig::layout`].
    pub profiles: Vec<Profile>,
}

impl Default for OutputConfig {
    fn default() -> Self {
        // 2 covers a typical HiDPI laptop. Higher scales cost more than they
        // improve.
        OutputConfig {
            displays: Vec::new(),
            max_scale: 2,
            profiles: Vec::new(),
        }
    }
}

impl OutputConfig {
    /// The desktop these displays make up, shifted so its top-left corner is
    /// the origin.
    ///
    /// `None` when no displays are configured. The compositor then uses one
    /// output, `domicile-0`, that follows its window. An empty desktop would
    /// give the chrome nothing to lay out against.
    ///
    /// Rebuilt on each call; keep it off frame paths.
    pub fn desktop(&self) -> Option<Desktop> {
        Desktop::of(&self.displays)
    }

    /// The first profile matching `connected`, applied to those monitors.
    ///
    /// `Ok(None)` means no profile matches, and the monitors stay where the
    /// engine placed them. `Err` means the matched profile cannot apply: a
    /// mode mismatch, a scale that leaves no logical pixels, or a placement
    /// too large for a desktop. These depend on the monitor's mode, so parsing
    /// cannot catch them.
    ///
    /// Called on each hotplug.
    pub fn layout(&self, connected: &[Connected]) -> Result<Option<Layout>, ConfigError> {
        profile::layout(&self.profiles, connected)
    }

    /// Whether a profile names every display in `connected`, and no other.
    pub fn matches(&self, connected: &[Connected]) -> bool {
        profile::matches(&self.profiles, connected)
    }

    /// This config with `overrides` laid over the profile that matches
    /// `connected`, for `domicile configure-display`. See
    /// [`DisplayOverride`].
    pub fn overridden(
        &self,
        connected: &[Connected],
        overrides: &[DisplayOverride],
    ) -> Result<OutputConfig, ConfigError> {
        Ok(OutputConfig {
            profiles: profile::overridden(&self.profiles, connected, overrides)?,
            ..self.clone()
        })
    }

    fn validate(&self) -> Result<(), ConfigError> {
        if self.max_scale == 0 {
            return Err(ConfigError::Validation(
                "output.max_scale must be at least 1".into(),
            ));
        }
        for (index, display) in self.displays.iter().enumerate() {
            display.validate(index)?;
            for earlier in &self.displays[..index] {
                if earlier.name == display.name {
                    return Err(ConfigError::Validation(format!(
                        "two output.displays are both named {}",
                        display.name
                    )));
                }
                if earlier.overlaps(display) {
                    return Err(ConfigError::Validation(format!(
                        "output.displays {} and {} cover the same ground",
                        earlier.name, display.name
                    )));
                }
            }
        }
        // Run last: a per-display error names the faulty display, while this
        // check can only name a pair.
        self.validate_extent()?;
        profile::validate(&self.profiles)
    }

    /// Whether the displays together fit in `i32` coordinates.
    ///
    /// Each display fitting is not enough: two can be four billion apart.
    /// `Desktop::of` subtracts corners to normalize positions and would
    /// overflow. A single display is already bounded by
    /// `DisplayConfig::validate`, so the error always names two displays.
    fn validate_extent(&self) -> Result<(), ConfigError> {
        for axis in [Axis::Horizontal, Axis::Vertical] {
            let furthest = self.displays.iter().max_by_key(|d| axis.reach(d));
            let nearest = self.displays.iter().min_by_key(|d| axis.near(d));
            let (Some(furthest), Some(nearest)) = (furthest, nearest) else {
                continue;
            };
            let extent = axis.reach(furthest) - i64::from(axis.near(nearest));
            if extent > i64::from(i32::MAX) {
                return Err(ConfigError::Validation(format!(
                    "output.displays span {extent} {axis}, from {} to {} — \
                     further than a position on one desktop can describe",
                    nearest.name, furthest.name
                )));
            }
        }
        Ok(())
    }
}

/// One axis of the desktop, for the extent check.
#[derive(Debug, Clone, Copy)]
enum Axis {
    Horizontal,
    Vertical,
}

impl Axis {
    /// The display's near edge along the axis, in the config's space.
    fn near(self, display: &DisplayConfig) -> i32 {
        match self {
            Axis::Horizontal => display.position.0,
            Axis::Vertical => display.position.1,
        }
    }

    /// The display's far edge along the axis, widened because it can exceed
    /// `i32`.
    fn reach(self, display: &DisplayConfig) -> i64 {
        let length = match self {
            Axis::Horizontal => display.size.0,
            Axis::Vertical => display.size.1,
        };
        i64::from(self.near(display)) + i64::from(length)
    }
}

impl std::fmt::Display for Axis {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Axis::Horizontal => "across",
            Axis::Vertical => "down",
        })
    }
}

/// When an idle desktop turns its screens off, and when it locks.
///
/// Absent means neither, and that is the default: a blank screen looks like a
/// crash, so a shell must opt in. The two timeouts run on separate clocks
/// from the same input and inhibitors, so either may be the shorter. See
/// `docs/IDLE.md`.
///
/// The unit is in the key name because a generator writes this file.
// `PartialEq` lets a reload detect a change; see the compositor's
// `Restatement`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct IdleConfig {
    /// Seconds without input before the screens go dark.
    ///
    /// Absent means never. Zero is refused.
    #[schemars(range(min = 1))]
    pub blank_after_seconds: Option<u64>,
    /// Seconds without input before the desktop locks.
    ///
    /// Absent means the desktop locks only when its shell asks. Zero is
    /// refused.
    #[schemars(range(min = 1))]
    pub lock_after_seconds: Option<u64>,
    /// Whether pointer motion is ignored as a sign of somebody at the desktop.
    ///
    /// It then holds off neither timeout, counts for no idle watch or idle time
    /// an app reads, and lights no dark screen. Keys, touch screens, clicks,
    /// scrolling, unlock attempts and `domicile wake-displays` still do. For a
    /// mouse that reports motion by itself.
    pub ignore_pointer_motion: bool,
}

/// The longest an idle timeout runs, which is as good as never. The clock
/// can't count much further.
const A_CENTURY: u64 = 100 * 365 * 24 * 60 * 60;

/// An idle timeout of `seconds`.
fn timeout(seconds: u64) -> Duration {
    Duration::from_secs(seconds.min(A_CENTURY))
}

impl IdleConfig {
    /// How long the desktop goes without input before it blanks, or `None`
    /// for never.
    pub fn blank_after(&self) -> Option<Duration> {
        self.blank_after_seconds.map(timeout)
    }

    /// How long the desktop goes without input before it locks, or `None`
    /// for only when the shell asks.
    pub fn lock_after(&self) -> Option<Duration> {
        self.lock_after_seconds.map(timeout)
    }

    fn validate(&self) -> Result<(), ConfigError> {
        if self.lock_after_seconds == Some(0) {
            return Err(ConfigError::Validation(
                "idle.lock_after_seconds must be at least 1 second; leave the key out \
                 for a desktop that locks only when its shell asks"
                    .into(),
            ));
        }
        if self.blank_after_seconds == Some(0) {
            return Err(ConfigError::Validation(
                "idle.blank_after_seconds must be at least 1 second; leave the key out \
                 for a desktop whose screens never blank"
                    .into(),
            ));
        }
        Ok(())
    }
}

/// What unlocks this desk: the user's password, checked by PAM.
///
/// If `/etc/pam.d` lacks the service, `domicile` is used. If it lacks that too,
/// the desk does not lock, since nothing could unlock it, until a file is
/// added. See `docs/LOCK.md#verifiers`.
// `PartialEq` lets a reload detect a change; see the compositor's
// `Restatement`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct LockConfig {
    /// The PAM service the desk's user authenticates against.
    ///
    /// Absent means `"domicile"`, which the NixOS module and the distribution
    /// packages declare.
    // `pub` so `distro/tests/test-the-home-manager-module-agrees.sh` can check that
    // this struct accepts every key the home-manager module writes.
    pub pam_service: Option<String>,
}

impl LockConfig {
    /// The PAM service that unlocks this desk.
    pub fn service(&self) -> &str {
        self.pam_service.as_deref().unwrap_or("domicile")
    }

    fn validate(&self) -> Result<(), ConfigError> {
        // PAM reads a service from the file of that name in `/etc/pam.d`.
        match self.pam_service.as_deref().filter(|name| {
            matches!(*name, "" | "." | "..") || name.contains('/') || name.contains('\0')
        }) {
            Some(name) => Err(ConfigError::Validation(format!(
                "lock.pam_service {name:?} is not a file name in /etc/pam.d; name the PAM \
                 service this desk authenticates against, or leave the key out for \
                 `domicile`"
            ))),
            None => Ok(()),
        }
    }
}

/// How the desktop is themed.
///
/// Clients read every field but `mode` through the settings portal; see
/// `domicile-portal-settings`.
// `PartialEq` lets a reload detect a change; see the compositor's
// `Restatement`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct ThemeConfig {
    pub mode: Theme,
    /// The color clients highlight with, or their own when unset.
    pub accent_color: Option<AccentColor>,
    pub contrast: Contrast,
    /// Asks clients to keep animation to a minimum.
    pub reduced_motion: bool,
    /// The freedesktop icon theme's directory name, such as `Papirus-Dark`.
    /// Unset leaves shells with `hicolor`.
    pub icon_theme: Option<String>,
    /// The XCursor theme for clients and the engine's pointer, in both modes
    /// or one per mode. Unset leaves clients their own.
    pub cursor_theme: Option<CursorThemeName>,
    /// The cursor size in logical pixels, for clients and the engine's
    /// pointer. Unset leaves clients their own. Zero is refused.
    #[schemars(range(min = 1))]
    pub cursor_size: Option<u16>,
    /// Hides the engine's pointer after this many milliseconds without
    /// pointer input. Unset never hides it. Zero is refused.
    #[schemars(range(min = 1))]
    pub cursor_hide_after_ms: Option<u32>,
    /// Hides the engine's pointer on a typing key press, until the pointer is
    /// next used.
    pub cursor_hide_when_typing: bool,
    /// The interface font as a Pango description, such as `Inter 11`. Unset
    /// leaves clients their own.
    pub font_name: Option<String>,
    /// The fixed-width font as a Pango description, such as `Iosevka 12`.
    /// Unset leaves clients their own.
    pub monospace_font_name: Option<String>,
    /// How large clients draw text, in percent of its own size. Unset leaves
    /// clients their own. Below 50 and above 300 are refused.
    #[schemars(range(min = 50, max = 300))]
    pub text_scale_percent: Option<u16>,
    /// Host names of sites the browser draws dark while the theme is dark,
    /// for sites with no dark theme of their own. A host covers its
    /// subdomains.
    pub force_dark: Vec<String>,
}

impl ThemeConfig {
    fn validate(&self) -> Result<(), ConfigError> {
        // Icon and cursor themes are each a directory under each `icons`
        // directory.
        let cursor_themes = self
            .cursor_theme
            .iter()
            .flat_map(|name| [Theme::Dark, Theme::Light].map(|mode| name.in_mode(mode)));
        let not_a_directory = self
            .icon_theme
            .as_deref()
            .map(|name| ("icon_theme", name))
            .into_iter()
            .chain(cursor_themes.map(|name| ("cursor_theme", name)))
            .find(|(_, name)| matches!(*name, "" | "." | "..") || name.contains('/'));
        // A URL or a port here would never match a page's host.
        if let Some(site) = self
            .force_dark
            .iter()
            .find(|site| site.is_empty() || site.contains(['/', ':']))
        {
            return Err(ConfigError::Validation(format!(
                "theme.force_dark {site:?} is not a host name, such as \"mail.google.com\""
            )));
        }
        if let Some(percent) = self
            .text_scale_percent
            .filter(|percent| !(50..=300).contains(percent))
        {
            return Err(ConfigError::Validation(format!(
                "theme.text_scale_percent {percent} is not between 50 and 300"
            )));
        }
        match (not_a_directory, self.cursor_size) {
            (Some((key, name)), _) => Err(ConfigError::Validation(format!(
                "theme.{key} {name:?} is not a theme's directory name"
            ))),
            (None, Some(0)) => Err(ConfigError::Validation(
                "theme.cursor_size must be at least 1; leave the key out for the clients' own"
                    .into(),
            )),
            (None, _) if self.cursor_hide_after_ms == Some(0) => Err(ConfigError::Validation(
                "theme.cursor_hide_after_ms must be at least 1; leave the key out to never hide \
                 the pointer"
                    .into(),
            )),
            (None, _) => Ok(()),
        }
    }
}

/// An XCursor theme's directory name, such as `Adwaita`, for both modes or
/// for each.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(untagged)]
pub enum CursorThemeName {
    /// The same theme in both modes.
    Both(String),
    /// A theme for each mode, such as a dark pointer on the light desktop.
    PerMode(PerModeCursorThemes),
}

/// A cursor theme's directory name for each mode.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PerModeCursorThemes {
    pub dark: String,
    pub light: String,
}

impl CursorThemeName {
    /// The theme's directory name in `mode`.
    pub fn in_mode(&self, mode: Theme) -> &str {
        match (self, mode) {
            (CursorThemeName::Both(name), _) => name,
            (CursorThemeName::PerMode(names), Theme::Dark) => &names.dark,
            (CursorThemeName::PerMode(names), Theme::Light) => &names.light,
        }
    }
}

/// An sRGB color, written `"#rrggbb"`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(try_from = "String", into = "String")]
#[schemars(schema_with = "accent_color_schema")]
pub struct AccentColor(pub [u8; 3]);

impl TryFrom<String> for AccentColor {
    type Error = String;

    fn try_from(written: String) -> Result<Self, String> {
        let not_a_color = || format!("{written:?} is not a color written \"#rrggbb\"");
        let digits = written
            .strip_prefix('#')
            .filter(|digits| digits.len() == 6 && digits.bytes().all(|b| b.is_ascii_hexdigit()))
            .ok_or_else(not_a_color)?;
        let channel = |at: usize| u8::from_str_radix(&digits[at..at + 2], 16).expect("hex digits");
        Ok(AccentColor([channel(0), channel(2), channel(4)]))
    }
}

impl From<AccentColor> for String {
    fn from(AccentColor([red, green, blue]): AccentColor) -> Self {
        format!("#{red:02x}{green:02x}{blue:02x}")
    }
}

/// The written form `AccentColor::try_from` accepts.
fn accent_color_schema(_: &mut schemars::SchemaGenerator) -> schemars::Schema {
    schemars::json_schema!({
        "type": "string",
        "pattern": "^#[0-9a-fA-F]{6}$",
    })
}

/// How strongly clients set text and edges apart from their background.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "kebab-case")]
pub enum Contrast {
    #[default]
    Normal,
    High,
}

/// Browser profiles: sets of sign-ins, site data and extensions, and the
/// sites each opens. See `docs/architecture/BROWSER-PROFILES.md`.
// `PartialEq` lets a reload detect a change; see the compositor's
// `Restatement`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct BrowserConfig {
    /// The profiles, by id. An id is a directory name: lowercase letters,
    /// digits and `-`.
    pub profiles: BTreeMap<String, BrowserProfile>,
    /// The order the shell lists the profiles in, by id. Profiles it leaves
    /// out follow, by id.
    pub order: Vec<String>,
    /// The profile a site opens in when `sites` names none. Not private.
    pub default_profile: String,
    /// The profile a new private window opens in. Private.
    pub default_private_profile: String,
    /// The profile each site opens in, by site: a host, `*.host` for it and
    /// its subdomains, or a host and path such as `github.com/acme` for the
    /// addresses under it. The most specific match wins. A site is never in
    /// `default_profile`, which opens every unlisted site.
    pub sites: BTreeMap<String, String>,
    /// The filter lists ads and trackers are blocked with, in Adblock Plus
    /// and uBlock Origin syntax: each an `https:` address, which the engine
    /// fetches and keeps up to date, or an absolute path. An address may end
    /// in `#hosts-only` for a list trusted only to name hosts to block: only
    /// its `||host^` rules are read, as from a hosts list. The lists uBlock
    /// Origin turns on by default unless set; `[]` blocks with `block_rules`
    /// only.
    pub block_lists: Vec<String>,
    /// Rules of your own, in the same syntax, which apply on top of
    /// `block_lists`.
    pub block_rules: Vec<String>,
    /// The filter lists cookie banners and consent pop-ups are hidden with,
    /// where [`Protections::hide_cookie_banners`] is on: each as in
    /// `block_lists`. The EasyList Cookie List and uBlock Origin's cookie
    /// notices unless set; `[]` hides none.
    pub cookie_banner_lists: Vec<String>,
    /// The scriptlets the lists' `##+js(...)` rules run in a page, and the
    /// stand-ins their `$redirect` rules answer a request with, as
    /// adblock-rust's resources file: an `https:` address, which the engine
    /// fetches and keeps up to date, or an absolute path. An address may end
    /// in `#sha256=` and the file's SHA-256, in hex, so a file that is not
    /// that one is left out. uBlock Origin's, as Domicile's CI builds and
    /// publishes them, unless set; `null` runs none, and `$redirect` rules
    /// only block.
    pub scriptlet_resources: Option<String>,
    /// Also blocks ads and trackers in Electron apps' web pages, in
    /// Standard, with the lists' cosmetic filters too. Off unless set: an app
    /// has no shield to turn blocking off with when it breaks one.
    pub block_in_electron_apps: bool,
}

/// The file [`BrowserConfig::scriptlet_resources`] names unless set: uBlock
/// Origin's scriptlets and redirect stand-ins at the version
/// `.github/scripts/scriptlet-resources.sh` builds and publishes, by its
/// SHA-256, which that script checks.
pub const DEFAULT_SCRIPTLET_RESOURCES: &str = "https://github.com/cprussin/domicile-builds/releases/download/ublock-origin-resources-1.77.4/resources.json#sha256=17e4aeda8b883a862d33b420025c7358f6e30f91f372a10f75514c67b07489e1";

/// The lists [`BrowserConfig::cookie_banner_lists`] names unless set.
pub const DEFAULT_COOKIE_BANNER_LISTS: [&str; 2] = [
    "https://secure.fanboy.co.nz/fanboy-cookiemonster.txt",
    "https://ublockorigin.github.io/uAssets/filters/annoyances-cookies.txt",
];

/// The lists [`BrowserConfig::block_lists`] names unless set: the ones uBlock
/// Origin turns on by default.
pub const DEFAULT_BLOCK_LISTS: [&str; 8] = [
    "https://easylist.to/easylist/easylist.txt",
    "https://easylist.to/easylist/easyprivacy.txt",
    "https://ublockorigin.github.io/uAssets/filters/filters.txt",
    "https://ublockorigin.github.io/uAssets/filters/badware.txt",
    "https://ublockorigin.github.io/uAssets/filters/privacy.txt",
    "https://ublockorigin.github.io/uAssets/filters/quick-fixes.txt",
    "https://ublockorigin.github.io/uAssets/filters/unbreak.txt",
    // A hosts list: trusted with hosts to block, and nothing more.
    "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=1&mimetype=plaintext#hosts-only",
];

impl Default for BrowserConfig {
    fn default() -> Self {
        let profile = |name: &str, color, private| BrowserProfile {
            name: name.to_string(),
            color: AccentColor(color),
            private,
            extensions: None,
            protections: Protections::default(),
        };
        BrowserConfig {
            profiles: BTreeMap::from([
                (
                    "default".to_string(),
                    profile("Default", [0x0f, 0x76, 0x6e], false),
                ),
                (
                    "private".to_string(),
                    profile("Private", [0xa7, 0x8b, 0xfa], true),
                ),
            ]),
            order: Vec::new(),
            default_profile: "default".to_string(),
            default_private_profile: "private".to_string(),
            sites: BTreeMap::new(),
            block_lists: DEFAULT_BLOCK_LISTS.map(String::from).to_vec(),
            block_rules: Vec::new(),
            cookie_banner_lists: DEFAULT_COOKIE_BANNER_LISTS.map(String::from).to_vec(),
            scriptlet_resources: Some(DEFAULT_SCRIPTLET_RESOURCES.to_string()),
            block_in_electron_apps: false,
        }
    }
}

/// One browser profile. See [`BrowserConfig::profiles`].
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct BrowserProfile {
    /// The name the shell shows.
    pub name: String,
    /// The color the shell marks the profile's pages with.
    pub color: AccentColor,
    /// Keeps no history, sign-ins or site data after its last page closes.
    #[serde(default)]
    pub private: bool,
    /// The ids of the extensions it turns on, from those `extensions`
    /// installs; the rest are off, and the shell cannot switch them. Unset
    /// leaves the switches to the user: each starts on, or off in a private
    /// profile, whose pages stay away from extensions unless allowed.
    #[serde(default)]
    pub extensions: Option<Vec<String>>,
    /// What it keeps sites from learning about you. Each is on unless the
    /// config turns it off.
    #[serde(default)]
    pub protections: Protections,
}

/// What a browser profile keeps sites from learning about you. See
/// [`BrowserProfile::protections`].
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct Protections {
    /// Blocks cookies a page's embedded sites set or read, which track you
    /// from site to site.
    pub block_third_party_cookies: bool,
    /// Asks sites not to sell or share your data, with the
    /// `Sec-GPC: 1` header and `navigator.globalPrivacyControl`.
    pub global_privacy_control: bool,
    /// Keeps WebRTC, as video calls use, from telling sites your local
    /// network address.
    pub hide_local_ip_address: bool,
    /// Takes the click ids (`fbclid`, `gclid` and the like) out of links to
    /// other sites, and in [`AdBlocking::Strict`] the `utm_` campaign
    /// parameters too. Not on a site or in a window whose ad blocking is off.
    pub remove_tracking_from_links: bool,
    /// Shows sites the device's canvas drawing, audio and processor count a
    /// little off, the same way for a site until the desktop starts again,
    /// as Brave's farbling does, so they can't recognize the device by
    /// them. Not on a site or in a window whose ad blocking is off.
    pub hide_device_details: bool,
    /// Hides cookie banners and consent pop-ups, with
    /// [`BrowserConfig::cookie_banner_lists`], and blocks the scripts that
    /// show them. A page that asks first may then keep only the cookies it
    /// needs, or none. Not on a site or in a window whose ad blocking is off.
    pub hide_cookie_banners: bool,
    /// Blocks the windows a page opens without a click, the ad windows
    /// [`BrowserConfig::block_lists`] name (`$popup`), and a page that sends
    /// itself to an ad, or to another site unseen, right after it opens one
    /// (`$popunder`, a tab-under), as Chrome, Brave and uBlock Origin do.
    /// Not on a site or in a window whose ad blocking is off.
    pub block_popups: bool,
    /// How the profile's pages block ads and trackers, with
    /// [`BrowserConfig::block_lists`]. Unset: `standard`, or `strict` in a
    /// private profile.
    pub block_ads_and_trackers: Option<AdBlocking>,
}

/// How a profile's pages block ads and trackers. See
/// [`Protections::block_ads_and_trackers`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "kebab-case")]
pub enum AdBlocking {
    /// Blocks what the lists name from other sites, and lets a site's own
    /// ads through unless a rule is `$important`, as Brave's Standard does.
    Standard,
    /// Blocks a site's own ads too. Some pages may break.
    Strict,
    /// Blocks nothing.
    Off,
}

impl BrowserProfile {
    /// How its pages block ads and trackers, defaults applied.
    pub fn ad_blocking(&self) -> AdBlocking {
        self.protections
            .block_ads_and_trackers
            .unwrap_or(if self.private {
                AdBlocking::Strict
            } else {
                AdBlocking::Standard
            })
    }
}

impl Default for Protections {
    fn default() -> Self {
        Protections {
            block_third_party_cookies: true,
            global_privacy_control: true,
            hide_local_ip_address: true,
            remove_tracking_from_links: true,
            hide_device_details: true,
            hide_cookie_banners: true,
            block_popups: true,
            block_ads_and_trackers: None,
        }
    }
}

/// Whether `list` can name a filter list: an `https:` address, with no
/// fragment but `#hosts-only`, or an absolute path.
fn is_block_list(list: &str) -> bool {
    list.strip_prefix("https://").is_some_and(|rest| {
        let address = rest.strip_suffix("#hosts-only").unwrap_or(rest);
        !address.is_empty() && !address.contains('#')
    }) || std::path::Path::new(list).is_absolute()
}

/// Whether `resources` can name a scriptlet resources file: as a block list,
/// with an address's `#sha256=` pin, if any, a whole SHA-256 in hex.
fn is_scriptlet_resources(resources: &str) -> bool {
    match resources.split_once('#') {
        Some((address, pin)) => {
            address.starts_with("https://")
                && is_block_list(address)
                && pin.strip_prefix("sha256=").is_some_and(|hash| {
                    hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit())
                })
        }
        None => is_block_list(resources),
    }
}

/// Whether `id` can name a profile's directory.
fn is_profile_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// Whether `site` is a [`BrowserConfig::sites`] key: a site as
/// [`is_site`] has it, or a host and a path with no empty segment.
fn is_profile_site(site: &str) -> bool {
    match site.split_once('/') {
        Some((host, path)) => is_site(host) && path.split('/').all(|part| !part.is_empty()),
        None => is_site(site),
    }
}

impl BrowserConfig {
    /// The profiles in [`BrowserConfig::order`]: those it lists, then the
    /// rest by id.
    pub fn ordered_profiles(&self) -> impl Iterator<Item = (&String, &BrowserProfile)> {
        let listed = self
            .order
            .iter()
            .filter_map(|id| self.profiles.get_key_value(id));
        let rest = self
            .profiles
            .iter()
            .filter(|(id, _)| !self.order.contains(id));
        listed.chain(rest)
    }

    fn validate(&self) -> Result<(), ConfigError> {
        let invalid = |message: String| Err(ConfigError::Validation(message));
        let profile = |id: &str| self.profiles.get(id);
        if let Some(id) = self.profiles.keys().find(|id| !is_profile_id(id)) {
            return invalid(format!(
                "browser.profiles {id:?} is not a profile id, which is lowercase letters, \
                 digits and `-`"
            ));
        }
        if let Some(id) = self.order.iter().find(|id| profile(id).is_none()) {
            return invalid(format!("browser.order {id:?} is not in browser.profiles"));
        }
        if let Some((_, id)) = self
            .order
            .iter()
            .enumerate()
            .find(|(at, id)| self.order[..*at].contains(id))
        {
            return invalid(format!("browser.order names {id:?} twice"));
        }
        let extension = self
            .profiles
            .values()
            .filter_map(|profile| profile.extensions.as_ref())
            .flatten()
            .find(|id| !is_extension_id(id));
        if let Some(id) = extension {
            return invalid(format!(
                "browser.profiles' extension {id:?} is not an extension id, which is 32 \
                 letters from `a` to `p`"
            ));
        }
        if let Some(list) = self.block_lists.iter().find(|list| !is_block_list(list)) {
            return invalid(format!(
                "browser.block_lists {list:?} is not an `https:` address, which may end in \
                 `#hosts-only`, or an absolute path"
            ));
        }
        if let Some(list) = self
            .cookie_banner_lists
            .iter()
            .find(|list| !is_block_list(list))
        {
            return invalid(format!(
                "browser.cookie_banner_lists {list:?} is not an `https:` address, which may end \
                 in `#hosts-only`, or an absolute path"
            ));
        }
        if let Some(resources) = self
            .scriptlet_resources
            .as_deref()
            .filter(|resources| !is_scriptlet_resources(resources))
        {
            return invalid(format!(
                "browser.scriptlet_resources {resources:?} is not an `https:` address, which \
                 may end in `#sha256=` and 64 hex digits, or an absolute path"
            ));
        }
        match profile(&self.default_profile) {
            None => {
                return invalid(format!(
                    "browser.default_profile {:?} is not in browser.profiles",
                    self.default_profile
                ));
            }
            Some(default) if default.private => {
                return invalid(format!(
                    "browser.default_profile {:?} is private; unlisted sites need a profile \
                     that keeps their sign-ins",
                    self.default_profile
                ));
            }
            Some(_) => {}
        }
        match profile(&self.default_private_profile) {
            None => {
                return invalid(format!(
                    "browser.default_private_profile {:?} is not in browser.profiles",
                    self.default_private_profile
                ));
            }
            Some(private) if !private.private => {
                return invalid(format!(
                    "browser.default_private_profile {:?} is not private",
                    self.default_private_profile
                ));
            }
            Some(_) => {}
        }
        match self.sites.iter().find(|(site, id)| {
            !is_profile_site(site) || profile(id).is_none() || **id == self.default_profile
        }) {
            Some((site, _)) if !is_profile_site(site) => invalid(format!(
                "browser.sites {site:?} is not a site such as `github.com`, `*.github.com` \
                 or `github.com/acme`"
            )),
            Some((site, id)) if profile(id).is_none() => invalid(format!(
                "browser.sites {site:?} opens in {id:?}, which is not in browser.profiles"
            )),
            Some((site, _)) => invalid(format!(
                "browser.sites {site:?} opens in the default profile, which every unlisted \
                 site opens in; leave it out"
            )),
            None => Ok(()),
        }
    }
}

/// Chrome extensions the engine installs into the browser windows' profile.
/// See `docs/architecture/EXTENSIONS.md`.
///
/// Listing an extension is consent: there is no install prompt. Removing one
/// from the list uninstalls it.
// `PartialEq` lets a reload detect a change; see the compositor's
// `Restatement`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct ExtensionsConfig {
    /// Chrome Web Store ids, installed from the Store and updated from it.
    pub web_store: Vec<String>,
    /// Directories holding an unpacked extension, loaded as they are.
    pub unpacked: Vec<PathBuf>,
    /// Each extension's settings, by id, as chrome://extensions has them. A
    /// setting left out is the user's to change in the Settings app; one
    /// removed from here goes back to Chrome's default.
    pub settings: BTreeMap<String, ExtensionSettings>,
}

/// One extension's settings. See [`ExtensionsConfig::settings`].
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct ExtensionSettings {
    /// Runs on local files (`file://` pages). Chrome's default is no.
    pub file_access: Option<bool>,
    /// May run the user scripts you add to it (`chrome.userScripts`), as
    /// userscript managers do. Chrome's default is no.
    pub user_scripts: Option<bool>,
    /// Which of the sites it asks for it runs on. Chrome's default is all.
    pub site_access: Option<SiteAccess>,
    /// Keys for its commands, by command name, as Chrome spells them, such as
    /// `"Ctrl+Shift+K"`; `""` for none. A command left out keeps the keys the
    /// extension suggests, or those you give it in the Settings app.
    pub commands: BTreeMap<String, String>,
}

/// Which sites an extension runs on: `"on_click"`, `"all_sites"`, or a list
/// of hosts, each also as `*.host` for its subdomains.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(untagged)]
pub enum SiteAccess {
    Mode(SiteAccessMode),
    /// Only these hosts, on http and https.
    Sites(Vec<String>),
}

/// [`SiteAccess`] other than a list of hosts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum SiteAccessMode {
    /// Only on a page where you click its button.
    OnClick,
    /// On every site it asks for.
    AllSites,
}

/// Whether `id` is a Chrome extension id: 32 letters from `a` to `p`.
fn is_extension_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| (b'a'..=b'p').contains(&b))
}

/// Whether `site` is a host, or `*.host` for its subdomains, as the engine
/// grants one: dot-separated labels of letters, digits and inner hyphens, the
/// last with a letter and not a hex number such as `0x1f`, or a dotted IPv4
/// address (without `*.`). The engine's
/// `SitePattern` checks the same rule.
fn is_site(site: &str) -> bool {
    match site.strip_prefix("*.") {
        Some(host) => is_host_name(host),
        None => is_host_name(site) || site.parse::<std::net::Ipv4Addr>().is_ok(),
    }
}

/// Whether `host` is labels, the last with a letter and not a hex number: a
/// name rather than a number, which Chrome would read as an address.
fn is_host_name(host: &str) -> bool {
    let is_label = |label: &str| {
        (1..=63).contains(&label.len())
            && !label.starts_with('-')
            && !label.ends_with('-')
            && label
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    };
    host.split('.').all(is_label)
        && host.rsplit('.').next().is_some_and(|last| {
            let hex = last
                .get(..2)
                .is_some_and(|start| start.eq_ignore_ascii_case("0x"))
                && last[2..].bytes().all(|b| b.is_ascii_hexdigit());
            last.bytes().any(|b| b.is_ascii_alphabetic()) && !hex
        })
}

/// Keys Chrome binds to a command only with no modifier.
const MEDIA_KEYS: [&str; 4] = [
    "MediaNextTrack",
    "MediaPlayPause",
    "MediaPrevTrack",
    "MediaStop",
];

/// Keys Chrome binds to a command, besides `A` to `Z` and `0` to `9`.
const NAMED_KEYS: [&str; 14] = [
    "Comma", "Period", "Home", "End", "PageUp", "PageDown", "Space", "Tab", "Insert", "Delete",
    "Up", "Down", "Left", "Right",
];

/// Whether `keys` are a command's keys as Chrome binds them on Linux: `Ctrl`
/// or `Alt` but not both (AltGr sends `Ctrl+Alt`), an optional `Shift`, then
/// one key; or a media key alone. The engine reads them with
/// `ui::Command::StringToAccelerator`, which is case-sensitive.
fn is_command_keys(keys: &str) -> bool {
    let (modifiers, key): (Vec<&str>, &str) = match keys.rsplit_once('+') {
        Some((modifiers, key)) => (modifiers.split('+').collect(), key),
        None => (Vec::new(), keys),
    };
    let held = |modifier: &str| modifiers.iter().filter(|&&m| m == modifier).count();
    let is_key = matches!(key.as_bytes(), [b'A'..=b'Z' | b'0'..=b'9']) || NAMED_KEYS.contains(&key);
    match (
        MEDIA_KEYS.contains(&key),
        held("Ctrl") + held("Alt"),
        held("Shift"),
    ) {
        (true, _, _) => modifiers.is_empty(),
        // Any modifier but these, such as `Command`, makes the count too high.
        (false, 1, shift @ (0 | 1)) => is_key && modifiers.len() == 1 + shift,
        (false, _, _) => false,
    }
}

impl ExtensionsConfig {
    fn validate(&self) -> Result<(), ConfigError> {
        // Store ids are 32 letters from `a` to `p`. Checking here names the
        // config file; the Store would fail later, in a log.
        if let Some(id) = self.web_store.iter().find(|id| !is_extension_id(id)) {
            return Err(ConfigError::Validation(format!(
                "extensions.web_store {id:?} is not a Chrome Web Store id, which is \
                 32 letters from `a` to `p`"
            )));
        }
        if let Some(id) = self.settings.keys().find(|id| !is_extension_id(id)) {
            return Err(ConfigError::Validation(format!(
                "extensions.settings {id:?} is not an extension id, which is 32 \
                 letters from `a` to `p`"
            )));
        }
        let site = self
            .settings
            .values()
            .filter_map(|settings| match &settings.site_access {
                Some(SiteAccess::Sites(sites)) => Some(sites),
                _ => None,
            })
            .flatten()
            .find(|site| !is_site(site));
        if let Some(site) = site {
            return Err(ConfigError::Validation(format!(
                "extensions.settings' site {site:?} is not a host such as \
                 `github.com`, or `*.github.com` for its subdomains"
            )));
        }
        // Only the spelling: the config cannot see an extension's commands or
        // which keys the shell holds.
        let command = self
            .settings
            .values()
            .flat_map(|settings| &settings.commands)
            .find(|(_, keys)| !keys.is_empty() && !is_command_keys(keys));
        if let Some((name, keys)) = command {
            // From the lists `is_command_keys` checks, so the two cannot drift.
            let named = NAMED_KEYS.join(", ");
            let media = MEDIA_KEYS.join(", ");
            return Err(ConfigError::Validation(format!(
                "extensions.settings' command {name:?} has keys {keys:?}, which Chrome \
                 cannot bind: give `Ctrl` or `Alt`, not both, an optional `Shift` and one \
                 key, spelled with this case: `A` to `Z`, `0` to `9` or one of {named}, \
                 such as \"Ctrl+Shift+K\"; a media key alone, one of {media}; or \"\" for \
                 none"
            )));
        }
        // A relative path would depend on the compositor's working directory.
        match self.unpacked.iter().find(|path| !path.is_absolute()) {
            Some(path) => Err(ConfigError::Validation(format!(
                "extensions.unpacked {:?} is not an absolute path, or one under `~`",
                path.display().to_string()
            ))),
            None => Ok(()),
        }
    }

    /// These extensions, with a leading `~` in `unpacked` expanded to `home`.
    ///
    /// The browser does not expand `~`. Only `~` and `~/` expand, as in
    /// `domicile`'s own argument; `~alice` is refused.
    fn at_home(self, home: Option<&Path>) -> Result<ExtensionsConfig, ConfigError> {
        self.unpacked
            .into_iter()
            .map(|path| under_home(path, home))
            .collect::<Result<_, _>>()
            .map(|unpacked| ExtensionsConfig { unpacked, ..self })
    }
}

/// `path` with a leading `~` component replaced by `home`.
fn under_home(path: PathBuf, home: Option<&Path>) -> Result<PathBuf, ConfigError> {
    match (path.strip_prefix("~"), home) {
        // Collecting the components drops the trailing `/` from a bare `~`.
        (Ok(rest), Some(home)) => Ok(home.join(rest).components().collect()),
        (Ok(_), None) => Err(ConfigError::Validation(format!(
            "extensions.unpacked {:?} starts at a home directory and HOME is not \
             set, so there is nowhere for it to start",
            path.display().to_string()
        ))),
        (Err(_), _) if path.to_string_lossy().starts_with('~') => {
            Err(ConfigError::Validation(format!(
                "extensions.unpacked {:?} is under another user's home, which is not \
                 expanded; only `~` and `~/` are, so write that home out",
                path.display().to_string()
            )))
        }
        (Err(_), _) => Ok(path),
    }
}

/// What a screen reader, such as Orca, may do. See
/// `docs/SHELL-CONFIG.md#accessibility`.
// `PartialEq` lets a reload detect a change; see the compositor's
// `Restatement`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct AccessibilityConfig {
    /// Whether a screen reader hears every key and takes those of its own
    /// commands, such as Insert+T. It hears passwords too, though nothing
    /// while the desktop is locked, and so could another program that poses as
    /// the reader while none runs. Off by default. A reader asks as it starts,
    /// so start it again after turning this on.
    pub screen_reader_keys: bool,
}

/// Agents that drive the desktop, such as Claude Code. See
/// `docs/AGENTS.md`.
// `PartialEq` lets a reload detect a change; see the compositor's
// `Restatement`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct AgentsConfig {
    /// Whether agents on the web, such as claude.ai, can reach the desktop
    /// through Domicile's relay: while it is set, the compositor runs
    /// `domicile mcp --relay`. Each agent still signs in only once the user
    /// allows it on the desktop, and asks before it uses anything. Off by
    /// default. See
    /// `docs/AGENTS.md#agents-on-the-web`.
    pub web: bool,
    /// Whether a script, such as a Playwright one, can drive the desktop's
    /// browser windows over the DevTools Protocol, through `domicile
    /// debug-pipe`. It asks as an agent does, but reads more than one: the
    /// cookies of every site you are signed in to. Off by default. See
    /// `docs/PLAYWRIGHT.md`.
    pub debugging: bool,
}

/// What applications are told not to do, through the
/// `org.freedesktop.impl.portal.Lockdown` portal. Every switch defaults to
/// off.
///
/// Applications enforce these themselves; the compositor only reports them.
/// See `docs/SHELL-CONFIG.md#lockdown`.
// `PartialEq` lets a reload detect a change; see the compositor's
// `Restatement`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct LockdownConfig {
    pub disable_printing: bool,
    pub disable_save_to_disk: bool,
    pub disable_application_handlers: bool,
    pub disable_location: bool,
    pub disable_camera: bool,
    pub disable_microphone: bool,
    pub disable_sound_output: bool,
}

/// Installed Electron apps that run on the desktop's engine instead of the
/// Electron they ship. See `docs/architecture/ELECTRON-APPS.md`.
// `PartialEq` lets a reload detect a change; see the compositor's
// `Restatement`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct ElectronConfig {
    /// Desktop file ids, as `slack.desktop`. Whatever starts one of these
    /// entries (the launcher, a link, a notification) runs it with
    /// `domicile open --electron`. An app the engine can't run doesn't open,
    /// and a notification says why.
    pub apps: Vec<String>,
}

impl ElectronConfig {
    fn validate(&self) -> Result<(), ConfigError> {
        match self
            .apps
            .iter()
            .find(|app| app.is_empty() || app.contains('/'))
        {
            Some(app) => Err(ConfigError::Validation(format!(
                "electron.apps holds {app:?}, which is no desktop file id; name the entry \
                 as `slack.desktop`"
            ))),
            None => Ok(()),
        }
    }
}

/// Spell checking in pages: in browser windows, web apps and Electron apps.
// `PartialEq` lets a reload detect a change; see the compositor's
// `Restatement`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct SpellcheckConfig {
    /// Underlines misspelled words in text fields and suggests corrections.
    pub enabled: bool,
    /// The languages words are checked in, as language tags such as `en-US`.
    /// A word spelled right in any of them passes.
    pub languages: Vec<String>,
}

impl Default for SpellcheckConfig {
    fn default() -> Self {
        SpellcheckConfig {
            enabled: true,
            languages: vec!["en-US".to_string()],
        }
    }
}

impl SpellcheckConfig {
    fn validate(&self) -> Result<(), ConfigError> {
        let not_a_tag = self.languages.iter().find(|language| {
            language.is_empty()
                || !language
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-')
        });
        match (not_a_tag, self.languages.is_empty()) {
            (Some(language), _) => Err(ConfigError::Validation(format!(
                "spellcheck.languages holds {language:?}, which is not a language tag such as \
                 \"en-US\""
            ))),
            (None, true) => Err(ConfigError::Validation(
                "spellcheck.languages is empty; set spellcheck.enabled to false to stop \
                 checking spelling"
                    .into(),
            )),
            (None, false) => Ok(()),
        }
    }
}

/// The full compositor configuration.
#[derive(Debug, Clone, Default, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct Config {
    pub accessibility: AccessibilityConfig,
    pub agents: AgentsConfig,
    pub browser: BrowserConfig,
    pub electron: ElectronConfig,
    pub extensions: ExtensionsConfig,
    pub files: FilesConfig,
    pub idle: IdleConfig,
    pub input: InputConfig,
    pub lock: LockConfig,
    pub lockdown: LockdownConfig,
    pub output: OutputConfig,
    pub spellcheck: SpellcheckConfig,
    pub startup: StartupConfig,
    /// The terminal applications such as htop and vim run in
    /// (`Terminal=true` in their desktop entries): its argv, which the
    /// application's own follows, as `["kitty", "--"]` or `["foot"]`. The
    /// launcher and `domicile open` offer such applications only when it is
    /// set, and a shell's terminal key opens it. Unset, there is no terminal.
    pub terminal: Option<Vec<String>>,
    pub theme: ThemeConfig,
    /// The shell `domicile` runs when given none: a path or a package, as
    /// `domicile load-shell` takes. The compositor ignores it.
    pub shell: Option<String>,
    /// The values of the options the shell declares, by key. The compositor
    /// sends them to the shell without reading them. See
    /// `docs/WRITING-A-SHELL.md#options`.
    pub shell_options: serde_json::Map<String, serde_json::Value>,
    /// Where editors find this file's JSON Schema. Domicile ignores it.
    #[serde(rename = "$schema")]
    pub schema: Option<String>,
}

impl Config {
    /// Parse a config from JSON text, applying defaults and validating it.
    pub fn parse(text: &str) -> Result<Config, ConfigError> {
        Config::parse_at_home(text, home_directory().as_deref())
    }

    /// [`Config::parse`], with the home directory given rather than read.
    fn parse_at_home(text: &str, home: Option<&Path>) -> Result<Config, ConfigError> {
        // `to_string` keeps serde_json's line, column and key name.
        let parsed: Config =
            serde_json::from_str(text).map_err(|e| ConfigError::Parse(e.to_string()))?;
        Config::settled(parsed, home)
    }

    /// [`Config::parse`] on JSON already parsed.
    pub fn from_value(value: serde_json::Value) -> Result<Config, ConfigError> {
        let parsed: Config =
            serde_json::from_value(value).map_err(|e| ConfigError::Parse(e.to_string()))?;
        Config::settled(parsed, home_directory().as_deref())
    }

    /// A config as it was written, with its paths taken from `home` and
    /// validated.
    fn settled(parsed: Config, home: Option<&Path>) -> Result<Config, ConfigError> {
        parsed.extensions.at_home(home).and_then(|extensions| {
            let config = Config {
                extensions,
                ..parsed
            };
            config.validate().map(|()| config)
        })
    }

    /// Read and parse a config from a file.
    pub fn load(path: impl AsRef<Path>) -> Result<Config, ConfigError> {
        let path = path.as_ref();
        let text = std::fs::read_to_string(path).map_err(|e| ConfigError::Io {
            path: path.display().to_string(),
            message: e.to_string(),
        })?;
        // Add the path to parse errors; the read error above already has it.
        Config::parse(&text).map_err(|why| ConfigError::At {
            path: path.display().to_string(),
            why: Box::new(why),
        })
    }

    /// Refuses a NUL in any setting. Most of them end up in a C string (xkb's,
    /// PAM's, the engine's), which can't hold one.
    ///
    /// A shell's own options are its business.
    fn refuse_nuls(&self) -> Result<(), ConfigError> {
        let written = serde_json::to_value(self).expect("a config is JSON");
        let found = written
            .as_object()
            .expect("a config is an object")
            .iter()
            .filter(|(section, _)| *section != "shell_options")
            .find_map(|(section, value)| {
                nul_in(value).map(|at| format!("{section}{at} holds a NUL character"))
            });
        match found {
            Some(why) => Err(ConfigError::Validation(why)),
            None => Ok(()),
        }
    }

    /// Validation the deserializer cannot express.
    fn validate(&self) -> Result<(), ConfigError> {
        self.refuse_nuls()?;
        self.browser.validate()?;
        self.electron.validate()?;
        self.extensions.validate()?;
        self.idle.validate()?;
        self.input.validate()?;
        self.lock.validate()?;
        self.spellcheck.validate()?;
        self.startup.validate()?;
        if self.terminal.as_ref().is_some_and(Vec::is_empty) {
            return Err(ConfigError::Validation(
                "terminal is empty, which names no program to run; leave it out for no terminal"
                    .to_string(),
            ));
        }
        self.theme.validate()?;
        self.output.validate()
    }
}

/// Where under `value` a string or a name holds a NUL, as the config spells
/// the path.
fn nul_in(value: &serde_json::Value) -> Option<String> {
    match value {
        serde_json::Value::String(text) => text.contains('\0').then(String::new),
        serde_json::Value::Array(items) => items
            .iter()
            .enumerate()
            .find_map(|(index, item)| nul_in(item).map(|at| format!("[{index}]{at}"))),
        serde_json::Value::Object(fields) => fields.iter().find_map(|(name, field)| {
            if name.contains('\0') {
                Some(format!(".{name:?}"))
            } else {
                nul_in(field).map(|at| format!(".{name}{at}"))
            }
        }),
        _ => None,
    }
}

/// The home directory `~` expands to: `HOME`, which the compositor also
/// indexes for the launcher.
fn home_directory() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from)
}

/// A config as its file holds it, and parsed.
///
/// The JSON is kept so temporary changes can be laid over it
/// ([`ConfigStore::set_override`]).
#[derive(Debug, Clone)]
pub struct Written {
    value: serde_json::Value,
    config: Config,
}

impl Default for Written {
    /// No config file: no keys, every default.
    fn default() -> Self {
        Written {
            value: serde_json::Value::Object(serde_json::Map::new()),
            config: Config::default(),
        }
    }
}

impl Written {
    /// A config from JSON text, applying defaults and validating it.
    pub fn parse(text: &str) -> Result<Written, ConfigError> {
        let config = Config::parse(text)?;
        let value = serde_json::from_str(text).map_err(|e| ConfigError::Parse(e.to_string()))?;
        Ok(Written { value, config })
    }

    /// Read and parse a config from a file.
    pub fn load(path: impl AsRef<Path>) -> Result<Written, ConfigError> {
        let path = path.as_ref();
        let text = std::fs::read_to_string(path).map_err(|e| ConfigError::Io {
            path: path.display().to_string(),
            message: e.to_string(),
        })?;
        // Add the path to parse errors; the read error above already has it.
        Written::parse(&text).map_err(|why| ConfigError::At {
            path: path.display().to_string(),
            why: Box::new(why),
        })
    }

    /// [`load`](Self::load), or the defaults when there is no file.
    pub fn load_if_there(path: impl AsRef<Path>) -> Result<Written, ConfigError> {
        match path.as_ref().try_exists() {
            Ok(false) => Ok(Written::default()),
            Ok(true) | Err(_) => Written::load(path),
        }
    }

    /// The parsed config.
    pub fn config(&self) -> &Config {
        &self.config
    }

    /// The config's own keys as JSON text, without the defaults.
    pub fn to_json(&self) -> String {
        self.value.to_string()
    }
}

/// Holds the live configuration, applies hot-reloads, and lays temporary
/// changes over the config as written.
///
/// A reload replaces the live config only when the new one is valid.
/// Otherwise the previous config stays and the error is kept in
/// [`last_error`](ConfigStore::last_error), so a bad write cannot crash the
/// compositor.
#[derive(Debug, Clone)]
pub struct ConfigStore {
    written: serde_json::Value,
    overrides: Vec<ConfigOverride>,
    current: Config,
    system_keyboard: Option<SystemKeyboard>,
    last_error: Option<ConfigError>,
}

impl ConfigStore {
    pub fn new(initial: Written) -> Self {
        ConfigStore {
            written: initial.value,
            overrides: Vec::new(),
            current: initial.config,
            system_keyboard: None,
            last_error: None,
        }
    }

    /// Takes up the keyboard the computer was set up with, which the live
    /// config types on where the file and the temporary changes set no
    /// layout.
    pub fn set_system_keyboard(&mut self, keyboard: SystemKeyboard) {
        self.system_keyboard = Some(keyboard);
        self.current = self
            .config_of(&overrides::overridden(&self.written, &self.overrides))
            .expect("the live config was valid when it was taken up");
    }

    /// The live configuration: the file's, with the temporary changes.
    pub fn current(&self) -> &Config {
        &self.current
    }

    /// The error from the most recent failed reload, if the last reload failed.
    pub fn last_error(&self) -> Option<&ConfigError> {
        self.last_error.as_ref()
    }

    /// The temporary changes, in the order they were made.
    pub fn overrides(&self) -> Vec<ConfigOverride> {
        self.overrides.clone()
    }

    /// The file's configuration, without the temporary changes.
    pub fn written(&self) -> Config {
        self.config_of(&self.written)
            .expect("the file was valid when it was read")
    }

    /// What the file has at `path`, under any temporary change: `null` where
    /// it has nothing.
    pub fn written_at(&self, path: &[ConfigKey]) -> serde_json::Value {
        overrides::value_at(&self.written, path)
            .cloned()
            .unwrap_or(serde_json::Value::Null)
    }

    /// Lays `value` over the config at `path` until the desktop stops, a
    /// reload changes what the file has there, or
    /// [`reset_overrides`](ConfigStore::reset_overrides). `null` takes the
    /// setting back to its default. A value the config already has there,
    /// under the other changes, ends the change instead. Refused, changing nothing, when the config would
    /// refuse the result, or when an index in `path` is more than one past
    /// the end of its list.
    pub fn set_override(
        &mut self,
        path: Vec<ConfigKey>,
        value: serde_json::Value,
    ) -> Result<(), ConfigError> {
        let mut overrides: Vec<ConfigOverride> = self
            .overrides
            .iter()
            .filter(|change| !change.path.starts_with(&path))
            .cloned()
            .collect();
        // Compared with the file under the other changes, so a change under
        // an earlier change of a section above it stays.
        let without = overrides::overridden(&self.written, &overrides);
        overrides::within_reach(&without, &path).map_err(ConfigError::Validation)?;
        let unchanged =
            overrides::value_at(&without, &path).unwrap_or(&serde_json::Value::Null) == &value;
        if !unchanged {
            overrides.push(ConfigOverride { path, value });
        }
        self.take_up(overrides)
    }

    /// Ends the temporary changes at or under each of `paths`.
    pub fn reset_overrides(&mut self, paths: &[Vec<ConfigKey>]) -> Result<(), ConfigError> {
        let overrides = self
            .overrides
            .iter()
            .filter(|change| !paths.iter().any(|path| change.path.starts_with(path)))
            .cloned()
            .collect();
        self.take_up(overrides)
    }

    /// Makes `overrides` the temporary changes, if the config they make is
    /// valid.
    fn take_up(&mut self, overrides: Vec<ConfigOverride>) -> Result<(), ConfigError> {
        self.current = self.config_of(&overrides::overridden(&self.written, &overrides))?;
        self.overrides = overrides;
        Ok(())
    }

    /// `written` parsed, on the system's keyboard where it sets none.
    fn config_of(&self, written: &serde_json::Value) -> Result<Config, ConfigError> {
        Config::from_value(written.clone())
            .map(|config| typed_on_the_systems(config, written, self.system_keyboard.as_ref()))
    }

    /// Attempt to replace the live config from JSON text.
    pub fn reload_from_str(&mut self, text: &str) -> Result<(), ConfigError> {
        self.apply(Written::parse(text))
    }

    /// Attempt to replace the live config from a file on disk.
    pub fn reload_from_path(&mut self, path: impl AsRef<Path>) -> Result<(), ConfigError> {
        self.apply(Written::load(path))
    }

    /// Takes up a reloaded file. A temporary change whose setting the file
    /// changed ends, as does one inside a list's entry that is no longer the
    /// same, one past the end of a list the file shortened, and every one
    /// when together they no longer make a valid config.
    fn apply(&mut self, result: Result<Written, ConfigError>) -> Result<(), ConfigError> {
        match result {
            Ok(written) => {
                // In order, so a change still reaches the list it adds to
                // when the file shortened it only by what earlier changes put
                // back.
                let kept = self.overrides.iter().fold(Vec::new(), |mut kept, change| {
                    let alike = overrides::value_at(&self.written, &change.path)
                        == overrides::value_at(&written.value, &change.path);
                    let same_entry = overrides::entry_of(&self.written, &change.path)
                        == overrides::entry_of(&written.value, &change.path);
                    let reached = overrides::within_reach(
                        &overrides::overridden(&written.value, &kept),
                        &change.path,
                    )
                    .is_ok();
                    if alike && same_entry && reached {
                        kept.push(change.clone());
                    }
                    kept
                });
                self.written = written.value;
                self.last_error = None;
                if self.take_up(kept).is_err() {
                    self.overrides.clear();
                    self.current = self.written();
                }
                Ok(())
            }
            Err(err) => {
                self.last_error = Some(err.clone());
                Err(err)
            }
        }
    }
}

/// How long a config file must go unchanged before a watcher reloads it.
const SETTLE: Duration = Duration::from_millis(100);

/// Watches a config file and sends a parsed [`Written`] or [`ConfigError`] on
/// `rx` after each burst of changes, once the file has settled. Pass the
/// results to [`ConfigStore::apply_watch`].
///
/// One save is several changes. A save that truncates before writing can send
/// the empty file's parse error before the saved config, so apply the last
/// result of a burst.
///
/// Keep the whole struct alive while reading `rx`. The OS watcher owns the
/// sender, so dropping it closes the channel and `recv` returns `Err` with no
/// other sign. In edition 2021 a `move` closure that names `watcher.rx`
/// captures only that field; write `let watcher = watcher;` inside the closure
/// to move the whole struct.
pub struct ConfigWatcher {
    _watcher: Arc<Mutex<Watching>>,
    pub rx: std::sync::mpsc::Receiver<Result<Written, ConfigError>>,
}

/// The OS watcher, and the folders it watches.
struct Watching {
    watcher: notify::RecommendedWatcher,
    folders: Vec<PathBuf>,
}

impl Watching {
    /// Watch the folder of each of `paths`: editors often save by atomic
    /// rename, which a watch on the file itself can miss.
    fn follow(&mut self, paths: &[PathBuf]) -> Result<(), ConfigError> {
        use notify::Watcher;

        for path in paths {
            let folder = match path.parent() {
                Some(folder) if folder != Path::new("") => folder,
                _ => Path::new("."),
            };
            if !self.folders.iter().any(|watched| watched == folder) {
                self.watcher
                    .watch(folder, notify::RecursiveMode::NonRecursive)
                    .map_err(|e| ConfigError::Io {
                        path: folder.display().to_string(),
                        message: e.to_string(),
                    })?;
                self.folders.push(folder.to_path_buf());
            }
        }
        Ok(())
    }
}

/// `path`, and while it is a link, each file it leads to, as home-manager's
/// and a dotfiles folder's do: an edit to any of them changes what it holds.
///
/// Each is in its folder's canonical path: a folder watched by two spellings
/// reports its events by only one.
pub fn linked_files(path: &Path) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    let mut next = Some(in_its_folder(path));
    // One met before is a loop of links.
    while let Some(path) = next.filter(|path| !paths.contains(path)) {
        next = std::fs::read_link(&path)
            .ok()
            .map(|target| in_its_folder(&path.with_file_name(target)));
        paths.push(path);
    }
    paths
}

/// `path` with its folder's links resolved, or as it is if its folder is
/// missing.
fn in_its_folder(path: &Path) -> PathBuf {
    match (path.parent().map(Path::canonicalize), path.file_name()) {
        (Some(Ok(folder)), Some(name)) => folder.join(name),
        _ => path.to_path_buf(),
    }
}

/// Begin watching `path` for changes, and while it is a link, the files it
/// leads to. The link is followed again on each change, as it may lead
/// elsewhere.
pub fn watch(path: impl AsRef<Path>) -> Result<ConfigWatcher, ConfigError> {
    use notify::Watcher;

    let path = path.as_ref().to_path_buf();
    let first = linked_files(&path);
    let files = Arc::new(Mutex::new(first.clone()));

    let (tx, rx) = std::sync::mpsc::channel();
    let (changed, heard) = std::sync::mpsc::channel();
    // Changes only: a reload's own read is an access event, which would set off
    // the next reload and spin forever.
    let changes = notify::Config::default().with_event_kinds(notify::EventKindMask::CORE);
    let watched = Arc::clone(&files);
    let watcher = notify::RecommendedWatcher::new(
        move |res: notify::Result<notify::Event>| {
            // The folders hold other files, whose writes would hold off a
            // reload until they stop.
            let config_changed = res.is_ok_and(|event| {
                let watched = watched.lock().unwrap();
                event.paths.iter().any(|touched| watched.contains(touched))
            });
            if config_changed {
                // Fails only once the caller has dropped `rx`, when there is
                // no one left to reload for.
                let _ = changed.send(());
            }
        },
        changes,
    )
    .map_err(|e| ConfigError::Io {
        path: path.display().to_string(),
        message: e.to_string(),
    })?;
    let mut watching = Watching {
        watcher,
        folders: Vec::new(),
    };
    // Without `files`' lock, which an event under way may be waiting for.
    watching.follow(&first)?;
    let watching = Arc::new(Mutex::new(watching));

    // Ends when the OS watcher drops `changed` or the caller drops `rx`, so it
    // must not keep the OS watcher itself.
    let following = Arc::downgrade(&watching);
    std::thread::spawn(move || {
        while heard.recv().is_ok() {
            // A save truncates, then writes. Reloading between the two reads an
            // empty file, so wait for the file to settle.
            while heard.recv_timeout(SETTLE).is_ok() {}
            let Some(watching) = following.upgrade() else {
                return;
            };
            // Before the reload, which then misses no edit after it.
            let now = linked_files(&path);
            let followed = watching.lock().unwrap().follow(&now);
            drop(watching);
            *files.lock().unwrap() = now;
            if tx
                .send(followed.and_then(|()| Written::load(&path)))
                .is_err()
            {
                return;
            }
        }
    });

    Ok(ConfigWatcher {
        _watcher: watching,
        rx,
    })
}

impl ConfigStore {
    /// Apply a reload result delivered by a [`ConfigWatcher`].
    pub fn apply_watch(&mut self, result: Result<Written, ConfigError>) -> Result<(), ConfigError> {
        self.apply(result)
    }
}

#[cfg(test)]
mod tests {
    use std::path::{Path, PathBuf};

    use super::{Config, ConfigError};

    const HOME: &str = "/home/you";

    fn unpacked(path: &str, home: Option<&Path>) -> Result<Vec<PathBuf>, ConfigError> {
        Config::parse_at_home(
            &format!(r#"{{ "extensions": {{ "unpacked": [{path:?}] }} }}"#),
            home,
        )
        .map(|config| config.extensions.unpacked)
    }

    #[test]
    fn a_tilde_in_an_unpacked_extension_is_the_home_directory() {
        for (written, meant) in [
            ("~/src/my-extension", "/home/you/src/my-extension"),
            ("~", "/home/you"),
        ] {
            assert_eq!(
                unpacked(written, Some(Path::new(HOME))),
                Ok(vec![PathBuf::from(meant)]),
                "{written}"
            );
        }
    }

    #[test]
    fn refuses_a_tilde_with_no_home_to_stand_for() {
        let err = unpacked("~/src/my-extension", None).unwrap_err();
        let ConfigError::Validation(message) = &err else {
            panic!("got {err:?}");
        };
        assert!(message.contains("~/src/my-extension"), "{message}");
        assert!(message.contains("HOME"), "{message}");
    }
}
