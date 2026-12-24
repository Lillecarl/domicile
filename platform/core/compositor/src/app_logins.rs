//! The login forms of client windows, found and filled over the accessibility
//! bus.

use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use domicile_atspi::login::{fill, login_form, LoginForm as Fields};
use domicile_atspi::{self as accessibility, Accessible, AtSpi, Element, NoWindow};
use domicile_host::system::{LoginForm, Logins};
use domicile_protocol::{FilledPassword, FilledUsername, SystemError, SystemErrorKind};

use crate::chrome_hub::ChromeHub;

/// How long apps get to build their accessibility trees once told to.
const SHOWN_WITHIN: Duration = Duration::from_secs(3);

/// How often a window that isn't there yet is looked for.
const LOOK_AGAIN: Duration = Duration::from_millis(50);

/// The desk's client windows, for [`Logins`].
pub struct AppLogins {
    pub hub: Arc<ChromeHub>,
}

impl AppLogins {
    /// The process and title of the window `app_id`.
    fn window(&self, app_id: &str) -> Result<(u32, String), SystemError> {
        let host = self.hub.host.lock().unwrap();
        let app = host.windows.app(app_id).ok_or_else(|| SystemError {
            kind: SystemErrorKind::NotFound,
            message: format!("no window {app_id}"),
        })?;
        let pid = u32::try_from(app.owner.pid).map_err(|_| SystemError {
            kind: SystemErrorKind::Other,
            message: format!("window {app_id} has process id {}", app.owner.pid),
        })?;
        // A window with no title is found by its process alone.
        Ok((pid, app.title.clone().unwrap_or_default()))
    }
}

impl Logins for AppLogins {
    fn form(&self, app_id: &str) -> Result<LoginForm, SystemError> {
        let (pid, title) = self.window(app_id)?;
        let mut bus = AtSpi::connected().map_err(unreachable_app)?;
        let window = shown(&mut bus, pid, &title, SHOWN_WITHIN, || {
            self.hub.portals.agents().keep_accessible()
        })
        .map_err(|why| unreachable_app(why.into()))?;
        let form = login_form(&mut bus, &window).map_err(unreachable_app)?;
        Ok(match form {
            None => LoginForm::default(),
            Some(Fields::Username(username)) => LoginForm {
                username: Some(username.reference()),
                password: None,
            },
            Some(Fields::Password(password)) => LoginForm {
                username: None,
                password: Some(password.reference()),
            },
            Some(Fields::Both { username, password }) => LoginForm {
                username: Some(username.reference()),
                password: Some(password.reference()),
            },
        })
    }

    fn fill(
        &self,
        app_id: &str,
        username: Option<FilledUsername>,
        password: Option<FilledPassword>,
    ) -> Result<(), SystemError> {
        let (pid, _) = self.window(app_id)?;
        let username = username
            .map(|FilledUsername { field, value }| element(&field).map(|field| (field, value)))
            .transpose()?;
        let password = password
            .map(|FilledPassword { field, value }| element(&field).map(|field| (field, value)))
            .transpose()?;
        let mut bus = AtSpi::connected().map_err(unreachable_app)?;
        fill(
            &mut bus,
            pid,
            username
                .as_ref()
                .map(|(field, value)| (field, value.as_str())),
            password
                .as_ref()
                .map(|(field, value)| (field, value.as_str())),
        )
        .map_err(unreachable_app)
    }
}

/// The window of process `pid` titled `title`.
///
/// Qt and others show nothing until accessibility is on, so `turn_on` turns it on
/// for them. If it was off, they get `patience` to show theirs.
fn shown(
    bus: &mut impl Accessible,
    pid: u32,
    title: &str,
    patience: Duration,
    turn_on: impl FnOnce() -> bool,
) -> Result<Element, NoWindow> {
    let hidden = |window: &Result<_, _>| matches!(window, Err(NoWindow::NothingShown { .. }));
    let window = accessibility::window(bus, pid, title);
    if !hidden(&window) || !turn_on() {
        return window;
    }
    let until = Instant::now() + patience;
    loop {
        thread::sleep(LOOK_AGAIN);
        let window = accessibility::window(bus, pid, title);
        if !hidden(&window) || Instant::now() >= until {
            return window;
        }
    }
}

