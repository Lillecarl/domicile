//! `org.freedesktop.impl.portal.Settings`, so Wayland clients follow the
//! desk's theme.
//!
//! GTK, Qt, Electron and Firefox read `color-scheme` from the
//! `org.freedesktop.appearance` namespace and follow its `SettingChanged`
//! signal. Theme changes are announced once every shell has captured its
//! wipe's start frame (see `domicile_host::theme_turnover`). `accent-color`,
//! `contrast` and `reduced-motion` come from the config's `theme` section and
//! change on reload. `org.gnome.desktop.interface` repeats the color scheme
//! and motion for GTK 3, and carries the icon theme, which shells read too,
//! and the cursor and fonts. `com.domicile_desktop.appearance` carries the
//! shell's `theme` option, so Domicile's own apps are restyled with it.

use std::collections::HashMap;

use domicile_config::{AccentColor, Config, Contrast, CursorThemeName, ThemeConfig};
use domicile_host::Appearances;
use domicile_protocol::{CursorHiding, CursorTheme, Theme};
use zbus::object_server::SignalEmitter;
use zbus::{OwnedVariant, Variant};

/// The standard namespace toolkits read the color scheme from.
const NAMESPACE: &str = "org.freedesktop.appearance";

/// The color scheme key in [`NAMESPACE`] and [`INTERFACE`].
const COLOR_SCHEME: &str = "color-scheme";

/// GNOME's interface settings, where GTK reads the icon theme, cursor and
/// fonts.
const INTERFACE: &str = "org.gnome.desktop.interface";

/// The icon theme key in [`INTERFACE`].
const ICON_THEME: &str = "icon-theme";

/// The cursor and font keys in [`INTERFACE`].
const CURSOR_THEME: &str = "cursor-theme";
const CURSOR_SIZE: &str = "cursor-size";
const FONT_NAME: &str = "font-name";
const MONOSPACE_FONT_NAME: &str = "monospace-font-name";

/// How large GTK draws text, as a factor, in [`INTERFACE`].
const TEXT_SCALING_FACTOR: &str = "text-scaling-factor";

/// GNOME's animation switch in [`INTERFACE`], the inverse of `reduced-motion`.
const ENABLE_ANIMATIONS: &str = "enable-animations";

/// The theme every icon theme inherits, signaled when the config's is unset.
const HICOLOR: &str = "hicolor";

/// Domicile's own namespace, for its apps.
const DOMICILE: &str = "com.domicile_desktop.appearance";

/// The shell's token overrides in [`DOMICILE`], as JSON text.
const THEME_OVERRIDES: &str = "theme-overrides";

/// What a client falls back to without a cursor or font setting, signaled
/// when the config's is unset: XCursor's `default` theme, and GTK's size and
/// fonts.
const DEFAULT_CURSOR_THEME: &str = "default";
const DEFAULT_CURSOR_SIZE: u16 = 24;
const DEFAULT_FONT_NAME: &str = "Sans 10";
const DEFAULT_MONOSPACE_FONT_NAME: &str = "Monospace 10";

/// The `org.freedesktop.impl.portal.Settings` version implemented. Version 2
/// adds `ReadOne`.
const INTERFACE_VERSION: u32 = 2;

/// The portal's `color-scheme` value for a theme.
///
/// The spec defines 0 as no preference, 1 as dark and 2 as light. Do not
/// replace this with a cast: `Theme` lists dark first, so a cast gives 0.
pub fn color_scheme(theme: Theme) -> u32 {
    match theme {
        Theme::Dark => 1,
        Theme::Light => 2,
    }
}

/// Whether a `ReadAll` for `requested` includes `namespace`.
///
/// Matches whole dotted components by prefix, so `org.freedesktop` matches
/// `org.freedesktop.appearance` and `org.freedesktop.appear` does not. A name
/// may end in `.*`, as GTK's does. An empty list, or an empty name in one,
/// matches everything.
fn wants(namespace: &str, requested: &[String]) -> bool {
    requested.is_empty()
        || requested.iter().any(|asked| {
            let prefix = asked.strip_suffix(".*").unwrap_or(asked);
            prefix.is_empty()
                || namespace == prefix
                || namespace
                    .strip_prefix(prefix)
                    .is_some_and(|rest| rest.starts_with('.'))
        })
}

