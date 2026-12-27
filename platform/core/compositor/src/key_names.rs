//! Finds the shell's keybindings that name a key xkb doesn't have, such as
//! `Meta+Retrun`. The engine can only tell that no key types it, as when the
//! keyboard has no play button, which is no mistake.

use domicile_protocol::ShellBinding;
use smithay::input::keyboard::xkb;

/// Logs each of `bindings` that no keyboard could press.
pub fn check(bindings: &[ShellBinding]) {
    for mistake in mistakes(bindings) {
        tracing::error!("{mistake}");
    }
}

/// One line per binding whose key xkb has no name for.
fn mistakes(bindings: &[ShellBinding]) -> Vec<String> {
    bindings
        .iter()
        .filter(|ShellBinding { chord, .. }| !is_gesture(chord) && !is_modifier(chord))
        .filter_map(|ShellBinding { mode, chord, .. }| {
            let (_, key) = chord.rsplit_once('+').unwrap_or(("", chord));
            named(key, xkb::KEYSYM_NO_FLAGS).is_none().then(|| {
                let meant = named(key, xkb::KEYSYM_CASE_INSENSITIVE)
                    .map(|name| format!("; did you mean {name}?"))
                    .unwrap_or_default();
                format!(
                    "the shell's {chord:?} binding in mode {mode:?} never fires: \
                     no key is named {key:?}{meant}"
                )
            })
        })
        .collect()
}

/// A touchpad gesture or edge swipe, `swipe:3:left`, which binds beside
/// chords. See `docs/architecture/GESTURES.md`.
fn is_gesture(chord: &str) -> bool {
    let kind = chord.split(':').next().unwrap_or_default();
    ["edge", "hold", "pinch", "swipe"].contains(&kind)
}

/// A modifier alone, `Meta`, which binds a tap of it. See
/// `docs/architecture/KEYBINDINGS.md`.
fn is_modifier(chord: &str) -> bool {
    [
        "alt", "control", "ctrl", "logo", "meta", "mod1", "mod4", "shift", "super",
    ]
    .contains(&chord.to_lowercase().as_str())
}

/// The name of the keysym called `key`, if there is one.
fn named(key: &str, flags: xkb::KeysymFlags) -> Option<String> {
    // XKB takes a C string, and its bindings panic on a NUL.
    let keysym = match key.contains('\0') {
        true => xkb::Keysym::NoSymbol,
        false => xkb::keysym_from_name(key, flags),
    };
    (keysym != xkb::Keysym::NoSymbol).then(|| xkb::keysym_get_name(keysym))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bound(chord: &str) -> Vec<String> {
        mistakes(&[ShellBinding {
            mode: "default".into(),
            chord: chord.into(),
            action: "send-shell lock".into(),
        }])
    }

    #[test]
    fn a_key_that_does_not_exist_is_named_with_its_chord() {
        assert_eq!(
            bound("Meta+Retrun"),
            [
                "the shell's \"Meta+Retrun\" binding in mode \"default\" never fires: \
                 no key is named \"Retrun\""
            ]
        );
    }

    #[test]
    fn a_key_in_the_wrong_case_says_the_right_one() {
        assert_eq!(
            bound("Meta+return"),
            [
                "the shell's \"Meta+return\" binding in mode \"default\" never fires: \
                 no key is named \"return\"; did you mean Return?"
            ]
        );
    }

    #[test]
    fn a_key_the_keyboard_lacks_and_a_gesture_are_no_mistake() {
        for chord in ["l", "Meta+XF86AudioPlay", "Meta+U0101", "swipe:3:left"] {
            assert_eq!(bound(chord), Vec::<String>::new(), "{chord}");
        }
    }

    #[test]
    fn a_modifier_alone_is_a_tap_of_it() {
        for chord in ["Meta", "Ctrl", "super"] {
            assert_eq!(bound(chord), Vec::<String>::new(), "{chord}");
        }
        assert_eq!(bound("Alt+Meta").len(), 1);
    }

    #[test]
    fn a_name_xkb_cannot_be_asked_is_one_it_does_not_have() {
        assert_eq!(bound("Meta+l\0").len(), 1);
    }
}
