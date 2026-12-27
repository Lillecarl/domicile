//! `ChromeMessage::Emulate`: input `domicile pointer`, `key` and `type` send
//! to the desk, as the events [`domicile_eis`] emulates.

use std::collections::hash_map::Entry;
use std::collections::HashMap;
use std::time::Duration;

use domicile_host::system::PointerLease;
use domicile_protocol::{EmulatedInput, PointerButton, PointerInput};
use smithay::input::keyboard::xkb;

use crate::keymap::Keyboard;
use domicile_eis::{Emulated, Emulator};

/// One event for an [`domicile_eis::Emulator`].
#[derive(Debug, Clone, PartialEq)]
pub enum Step {
    Send(Emulated),
    Keysym {
        keysym: u32,
        pressed: bool,
    },
    Wait(Duration),
    /// Give a window the keyboard: an agent's own, or the user's, which the
    /// shell moves.
    Focus {
        window: String,
    },
    /// Hold a window the agent acts on by ref, for `hold-window --agent`.
    Hold {
        window: String,
    },
}

/// The longest that input may wait in all. The thread that reads what its
/// sender says next sends it, so it answers nothing until the last wait ends.
const LONGEST_WAIT: Duration = Duration::from_secs(10);

/// The events that send `input` on `keyboard`, or why one cannot be sent.
pub fn steps(input: &[EmulatedInput], keyboard: &Keyboard) -> Result<Vec<Step>, String> {
    let mut steps = Vec::new();
    for event in input {
        steps.append(&mut steps_of(event, keyboard)?);
    }
    let waits: Duration = steps
        .iter()
        .filter_map(|step| match step {
            Step::Wait(time) => Some(*time),
            _ => None,
        })
        .sum();
    if waits > LONGEST_WAIT {
        return Err(format!(
            "it waits {waits:?} in all, and input may wait no more than {LONGEST_WAIT:?}"
        ));
    }
    Ok(steps)
}

fn steps_of(event: &EmulatedInput, keyboard: &Keyboard) -> Result<Vec<Step>, String> {
    match event {
        EmulatedInput::PointTo { x, y } => {
            Ok(vec![Step::Send(Emulated::MotionAbsolute { x: *x, y: *y })])
        }
        EmulatedInput::Button { button, pressed } => Ok(vec![Step::Send(Emulated::Button {
            button: code(*button),
            pressed: *pressed,
        })]),
        EmulatedInput::Scroll { dx, dy } => {
            Ok(vec![Step::Send(Emulated::Scroll { dx: *dx, dy: *dy })])
        }
        EmulatedInput::Key { key, pressed } => Ok(vec![Step::Keysym {
            keysym: named(key)?,
            pressed: *pressed,
        }]),
        EmulatedInput::Text { text } => {
            // Finding a character's key reads the whole keymap.
            let mut found: HashMap<char, Vec<Step>> = HashMap::new();
            let mut steps = Vec::new();
            for character in text.chars() {
                match found.entry(character) {
                    Entry::Occupied(known) => steps.extend_from_slice(known.get()),
                    Entry::Vacant(new) => {
                        steps.extend_from_slice(&*new.insert(typed(character, keyboard)?));
                    }
                }
            }
            Ok(steps)
        }
        EmulatedInput::Wait { ms } => Ok(vec![Step::Wait(Duration::from_millis(u64::from(*ms)))]),
        EmulatedInput::Focus { window } => Ok(vec![Step::Focus {
            window: window.clone(),
        }]),
        EmulatedInput::Hold { window } => Ok(vec![Step::Hold {
            window: window.clone(),
        }]),
    }
}

/// The presses that type `character`, holding the Shift or AltGr its key needs.
/// A line break is Return, as a hand types one; XKB would make `\n` Linefeed,
/// which no keyboard has.
///
/// A character only a dead key has, as `~` on `se`, is the dead key and then
/// Space, as a hand types it.
fn typed(character: char, keyboard: &Keyboard) -> Result<Vec<Step>, String> {
    let keysym = match character {
        '\n' | '\r' => xkb::Keysym::new(xkb::keysyms::KEY_Return),
        character => xkb::utf32_to_keysym(u32::from(character)),
    };
    if let Some(steps) = pressed(keysym, keyboard) {
        return Ok(steps);
    }
    dead_key(character)
        .and_then(|dead| {
            let dead = pressed(xkb::Keysym::new(dead), keyboard)?;
            let space = pressed(xkb::Keysym::new(xkb::keysyms::KEY_space), keyboard)?;
            Some([dead, space].concat())
        })
        .ok_or_else(|| format!("no key on the desk's keyboard types {character:?}"))
}

/// The dead keysym that types `character` before Space.
fn dead_key(character: char) -> Option<u32> {
    match character {
        '~' => Some(xkb::keysyms::KEY_dead_tilde),
        '^' => Some(xkb::keysyms::KEY_dead_circumflex),
        '`' => Some(xkb::keysyms::KEY_dead_grave),
        '´' => Some(xkb::keysyms::KEY_dead_acute),
        '¨' => Some(xkb::keysyms::KEY_dead_diaeresis),
        _ => None,
    }
}

