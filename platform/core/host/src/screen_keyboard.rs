//! The pages that are the on-screen keyboard, across every chrome connection.
//! A page listens with `SystemRequest::ScreenKeyboard`; while any page
//! listens, the compositor's own input method holds the seat, and each page
//! hears the editor it types into. See
//! `docs/architecture/TEXT-INPUT.md#on-screen-keyboard`.

use std::sync::{Arc, Mutex};

use domicile_protocol::{Preedit, SystemError, SystemEvent, TextField};

use crate::fanout::{Fanout, Hear, Listener};

/// Takes the seat's input method for the on-screen keyboard (`true`) or gives
/// it back (`false`). Taking it fails when another input method holds the
/// seat or the compositor's stand-in would not connect; giving it back never
/// fails.
pub type Claim = Arc<dyn Fn(bool) -> Result<(), SystemError> + Send + Sync>;

/// Types what a page's keyboard sends into the focused editor.
pub type Type = Arc<dyn Fn(Typed) -> Result<(), SystemError> + Send + Sync>;

/// What a page's keyboard sends.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Typed {
    /// Applied together: delete around the cursor, commit, then show the
    /// preedit.
    Compose {
        preedit: Option<Preedit>,
        commit: Option<String>,
        delete: Option<[u32; 2]>,
    },
    /// Tap the key that types the XKB keysym named `key`.
    Key { key: String },
}

/// Every page that is the keyboard, and the editor they type into. Clones
/// share both.
#[derive(Clone, Default)]
pub struct ScreenKeyboard {
    fields: Fanout<TextField>,
    breaks: Fanout<SystemError>,
    /// Held while a page claims or gives back the seat, apart from `shared`:
    /// a claim waits for the compositor, which takes `shared` to tell a field.
    claiming: Arc<Mutex<()>>,
    shared: Arc<Mutex<Shared>>,
}

#[derive(Default)]
struct Shared {
    pages: usize,
    field: TextField,
}

impl ScreenKeyboard {
    /// The editor the keyboard types into changed. The compositor calls this.
    pub fn tell(&self, field: TextField) {
        self.shared.lock().unwrap().field = field.clone();
        self.fields.send(&field);
    }

    /// The editor the keyboard types into, as last told.
    pub fn field(&self) -> TextField {
        self.shared.lock().unwrap().field.clone()
    }

    /// Whether any page is the keyboard.
    pub fn held(&self) -> bool {
        self.shared.lock().unwrap().pages > 0
    }

    /// The compositor's stand-in broke: every page's call ends with `error`.
    /// The compositor calls this.
    pub fn broke(&self, error: SystemError) {
        self.breaks.send(&error);
    }

    /// Calls `hear` with each editor, and `end` if the stand-in breaks, until
    /// the [`Listener`] drops. The first page claims the seat's input method
    /// through `claim`, and the last to drop gives it back.
    pub(crate) fn listen(
        &self,
        hear: Hear<TextField>,
        end: Hear<SystemError>,
        claim: Claim,
    ) -> Result<Listener, SystemError> {
        // So two pages starting at once claim once.
        let claiming = self.claiming.lock().unwrap();
        if self.shared.lock().unwrap().pages == 0 {
            claim(true).inspect_err(|_| {
                // One the compositor did not answer in time is still queued,
                // and takes the seat when served.
                claim(false).expect("giving the seat back is never refused");
            })?;
        }
        self.shared.lock().unwrap().pages += 1;
        drop(claiming);
        let hearing = (self.fields.listen(hear), self.breaks.listen(end));
        let (claiming, shared) = (Arc::clone(&self.claiming), Arc::clone(&self.shared));
        Ok(Listener::stopping(move || {
            drop(hearing);
            let _claiming = claiming.lock().unwrap();
            let mut shared = shared.lock().unwrap();
            shared.pages -= 1;
            if shared.pages == 0 {
                shared.field = TextField::default();
                drop(shared);
                claim(false).expect("giving the seat back is never refused");
            }
        }))
    }
}