fn element(field: &str) -> Result<Element, SystemError> {
    Element::named(field).ok_or_else(|| SystemError {
        kind: SystemErrorKind::Other,
        message: format!("{field} is not a field's ref, as login_form answers them"),
    })
}

fn unreachable_app(message: String) -> SystemError {
    SystemError {
        kind: SystemErrorKind::Other,
        message,
    }
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;

    use domicile_atspi::login::Place;
    use domicile_atspi::{Act, Described, Unreadable};

    use super::*;

    /// How long a test gives an app that shows its window.
    const PATIENCE: Duration = Duration::from_secs(20);

    /// A bus with process 7's `windows` on it, once accessibility is on and
    /// it was looked for `slow` times more.
    struct Qt<'a> {
        accessible: &'a Cell<bool>,
        slow: u32,
        windows: &'a [&'a str],
    }

    impl Accessible for Qt<'_> {
        fn applications(&mut self) -> Result<Vec<Element>, String> {
            if !self.accessible.get() {
                return Ok(vec![]);
            }
            if self.slow > 0 {
                self.slow -= 1;
                return Ok(vec![]);
            }
            Ok(vec![at("/app")])
        }
        fn process(&mut self, _: &str) -> Result<u32, String> {
            Ok(7)
        }
        fn instance(&mut self, _: u32) -> Option<String> {
            unreachable!("its process is the window's")
        }
        fn children(&mut self, _: &Element) -> Result<Vec<Element>, Unreadable> {
            Ok(self.windows.iter().map(|path| at(path)).collect())
        }
        fn describe(&mut self, _: &Element) -> Result<Described, Unreadable> {
            Ok(Described::default())
        }
        fn place(&mut self, _: &Element) -> Result<Place, Unreadable> {
            unreachable!("only its window is looked for")
        }
        fn act(&mut self, _: &Element, _: &Act) -> Result<(), String> {
            unreachable!("only its window is looked for")
        }
    }

    fn at(path: &str) -> Element {
        Element {
            bus: ":1.7".to_string(),
            path: path.to_string(),
        }
    }

    #[test]
    fn an_app_that_waits_for_accessibility_is_told_to_show_its_window() {
        let accessible = Cell::new(false);
        let mut app = Qt {
            accessible: &accessible,
            slow: 2,
            windows: &["/window"],
        };
        let turn_on = || !accessible.replace(true);
        assert_eq!(shown(&mut app, 7, "", PATIENCE, turn_on), Ok(at("/window")));
    }

    #[test]
    fn an_app_that_shows_its_window_already_leaves_accessibility_alone() {
        let accessible = Cell::new(true);
        let mut app = Qt {
            accessible: &accessible,
            slow: 0,
            windows: &["/window"],
        };
        let turn_on = || unreachable!("its window is there");
        assert_eq!(shown(&mut app, 7, "", PATIENCE, turn_on), Ok(at("/window")));
    }

    #[test]
    fn an_app_with_two_windows_of_one_title_leaves_accessibility_alone() {
        let accessible = Cell::new(true);
        let mut app = Qt {
            accessible: &accessible,
            slow: 0,
            windows: &["/window", "/other"],
        };
        let turn_on = || unreachable!("its windows are there");
        assert!(matches!(
            shown(&mut app, 7, "", PATIENCE, turn_on),
            Err(NoWindow::Unclear(_))
        ));
    }

    #[test]
    fn an_app_that_shows_nothing_with_accessibility_on_is_not_waited_for() {
        let accessible = Cell::new(true);
        let mut app = Qt {
            accessible: &accessible,
            slow: u32::MAX,
            windows: &["/window"],
        };
        assert!(shown(&mut app, 7, "", PATIENCE, || false).is_err());
        assert_eq!(app.slow, u32::MAX - 1);
    }
}