/// The presses that type `keysym`, holding the Shift or AltGr its key needs;
/// `None` when no key types it.
fn pressed(keysym: xkb::Keysym, keyboard: &Keyboard) -> Option<Vec<Step>> {
    let modifiers = keyboard.modifiers(&xkb::keysym_get_name(keysym), &[], 0)?;
    let key = |keycode, pressed| Step::Send(Emulated::Key { keycode, pressed });
    let held = modifiers.iter().map(|&keycode| key(keycode, true));
    let tap = [true, false].map(|pressed| Step::Keysym {
        keysym: keysym.raw(),
        pressed,
    });
    let let_go = modifiers.iter().rev().map(|&keycode| key(keycode, false));
    Some(held.chain(tap).chain(let_go).collect())
}

/// The evdev code of `button`.
fn code(button: PointerButton) -> u32 {
    match button {
        PointerButton::Left => 0x110,
        PointerButton::Right => 0x111,
        PointerButton::Middle => 0x112,
        PointerButton::Back => 0x113,
        PointerButton::Forward => 0x114,
    }
}

/// The event that sends `input` from a page's lent pointer.
pub fn lent(input: PointerInput) -> Emulated {
    match input {
        PointerInput::Move { dx, dy } => Emulated::Motion {
            dx: dx.get(),
            dy: dy.get(),
        },
        PointerInput::Button { button, pressed } => Emulated::Button {
            button: code(button),
            pressed,
        },
        PointerInput::Scroll { dx, dy } => Emulated::Scroll {
            dx: dx.get(),
            dy: dy.get(),
        },
    }
}

/// The user's pointer, lent to a page as one more pointing device. The lock
/// refuses its events while the desk is locked, as every emulated event's.
pub struct LentPointer(pub Emulator);

impl PointerLease for LentPointer {
    fn send(&self, input: &[PointerInput]) {
        for event in input {
            self.0.send(lent(*event));
        }
    }
}

/// The keysym XKB names `key`, ignoring case when no name matches exactly.
fn named(key: &str) -> Result<u32, String> {
    // XKB takes a C string, and its bindings panic on a NUL.
    let key = key.replace('\0', "\u{fffd}");
    let exact = xkb::keysym_from_name(&key, xkb::KEYSYM_NO_FLAGS);
    let keysym = if exact.raw() == xkb::keysyms::KEY_NoSymbol {
        xkb::keysym_from_name(&key, xkb::KEYSYM_CASE_INSENSITIVE)
    } else {
        exact
    };
    if keysym.raw() == xkb::keysyms::KEY_NoSymbol {
        Err(format!(
            "{key} names no key; keys are XKB keysym names, such as Return or Control_L"
        ))
    } else {
        Ok(keysym.raw())
    }
}

#[cfg(test)]
mod tests {
    use domicile_config::Keymap;

    use super::*;

    fn us() -> Keyboard {
        Keyboard::compiled(&Keymap::default()).unwrap()
    }

    #[test]
    fn a_key_named_with_a_nul_is_no_key() {
        let key = "a\0b".to_string();
        assert!(steps(&[EmulatedInput::Key { key, pressed: true }], &us()).is_err());
    }

    #[test]
    fn input_waits_no_longer_than_its_sender_can() {
        let wait = |ms| EmulatedInput::Wait { ms };
        assert!(steps(&[wait(5_000), wait(5_000)], &us()).is_ok());
        assert!(steps(&[wait(5_000), wait(5_001)], &us()).is_err());
        assert!(steps(&vec![wait(u32::MAX); 3], &us()).is_err());
    }

    /// Copying what came before for each character, or finding its key again,
    /// would take minutes.
    #[test]
    fn a_long_text_is_typed_in_no_time() {
        let text = "a".repeat(200_000);
        let since = std::time::Instant::now();
        let typed = steps(&[EmulatedInput::Text { text }], &us()).unwrap();
        assert_eq!(typed.len(), 400_000);
        assert!(since.elapsed() < Duration::from_secs(20));
    }

    #[test]
    fn a_lent_pointer_moves_clicks_and_scrolls_as_it_is_told() {
        let delta = |d: f64| domicile_protocol::Delta::try_from(d).unwrap();

        assert_eq!(
            lent(PointerInput::Move {
                dx: delta(3.5),
                dy: delta(-2.0)
            }),
            Emulated::Motion { dx: 3.5, dy: -2.0 }
        );
        assert_eq!(
            lent(PointerInput::Button {
                button: PointerButton::Right,
                pressed: true
            }),
            Emulated::Button {
                button: 0x111,
                pressed: true
            }
        );
        assert_eq!(
            lent(PointerInput::Scroll {
                dx: delta(0.0),
                dy: delta(30.0)
            }),
            Emulated::Scroll { dx: 0.0, dy: 30.0 }
        );
    }

