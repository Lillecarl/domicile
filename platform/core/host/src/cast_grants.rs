//! ScreenCast restore tokens: which sources an application may cast again
//! without asking.
//!
//! The portal hands the application's frontend a token as `restore_data`.
//! A token names windows by their client's app id and title, since host ids
//! do not survive a restart; monitors by `wl_output` name; regions by a
//! rectangle on the monitor they are mostly on; and browser windows by the
//! engine's id, which is only granted while the compositor runs, as is a part
//! of a window. Tokens for `persist_mode` 2 are saved to a file
//! under `$XDG_STATE_HOME/domicile/`; tokens for mode 1 live as long as the
//! compositor. See `docs/PORTALS.md`.

use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

/// How long a grant lasts: the portal's `persist_mode`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Persist {
    /// Not kept.
    No,
    /// Kept while the compositor runs.
    WhileRunning,
    /// Kept until revoked.
    Saved,
}

impl Persist {
    /// The mode an application asked for, or `None` for one the spec does
    /// not define.
    pub fn from_mode(mode: u32) -> Option<Persist> {
        match mode {
            0 => Some(Persist::No),
            1 => Some(Persist::WhileRunning),
            2 => Some(Persist::Saved),
            _ => None,
        }
    }

    /// The `persist_mode` this is.
    pub fn mode(self) -> u32 {
        match self {
            Persist::No => 0,
            Persist::WhileRunning => 1,
            Persist::Saved => 2,
        }
    }
}

/// A part of a window, in pixels of its frame.
pub type Part = (i32, i32, i32, i32);

/// A source a grant names.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Shared {
    Window {
        /// The client's own app id (`xdg_toplevel.set_app_id`).
        app_id: String,
        title: String,
        /// Only granted while the compositor runs.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        part: Option<Part>,
    },
    Monitor {
        /// Its `wl_output` name.
        name: String,
    },
    /// A browser window's page, by the engine's window id, and the title it
    /// was picked with, and the part of it picked.
    BrowserWindow {
        id: String,
        title: String,
        part: Option<Part>,
    },
    /// A rectangle in logical pixels, kept relative to a monitor so it
    /// follows that monitor when the desktop is rearranged.
    Region {
        monitor: String,
        /// From the monitor's top-left corner.
        offset: (i32, i32),
        size: (i32, i32),
    },
}

/// A monitor on the desktop, in logical pixels.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Placed {
    pub name: String,
    pub position: (i32, i32),
    pub size: (i32, i32),
}

/// A source a grant may match.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Open {
    /// A window: its host id, then [`Shared::Window`]'s fields.
    Window {
        id: String,
        app_id: String,
        title: String,
    },
    Monitor(Placed),
}

/// A source a grant matched.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Restored {
    /// A window, by host id, and the part of it granted.
    Window { id: String, part: Option<Part> },
    /// A monitor, by `wl_output` name.
    Monitor(String),
    /// A browser window's page, as [`Shared::BrowserWindow`] names it.
    BrowserWindow {
        id: String,
        title: String,
        part: Option<Part>,
    },
    /// A rectangle of the desktop, in logical pixels.
    Region {
        position: (i32, i32),
        size: (i32, i32),
    },
}

impl Shared {
    /// The region at `position` and `size`, kept on the monitor of
    /// `monitors` it overlaps most. `None` when it overlaps none.
    pub fn region(position: (i32, i32), size: (i32, i32), monitors: &[Placed]) -> Option<Shared> {
        let monitor = mostly_on(position, size, monitors)?;
        Some(Shared::Region {
            monitor: monitor.name.clone(),
            offset: (
                position.0.saturating_sub(monitor.position.0),
                position.1.saturating_sub(monitor.position.1),
            ),
            size,
        })
    }
}