/// The config's `shell_options.theme` as JSON text: the token overrides a shell
/// with an `option.theme` applies to its page. Not read here, since only the
/// shell declares what its options are; an app ignores one that is no theme.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ThemeOverrides(String);

impl Default for ThemeOverrides {
    /// No overrides.
    fn default() -> Self {
        ThemeOverrides("{}".into())
    }
}

impl From<&Config> for ThemeOverrides {
    fn from(config: &Config) -> Self {
        config
            .shell_options
            .get("theme")
            .map_or_else(ThemeOverrides::default, |theme| {
                ThemeOverrides(theme.to_string())
            })
    }
}

impl ThemeOverrides {
    fn served(&self) -> Setting {
        (
            DOMICILE,
            THEME_OVERRIDES,
            OwnedVariant::try_from(Variant::from(self.0.as_str()))
                .expect("a string holds no file descriptors"),
        )
    }
}

/// The config's `theme` keys besides `mode`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Appearance {
    pub accent_color: Option<AccentColor>,
    pub contrast: Contrast,
    pub reduced_motion: bool,
    pub icon_theme: Option<String>,
    pub cursor_theme: Option<CursorThemeName>,
    pub cursor_size: Option<u16>,
    pub cursor_hide_after_ms: Option<u32>,
    pub cursor_hide_when_typing: bool,
    pub font_name: Option<String>,
    pub monospace_font_name: Option<String>,
    pub text_scale_percent: Option<u16>,
}

impl From<&ThemeConfig> for Appearance {
    fn from(theme: &ThemeConfig) -> Self {
        Appearance {
            accent_color: theme.accent_color,
            contrast: theme.contrast,
            reduced_motion: theme.reduced_motion,
            icon_theme: theme.icon_theme.clone(),
            cursor_theme: theme.cursor_theme.clone(),
            cursor_size: theme.cursor_size,
            cursor_hide_after_ms: theme.cursor_hide_after_ms,
            cursor_hide_when_typing: theme.cursor_hide_when_typing,
            font_name: theme.font_name.clone(),
            monospace_font_name: theme.monospace_font_name.clone(),
            text_scale_percent: theme.text_scale_percent,
        }
    }
}

/// The same keys for the shell in each theme, which follows them too. The
/// icon theme reaches shells through this portal instead.
impl From<&Appearance> for Appearances {
    fn from(appearance: &Appearance) -> Self {
        let in_theme = |theme| domicile_protocol::Appearance {
            accent_color: appearance
                .accent_color
                .map(|AccentColor([r, g, b])| format!("#{r:02x}{g:02x}{b:02x}")),
            high_contrast: appearance.contrast == Contrast::High,
            reduced_motion: appearance.reduced_motion,
            cursor: cursor_theme(theme, appearance),
            cursor_hiding: cursor_hiding(appearance),
        };
        Appearances {
            dark: in_theme(Theme::Dark),
            light: in_theme(Theme::Light),
        }
    }
}

/// The cursor theme's name in `theme`, if the config sets one.
fn cursor_theme_name(theme: Theme, appearance: &Appearance) -> Option<&str> {
    appearance
        .cursor_theme
        .as_ref()
        .map(|name| name.in_mode(theme))
}

/// The pointer theme for the browser process in `theme`, or `None` for its
/// own art when the config sets neither key. A key left out is what a client
/// falls back to.
fn cursor_theme(theme: Theme, appearance: &Appearance) -> Option<CursorTheme> {
    match (cursor_theme_name(theme, appearance), appearance.cursor_size) {
        (None, None) => None,
        (name, size) => Some(CursorTheme {
            name: name.unwrap_or(DEFAULT_CURSOR_THEME).into(),
            size: size.unwrap_or(DEFAULT_CURSOR_SIZE),
        }),
    }
}

