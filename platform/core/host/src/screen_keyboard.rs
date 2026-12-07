//! The pages that are the on-screen keyboard, across every chrome connection.
//! A page listens with `SystemRequest::ScreenKeyboard`; while any page
//! listens, the compositor's own input method holds the seat, and each page
//! hears the editor it types into. See
//! `docs/architecture/TEXT-INPUT.md#on-screen-keyboard`.

use std::sync::{Arc, Mutex};

use domicile_protocol::{Preedit, SystemError, SystemEvent, TextField};

use crate::fanout::{Fanout, Hear, Listener};

/// Takes the seat's input method for the on-screen keyboard (`true`) or gives
/// it back (`false`). Fails when another input method holds the seat.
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

    /// Calls `hear` with each editor until the [`Listener`] drops. The first
    /// page claims the seat's input method through `claim`, and the last to
    /// drop gives it back.
    pub(crate) fn listen(
        &self,
        hear: Hear<TextField>,
        claim: Claim,
    ) -> Result<Listener, SystemError> {
        // Under the lock, so two pages starting at once claim once.
        {
            let mut shared = self.shared.lock().unwrap();
            if shared.pages == 0 {
                claim(true)?;
            }
            shared.pages += 1;
        }
        let hearing = self.fields.listen(hear);
        let shared = Arc::clone(&self.shared);
        Ok(Listener::stopping(move || {
            drop(hearing);
            let mut shared = shared.lock().unwrap();
            shared.pages -= 1;
            if shared.pages == 0 {
                shared.field = TextField::default();
                // Only a claim is ever refused, never giving the seat back.
                let _ = claim(false);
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
            .listen(Arc::new(|_| {}), Arc::clone(&claim))
            .unwrap();
        let second = keyboard
            .listen(Arc::new(|_| {}), Arc::clone(&claim))
            .unwrap();
        assert!(keyboard.held());
        drop(first);
        assert_eq!(*claims.lock().unwrap(), vec![true]);
        drop(second);
        assert_eq!(*claims.lock().unwrap(), vec![true, false]);
        assert!(!keyboard.held());
    }

    #[test]
    fn a_refused_claim_holds_nothing() {
        let keyboard = ScreenKeyboard::default();
        let refuse: Claim = Arc::new(|_| {
            Err(SystemError {
                kind: SystemErrorKind::AlreadyExists,
                message: "another input method holds the seat".into(),
            })
        });
        assert!(keyboard.listen(Arc::new(|_| {}), refuse).is_err());
        assert!(!keyboard.held());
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