/// The monitor of `monitors` the region at `position` and `size` overlaps
/// most, or `None` when it overlaps none.
pub fn mostly_on(position: (i32, i32), size: (i32, i32), monitors: &[Placed]) -> Option<&Placed> {
    // Wide enough for any rectangle: the shell says where the region is.
    let along = |at: i32, length: i32, monitor_at: i32, monitor_length: i32| {
        let end = |at: i32, length: i32| i64::from(at) + i64::from(length);
        let shared =
            end(at, length).min(end(monitor_at, monitor_length)) - i64::from(at.max(monitor_at));
        shared.max(0)
    };
    let overlap = |monitor: &Placed| {
        along(position.0, size.0, monitor.position.0, monitor.size.0)
            * along(position.1, size.1, monitor.position.1, monitor.size.1)
    };
    monitors
        .iter()
        .filter(|monitor| overlap(monitor) > 0)
        .max_by_key(|monitor| overlap(monitor))
}

/// The grantee a pre-app-scoping saved token is loaded under. It holds a NUL,
/// which no frontend-resolved app id can, so a legacy token matches no
/// application and the user is asked again. See [`CastGrant`].
const UNSCOPED_LEGACY_GRANTEE: &str = "\0unscoped-legacy-token";

/// A token's grant: the application it was handed to, and the sources that
/// application may cast again.
///
/// The app id binds a token to its grantee. A token is a secret the frontend
/// hands one application; binding it means that a token which leaks to another
/// application (through a log, a shared config, or IPC) does not let that
/// application restore the grant and cast the first one's sources without the
/// user being asked. This mirrors [`domicile_portal::restore`], which the
/// RemoteDesktop portal already scopes the same way.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct CastGrant {
    /// The frontend-resolved app id the token was granted to.
    pub app_id: String,
    pub sources: Vec<Shared>,
}

impl<'de> Deserialize<'de> for CastGrant {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Stored {
            /// The current format, binding a token to its grantee.
            Scoped {
                app_id: String,
                sources: Vec<Shared>,
            },
            /// The format from before tokens were app-scoped: a bare list of
            /// sources, with no grantee recorded. Loaded under a sentinel
            /// grantee that no frontend-resolved app id can equal (it holds a
            /// NUL), so such a token matches no application and the user is
            /// asked to grant again rather than a leaked old token restoring
            /// silently. Fail closed.
            Unscoped(Vec<Shared>),
        }
        Ok(match Stored::deserialize(deserializer)? {
            Stored::Scoped { app_id, sources } => CastGrant { app_id, sources },
            Stored::Unscoped(sources) => CastGrant {
                app_id: UNSCOPED_LEGACY_GRANTEE.to_string(),
                sources,
            },
        })
    }
}

/// The tokens handed out.
#[derive(Debug, Default)]
pub struct Grants {
    /// Where [`Persist::Saved`] tokens are written. `None` keeps them in
    /// memory.
    file: Option<PathBuf>,
    running: HashMap<String, CastGrant>,
    saved: HashMap<String, CastGrant>,
}

impl Grants {
    /// The grants saved in `file`, which may not exist yet.
    pub fn load(file: PathBuf) -> io::Result<Grants> {
        let saved = match fs::read(&file) {
            Ok(bytes) => serde_json::from_slice(&bytes)?,
            Err(why) if why.kind() == io::ErrorKind::NotFound => HashMap::new(),
            Err(why) => return Err(why),
        };
        Ok(Grants {
            file: Some(file),
            running: HashMap::new(),
            saved,
        })
    }

    /// The sources `token` names, if it is one of ours and was granted to
    /// `app_id`. A token granted to another application restores nothing, so a
    /// token that leaks to a different application does not let it cast the
    /// grantee's sources without the user being asked again.
    pub fn recall(&self, app_id: &str, token: &str) -> Option<&[Shared]> {
        self.running
            .get(token)
            .or_else(|| self.saved.get(token))
            .filter(|grant| grant.app_id == app_id)
            .map(|grant| grant.sources.as_slice())
    }