/// When the browser process hides the pointer, or `None` to never hide it.
/// The same in both modes.
fn cursor_hiding(appearance: &Appearance) -> Option<CursorHiding> {
    match (
        appearance.cursor_hide_after_ms,
        appearance.cursor_hide_when_typing,
    ) {
        (None, false) => None,
        (after_ms, when_typing) => Some(CursorHiding {
            after_ms,
            when_typing,
        }),
    }
}

/// The `Settings` backend object, serving [`NAMESPACE`], [`INTERFACE`] and
/// [`DOMICILE`].
///
/// Other keys are left to the next backend rather than answered with
/// invented values.
#[derive(Clone)]
pub struct Settings {
    pub theme: Theme,
    pub appearance: Appearance,
    pub overrides: ThemeOverrides,
}

/// What `config` sets.
impl From<&Config> for Settings {
    fn from(config: &Config) -> Self {
        Settings {
            theme: config.theme.mode,
            appearance: Appearance::from(&config.theme),
            overrides: ThemeOverrides::from(config),
        }
    }
}

impl Settings {
    /// Every key served and its value.
    fn served(&self) -> Vec<Setting> {
        let mut served = values(self.theme, &self.appearance);
        served.push(self.overrides.served());
        served
    }
}

#[zbus::interface(name = "org.freedesktop.impl.portal.Settings")]
impl Settings {
    /// All settings in the requested namespaces.
    fn read_all(&self, namespaces: Vec<String>) -> HashMap<String, HashMap<String, OwnedVariant>> {
        let mut read: HashMap<String, HashMap<String, OwnedVariant>> = HashMap::new();
        for (namespace, key, value) in self.served() {
            if wants(namespace, &namespaces) {
                read.entry(namespace.to_string())
                    .or_default()
                    .insert(key.to_string(), value);
            }
        }
        read
    }

    /// One setting (interface version 2).
    fn read_one(&self, namespace: &str, key: &str) -> zbus::fdo::Result<OwnedVariant> {
        self.served()
            .into_iter()
            .find(|(served_namespace, served_key, _)| {
                namespace == *served_namespace && key == *served_key
            })
            .map(|(_, _, value)| value)
            // Return an error so xdg-desktop-portal asks the next backend;
            // it moves on after any error. The spec names
            // `org.freedesktop.portal.Error.NotFound`, but the frontend does
            // not distinguish error names and `zbus::fdo::Error` lacks it.
            .ok_or_else(|| {
                zbus::fdo::Error::UnknownProperty(format!(
                    "{namespace} {key} is not a setting this desktop has"
                ))
            })
    }

    /// Version 1's name for [`Self::read_one`], still called by older
    /// frontends.
    fn read(&self, namespace: &str, key: &str) -> zbus::fdo::Result<OwnedVariant> {
        self.read_one(namespace, key)
    }

    #[zbus(signal)]
    async fn setting_changed(
        emitter: &SignalEmitter<'_>,
        namespace: &str,
        key: &str,
        value: Variant<'_>,
    ) -> zbus::Result<()>;

    #[zbus(property(emits_changed_signal = "const"), name = "version")]
    fn version(&self) -> u32 {
        INTERFACE_VERSION
    }
}

/// Stores `theme` and `appearance`, then signals every key that moved.
pub fn changed(
    served: &zbus::object_server::InterfaceRef<Settings>,
    theme: Option<Theme>,
    appearance: Option<Appearance>,
) -> zbus::Result<()> {
    // Store before signaling, and release the lock before the signals are
    // sent.
    let moved = {
        let mut settings = zbus::block_on(served.get_mut());
        let now_theme = theme.unwrap_or(settings.theme);
        let now_appearance = appearance.unwrap_or_else(|| settings.appearance.clone());
        let moved = moved(
            settings.theme,
            &settings.appearance,
            now_theme,
            &now_appearance,
        );
        settings.theme = now_theme;
        settings.appearance = now_appearance;
        moved
    };
    for (namespace, key, value) in moved {
        zbus::block_on(Settings::setting_changed(
            served.signal_emitter(),
            namespace,
            key,
            Variant::from(value),
        ))?;
    }
    Ok(())
}