    #[test]
    fn pointing_clicking_and_scrolling_are_emulated_as_they_are() {
        let input = [
            EmulatedInput::PointTo { x: 10.0, y: 20.0 },
            EmulatedInput::Button {
                button: PointerButton::Right,
                pressed: true,
            },
            EmulatedInput::Scroll { dx: 0.0, dy: 30.0 },
        ];

        assert_eq!(
            steps(&input, &us()),
            Ok(vec![
                Step::Send(Emulated::MotionAbsolute { x: 10.0, y: 20.0 }),
                Step::Send(Emulated::Button {
                    button: 0x111,
                    pressed: true
                }),
                Step::Send(Emulated::Scroll { dx: 0.0, dy: 30.0 }),
            ])
        );
    }

    #[test]
    fn a_key_is_its_keysym_by_name_in_any_case() {
        let input = [EmulatedInput::Key {
            key: "return".into(),
            pressed: true,
        }];

        assert_eq!(
            steps(&input, &us()),
            Ok(vec![Step::Keysym {
                keysym: xkb::keysyms::KEY_Return,
                pressed: true
            }])
        );
    }

    #[test]
    fn a_key_no_keysym_names_is_refused_by_name() {
        let input = [EmulatedInput::Key {
            key: "Hyperdrive".into(),
            pressed: true,
        }];

        assert!(steps(&input, &us()).unwrap_err().contains("Hyperdrive"));
    }

    #[test]
    fn text_presses_and_releases_a_key_for_each_character_with_shift_where_it_needs_it() {
        let input = [EmulatedInput::Text { text: "aA".into() }];
        let key = |keysym, pressed| Step::Keysym { keysym, pressed };
        let shift = |pressed| {
            Step::Send(Emulated::Key {
                keycode: 42,
                pressed,
            })
        };

        assert_eq!(
            steps(&input, &us()),
            Ok(vec![
                key(xkb::keysyms::KEY_a, true),
                key(xkb::keysyms::KEY_a, false),
                shift(true),
                key(xkb::keysyms::KEY_A, true),
                key(xkb::keysyms::KEY_A, false),
                shift(false),
            ])
        );
    }

    #[test]
    fn a_new_line_in_text_presses_return() {
        let input = [EmulatedInput::Text {
            text: "a\nb\r".into(),
        }];
        let key = |keysym, pressed| Step::Keysym { keysym, pressed };

        assert_eq!(
            steps(&input, &us()),
            Ok(vec![
                key(xkb::keysyms::KEY_a, true),
                key(xkb::keysyms::KEY_a, false),
                key(xkb::keysyms::KEY_Return, true),
                key(xkb::keysyms::KEY_Return, false),
                key(xkb::keysyms::KEY_b, true),
                key(xkb::keysyms::KEY_b, false),
                key(xkb::keysyms::KEY_Return, true),
                key(xkb::keysyms::KEY_Return, false),
            ])
        );
    }

    #[test]
    fn text_no_key_types_is_refused_naming_the_character() {
        let input = [EmulatedInput::Text { text: "aé".into() }];

        assert!(steps(&input, &us()).unwrap_err().contains("'é'"));
    }

    #[test]
    fn a_character_only_a_dead_key_has_is_the_dead_key_then_space() {
        let se = Keyboard::compiled(&Keymap {
            xkb_layout: "se".into(),
            ..Keymap::default()
        })
        .unwrap();
        let input = [EmulatedInput::Text { text: "~".into() }];

        let key = |keysym, pressed| Step::Keysym { keysym, pressed };
        assert_eq!(
            steps(&input, &se),
            Ok(vec![
                Step::Send(Emulated::Key {
                    keycode: 100,
                    pressed: true
                }),
                key(xkb::keysyms::KEY_dead_tilde, true),
                key(xkb::keysyms::KEY_dead_tilde, false),
                Step::Send(Emulated::Key {
                    keycode: 100,
                    pressed: false
                }),
                key(xkb::keysyms::KEY_space, true),
                key(xkb::keysyms::KEY_space, false),
            ])
        );
    }

    #[test]
    fn text_holds_altgr_where_the_key_needs_it() {
        let se = Keyboard::compiled(&Keymap {
            xkb_layout: "se".into(),
            ..Keymap::default()
        })
        .unwrap();
        let input = [EmulatedInput::Text { text: "å@".into() }];

        let key = |keysym, pressed| Step::Keysym { keysym, pressed };
        assert_eq!(
            steps(&input, &se),
            Ok(vec![
                key(xkb::keysyms::KEY_aring, true),
                key(xkb::keysyms::KEY_aring, false),
                Step::Send(Emulated::Key {
                    keycode: 100,
                    pressed: true
                }),
                key(xkb::keysyms::KEY_at, true),
                key(xkb::keysyms::KEY_at, false),
                Step::Send(Emulated::Key {
                    keycode: 100,
                    pressed: false
                }),
            ])
        );
    }
}