    /// Grant `sources` to `app_id` for `persist`, replacing `restored`, the
    /// token the application came back with. Returns the token to hand out:
    /// `restored` again when there was one of this application's, else
    /// `fresh()`. `None` for [`Persist::No`].
    ///
    /// A `restored` token is reused only when it belongs to `app_id`. A token
    /// from another application (one that leaked) is ignored: a fresh token is
    /// minted, so another application's token is never overwritten or taken
    /// over by presenting it here.
    pub fn grant(
        &mut self,
        app_id: &str,
        persist: Persist,
        restored: Option<&str>,
        sources: Vec<Shared>,
        fresh: impl FnOnce() -> String,
    ) -> io::Result<Option<String>> {
        let ours = |token: &str| {
            self.running
                .get(token)
                .or_else(|| self.saved.get(token))
                .is_some_and(|grant| grant.app_id == app_id)
        };
        let restored = restored.filter(|token| ours(token));
        let was_saved = restored.is_some_and(|token| self.saved.contains_key(token));
        if let Some(token) = restored {
            self.running.remove(token);
            self.saved.remove(token);
        }
        let token = match persist {
            Persist::No => None,
            Persist::WhileRunning | Persist::Saved => {
                Some(restored.map_or_else(fresh, str::to_string))
            }
        };
        let grant = CastGrant {
            app_id: app_id.to_string(),
            sources,
        };
        match (persist, &token) {
            (Persist::WhileRunning, Some(token)) => {
                self.running.insert(token.clone(), grant);
            }
            (Persist::Saved, Some(token)) => {
                self.saved.insert(token.clone(), grant);
            }
            _ => {}
        }
        if was_saved || persist == Persist::Saved {
            self.save()?;
        }
        Ok(token)
    }

    /// Write the saved tokens, through a temporary file so a reader never
    /// sees half of one.
    fn save(&self) -> io::Result<()> {
        let Some(file) = &self.file else {
            return Ok(());
        };
        if let Some(directory) = file.parent() {
            fs::create_dir_all(directory)?;
        }
        let temporary = file.with_extension("tmp");
        fs::write(&temporary, serde_json::to_vec(&self.saved)?)?;
        fs::rename(&temporary, file)
    }
}

/// The open sources `shared` names, in its order, or `None` when any is
/// not open.
///
/// A window matches on app id and title. Titles change (a browser's names its
/// page), so a window whose title moved on matches by app id alone, unless
/// another window of that app id still has the title. Each window matches
/// once. A monitor matches by name, and a region by its monitor. A browser
/// window is not listed here, so it is restored as named; a closed one fails
/// to start.
pub fn matched(shared: &[Shared], open: &[Open]) -> Option<Vec<Restored>> {
    let mut taken: Vec<&str> = Vec::new();
    let mut restored = Vec::new();
    for wanted in shared {
        match wanted {
            Shared::Window {
                app_id,
                title,
                part,
            } => {
                let free: Vec<(&String, &String)> = open
                    .iter()
                    .filter_map(|source| match source {
                        Open::Window {
                            id,
                            app_id: open_app_id,
                            title,
                        } if open_app_id == app_id && !taken.contains(&id.as_str()) => {
                            Some((id, title))
                        }
                        _ => None,
                    })
                    .collect();
                let (id, _) = free
                    .iter()
                    .find(|(_, open_title)| *open_title == title)
                    .or_else(|| free.first())?;
                taken.push(id);
                restored.push(Restored::Window {
                    id: id.to_string(),
                    part: *part,
                });
            }
            Shared::Monitor { name } => {
                monitor(open, name)?;
                restored.push(Restored::Monitor(name.clone()));
            }
            Shared::BrowserWindow { id, title, part } => {
                restored.push(Restored::BrowserWindow {
                    id: id.clone(),
                    title: title.clone(),
                    part: *part,
                });
            }
            Shared::Region {
                monitor: name,
                offset,
                size,
            } => {
                let placed = monitor(open, name)?;
                restored.push(Restored::Region {
                    position: (placed.position.0 + offset.0, placed.position.1 + offset.1),
                    size: *size,
                });
            }
        }
    }
    Some(restored)
}