/// Stores `overrides`, then signals them if they moved.
pub fn overridden(
    served: &zbus::object_server::InterfaceRef<Settings>,
    overrides: ThemeOverrides,
) -> zbus::Result<()> {
    // Store before signaling, and release the lock before the signal is sent.
    let moved = {
        let mut settings = zbus::block_on(served.get_mut());
        let moved = settings.overrides != overrides;
        settings.overrides = overrides.clone();
        moved
    };
    if moved {
        let (namespace, key, value) = overrides.served();
        zbus::block_on(Settings::setting_changed(
            served.signal_emitter(),
            namespace,
            key,
            Variant::from(value),
        ))?;
    }
    Ok(())
}

/// A served setting: its namespace, key and value.
type Setting = (&'static str, &'static str, OwnedVariant);

/// Every key of the look and its value. The [`named`] keys are served only when
/// set.
fn values(theme: Theme, appearance: &Appearance) -> Vec<Setting> {
    let mut served = looks(theme, appearance);
    served.extend(gnome_looks(theme, appearance));
    served.extend(
        named(theme, appearance)
            .into_iter()
            .filter_map(|(key, set, _)| set.map(|value| (INTERFACE, key, value))),
    );
    served
}

/// Every key in [`NAMESPACE`] and its value.
fn looks(theme: Theme, appearance: &Appearance) -> Vec<Setting> {
    // The spec reads a channel outside 0 to 1 as no accent.
    let accent = appearance
        .accent_color
        .map_or((-1.0, -1.0, -1.0), |AccentColor([r, g, b])| {
            let channel = |byte: u8| f64::from(byte) / 255.0;
            (channel(r), channel(g), channel(b))
        });
    vec![
        (
            NAMESPACE,
            COLOR_SCHEME,
            OwnedVariant::from(color_scheme(theme)),
        ),
        (
            NAMESPACE,
            "accent-color",
            OwnedVariant::try_from(Variant::from(accent))
                .expect("doubles hold no file descriptors"),
        ),
        (
            NAMESPACE,
            "contrast",
            OwnedVariant::from(match appearance.contrast {
                Contrast::Normal => 0u32,
                Contrast::High => 1,
            }),
        ),
        (
            NAMESPACE,
            "reduced-motion",
            OwnedVariant::from(u32::from(appearance.reduced_motion)),
        ),
    ]
}

/// The keys in [`INTERFACE`] that GTK 3 reads instead of [`NAMESPACE`]'s.
fn gnome_looks(theme: Theme, appearance: &Appearance) -> [Setting; 2] {
    let scheme = match theme {
        Theme::Dark => "prefer-dark",
        Theme::Light => "prefer-light",
    };
    [
        (
            INTERFACE,
            COLOR_SCHEME,
            OwnedVariant::try_from(Variant::from(scheme))
                .expect("a string holds no file descriptors"),
        ),
        (
            INTERFACE,
            ENABLE_ANIMATIONS,
            OwnedVariant::from(!appearance.reduced_motion),
        ),
    ]
}

