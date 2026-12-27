//! The compositor's side of `domicile set-log-level`: which modules each
//! [`Subsystem`] covers, and the filter the levels make.
//!
//! The filter is reloaded in place ([`LogFilter`]), so the levels change
//! without a restart. See `docs/LOGGING.md`.

use domicile_host::lock_policy::ALLOWED_WHILE_LOCKED;
use domicile_protocol::{LogLevels, Subsystem};
use tracing_subscriber::filter::ParseError;
use tracing_subscriber::{reload, EnvFilter, Registry};

/// The modules under `src/` each subsystem covers. Every module is in exactly
/// one; a test checks this, so a new module has to pick one.
const MODULES: [(Subsystem, &[&str]); 13] = [
    (
        Subsystem::Input,
        &[
            "seat",
            "keyboard_place",
            "key_names",
            "keymap",
            "modifiers",
            "touch",
            "pinch",
            "swipe",
            "agent_seats",
            "emulated_input",
            "pointer_constraints",
            "relative_pointer",
            "screen_reader_keys",
            "shortcuts_inhibit",
            "text_input",
            "screen_keyboard",
            "cursor_surface",
            "input_trace",
            "system_keyboard",
        ],
    ),
    (
        Subsystem::Displays,
        &[
            "outputs",
            "configured_displays",
            "screens",
            "scale",
            "gamma",
            "gamma_control",
            "night_light",
            "color_management",
            "display_sleep",
            "blanking",
            "pnp_ids",
            "virtual_monitors",
            "primary_node",
        ],
    ),
    (
        Subsystem::Windows,
        &[
            "windows",
            "first_boxes",
            "xdg_shell",
            "xdg_foreign",
            "decorations",
            "popups",
            "window_geometry",
            "foreign_toplevels",
            "configure_answers",
            "once_per_window",
            "accepting",
            "clients",
            "client_requests",
            "activation",
            "anchors",
            "app_scope",
            "app_sockets",
            "spawning",
            "launches",
            "peer_process",
            "subsurfaces",
            "synced_moves",
        ],
    ),
    (
        Subsystem::Rendering,
        &[
            "frame_callbacks",
            "frame_descriptor",
            "frame_pacing",
            "frame_publishing",
            "frame_report",
            "engine",
            "engine_buffers",
            "engine_damage",
            "engine_imports",
            "engine_lingering",
            "engine_pump",
            "engine_retired",
            "engine_session",
            "engine_surfaces",
            "engine_waiting",
            "dmabuf_descriptor",
            "dmabuf_import",
            "gbm",
            "graphics",
            "shm_upload",
            "single_pixel",
            "uploads",
            "held_frames",
            "refresh",
            "presentations",
            "latency",
            "latency_run",
            "timing_window",
            "memory_frames",
            "waiting_commits",
            "buffer_transform",
            "client_damage",
            "opaque_region",
            "refused_requests",
            "surface_commit",
            "viewport",
            "thread_priority",
            "spike_probes",
            "dev_switches",
            "which_engine",
        ],
    ),
    (
        Subsystem::Cast,
        &["casting", "compositor_casts", "screencopy"],
    ),
    (Subsystem::Portals, &["portals", "bus_names"]),
    (
        Subsystem::Idle,
        &[
            "idle",
            "screen_saver",
            "lock",
            "locking",
            "console_check",
            "pam",
        ],
    ),
    (
        Subsystem::Clipboard,
        &[
            "clipboard",
            "page_drag",
            "selections",
            "transfers",
            "window_drag",
        ],
    ),
    (Subsystem::Notifications, &["notifications", "bell", "tray"]),
    (Subsystem::Electron, &["electron_apps"]),
    (Subsystem::Agents, &["web_agents"]),
    (
        Subsystem::Shell,
        &[
            "app_logins",
            "chrome_connection",
            "chrome_hub",
            "protocol_trace",
            "chrome_editor",
            "outbound",
            "restatement",
            "shell_config",
            "config_adoption",
            "config_overrides",
            "kept_config",
            "theme_turnover",
            "watchers",
            "drive_walks",
            "file_indexing",
            "log_levels",
        ],
    ),
    (Subsystem::Session, &["main", "logind"]),
];

/// Targets outside `domicile_compositor::` and the subsystem they belong to.
///
/// A target is a prefix, so `domicile_portal` also covers each portal's own
/// crate, `domicile_portal_<name>`.
///
/// `engine_pump` hears every engine event; its lines about other subsystems
/// take these targets, so they follow those subsystems' levels.
const TARGETS: [(Subsystem, &str); 9] = [
    (Subsystem::Portals, "domicile_portal"),
    (Subsystem::Agents, "domicile_agents"),
    (Subsystem::Input, "domicile_eis"),
    (Subsystem::Rendering, "domicile::engine::spike"),
    (Subsystem::Displays, "domicile::engine::displays"),
    (Subsystem::Windows, "domicile::engine::windows"),
    (Subsystem::Input, "domicile::engine::input"),
    (Subsystem::Cast, "domicile::engine::cast"),
    (Subsystem::Clipboard, "domicile::engine::clipboard"),
];

/// Targets whose warnings show at any levels: what must never happen unseen.
const NOTICES: [&str; 2] = [domicile_agents::UNASKED, ALLOWED_WHILE_LOCKED];

/// The filter [`directives`] and [`NOTICES`] make.
pub fn filter(starting: &str, levels: &LogLevels) -> Result<EnvFilter, ParseError> {
    let notices = NOTICES.map(|target| format!("{target}=warn")).join(",");
    EnvFilter::try_new(format!("{},{notices}", directives(starting, levels)))
}