/// The event a listening page hears for `field`.
pub(crate) fn event(field: &TextField) -> SystemEvent {
    SystemEvent::KeyboardField {
        field: field.clone(),
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use domicile_protocol::SystemErrorKind;

    use super::*;

    fn counting() -> (Claim, Arc<Mutex<Vec<bool>>>) {
        let claims = Arc::new(Mutex::new(Vec::new()));
        let recorded = Arc::clone(&claims);
        let claim: Claim = Arc::new(move |on| {
            recorded.lock().unwrap().push(on);
            Ok(())
        });
        (claim, claims)
    }

    #[test]
    fn the_first_page_claims_and_the_last_gives_back() {
        let keyboard = ScreenKeyboard::default();
        let (claim, claims) = counting();
        let first = keyboard
            .listen(Arc::new(|_| {}), Arc::new(|_| {}), Arc::clone(&claim))
            .unwrap();
        let second = keyboard
            .listen(Arc::new(|_| {}), Arc::new(|_| {}), Arc::clone(&claim))
            .unwrap();
        assert!(keyboard.held());
        drop(first);
        assert_eq!(*claims.lock().unwrap(), vec![true]);
        drop(second);
        assert_eq!(*claims.lock().unwrap(), vec![true, false]);
        assert!(!keyboard.held());
    }

    #[test]
    fn a_failed_claim_holds_nothing_and_is_given_back() {
        // A claim that timed out may still take the seat later.
        let keyboard = ScreenKeyboard::default();
        let claims = Arc::new(Mutex::new(Vec::new()));
        let recorded = Arc::clone(&claims);
        let refuse: Claim = Arc::new(move |on| {
            recorded.lock().unwrap().push(on);
            if on {
                Err(SystemError {
                    kind: SystemErrorKind::Other,
                    message: "the desktop did not answer in time".into(),
                })
            } else {
                Ok(())
            }
        });
        assert!(keyboard
            .listen(Arc::new(|_| {}), Arc::new(|_| {}), refuse)
            .is_err());
        assert!(!keyboard.held());
        assert_eq!(*claims.lock().unwrap(), vec![true, false]);
    }

    #[test]
    fn a_broken_stand_in_ends_every_page() {
        let keyboard = ScreenKeyboard::default();
        let (claim, _) = counting();
        let ended = Arc::new(Mutex::new(Vec::new()));
        let listeners: Vec<Listener> = (0..2)
            .map(|_| {
                let ended = Arc::clone(&ended);
                keyboard
                    .listen(
                        Arc::new(|_| {}),
                        Arc::new(move |error: &SystemError| {
                            ended.lock().unwrap().push(error.message.clone());
                        }),
                        Arc::clone(&claim),
                    )
                    .unwrap()
            })
            .collect();
        keyboard.broke(SystemError {
            kind: SystemErrorKind::Other,
            message: "lost its connection".into(),
        });
        assert_eq!(
            *ended.lock().unwrap(),
            vec!["lost its connection", "lost its connection"]
        );
        drop(listeners);
    }

    #[test]
    fn pages_hear_each_field_and_forget_it_when_the_last_stops() {
        let keyboard = ScreenKeyboard::default();
        let (claim, _) = counting();
        let heard = Arc::new(AtomicUsize::new(0));
        let counter = Arc::clone(&heard);
        let listener = keyboard
            .listen(
                Arc::new(move |_| {
                    counter.fetch_add(1, Ordering::SeqCst);
                }),
                Arc::new(|_| {}),
                claim,
            )
            .unwrap();
        let field = TextField {
            enabled: true,
            purpose: 2,
            ..TextField::default()
        };
        keyboard.tell(field.clone());
        assert_eq!(heard.load(Ordering::SeqCst), 1);
        assert_eq!(keyboard.field(), field);
        drop(listener);
        assert_eq!(keyboard.field(), TextField::default());
    }
}