/// The keys in [`INTERFACE`] named by the config in `theme`, each with its
/// value when set and the value signaled when a reload unsets it.
fn named(
    theme: Theme,
    appearance: &Appearance,
) -> [(&'static str, Option<OwnedVariant>, OwnedVariant); 6] {
    let text = |name: &str| {
        OwnedVariant::try_from(Variant::from(name)).expect("a string holds no file descriptors")
    };
    let text_or = |key, set: &Option<String>, unset| (key, set.as_deref().map(text), text(unset));
    [
        text_or(ICON_THEME, &appearance.icon_theme, HICOLOR),
        (
            CURSOR_THEME,
            cursor_theme_name(theme, appearance).map(text),
            text(DEFAULT_CURSOR_THEME),
        ),
        (
            CURSOR_SIZE,
            appearance
                .cursor_size
                .map(|size| OwnedVariant::from(i32::from(size))),
            OwnedVariant::from(i32::from(DEFAULT_CURSOR_SIZE)),
        ),
        text_or(FONT_NAME, &appearance.font_name, DEFAULT_FONT_NAME),
        text_or(
            MONOSPACE_FONT_NAME,
            &appearance.monospace_font_name,
            DEFAULT_MONOSPACE_FONT_NAME,
        ),
        (
            TEXT_SCALING_FACTOR,
            appearance
                .text_scale_percent
                .map(|percent| OwnedVariant::from(f64::from(percent) / 100.0)),
            OwnedVariant::from(1.0),
        ),
    ]
}

/// The keys whose values differ between two looks, with their new values.
///
/// A [`named`] key the config stops setting is signaled as its unset value: a
/// client has no other way to hear that it went.
fn moved(was_theme: Theme, was: &Appearance, theme: Theme, now: &Appearance) -> Vec<Setting> {
    let signaled = |theme: Theme, appearance: &Appearance| {
        let mut signaled = looks(theme, appearance);
        signaled.extend(gnome_looks(theme, appearance));
        signaled.extend(
            named(theme, appearance)
                .into_iter()
                .map(|(key, set, unset)| (INTERFACE, key, set.unwrap_or(unset))),
        );
        signaled
    };
    signaled(was_theme, was)
        .into_iter()
        .zip(signaled(theme, now))
        .filter(|((_, _, before), (_, _, after))| before != after)
        .map(|(_, after)| after)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use domicile_config::{AccentColor, Contrast, CursorThemeName, PerModeCursorThemes};

    fn string(text: &str) -> OwnedVariant {
        OwnedVariant::try_from(Variant::from(text)).expect("a string")
    }

    fn value(settings: &Settings, key: &str) -> OwnedVariant {
        settings.read_one(NAMESPACE, key).expect("a setting")
    }

    #[test]
    fn the_look_is_read_from_the_config() {
        let settings = Settings {
            theme: Theme::Dark,
            appearance: Appearance {
                accent_color: Some(AccentColor([0xff, 0x33, 0])),
                contrast: Contrast::High,
                reduced_motion: true,
                ..Appearance::default()
            },
            overrides: ThemeOverrides::default(),
        };

        assert_eq!(
            <(f64, f64, f64)>::try_from(value(&settings, "accent-color")).expect("(ddd)"),
            (1.0, 0.2, 0.0)
        );
        assert_eq!(u32::try_from(value(&settings, "contrast")), Ok(1));
        assert_eq!(u32::try_from(value(&settings, "reduced-motion")), Ok(1));
        assert_eq!(settings.read_all(Vec::new())[NAMESPACE].len(), 4);
    }

    #[test]
    fn the_shells_theme_option_is_served_as_the_config_wrote_it() {
        let theme = r##"{"colors":{"background":"#101010"}}"##;
        let config = |options: &str| {
            Config::parse(&format!(r#"{{ "shell_options": {options} }}"#)).expect("a config")
        };
        let served = |overrides| {
            Settings {
                theme: Theme::Dark,
                appearance: Appearance::default(),
                overrides,
            }
            .read_one(DOMICILE, THEME_OVERRIDES)
            .expect("a setting")
        };

        assert_eq!(
            served(ThemeOverrides::from(&config(&format!(
                r#"{{ "theme": {theme} }}"#
            )))),
            string(theme)
        );
        assert_eq!(served(ThemeOverrides::from(&config("{}"))), string("{}"));
    }

    #[test]
    fn the_shell_is_told_the_same_look() {
        let told = Appearances::from(&Appearance {
            accent_color: Some(AccentColor([0xff, 0x33, 0x0a])),
            contrast: Contrast::High,
            reduced_motion: true,
            ..Appearance::default()
        })
        .dark;

        assert_eq!(
            told,
            domicile_protocol::Appearance {
                accent_color: Some("#ff330a".into()),
                high_contrast: true,
                reduced_motion: true,
                cursor: None,
                cursor_hiding: None,
            }
        );
    }

    #[test]
    fn the_browser_is_told_the_cursor_theme_and_size() {
        let told = Appearances::from(&Appearance {
            cursor_theme: Some(CursorThemeName::PerMode(PerModeCursorThemes {
                dark: "Bibata-Modern-Ice".into(),
                light: "Bibata-Modern-Classic".into(),
            })),
            cursor_size: Some(64),
            ..Appearance::default()
        });

        assert_eq!(
            (told.dark.cursor, told.light.cursor),
            (
                Some(CursorTheme {
                    name: "Bibata-Modern-Ice".into(),
                    size: 64,
                }),
                Some(CursorTheme {
                    name: "Bibata-Modern-Classic".into(),
                    size: 64,
                })
            )
        );
    }

    #[test]
    fn the_browser_is_told_when_to_hide_the_pointer_in_both_modes() {
        let hiding = CursorHiding {
            after_ms: Some(1000),
            when_typing: true,
        };
        let told = Appearances::from(&Appearance {
            cursor_hide_after_ms: Some(1000),
            cursor_hide_when_typing: true,
            ..Appearance::default()
        });
        let typing_only = Appearances::from(&Appearance {
            cursor_hide_when_typing: true,
            ..Appearance::default()
        })
        .dark;

        assert_eq!(
            (told.dark.cursor_hiding, told.light.cursor_hiding),
            (Some(hiding.clone()), Some(hiding))
        );
        assert_eq!(
            typing_only.cursor_hiding,
            Some(CursorHiding {
                after_ms: None,
                when_typing: true,
            })
        );
        assert_eq!(
            Appearances::from(&Appearance::default()).dark.cursor_hiding,
            None
        );
    }

    /// The browser fills in what the config leaves out as a client does.
    #[test]
    fn a_cursor_key_left_out_is_the_toolkit_default() {
        let theme_only = Appearances::from(&Appearance {
            cursor_theme: Some(CursorThemeName::Both("Adwaita".into())),
            ..Appearance::default()
        })
        .dark;
        let size_only = Appearances::from(&Appearance {
            cursor_size: Some(48),
            ..Appearance::default()
        })
        .dark;

        assert_eq!(
            theme_only.cursor,
            Some(CursorTheme {
                name: "Adwaita".into(),
                size: 24,
            })
        );
        assert_eq!(
            size_only.cursor,
            Some(CursorTheme {
                name: "default".into(),
                size: 48,
            })
        );
    }

    #[test]
    fn no_accent_is_the_specs_out_of_range_color() {
        let settings = Settings {
            theme: Theme::Dark,
            appearance: Appearance::default(),
            overrides: ThemeOverrides::default(),
        };

        assert_eq!(
            <(f64, f64, f64)>::try_from(value(&settings, "accent-color")).expect("(ddd)"),
            (-1.0, -1.0, -1.0)
        );
        assert_eq!(u32::try_from(value(&settings, "contrast")), Ok(0));
        assert_eq!(u32::try_from(value(&settings, "reduced-motion")), Ok(0));
    }

    #[test]
    fn a_new_look_changes_only_the_keys_that_moved() {
        let was = Appearance::default();
        let now = Appearance {
            reduced_motion: true,
            ..was.clone()
        };

        assert_eq!(
            moved(Theme::Dark, &was, Theme::Dark, &now),
            [
                (NAMESPACE, "reduced-motion", OwnedVariant::from(1u32)),
                (INTERFACE, ENABLE_ANIMATIONS, OwnedVariant::from(false)),
            ]
        );
        assert_eq!(
            moved(Theme::Dark, &was, Theme::Light, &was),
            [
                (NAMESPACE, COLOR_SCHEME, OwnedVariant::from(2u32)),
                (INTERFACE, COLOR_SCHEME, string("prefer-light")),
            ]
        );
    }

    #[test]
    fn the_icon_theme_is_gnomes_interface_setting() {
        let settings = Settings {
            theme: Theme::Dark,
            appearance: Appearance {
                icon_theme: Some("Papirus".into()),
                ..Appearance::default()
            },
            overrides: ThemeOverrides::default(),
        };

        assert_eq!(
            settings.read_one(INTERFACE, ICON_THEME),
            Ok(string("Papirus"))
        );
        assert_eq!(settings.read_all(Vec::new()).len(), 3);
    }

    #[test]
    fn no_icon_theme_is_left_to_the_next_backend() {
        let settings = Settings {
            theme: Theme::Dark,
            appearance: Appearance::default(),
            overrides: ThemeOverrides::default(),
        };

        assert!(settings.read_one(INTERFACE, ICON_THEME).is_err());
        assert!(!settings.read_all(vec![INTERFACE.to_string()])[INTERFACE].contains_key(ICON_THEME));
    }

    #[test]
    fn an_icon_theme_unset_by_a_reload_is_hicolor() {
        let was = Appearance::default();
        let now = Appearance {
            icon_theme: Some("Papirus".into()),
            ..Appearance::default()
        };

        assert_eq!(
            moved(Theme::Dark, &was, Theme::Dark, &now),
            [(INTERFACE, ICON_THEME, string("Papirus"))]
        );
        assert_eq!(
            moved(Theme::Dark, &now, Theme::Dark, &was),
            [(INTERFACE, ICON_THEME, string("hicolor"))]
        );
    }

    #[test]
    fn the_cursor_and_fonts_are_gnomes_interface_settings() {
        let settings = Settings {
            theme: Theme::Dark,
            appearance: Appearance {
                cursor_theme: Some(CursorThemeName::Both("Bibata-Modern-Ice".into())),
                cursor_size: Some(32),
                font_name: Some("Inter 11".into()),
                monospace_font_name: Some("Iosevka 12".into()),
                ..Appearance::default()
            },
            overrides: ThemeOverrides::default(),
        };

        assert_eq!(
            settings.read_one(INTERFACE, CURSOR_THEME),
            Ok(string("Bibata-Modern-Ice"))
        );
        // GNOME's schema types the size `i`.
        assert_eq!(
            settings.read_one(INTERFACE, CURSOR_SIZE),
            Ok(OwnedVariant::from(32i32))
        );
        assert_eq!(
            settings.read_one(INTERFACE, FONT_NAME),
            Ok(string("Inter 11"))
        );
        assert_eq!(
            settings.read_one(INTERFACE, MONOSPACE_FONT_NAME),
            Ok(string("Iosevka 12"))
        );
    }

    #[test]
    fn the_text_size_is_gnomes_scaling_factor() {
        let larger = Appearance {
            text_scale_percent: Some(130),
            ..Appearance::default()
        };
        let settings = Settings {
            theme: Theme::Dark,
            appearance: larger.clone(),
            overrides: ThemeOverrides::default(),
        };

        // GNOME's schema types the factor `d`.
        assert_eq!(
            settings.read_one(INTERFACE, TEXT_SCALING_FACTOR),
            Ok(OwnedVariant::from(1.3))
        );
        assert_eq!(
            moved(Theme::Dark, &larger, Theme::Dark, &Appearance::default()),
            [(INTERFACE, TEXT_SCALING_FACTOR, OwnedVariant::from(1.0))]
        );
    }

    #[test]
    fn a_cursor_theme_per_mode_follows_the_theme() {
        let appearance = Appearance {
            cursor_theme: Some(CursorThemeName::PerMode(PerModeCursorThemes {
                dark: "Numix-Cursor".into(),
                light: "Numix-Cursor-Light".into(),
            })),
            ..Appearance::default()
        };
        let settings = Settings {
            theme: Theme::Light,
            appearance: appearance.clone(),
            overrides: ThemeOverrides::default(),
        };

        assert_eq!(
            settings.read_one(INTERFACE, CURSOR_THEME),
            Ok(string("Numix-Cursor-Light"))
        );
        assert!(
            moved(Theme::Dark, &appearance, Theme::Light, &appearance).contains(&(
                INTERFACE,
                CURSOR_THEME,
                string("Numix-Cursor-Light")
            ))
        );
    }

    #[test]
    fn no_cursor_or_fonts_are_left_to_the_next_backend() {
        let settings = Settings {
            theme: Theme::Dark,
            appearance: Appearance::default(),
            overrides: ThemeOverrides::default(),
        };

        for key in [
            CURSOR_THEME,
            CURSOR_SIZE,
            FONT_NAME,
            MONOSPACE_FONT_NAME,
            TEXT_SCALING_FACTOR,
        ] {
            assert!(settings.read_one(INTERFACE, key).is_err(), "{key}");
        }
    }

    #[test]
    fn a_cursor_and_fonts_unset_by_a_reload_are_the_toolkit_defaults() {
        let was = Appearance {
            cursor_theme: Some(CursorThemeName::Both("Bibata-Modern-Ice".into())),
            cursor_size: Some(32),
            font_name: Some("Inter 11".into()),
            monospace_font_name: Some("Iosevka 12".into()),
            ..Appearance::default()
        };

        assert_eq!(
            moved(Theme::Dark, &was, Theme::Dark, &Appearance::default()),
            [
                (INTERFACE, CURSOR_THEME, string("default")),
                (INTERFACE, CURSOR_SIZE, OwnedVariant::from(24i32)),
                (INTERFACE, FONT_NAME, string("Sans 10")),
                (INTERFACE, MONOSPACE_FONT_NAME, string("Monospace 10")),
            ]
        );
    }

    #[test]
    fn gnome_reads_the_theme_and_motion_from_its_interface_settings() {
        let settings = Settings {
            theme: Theme::Dark,
            appearance: Appearance {
                reduced_motion: true,
                ..Appearance::default()
            },
            overrides: ThemeOverrides::default(),
        };

        assert_eq!(
            settings.read_one(INTERFACE, COLOR_SCHEME),
            Ok(string("prefer-dark"))
        );
        assert_eq!(
            settings.read_one(INTERFACE, ENABLE_ANIMATIONS),
            Ok(OwnedVariant::from(false))
        );
        assert_eq!(
            settings.read_all(vec![INTERFACE.to_string()])[INTERFACE].len(),
            2
        );
    }

    #[test]
    fn dark_is_one_and_light_is_two() {
        // The portal numbers differ from `Theme`'s order; dark is 1, not 0
        // (0 means no preference).
        assert_eq!(color_scheme(Theme::Dark), 1);
        assert_eq!(color_scheme(Theme::Light), 2);
    }

    #[test]
    fn a_question_about_nothing_in_particular_wants_this() {
        assert!(wants(NAMESPACE, &[]));
    }

    #[test]
    fn a_question_naming_this_namespace_wants_it() {
        assert!(wants(NAMESPACE, &[NAMESPACE.to_string()]));
    }

    #[test]
    fn a_question_naming_a_prefix_of_it_wants_it() {
        // The spec matches dotted-name prefixes.
        assert!(wants(NAMESPACE, &["org.freedesktop".to_string()]));
    }

    #[test]
    fn a_glob_and_an_empty_name_want_it() {
        assert!(wants(
            "org.gnome.desktop.interface",
            &["org.gnome.*".to_string()]
        ));
        assert!(!wants(NAMESPACE, &["org.gnome.*".to_string()]));
        assert!(wants(NAMESPACE, &[String::new()]));
    }

    #[test]
    fn a_prefix_that_is_not_a_dotted_one_does_not_want_it() {
        // A string prefix that ends mid-component does not match.
        assert!(!wants(NAMESPACE, &["org.freedesktop.appear".to_string()]));
    }

    #[test]
    fn a_question_about_somebody_elses_settings_does_not_want_it() {
        assert!(!wants(NAMESPACE, &["org.kde.kdeglobals".to_string()]));
    }
}