/// The directives for `levels`, over the `starting` one (`RUST_LOG`, or `info`).
///
/// `all` applies to Domicile's own targets, not to Smithay or other crates,
/// which keep their starting levels.
fn directives(starting: &str, levels: &LogLevels) -> String {
    let all = levels.all.into_iter().flat_map(|level| {
        ["domicile_compositor", "domicile"].map(|target| format!("{target}={}", level.name()))
    });
    let subsystems = levels.subsystems.iter().flat_map(|(subsystem, level)| {
        targets(*subsystem).map(move |target| format!("{target}={}", level.name()))
    });
    std::iter::once(starting.to_string())
        .chain(all)
        .chain(subsystems)
        .collect::<Vec<_>>()
        .join(",")
}

/// Every target `subsystem` covers.
fn targets(subsystem: Subsystem) -> impl Iterator<Item = String> {
    MODULES
        .iter()
        .filter(move |(covered, _)| *covered == subsystem)
        .flat_map(|(_, modules)| modules.iter())
        .map(|module| format!("domicile_compositor::{module}"))
        .chain(
            TARGETS
                .iter()
                .filter(move |(covered, _)| *covered == subsystem)
                .map(|(_, target)| target.to_string()),
        )
}

/// The running filter, and the starting directives it was built from.
pub struct LogFilter {
    starting: String,
    handle: reload::Handle<EnvFilter, Registry>,
}

impl LogFilter {
    pub fn new(starting: String, handle: reload::Handle<EnvFilter, Registry>) -> Self {
        LogFilter { starting, handle }
    }

    /// Logs at `levels` from now on.
    pub fn set(&self, levels: &LogLevels) -> Result<(), String> {
        let filter = filter(&self.starting, levels)
            .map_err(|why| format!("the levels make no filter: {why}"))?;
        self.handle
            .reload(filter)
            .map_err(|why| format!("the filter did not reload: {why}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use domicile_protocol::LogLevel;

    #[test]
    fn no_levels_leaves_the_starting_filter() {
        assert_eq!(directives("warn", &LogLevels::default()), "warn");
    }

    #[test]
    fn a_level_for_everything_covers_domicile_and_not_smithay() {
        // Smithay at `debug` logs every request; nobody turning the desktop's
        // logs up wants that.
        let levels = LogLevels {
            all: Some(LogLevel::Debug),
            ..LogLevels::default()
        };
        assert_eq!(
            directives("warn", &levels),
            "warn,domicile_compositor=debug,domicile=debug"
        );
    }

    #[test]
    fn a_subsystems_level_covers_its_modules() {
        let levels = LogLevels {
            all: None,
            subsystems: [(Subsystem::Clipboard, LogLevel::Trace)].into(),
        };
        assert_eq!(
            directives("warn", &levels),
            "warn,domicile_compositor::clipboard=trace,domicile_compositor::page_drag=trace,domicile_compositor::selections=trace,domicile_compositor::transfers=trace,domicile_compositor::window_drag=trace,domicile::engine::clipboard=trace"
        );
    }

    #[test]
    fn a_subsystem_covers_targets_outside_the_crate() {
        assert!(targets(Subsystem::Rendering).any(|target| target == "domicile::engine::spike"));
    }

    #[test]
    fn the_portals_cover_each_portals_own_crate() {
        use tracing_subscriber::layer::SubscriberExt;

        let filter = EnvFilter::try_new(directives(
            "warn",
            &LogLevels {
                all: None,
                subsystems: [(Subsystem::Portals, LogLevel::Trace)].into(),
            },
        ))
        .expect("a filter");
        let heard = tracing::subscriber::with_default(
            Registry::default().with(filter),
            || tracing::enabled!(target: "domicile_portal_print", tracing::Level::TRACE),
        );
        assert!(heard);
    }

    #[test]
    fn the_notices_show_at_the_starting_levels() {
        use tracing_subscriber::layer::SubscriberExt;

        let filter = filter("error", &LogLevels::default()).expect("a filter");
        let (unasked, allowed, others) =
            tracing::subscriber::with_default(Registry::default().with(filter), || {
                (
                    tracing::enabled!(target: domicile_agents::UNASKED, tracing::Level::WARN),
                    tracing::enabled!(target: ALLOWED_WHILE_LOCKED, tracing::Level::WARN),
                    tracing::enabled!(target: "domicile_agents", tracing::Level::WARN),
                )
            });
        assert!(unasked);
        assert!(allowed);
        assert!(!others);
    }

    #[test]
    fn every_directive_parses() {
        let levels = LogLevels {
            all: Some(LogLevel::Info),
            subsystems: Subsystem::ALL.map(|s| (s, LogLevel::Trace)).into(),
        };
        EnvFilter::try_new(directives("warn", &levels)).expect("a filter");
    }

    #[test]
    fn every_module_is_in_exactly_one_subsystem() {
        let source = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut modules: Vec<String> = std::fs::read_dir(&source)
            .expect("the source directory")
            .map(|entry| entry.expect("an entry").path())
            .filter(|path| !path.ends_with("bin"))
            .map(|path| {
                path.file_stem()
                    .expect("a name")
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        modules.sort();
        modules.dedup();
        let mut covered: Vec<String> = MODULES
            .iter()
            .flat_map(|(_, modules)| modules.iter().map(|m| m.to_string()))
            .collect();
        covered.sort();
        assert_eq!(covered, modules);
    }
}