/// The plugged-in monitor named `name`.
fn monitor<'a>(open: &'a [Open], name: &str) -> Option<&'a Placed> {
    open.iter().find_map(|source| match source {
        Open::Monitor(placed) if placed.name == name => Some(placed),
        _ => None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shared(app_id: &str, title: &str) -> Shared {
        Shared::Window {
            app_id: app_id.into(),
            title: title.into(),
            part: None,
        }
    }

    fn open(id: &str, app_id: &str, title: &str) -> Open {
        Open::Window {
            id: id.into(),
            app_id: app_id.into(),
            title: title.into(),
        }
    }

    fn window(id: &str) -> Restored {
        Restored::Window {
            id: id.into(),
            part: None,
        }
    }

    /// A 1920x1080 monitor, and a 1280x800 one to its right.
    fn monitors() -> Vec<Placed> {
        vec![
            Placed {
                name: "drm-1".into(),
                position: (0, 0),
                size: (1920, 1080),
            },
            Placed {
                name: "drm-2".into(),
                position: (1920, 0),
                size: (1280, 800),
            },
        ]
    }

    fn plugged(monitors: Vec<Placed>) -> Vec<Open> {
        monitors.into_iter().map(Open::Monitor).collect()
    }

    #[test]
    fn a_window_matches_on_app_id_and_title_first() {
        let open = [
            open("app-1", "org.gnome.TextEditor", "Todo"),
            open("app-2", "org.gnome.TextEditor", "Notes"),
        ];

        assert_eq!(
            matched(&[shared("org.gnome.TextEditor", "Notes")], &open),
            Some(vec![window("app-2")])
        );
    }

    #[test]
    fn a_window_whose_title_moved_on_matches_by_app_id() {
        let open = [open("app-1", "firefox", "Another page")];

        assert_eq!(
            matched(&[shared("firefox", "A page")], &open),
            Some(vec![window("app-1")])
        );
    }

    #[test]
    fn a_grant_naming_a_window_that_is_not_open_matches_nothing() {
        let open = [open("app-1", "firefox", "A page")];

        assert_eq!(
            matched(
                &[shared("firefox", "A page"), shared("firefox", "Two")],
                &open
            ),
            None,
            "one firefox window cannot be both"
        );
        assert_eq!(matched(&[shared("org.gnome.Terminal", "")], &open), None);
    }

    #[test]
    fn a_browser_window_is_restored_by_its_engine_id_as_is() {
        let page = Shared::BrowserWindow {
            id: "7".into(),
            title: "Meet".into(),
            part: None,
        };

        assert_eq!(
            matched(&[page], &[]),
            Some(vec![Restored::BrowserWindow {
                id: "7".into(),
                title: "Meet".into(),
                part: None,
            }])
        );
    }

    #[test]
    fn a_monitor_matches_by_name() {
        assert_eq!(
            matched(
                &[Shared::Monitor {
                    name: "drm-2".into()
                }],
                &plugged(monitors())
            ),
            Some(vec![Restored::Monitor("drm-2".into())])
        );
        assert_eq!(
            matched(
                &[Shared::Monitor {
                    name: "drm-3".into()
                }],
                &plugged(monitors())
            ),
            None,
            "unplugged"
        );
    }

    #[test]
    fn a_region_is_kept_on_the_monitor_it_is_mostly_on_and_follows_it() {
        let region = Shared::region((1800, 100), (300, 200), &monitors());
        assert_eq!(
            region,
            Some(Shared::Region {
                monitor: "drm-2".into(),
                offset: (-120, 100),
                size: (300, 200),
            })
        );
        let moved = vec![
            Placed {
                name: "drm-2".into(),
                position: (0, 0),
                size: (1280, 800),
            },
            Placed {
                name: "drm-1".into(),
                position: (1280, 0),
                size: (1920, 1080),
            },
        ];

        assert_eq!(
            matched(&[region.expect("on a monitor")], &plugged(moved)),
            Some(vec![Restored::Region {
                position: (-120, 100),
                size: (300, 200),
            }])
        );
    }

    #[test]
    fn a_region_reaching_past_any_monitor_is_kept_on_one_it_covers() {
        let region = Shared::region((i32::MIN, 0), (i32::MAX, 200), &monitors());
        assert_eq!(region, None);
        let region = Shared::region((10, 10), (i32::MAX, i32::MAX), &monitors());
        assert!(matches!(region, Some(Shared::Region { offset, .. }) if offset.1 == 10));
    }

    #[test]
    fn a_region_on_no_monitor_cannot_be_kept() {
        assert_eq!(Shared::region((0, 2000), (10, 10), &monitors()), None);
        assert_eq!(
            matched(
                &[Shared::Region {
                    monitor: "drm-3".into(),
                    offset: (0, 0),
                    size: (10, 10),
                }],
                &plugged(monitors())
            ),
            None
        );
    }

    #[test]
    fn a_saved_grant_of_each_kind_round_trips() {
        let directory = tempfile::tempdir().expect("a directory");
        let file = directory.path().join("grants.json");
        let kept = vec![
            shared("a", "b"),
            Shared::Monitor {
                name: "drm-1".into(),
            },
            Shared::Region {
                monitor: "drm-2".into(),
                offset: (5, 6),
                size: (7, 8),
            },
        ];
        Grants::load(file.clone())
            .expect("no file yet")
            .grant("app.a", Persist::Saved, None, kept.clone(), || "t1".into())
            .expect("written");

        assert_eq!(
            Grants::load(file).expect("read").recall("app.a", "t1"),
            Some(&kept[..])
        );
    }

    #[test]
    fn a_grant_for_mode_zero_hands_out_no_token() {
        let mut grants = Grants::default();

        assert_eq!(
            grants
                .grant("app.a", Persist::No, None, vec![shared("a", "b")], || "t"
                    .into())
                .expect("nothing to write"),
            None
        );
    }

    #[test]
    fn a_running_grant_is_recalled_but_never_written() {
        let directory = tempfile::tempdir().expect("a directory");
        let file = directory.path().join("domicile/screen-cast-grants.v2.json");
        let mut grants = Grants::load(file.clone()).expect("no file yet");

        let token = grants
            .grant(
                "app.a",
                Persist::WhileRunning,
                None,
                vec![shared("a", "b")],
                || "t1".into(),
            )
            .expect("written");

        assert_eq!(token.as_deref(), Some("t1"));
        assert_eq!(grants.recall("app.a", "t1"), Some(&[shared("a", "b")][..]));
        assert!(!file.exists());
        assert_eq!(
            Grants::load(file)
                .expect("no file yet")
                .recall("app.a", "t1"),
            None
        );
    }

    #[test]
    fn a_saved_grant_outlives_the_compositor() {
        let directory = tempfile::tempdir().expect("a directory");
        let file = directory.path().join("domicile/screen-cast-grants.v2.json");
        let mut grants = Grants::load(file.clone()).expect("no file yet");
        grants
            .grant(
                "app.a",
                Persist::Saved,
                None,
                vec![shared("a", "b")],
                || "t1".into(),
            )
            .expect("written");

        assert_eq!(
            Grants::load(file).expect("read").recall("app.a", "t1"),
            Some(&[shared("a", "b")][..])
        );
    }

    #[test]
    fn a_token_is_recalled_only_by_the_application_it_was_granted_to() {
        // A token is a secret one application holds. If it leaks to another
        // application, that application must not be able to cast the grantee's
        // sources by presenting the token: the grant is bound to its grantee,
        // so a token from app.a recalls nothing for app.b, and the user is
        // asked again instead. (The sibling RemoteDesktop portal scopes its
        // restore tokens the same way; see `domicile_portal::restore::take`.)
        let directory = tempfile::tempdir().expect("a directory");
        let file = directory.path().join("domicile/screen-cast-grants.v2.json");

        // Granted to app.a, saved to disk.
        Grants::load(file.clone())
            .expect("no file yet")
            .grant(
                "app.a",
                Persist::Saved,
                None,
                vec![shared("a", "b")],
                || "leaked".into(),
            )
            .expect("written");

        let grants = Grants::load(file).expect("read");
        // app.b, holding the leaked token, recalls nothing.
        assert_eq!(grants.recall("app.b", "leaked"), None);
        // app.a, the grantee, still recalls its own grant.
        assert_eq!(
            grants.recall("app.a", "leaked"),
            Some(&[shared("a", "b")][..])
        );
    }

    #[test]
    fn a_running_token_is_also_scoped_to_its_application() {
        // The same binding holds for a while-running (mode 1) grant, which
        // never touches disk.
        let mut grants = Grants::default();
        grants
            .grant(
                "app.a",
                Persist::WhileRunning,
                None,
                vec![shared("a", "b")],
                || "leaked".into(),
            )
            .expect("kept in memory");

        assert_eq!(grants.recall("app.b", "leaked"), None);
        assert_eq!(
            grants.recall("app.a", "leaked"),
            Some(&[shared("a", "b")][..])
        );
    }

    #[test]
    fn presenting_another_applications_token_does_not_take_it_over() {
        // An application that presents a token it does not own as `restored`
        // gets a fresh token and leaves the real grantee's token untouched,
        // so it can neither overwrite nor steal another application's grant.
        let mut grants = Grants::default();
        grants
            .grant(
                "app.a",
                Persist::WhileRunning,
                None,
                vec![shared("a", "b")],
                || "leaked".into(),
            )
            .expect("kept");

        let minted = grants
            .grant(
                "app.b",
                Persist::WhileRunning,
                Some("leaked"),
                vec![shared("b", "evil")],
                || "fresh".into(),
            )
            .expect("kept");

        // app.b did not reuse app.a's token; it got a fresh one.
        assert_eq!(minted.as_deref(), Some("fresh"));
        // app.a's grant is intact and still only app.a's.
        assert_eq!(
            grants.recall("app.a", "leaked"),
            Some(&[shared("a", "b")][..])
        );
        assert_eq!(grants.recall("app.b", "leaked"), None);
    }

    #[test]
    fn a_token_saved_before_tokens_were_app_scoped_asks_again() {
        // Old saved files stored a bare list of sources, with no grantee.
        // After the upgrade such a token matches no application, so the user
        // is asked to grant again rather than the old token restoring
        // silently. Fail closed.
        let directory = tempfile::tempdir().expect("a directory");
        let file = directory.path().join("domicile/screen-cast-grants.v2.json");
        // The pre-upgrade on-disk format: token -> bare list of sources.
        let legacy = HashMap::from([("old".to_string(), vec![shared("a", "b")])]);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, serde_json::to_vec(&legacy).unwrap()).unwrap();

        let grants = Grants::load(file).expect("legacy file loads");
        // No application restores it — not a real app id, and not the empty
        // app id an unsandboxed caller carries either.
        assert_eq!(grants.recall("app.a", "old"), None);
        assert_eq!(grants.recall("", "old"), None);
    }

    #[test]
    fn a_restored_token_is_kept_with_the_windows_as_they_are_now() {
        let directory = tempfile::tempdir().expect("a directory");
        let file = directory.path().join("grants.json");
        let mut grants = Grants::load(file.clone()).expect("no file yet");
        grants
            .grant(
                "app.a",
                Persist::Saved,
                None,
                vec![shared("a", "old")],
                || "t1".into(),
            )
            .expect("written");

        let again = grants
            .grant(
                "app.a",
                Persist::Saved,
                Some("t1"),
                vec![shared("a", "new")],
                || unreachable!("the restored token is reused"),
            )
            .expect("written");

        assert_eq!(again.as_deref(), Some("t1"));
        assert_eq!(
            Grants::load(file.clone())
                .expect("read")
                .recall("app.a", "t1"),
            Some(&[shared("a", "new")][..])
        );

        grants
            .grant(
                "app.a",
                Persist::No,
                Some("t1"),
                vec![shared("a", "new")],
                || "t2".into(),
            )
            .expect("written");
        assert_eq!(
            Grants::load(file).expect("read").recall("app.a", "t1"),
            None,
            "revoked"
        );
    }

    #[test]
    fn only_the_spec_s_persist_modes_are_read() {
        assert_eq!(Persist::from_mode(2), Some(Persist::Saved));
        assert_eq!(Persist::from_mode(3), None);
        assert_eq!(Persist::Saved.mode(), 2);
    }
}
