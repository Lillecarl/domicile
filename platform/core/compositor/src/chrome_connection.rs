//! One chrome's connection: reading its messages, answering what it can
//! without the Wayland thread, and forwarding the rest there.

use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Instant;

use domicile_host::ipc::{apply_chrome_message, parse_chrome, to_line};
use domicile_host::lock_policy::{may_be_asked_about, LockPolicy, ALLOWED_WHILE_LOCKED};
use domicile_host::screen_keyboard::Typed;
use domicile_host::system::{
    locked_out, reach, refused_to_an_app, AgentTold, Agents, AskingAgent, Handled, LetIn,
    PointerLease, System,
};
use domicile_launch::handshake::Handshake;
use domicile_protocol::{
    named_window, negotiate, AgentReach, ChromeMessage, DeskRect, DeskShot, DisplayChange,
    EmulatedInput, HostMessage, KnownAgents, RecordedSource, SystemError, SystemErrorKind,
    SystemReply, SystemRequest, Theme, WindowAct, ASKING_FOR_A_WINDOW, PROTOCOL_VERSION,
    WINDOW_FLAG,
};
use tracing::{debug, error, info, warn};

use crate::agent_seats::AgentStep;
use crate::app_logins::AppLogins;
use crate::chrome_hub::{broadcast_focus_request, Chrome, ChromeHub};
use crate::client_requests::ClientRequest;
use crate::config_overrides::ConfigChange;
use crate::configured_displays::Answer;
use crate::emulated_input::{steps, LentPointer, Step};
use crate::grepped;
use crate::keymap::Keyboard;
use crate::lock::{Asked, Refusal};
use crate::locking::say_what_the_lock_refused;
use crate::peer_process::peer_pid;
use crate::scale::output_scale;
use crate::spawning::{desktop_environment, home_directory, terminal_variable};
use crate::theme_turnover::chrome_key;
use crate::tray::TokenHanded;
use domicile_agents::OpenWindows;
use domicile_config::ConfigKey;

/// A chrome request answered on its own connection thread.
///
/// These answers must not wait for a frame on the Wayland thread. See
/// [`answer_on_the_connection`]. The lock refuses requests from both this and
/// [`ClientRequest`]; see [`crate::lock::Asked`].
pub enum ConnectionRequest {
    SearchFiles { query: String },
    WhichTheme,
    WhichMonitors,
    WhichDisplays,
    WhichWindows,
    WhichStatus,
    WhichShellCommands,
    WhichShellBindings,
    WhichGlobalShortcuts,
    WhichInputs,
    WhichIdleTime,
}

/// Write a message's responses to the connection that asked, in order.
///
/// Returns false if the socket is gone, which ends the connection. Separate
/// from `read_chrome_messages` so tests can exercise [`freshened`] directly.
fn write_responses(
    hub: &ChromeHub,
    writer: &Arc<Mutex<UnixStream>>,
    responses: Vec<HostMessage>,
) -> bool {
    // Return before taking the writer lock. Most input messages have no
    // response, and taking the lock would block this reader behind
    // `serve_outbound` when a chrome is not reading. The compositor would then
    // drop everything that chrome sends. Tested by
    // `an_answer_with_nothing_in_it_does_not_wait_for_the_writer` and
    // `tests/stuck_keys.rs`.
    if responses.is_empty() {
        return true;
    }
    let mut writer = writer.lock().unwrap();
    for message in responses {
        let message = freshened(hub, message);
        crate::protocol_trace::trace("the shell that asked", &message);
        if writer.write_all(to_line(&message).as_bytes()).is_err() {
            return false;
        }
        let _ = writer.flush();
    }
    true
}

/// Replace a state response with the host's state as it is now.
///
/// Responses are built under the `host` lock and written later. A handshake's
/// state (the desktop, the theme, the tray, the notifications and the rest)
/// is built before the connection joins the broadcast list. Another
/// connection's thread, or the config or D-Bus threads, can change that state
/// and broadcast it in between: the broadcast misses this chrome, which is not
/// in the list yet, and the handshake copy is stale, so the chrome never hears
/// of the change. A checked chrome's warning that its engine is a development
/// build is one such change, which
/// `a_checked_engine_says_it_is_a_development_build` in `tests/handshake.rs`
/// waits for.
///
/// Written after the join, a state message read now holds every change up to
/// here, and every later change is broadcast to this chrome. A broadcast
/// enumerated before this read can still be written after it, but the change
/// that made this copy newer is broadcast behind it.
///
/// Every set must be followed by a broadcast of what it set. The startup sets
/// in `main` are the exception, and run before the chrome socket is bound, so
/// every state a handshake carries is held from then on.
///
/// Other messages, such as `welcome`, answer this chrome's request and pass
/// through unchanged.
fn freshened(hub: &ChromeHub, message: HostMessage) -> HostMessage {
    const HELD: &str = "a state a handshake carries is set before any chrome connects";
    let message = {
        let host = hub.host.lock().unwrap();
        match message {
            HostMessage::Displays { .. } => host.desktop.describe_desktop(),
            HostMessage::Theme { .. } => host.desktop.describe_theme(),
            HostMessage::WindowsTheme { .. } => host.desktop.describe_windows_theme(),
            HostMessage::Appearance(_) => host.desktop.describe_appearance(),
            HostMessage::ForceDark { .. } => host.desktop.describe_force_dark(),
            HostMessage::Keymap { .. } => host.desktop.describe_keymap().expect(HELD),
            HostMessage::ShellConfig { .. } => host.desktop.describe_shell_config().expect(HELD),
            HostMessage::Extensions { .. } => host.desktop.describe_extensions().expect(HELD),
            HostMessage::BrowserProfiles { .. } => {
                host.desktop.describe_browser_profiles().expect(HELD)
            }
            HostMessage::Spellcheck { .. } => host.desktop.describe_spellcheck().expect(HELD),
            HostMessage::Tray { .. } => host.desktop.describe_tray().expect(HELD),
            HostMessage::Notifications { .. } => host.desktop.describe_notifications().expect(HELD),
            HostMessage::PortalRequests { .. } => {
                host.desktop.describe_portal_requests().expect(HELD)
            }
            other => other,
        }
    };
    // Logged because a chrome draws no windows until it knows the displays, and
    // only this side can tell that apart from a chrome ignoring the host. The
    // count lets readers, including `guard-shell.sh`, tell an empty desktop
    // from a described one.
    if let HostMessage::Displays { displays } = &message {
        debug!("told the chrome about {} display(s)", displays.len());
    }
    message
}

/// Maximum file search results sent. `matched` still reports the full count.
const FOUND: usize = 200;

/// Bind the chrome protocol socket.
///
/// Called on the main thread so a failed bind is fatal: the chrome protocol is
/// required. The error names the path because the common failure is a deep
/// `XDG_RUNTIME_DIR` exceeding the ~108-byte `sun_path` limit.
pub fn bind_chrome_socket(
    path: &std::path::Path,
) -> Result<UnixListener, Box<dyn std::error::Error>> {
    let _ = std::fs::remove_file(path);
    let listener = UnixListener::bind(path).map_err(|err| {
        format!(
            "cannot bind the chrome protocol socket at {}: {err}",
            path.display()
        )
    })?;
    debug!(?path, "chrome protocol socket up");
    Ok(listener)
}

/// Accept chrome connections, one thread each, all sharing the hub's
/// [`Host`](domicile_host::Host).
pub fn serve_chrome(hub: Arc<ChromeHub>, listener: UnixListener, handshake: Arc<Handshake>) {
    for stream in listener.incoming().flatten() {
        let writer = Arc::new(Mutex::new(match stream.try_clone() {
            Ok(w) => w,
            Err(_) => continue,
        }));
        // Not a broadcast target until its `hello` agrees a protocol version.
        // `read_chrome_messages` adds it then.
        info!("chrome client connected");
        handshake.connected();
        let hub = hub.clone();
        let handshake = handshake.clone();
        thread::spawn(move || chrome_connection(hub, stream, writer, handshake));
    }
}

/// Serve one chrome connection until EOF, then drop its writer.
///
/// Dead writers are otherwise pruned only by a failed broadcast, which an idle
/// desktop never sends. Each page reload opens a new connection, so they would
/// accumulate.
fn chrome_connection(
    hub: Arc<ChromeHub>,
    stream: UnixStream,
    writer: Arc<Mutex<UnixStream>>,
    handshake: Arc<Handshake>,
) {
    read_chrome_messages(&hub, stream, &writer, &handshake);
    hub.chromes
        .lock()
        .unwrap()
        .retain(|held| !Arc::ptr_eq(&held.writer, &writer));
    hub.watchers.forget(&writer);
    info!("chrome client disconnected");
}

/// The pinch, swipe or hold a connection began ends with it.
/// The desk's agents, offered the windows `hub`'s host lists.
struct HubAgents {
    hub: Arc<ChromeHub>,
}

impl Agents for HubAgents {
    fn let_in(
        &self,
        agent: AskingAgent,
        debugging: bool,
        told: AgentTold,
    ) -> Result<LetIn, SystemError> {
        let hub = self.hub.clone();
        let windows: OpenWindows =
            Arc::new(
                move || match hub.host.lock().unwrap().windows.list_windows() {
                    HostMessage::WindowList { windows } => windows,
                    listed => {
                        unreachable!("the host lists windows as a window list, not {listed:?}")
                    }
                },
            );
        self.hub
            .portals
            .agents()
            .let_in(agent, debugging, windows, told)
    }

    fn known(&self) -> KnownAgents {
        self.hub.portals.agents().known()
    }

    fn stop(&self, session: u32) -> Result<(), SystemError> {
        self.hub.portals.agents().stop(session)
    }

    fn forget(&self, agent: &str) -> Result<(), SystemError> {
        self.hub.portals.agents().forget(agent);
        Ok(())
    }
}

struct GestureOwner<'a> {
    hub: &'a ChromeHub,
    id: usize,
}

impl Drop for GestureOwner<'_> {
    fn drop(&mut self) {
        self.hub
            .send_request(ClientRequest::GestureOwnerGone { owner: self.id });
    }
}

/// The touch points a connection put down end with it, as its pinch does.
struct TouchOwner<'a> {
    hub: &'a ChromeHub,
    id: usize,
}

impl Drop for TouchOwner<'_> {
    fn drop(&mut self) {
        self.hub
            .send_request(ClientRequest::TouchOwnerGone { owner: self.id });
    }
}

/// A page's drag ends with the connection that sent it, as its touches do.
struct DragOwner<'a> {
    hub: &'a ChromeHub,
}

impl Drop for DragOwner<'_> {
    fn drop(&mut self) {
        self.hub.send_request(ClientRequest::DragOwnerGone);
    }
}

/// `scripted` as the screen cast picker would answer it, with the displays
/// and windows `hub` lists: a display by any of its names, as
/// [`output_named`] finds it. One nothing lists fails as not found.
fn unattended(
    hub: &ChromeHub,
    scripted: domicile_protocol::ScriptedRecording,
) -> Result<domicile_portal_screencast::recording::Unattended, SystemError> {
    let host = hub.host.lock().unwrap();
    let source = match scripted.source {
        RecordedSource::Monitor { name } => host
            .desktop
            .display_named(&name)
            .map(|name| RecordedSource::Monitor { name: name.into() }),
        source => Ok(source),
    }
    .and_then(|source| host.windows.cast_pick(source))
    .map_err(|message| SystemError {
        kind: SystemErrorKind::NotFound,
        message,
    })?;
    Ok(domicile_portal_screencast::recording::Unattended {
        source,
        how: domicile_portal_screencast::recording::How {
            sound: !scripted.silent,
            microphone: scripted.microphone,
            at_most: scripted
                .seconds
                .map(|seconds| std::time::Duration::from_secs(seconds.into())),
        },
    })
}

fn read_chrome_messages(
    hub: &Arc<ChromeHub>,
    stream: UnixStream,
    writer: &Arc<Mutex<UnixStream>>,
    handshake: &Arc<Handshake>,
) {
    // Read before the reader takes the stream. `SO_PEERCRED` is fixed at
    // `connect(2)`, so once per connection is enough. See
    // [`crate::which_engine`].
    let served_by = peer_pid(&stream);
    let reader = BufReader::new(stream);
    // Dropped when the connection ends, which kills the page's processes.
    let system = System::new(
        // A user with no home gets `/`, as `login` gives them.
        home_directory().unwrap_or_else(|| "/".into()),
        desktop_environment(
            &hub.wayland_display,
            std::env::var_os("LD_LIBRARY_PATH").as_deref(),
        ),
        hub.child_nice,
        {
            let writer = writer.clone();
            move |message| {
                // A failed write means the page is gone; this connection's
                // reader then ends and drops `system`.
                crate::protocol_trace::trace("the shell that asked", &message);
                let mut writer = writer.lock().unwrap();
                let _ = writer.write_all(to_line(&message).as_bytes());
                let _ = writer.flush();
            }
        },
    )
    // The desk's terminal follows the config's reloads.
    .with_live_environment(|| vec![terminal_variable()])
    .screenshotting_with({
        let portals = hub.portals.clone();
        move |file| portals.screenshot(file)
    })
    .recording_with({
        let hub = hub.clone();
        move |scripted| {
            let unattended = scripted
                .map(|scripted| unattended(&hub, scripted))
                .transpose()?;
            hub.portals.screen_record(unattended)
        }
    })
    .letting_agents_in(HubAgents { hub: hub.clone() })
    .previewing_with({
        let portals = hub.portals.clone();
        move |window| portals.preview(window)
    })
    .filling_logins_with(AppLogins { hub: hub.clone() })
    .sharing_shell_commands(hub.shell_commands.clone())
    .sharing_links(hub.portals.links())
    .sharing_idle_watches(hub.idle_watches.clone())
    .sharing_unlock_refusals(hub.unlock_refusals.clone())
    .setting_window_states_with({
        let hub = hub.clone();
        move |app_id, states| {
            // Checked here so the page hears of a bad id. A window that closes
            // before the Wayland thread gets this is logged there.
            if hub.host.lock().unwrap().windows.app(&app_id).is_none() {
                return Err(SystemError {
                    kind: SystemErrorKind::NotFound,
                    message: format!("no window {app_id}"),
                });
            }
            hub.send_request(ClientRequest::SetWindowStates { app_id, states });
            Ok(())
        }
    })
    .sharing_window_requests(hub.window_requests.clone())
    .sharing_bells(hub.bells.clone())
    .lending_the_pointer_with({
        let hub = hub.clone();
        move || {
            if hub.the_desk_is_locked() {
                return Err(SystemError {
                    kind: SystemErrorKind::Locked,
                    message: "the desktop is locked".into(),
                });
            }
            let eis = hub.eis.get().ok_or_else(|| SystemError {
                kind: SystemErrorKind::Other,
                message: "the desktop takes no input yet".into(),
            })?;
            Ok(Box::new(LentPointer(eis.lend_the_pointer())) as Box<dyn PointerLease>)
        }
    })
    .adding_virtual_monitors_with({
        let hub = hub.clone();
        move |wanted| {
            let queue = hub.clone();
            hub.virtual_monitors
                .add(wanted, move |request| queue.send_request(request))
        }
    })
    .sharing_idle_holds(hub.idle_holds.clone())
    .sharing_displays_asleep(hub.displays_asleep.clone())
    .sharing_keymaps(hub.keymaps.clone())
    .being_the_screen_keyboard_with(
        hub.screen_keyboard.clone(),
        {
            let hub = hub.clone();
            move |on| {
                if on && hub.foreign_input_method.load(Ordering::Relaxed) {
                    return Err(SystemError {
                        kind: SystemErrorKind::AlreadyExists,
                        message: "another input method holds the seat".into(),
                    });
                }
                let (answer, answered) = Answer::new();
                hub.send_request(ClientRequest::ClaimScreenKeyboard { on, answer });
                // Giving the seat back never fails, so nothing waits for it.
                match on {
                    true => wait_for_the_screen_keyboard(&answered, SystemErrorKind::Other),
                    false => Ok(()),
                }
            }
        },
        {
            let hub = hub.clone();
            move |typed| match typed {
                Typed::Compose {
                    preedit,
                    commit,
                    delete,
                } => {
                    let (answer, answered) = Answer::new();
                    hub.send_request(ClientRequest::TypeOnScreen {
                        preedit,
                        commit,
                        delete,
                        answer,
                    });
                    wait_for_the_screen_keyboard(&answered, SystemErrorKind::NotFound)
                }
                Typed::Key { key } => {
                    emulate(&hub, &screen_key_taps(key)).map_err(screen_key_refusal)
                }
            }
        },
    )
    .selecting_keymaps_with({
        let hub = hub.clone();
        move |keymap| {
            // Checked here so the page hears of a bad name. A reload that
            // drops it before the Wayland thread gets this is logged there.
            let listed = hub
                .keymaps
                .listed()
                .expect("the keymaps are listed before any chrome connects");
            if listed.chosen(&keymap).is_none() {
                return Err(SystemError {
                    kind: SystemErrorKind::NotFound,
                    message: format!("no keymap {keymap:?}"),
                });
            }
            hub.send_request(ClientRequest::SelectKeymap { keymap });
            Ok(())
        }
    })
    .switching_shortcuts_inhibitors_with({
        let hub = hub.clone();
        move |action| {
            hub.send_request(ClientRequest::SwitchShortcutsInhibitor { action });
            Ok(())
        }
    })
    .setting_white_points_with({
        let hub = hub.clone();
        move |display, white_point| {
            // Checked here so the page hears of a bad name. A monitor
            // unplugged before the Wayland thread gets this keeps the white
            // point for when it is back.
            let output = output_named(&hub, display)?;
            hub.send_request(ClientRequest::SetWhitePoint {
                output,
                white_point,
            });
            Ok(())
        }
    })
    .powering_displays_with({
        let hub = hub.clone();
        move |power, display| {
            // Checked here so the page hears of a bad name, as for a white
            // point.
            let display = output_named(&hub, display)?;
            hub.send_request(ClientRequest::PowerDisplays { power, display });
            Ok(())
        }
    });
    let system = Arc::new(system);
    let mut ready = false;
    // Whether this connection is in the broadcast list. Separate from `ready`
    // because a socket can send `hello` twice, and the writer must not be added
    // twice.
    let mut joined = false;
    // Whether this connection is an app's, which may make only the system
    // calls an app may. See `docs/architecture/APP-MODULES.md`.
    let mut app = false;
    let mut gesture_owner = None;
    let mut touch_owner = None;
    let mut drag_owner = None;
    for line in reader.lines() {
        let Ok(line) = line else { break };
        let said = parse_chrome(line.trim());
        // Log every frame verbatim, except `unlock`, which carries the
        // passphrase. That one is logged parsed, and its `Debug` redacts the
        // passphrase (`domicile_protocol::Passphrase`).
        //
        // A frame that fails to parse is still logged verbatim. A passphrase
        // only reaches that path if `unlock` itself is misspelled or malformed.
        if matches!(said, Ok(ChromeMessage::Unlock { .. })) {
            tracing::trace!("chrome -> host chrome_msg=an unlock, whose passphrase is not printed");
        } else {
            tracing::trace!(chrome_msg = %line.trim(), "chrome -> host");
        }
        if app {
            if !write_responses(hub, writer, answer_an_app(hub, &system, line.trim(), said)) {
                return;
            }
            continue;
        }
        let responses = match said {
            // `hello` means a page started (including after a reload or crash),
            // so it resets what the compositor records the chrome as holding. A
            // stale record would leave a hole in the page where an idle
            // client's window should be.
            Ok(ChromeMessage::Hello {
                protocol_version,
                checked,
            }) => {
                // Scoped so the `host` guard drops before `chromes` is locked
                // below. Otherwise this can deadlock: `serve_outbound` locks
                // `chromes` then a `writer`, and `write_responses` locks a
                // `writer` then `host` (via `freshened`). Needs two chromes to
                // trigger, so no test catches it. The same applies to the
                // `chromes` lock in the `else` arm.
                let responses = {
                    let mut host = hub.host.lock().unwrap();
                    apply_chrome_message(
                        &mut host,
                        &mut ready,
                        ChromeMessage::Hello {
                            protocol_version,
                            checked,
                        },
                    )
                };
                if checked {
                    hub.notifications
                        .get()
                        .expect(
                            "the notification server is handed to the hub before chromes connect",
                        )
                        .warn_that_the_engine_is_checked();
                }
                if ready {
                    // Counted so the handshake watchdog can tell "no page came"
                    // from "a page came and its version was refused".
                    handshake.agreed();
                    // Before joining, so the page knows a locked desk before it
                    // hears of any window. The `ChromeHello` below says how the
                    // desk is either way.
                    if hub.the_desk_is_locked()
                        && !write_responses(hub, writer, vec![crate::lock::announced(true)])
                    {
                        return;
                    }
                    // Join only after the version is agreed: broadcasts use
                    // this build's protocol. A refused chrome gets only its
                    // `welcome`.
                    if !joined {
                        hub.chromes.lock().unwrap().push(Chrome {
                            writer: writer.clone(),
                            syncs_frames: false,
                        });
                        joined = true;
                        debug!("chrome agreed the protocol; it now gets the desktop");
                    }
                    // A page that started again may run a shell that does not
                    // render `<app frame>`.
                    hub.chrome_syncs_frames(writer, false);
                    // Announce after joining. The Wayland thread announces open
                    // windows by broadcast, so a chrome not yet in the list
                    // would miss them. Tested by
                    // `a_chrome_that_connects_late_is_told_about_a_window_already_open`
                    // in `tests/apps.rs`, though the race is narrow and the
                    // test needs an added delay to catch a swap.
                    hub.send_request(ClientRequest::ChromeHello { served_by });
                } else if joined {
                    // This connection agreed a version earlier and has now
                    // named one this build cannot speak. Stop broadcasting to
                    // it. A later good `hello` rejoins it.
                    hub.chromes
                        .lock()
                        .unwrap()
                        .retain(|held| !Arc::ptr_eq(&held.writer, writer));
                    joined = false;
                    debug!(
                        "chrome took its protocol agreement back; it no longer gets the desktop"
                    );
                }
                responses
            }
            // Never joins the broadcast list and is not announced as a
            // chrome, so an app hears nothing of the desktop.
            Ok(ChromeMessage::AppHello { protocol_version }) => {
                if ready {
                    warn!("a chrome that said hello then said app_hello; ignored");
                    Vec::new()
                } else {
                    app = negotiate(protocol_version).is_ok();
                    debug!(app, "an app connected");
                    vec![HostMessage::Welcome {
                        protocol_version: PROTOCOL_VERSION,
                    }]
                }
            }
            // Sent to the Wayland thread so a locked desktop can refuse it.
            Ok(ChromeMessage::Spawn { command, from }) => {
                hub.send_request(ClientRequest::Spawn {
                    command,
                    from,
                    answer: None,
                    agent: None,
                });
                Vec::new()
            }
            Ok(ChromeMessage::Exec { command, agent }) => vec![HostMessage::Executed {
                refused: exec(hub, command, agent).err(),
            }],
            // A temporary change of `theme.mode`, so Settings shows it, the
            // file's next change of the mode ends it, and the desktop takes it
            // up as it takes up the file. Waits for the Wayland thread, so a
            // `which_theme` after it reads the new theme.
            Ok(ChromeMessage::SetTheme { theme }) => {
                if let Err(why) = change_the_config(hub, the_theme_mode(theme)) {
                    error!(%why, "couldn't set the theme");
                }
                Vec::new()
            }
            Ok(ChromeMessage::SetConfigOverride { path, value }) => {
                config_overrides(hub, crate::config_overrides::set_of(path, &value))
            }
            Ok(ChromeMessage::ResetConfigOverrides { paths }) => config_overrides(
                hub,
                Ok(ConfigChange::Reset {
                    paths: paths
                        .into_iter()
                        .map(crate::config_overrides::path_of)
                        .collect(),
                }),
            ),
            Ok(ChromeMessage::WhichConfigOverrides) => {
                config_overrides(hub, Ok(ConfigChange::Which))
            }
            Ok(ChromeMessage::WhichTheme) => {
                answer_on_the_connection(hub, ConnectionRequest::WhichTheme)
            }
            Ok(ChromeMessage::WhichMonitors) => {
                answer_on_the_connection(hub, ConnectionRequest::WhichMonitors)
            }
            Ok(ChromeMessage::WhichDisplays) => {
                answer_on_the_connection(hub, ConnectionRequest::WhichDisplays)
            }
            Ok(ChromeMessage::WhichWindows) => {
                answer_on_the_connection(hub, ConnectionRequest::WhichWindows)
            }
            Ok(ChromeMessage::WhichStatus) => {
                answer_on_the_connection(hub, ConnectionRequest::WhichStatus)
            }
            Ok(ChromeMessage::WhichIdleTime) => {
                answer_on_the_connection(hub, ConnectionRequest::WhichIdleTime)
            }
            Ok(ChromeMessage::WhichShellCommands) => {
                answer_on_the_connection(hub, ConnectionRequest::WhichShellCommands)
            }
            Ok(ChromeMessage::WhichShellBindings) => {
                answer_on_the_connection(hub, ConnectionRequest::WhichShellBindings)
            }
            Ok(ChromeMessage::WhichGlobalShortcuts) => {
                answer_on_the_connection(hub, ConnectionRequest::WhichGlobalShortcuts)
            }
            Ok(ChromeMessage::WhichInputs) => {
                answer_on_the_connection(hub, ConnectionRequest::WhichInputs)
            }
            Ok(ChromeMessage::ActOnWindow { id, act }) => {
                vec![HostMessage::WindowActed {
                    refused: act_on_window(hub, &id, act).err(),
                }]
            }
            // Waits on the Wayland thread, which alone knows the monitors.
            // Only `domicile configure-display` sends it, on a connection of
            // its own, so no chrome's input waits behind it.
            Ok(ChromeMessage::ConfigureDisplay { display, change }) => {
                vec![HostMessage::DisplayConfigured {
                    refused: configure_display(hub, display, change).err(),
                }]
            }
            // Only `domicile set-log-level` sends it, on a connection of its own.
            Ok(ChromeMessage::SetLogLevels { levels }) => vec![HostMessage::LogLevelsSet {
                refused: hub
                    .log_filter
                    .get()
                    .expect("the log filter is set before any chrome connects")
                    .set(&levels)
                    .err(),
            }],
            // Waits for a frame of every monitor. Only `domicile screenshot
            // --fit` sends it, on a connection of its own.
            Ok(ChromeMessage::ShootDesk { file, fit, area }) => {
                let shot = shoot_desk(hub, file, fit, area);
                vec![HostMessage::DeskShot {
                    shot: shot.as_ref().ok().copied(),
                    refused: shot.err(),
                }]
            }
            Ok(ChromeMessage::AskForWindow { agent, window, why }) => {
                vec![HostMessage::WindowAsked {
                    refused: ask_for_window(hub, agent, window, why).err(),
                }]
            }
            Ok(ChromeMessage::Emulate { input, agent }) => vec![HostMessage::Emulated {
                refused: match agent {
                    None => emulate(hub, &input).map_err(|refused| refused.to_string()),
                    Some(session) => emulate_for_an_agent(hub, &input, session),
                }
                .err(),
            }],
            // For `domicile subscribe`. Not checked against the lock: each
            // topic is one a `which_*` answers while locked. The writer thread
            // sends the answers, so this thread never waits on them.
            Ok(ChromeMessage::Watch { topics }) => {
                hub.watchers.watch(writer.clone(), &topics);
                hub.outbound.watched();
                Vec::new()
            }
            // The Wayland thread runs the theme turnover and its deadline
            // timer.
            Ok(ChromeMessage::ThemeCaptured { theme }) => {
                hub.send_request(ClientRequest::ThemeCaptured {
                    chrome: chrome_key(writer),
                    theme,
                });
                Vec::new()
            }
            // Handled by the compositor, which owns the seat's clipboard and
            // the history. No response; the shell sees the next `clipboard`
            // broadcast.
            Ok(ChromeMessage::CopyClipboardEntry { entry }) => {
                hub.send_request(ClientRequest::CopyClipboardEntry { entry });
                Vec::new()
            }
            Ok(ChromeMessage::RemoveClipboardEntry { entry }) => {
                hub.send_request(ClientRequest::RemoveClipboardEntry { entry });
                Vec::new()
            }
            // Sent to the Wayland thread so a locked desktop can refuse it.
            Ok(ChromeMessage::ActivateTrayItem { id, action }) => {
                hub.send_request(ClientRequest::ActivateTrayItem { id, action });
                Vec::new()
            }
            // Sent to the Wayland thread so a locked desktop can refuse it,
            // since an action can raise a window. The shell sees the result in
            // the next `notifications`.
            Ok(ChromeMessage::DismissNotifications { ids }) => {
                hub.send_request(ClientRequest::DismissNotifications { ids });
                Vec::new()
            }
            Ok(ChromeMessage::InvokeNotificationAction { id, action }) => {
                hub.send_request(ClientRequest::InvokeNotificationAction { id, action });
                Vec::new()
            }
            Ok(ChromeMessage::ReplyToNotification { id, text }) => {
                hub.send_request(ClientRequest::ReplyToNotification { id, text });
                Vec::new()
            }
            // Sent to the Wayland thread so a locked desktop can refuse it:
            // an answer grants an application what it asked for.
            Ok(ChromeMessage::AnswerPortalRequest { id, answer }) => {
                hub.send_request(ClientRequest::AnswerPortalRequest { id, answer });
                Vec::new()
            }
            Ok(ChromeMessage::SearchFiles { query }) => {
                answer_on_the_connection(hub, ConnectionRequest::SearchFiles { query })
            }
            Ok(ChromeMessage::SystemRequest { id, request }) => {
                // Only a shell's menu click: an app's page draws no tray. The
                // click waits until the app holds its token.
                let handed = domicile_host::tray::menu_clicked(&request).map(|bus| {
                    let (handed, ended) = TokenHanded::new();
                    hub.send_request(ClientRequest::TrayMenuClicked {
                        bus: bus.to_string(),
                        handed,
                    });
                    ended
                });
                match aimed(hub, request) {
                    Ok(request) => {
                        call_the_system(hub, &system, Caller::Shell, id, request, move || {
                            if let Some(ended) = handed {
                                // Only ever ends by the sender dropping.
                                let _ = ended.recv();
                            }
                        })
                    }
                    Err(message) => vec![HostMessage::SystemReply {
                        id,
                        reply: SystemReply::Failed {
                            error: SystemError {
                                kind: SystemErrorKind::Other,
                                message,
                            },
                        },
                    }],
                }
            }
            Ok(ChromeMessage::PointerMotion {
                app_id,
                x,
                y,
                moved,
            }) => {
                hub.send_request(ClientRequest::PointerMotion {
                    app_id,
                    x,
                    y,
                    moved,
                });
                Vec::new()
            }
            Ok(ChromeMessage::PointerConstrained { app_id, active }) => {
                hub.send_request(ClientRequest::PointerConstrained { app_id, active });
                Vec::new()
            }
            Ok(ChromeMessage::PointerRelative {
                app_id,
                dx,
                dy,
                dx_unaccel,
                dy_unaccel,
            }) => {
                hub.send_request(ClientRequest::PointerRelative {
                    app_id,
                    dx,
                    dy,
                    dx_unaccel,
                    dy_unaccel,
                });
                Vec::new()
            }
            Ok(ChromeMessage::PointerLeave { .. }) => {
                hub.send_request(ClientRequest::PointerLeave);
                Vec::new()
            }
            Ok(ChromeMessage::PointerPinch { app_id, pinch }) => {
                let owner = gesture_owner
                    .get_or_insert_with(|| GestureOwner {
                        hub,
                        id: Arc::as_ptr(writer) as usize,
                    })
                    .id;
                hub.send_request(ClientRequest::PointerPinch {
                    owner,
                    app_id,
                    pinch,
                });
                Vec::new()
            }
            Ok(ChromeMessage::PointerSwipe { swipe }) => {
                let owner = gesture_owner
                    .get_or_insert_with(|| GestureOwner {
                        hub,
                        id: Arc::as_ptr(writer) as usize,
                    })
                    .id;
                hub.send_request(ClientRequest::PointerSwipe { owner, swipe });
                Vec::new()
            }
            Ok(ChromeMessage::PointerHold { hold }) => {
                let owner = gesture_owner
                    .get_or_insert_with(|| GestureOwner {
                        hub,
                        id: Arc::as_ptr(writer) as usize,
                    })
                    .id;
                hub.send_request(ClientRequest::PointerHold { owner, hold });
                Vec::new()
            }
            Ok(ChromeMessage::Touch { app_id, touch }) => {
                let owner = touch_owner
                    .get_or_insert_with(|| TouchOwner {
                        hub,
                        id: Arc::as_ptr(writer) as usize,
                    })
                    .id;
                hub.send_request(ClientRequest::Touch {
                    owner,
                    app_id,
                    touch,
                });
                Vec::new()
            }
            Ok(ChromeMessage::DragContents { items }) => {
                hub.send_request(ClientRequest::DragContents { items });
                Vec::new()
            }
            Ok(ChromeMessage::Drag { app_id, drag }) => {
                drag_owner.get_or_insert_with(|| DragOwner { hub });
                hub.send_request(ClientRequest::Drag { app_id, drag });
                Vec::new()
            }
            Ok(ChromeMessage::PointerButton {
                button, pressed, ..
            }) => {
                hub.send_request(ClientRequest::PointerButton { button, pressed });
                Vec::new()
            }
            Ok(ChromeMessage::PointerAxis {
                dx,
                dy,
                v120_x,
                v120_y,
                source,
                stop_x,
                stop_y,
                ..
            }) => {
                hub.send_request(ClientRequest::PointerAxis {
                    dx,
                    dy,
                    v120_x,
                    v120_y,
                    source,
                    stop_x,
                    stop_y,
                });
                Vec::new()
            }
            Ok(ChromeMessage::Key {
                keycode,
                pressed,
                modifiers,
                ..
            }) => {
                hub.send_request(ClientRequest::Key {
                    keycode,
                    pressed,
                    modifiers,
                });
                Vec::new()
            }
            // No response here. A correct passphrase broadcasts `locked: false`
            // to every chrome from the Wayland thread, so all monitors unlock
            // together. A refusal is logged without the passphrase; see
            // `crate::lock`.
            Ok(ChromeMessage::Unlock { passphrase }) => {
                hub.send_request(ClientRequest::Unlock { passphrase });
                Vec::new()
            }
            // Handled on the Wayland thread, which holds the lock. The response
            // is the `locked` broadcast.
            Ok(ChromeMessage::Lock) => {
                hub.send_request(ClientRequest::Lock);
                Vec::new()
            }
            // The chrome's density sets the output scale, which is Wayland
            // state, not something `Host` models.
            Ok(ChromeMessage::SetDevicePixelRatio { ratio }) => {
                hub.send_request(ClientRequest::SetOutputScale {
                    ratio,
                    scale: output_scale(ratio, hub.max_scale.load(Ordering::Relaxed)),
                });
                Vec::new()
            }
            // The desktop is the chrome's browser window, which the compositor
            // cannot see. This message is its only source for the desktop size.
            Ok(ChromeMessage::SetDesktopSize { size }) => {
                hub.send_request(ClientRequest::SetOutputSize {
                    logical: (size[0].round() as i32, size[1].round() as i32),
                });
                Vec::new()
            }
            // Which displays a window is on is Wayland state, not something
            // `Host` models.
            Ok(ChromeMessage::SetAppBounds {
                app_id,
                position: [x, y],
                size: [width, height],
            }) => {
                hub.send_request(ClientRequest::SetAppBounds {
                    app_id,
                    bounds: domicile_scene::Bounds {
                        min: domicile_scene::Point::new(x, y),
                        max: domicile_scene::Point::new(x + width, y + height),
                    },
                });
                Vec::new()
            }
            // `Host` decides focus and the seat follows its answer, so the
            // keyboard and the page always agree on the focused window.
            Ok(ChromeMessage::FocusApp { app_id }) => {
                let (out, holder, window) = {
                    let mut host = hub.host.lock().unwrap();
                    let out = apply_chrome_message(
                        &mut host,
                        &mut ready,
                        ChromeMessage::FocusApp {
                            app_id: app_id.clone(),
                        },
                    );
                    let window = host.windows.window_under_popups(&app_id).to_string();
                    (out, host.windows.focus_holder(), window)
                };
                if holder.as_deref() != Some(window.as_str()) {
                    debug!(app_id = %app_id, "keyboard focus -> a window this compositor does not know; the keyboard stays where it was");
                }
                hub.send_request(ClientRequest::KeyboardFocus { app_id: holder });
                out
            }
            // Only the client's toplevel can close it. `app_closed` removes the
            // window once it goes away.
            Ok(ChromeMessage::CloseApp { app_id }) => {
                hub.send_request(ClientRequest::CloseApp { app_id });
                Vec::new()
            }
            Ok(ChromeMessage::TakeOver { app_id }) => {
                hub.send_request(ClientRequest::TakeOver { app_id });
                Vec::new()
            }
            Ok(ChromeMessage::GiveBack { app_id }) => {
                hub.send_request(ClientRequest::GiveBack { app_id });
                Vec::new()
            }
            Ok(ChromeMessage::AnswerAgent {
                seat,
                window,
                hand_over,
            }) => {
                hub.send_request(ClientRequest::AnswerAgent {
                    seat,
                    window,
                    hand_over,
                });
                Vec::new()
            }
            // Held per connection, since every chrome hears each move. See
            // `ChromeHub::syncs_frames`.
            Ok(ChromeMessage::TextInput { field }) => {
                hub.send_request(ClientRequest::TextInput { field });
                Vec::new()
            }
            Ok(ChromeMessage::KeyForInputMethod { keycode, pressed }) => {
                hub.send_request(ClientRequest::KeyForInputMethod { keycode, pressed });
                Vec::new()
            }
            Ok(ChromeMessage::Activity { input, kind }) => {
                hub.send_request(ClientRequest::Activity { input, kind });
                Vec::new()
            }
            Ok(ChromeMessage::EngineFault { what }) => {
                error!(what, "the engine caught itself in a bug");
                hub.notifications
                    .get()
                    .expect("the notification server is handed to the hub before chromes connect")
                    .warn_of_an_engine_fault(&what);
                Vec::new()
            }
            Ok(ChromeMessage::DeskPointer { at, windows }) => {
                hub.send_request(ClientRequest::DeskPointer { at, windows });
                Vec::new()
            }
            Ok(ChromeMessage::DeskCursor { image }) => {
                hub.send_request(ClientRequest::DeskCursor { image });
                Vec::new()
            }
            Ok(ChromeMessage::AgentInputReached {
                serial,
                window,
                refused,
            }) => {
                hub.send_request(ClientRequest::AgentPageReached {
                    serial,
                    window,
                    refused,
                });
                Vec::new()
            }
            Ok(ChromeMessage::PersonInAgentsWindow {
                seat,
                window,
                keyboard,
            }) => {
                hub.send_request(ClientRequest::PersonInAgentsWindow {
                    seat,
                    window,
                    keyboard,
                });
                Vec::new()
            }
            Ok(ChromeMessage::SyncFrames) => {
                hub.chrome_syncs_frames(writer, true);
                Vec::new()
            }
            Ok(ChromeMessage::FocusChrome) => {
                hub.send_request(ClientRequest::KeyboardFocus { app_id: None });
                let mut host = hub.host.lock().unwrap();
                apply_chrome_message(&mut host, &mut ready, ChromeMessage::FocusChrome)
            }
            // No catch-all, so a new message type is a compile error here.
            //
            // An unparseable message is dropped, so a chrome one version out of
            // step cannot crash the compositor, but it is logged. A system
            // call fails, so the page isn't left waiting on it.
            Err(err) => {
                // Log the error, which names the field, but not the frame. The
                // frame may hold keycodes or argv, and drifting
                // `pointer_motion` would log 60 lines a second. The frame is
                // already logged at trace above.
                error!(%err, "{}", grepped::UNPARSEABLE);
                system
                    .refuse_unreadable(line.trim(), &err)
                    .into_iter()
                    .collect()
            }
        };
        // Any message may have moved focus, so check once here instead of
        // keeping a per-message list in sync with the protocol.
        //
        // Broadcast, because focus belongs to the whole desktop and
        // [`Windows::focus_change`] reports each change once. Drop the guard
        // before broadcasting; the Wayland thread needs the lock.
        let moved = hub.host.lock().unwrap().windows.focus_change();
        for message in moved {
            hub.broadcast(message);
        }
        if !write_responses(hub, writer, responses) {
            return;
        }
    }
}

/// The output name of the monitor a shell or the CLI called `display`, which
/// may be any of its names (see [`domicile_host::DesktopState::display_named`]).
/// `None` stays `None`: every monitor.
fn output_named(hub: &ChromeHub, display: Option<String>) -> Result<Option<String>, SystemError> {
    display
        .map(|name| {
            hub.host
                .lock()
                .unwrap()
                .desktop
                .display_named(&name)
                .map(str::to_string)
                .map_err(|message| SystemError {
                    kind: SystemErrorKind::NotFound,
                    message,
                })
        })
        .transpose()
}

/// Answer a connection request, unless the desktop is locked.
///
/// These are answered off the Wayland thread so a per-keystroke search never
/// waits on a frame. The lock lives on the Wayland thread, so this checks it
/// through [`Seen`](crate::lock::Seen) with the same [`crate::lock::refused`] that
/// `handle_client_request` uses.
///
/// A refusal gets no response, which reveals nothing about the query or path
/// and matches a desktop with no index.
fn answer_on_the_connection(hub: &ChromeHub, request: ConnectionRequest) -> Vec<HostMessage> {
    let refusal = if hub.the_desk_is_locked() {
        crate::lock::refused(Asked::OnTheConnection(&request))
    } else {
        None
    };
    match refusal {
        Some(refusal) => {
            say_what_the_lock_refused(refusal);
            Vec::new()
        }
        None => answered_on_the_connection(hub, request),
    }
}

/// Do `act` to the native window `id`, for `domicile focus-window`,
/// `close-window` and `kill-window`, or say why not.
///
/// Refused while locked, like the shell's own `close_app`, since each acts on
/// what the lock screen hides.
fn act_on_window(hub: &ChromeHub, id: &str, act: WindowAct) -> Result<(), String> {
    if hub.the_desk_is_locked() {
        return Err("the desktop is locked".to_string());
    }
    let (app_id, pid) = hub.host.lock().unwrap().windows.native_window(id)?;
    match act {
        // As an activation request: the shell shows it, or refuses.
        WindowAct::Focus => broadcast_focus_request(hub, &app_id),
        WindowAct::Close => hub.send_request(ClientRequest::CloseApp { app_id }),
        WindowAct::Kill => {
            // A window of this process's own, like an embedded engine's, is
            // not killed with the desktop under it.
            if pid <= 1 || pid == std::process::id() as i32 {
                return Err(format!(
                    "{id} belongs to process {pid}, which is not killed from here"
                ));
            }
            // SAFETY: `kill` takes any pid and signal and only reports errors.
            if unsafe { libc::kill(pid, libc::SIGKILL) } != 0 {
                return Err(format!(
                    "could not kill process {pid}, which has {id}: {}",
                    std::io::Error::last_os_error()
                ));
            }
        }
    }
    Ok(())
}

/// Write a PNG of the desk, or its `area`, to `file` for `domicile screenshot --fit`, or say
/// why not. Refused while locked, like the shell's own screenshot.
fn shoot_desk(
    hub: &ChromeHub,
    file: String,
    fit: u32,
    area: Option<DeskRect>,
) -> Result<DeskShot, String> {
    if hub.the_desk_is_locked() {
        return Err("the desktop is locked".to_string());
    }
    hub.portals.shoot_desk(file.into(), fit, area)
}

/// The desk's keyboard, as the compositor compiled it, or why there is none.
fn desk_keyboard(hub: &ChromeHub) -> Result<Keyboard, String> {
    let keymap = match hub.host.lock().unwrap().desktop.describe_keymap() {
        Some(HostMessage::Keymap { keymap }) => keymap,
        _ => return Err("the desktop has no keyboard yet".to_string()),
    };
    Ok(Keyboard::from_text(&keymap)
        .expect("the compositor wrote this keymap, so xkb reads it back"))
}

/// The input an on-screen keyboard's key tap sends. A single character is
/// typed as text, with the Shift or AltGr it needs: an editor without an
/// input method, such as an Android app under Waydroid, takes only keys, and
/// a keysym alone types `A` as `a`. Anything longer names a keysym, such as
/// `Return`.
fn screen_key_taps(key: String) -> Vec<EmulatedInput> {
    if key.chars().count() == 1 {
        return vec![EmulatedInput::Text { text: key }];
    }
    vec![
        EmulatedInput::Key {
            key: key.clone(),
            pressed: true,
        },
        EmulatedInput::Key {
            key,
            pressed: false,
        },
    ]
}

/// How long an on-screen keyboard call waits for the Wayland thread.
const SCREEN_KEYBOARD_ANSWER: std::time::Duration = std::time::Duration::from_secs(5);

/// The Wayland thread's answer to an on-screen keyboard call, with its
/// refusal as a `kind` error.
fn wait_for_the_screen_keyboard(
    answered: &std::sync::mpsc::Receiver<Result<(), String>>,
    kind: SystemErrorKind,
) -> Result<(), SystemError> {
    match answered.recv_timeout(SCREEN_KEYBOARD_ANSWER) {
        Ok(Ok(())) => Ok(()),
        Ok(Err(message)) => Err(SystemError { kind, message }),
        Err(_) => Err(SystemError {
            kind: SystemErrorKind::Other,
            message: "the desktop did not answer in time".to_string(),
        }),
    }
}

/// An on-screen key tap's refusal, as the page hears it.
fn screen_key_refusal(refused: Refused) -> SystemError {
    let message = refused.to_string();
    match refused {
        Refused::Locked => SystemError {
            kind: SystemErrorKind::Locked,
            message,
        },
        Refused::Unsendable(_) => SystemError {
            kind: SystemErrorKind::InvalidInput,
            message,
        },
    }
}

/// Why the desk took none of some emulated input.
#[derive(Debug, PartialEq, Eq)]
enum Refused {
    /// The desktop is locked.
    Locked,
    /// The input cannot be sent, for the reason given.
    Unsendable(String),
}

impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Refused::Locked => f.write_str("the desktop is locked"),
            Refused::Unsendable(why) => f.write_str(why),
        }
    }
}

impl From<String> for Refused {
    fn from(why: String) -> Refused {
        Refused::Unsendable(why)
    }
}

/// Send `input` to the desk for `domicile pointer`, `key` and `type`, or say
/// why not. Nothing is sent when any of it cannot be. Refused while locked,
/// as [`domicile_eis`] refuses every emulated event then.
fn emulate(hub: &ChromeHub, input: &[EmulatedInput]) -> Result<(), Refused> {
    if hub.the_desk_is_locked() {
        return Err(Refused::Locked);
    }
    let keyboard = desk_keyboard(hub)?;
    let steps = steps(input, &keyboard)?;
    if steps.iter().any(|step| matches!(step, Step::Hold { .. })) {
        return Err(Refused::Unsendable(
            "only an agent's own seat holds a window: give --agent".to_string(),
        ));
    }
    let eis = hub
        .eis
        .get()
        .ok_or_else(|| Refused::Unsendable("the desktop takes no input yet".to_string()))?;
    // Dropped at the end, which lets go of every key and button it holds.
    let emulator = eis.emulate();
    for step in steps {
        match step {
            Step::Send(emulated) => emulator.send(emulated),
            Step::Keysym { keysym, pressed } => emulator.keysym(keysym, pressed),
            Step::Wait(time) => std::thread::sleep(time),
            Step::Focus { window } => focus_for_the_user(hub, &window)?,
            Step::Hold { .. } => unreachable!("refused above"),
        }
    }
    Ok(())
}

/// How long the shell has to give a window the user's keyboard.
const FOCUSING_A_WINDOW: std::time::Duration = std::time::Duration::from_secs(5);

/// Ask the shell to give the native window `id` the user's keyboard, as
/// `domicile focus-window` does, and wait until it is there.
fn focus_for_the_user(hub: &ChromeHub, id: &str) -> Result<(), String> {
    let (app_id, _) = hub.host.lock().unwrap().windows.native_window(id)?;
    broadcast_focus_request(hub, &app_id);
    if hub.keyboard.reaches(&app_id, FOCUSING_A_WINDOW) {
        Ok(())
    } else {
        Err(format!("the shell didn't give window {id} the keyboard"))
    }
}

/// How long an agent's input waits for the Wayland thread to carry it out.
const AGENT_INPUT: std::time::Duration = std::time::Duration::from_secs(5);

/// Send `input` on agent session `session`'s own seat, or say why not. It
/// goes as far as it can and stops at the first step its seat can't take;
/// every key and button it held comes up at the end. Only an agent the user
/// let reach the whole desk has a seat: one let reach some windows acts on
/// them by ref.
fn emulate_for_an_agent(
    hub: &ChromeHub,
    input: &[EmulatedInput],
    session: u32,
) -> Result<(), String> {
    an_agent_on_the_desk(hub, session)?;
    let keyboard = desk_keyboard(hub)?;
    // Each run between waits goes to the Wayland thread at once.
    let mut runs = vec![(Vec::new(), None)];
    for step in steps(input, &keyboard)? {
        match step {
            Step::Wait(time) => {
                runs.last_mut().expect("never empty").1 = Some(time);
                runs.push((Vec::new(), None));
            }
            Step::Send(emulated) => runs
                .last_mut()
                .expect("never empty")
                .0
                .push(AgentStep::Send(emulated)),
            Step::Keysym { keysym, pressed } => runs
                .last_mut()
                .expect("never empty")
                .0
                .push(AgentStep::Keysym { keysym, pressed }),
            Step::Focus { window } => runs
                .last_mut()
                .expect("never empty")
                .0
                .push(AgentStep::Focus { window }),
            Step::Hold { window } => runs
                .last_mut()
                .expect("never empty")
                .0
                .push(AgentStep::Hold { window }),
        }
    }
    let last = runs.len() - 1;
    for (at, (steps, then_wait)) in runs.into_iter().enumerate() {
        let (answer, answered) = Answer::new();
        hub.send_request(ClientRequest::AgentInput {
            session,
            steps,
            let_go: at == last,
            answer,
        });
        match answered.recv_timeout(AGENT_INPUT) {
            Ok(done) => done?,
            Err(_) => {
                // Whatever it holds comes up once the Wayland thread gets to
                // it.
                hub.send_request(ClientRequest::AgentInput {
                    session,
                    steps: Vec::new(),
                    let_go: true,
                    answer: Answer::new().0,
                });
                return Err("the desktop did not answer in time".to_string());
            }
        }
        if let Some(time) = then_wait {
            std::thread::sleep(time);
        }
    }
    Ok(())
}

/// Why agent session `session` can't use its own pointer and keyboard on
/// the desk, if it can't.
fn an_agent_on_the_desk(hub: &ChromeHub, session: u32) -> Result<(), String> {
    if hub.the_desk_is_locked() {
        return Err("the desktop is locked".to_string());
    }
    let known = hub.portals.agents().known();
    let Some(agent) = known
        .connected
        .iter()
        .find(|agent| agent.session == session)
    else {
        return Err(format!("no agent is in as session {session}"));
    };
    if agent.reach != AgentReach::Desk {
        return Err(
            "the user let this agent reach some windows, by ref: not the pointer or \
             the keyboard"
                .to_string(),
        );
    }
    Ok(())
}

/// Ask the user to hand agent session `session` window `window`, saying
/// `why`, and wait for their answer for `domicile ask-for-window`.
fn ask_for_window(
    hub: &ChromeHub,
    session: u32,
    window: String,
    why: String,
) -> Result<(), String> {
    an_agent_on_the_desk(hub, session)?;
    static CALLS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let call = CALLS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let (answer, answered) = Answer::new();
    hub.send_request(ClientRequest::AskForWindow {
        session,
        call,
        window,
        why,
        answer,
    });
    if let Ok(handed) = answered.recv_timeout(ASKING_FOR_A_WINDOW) {
        return handed;
    }
    let (done, ended) = Answer::new();
    hub.send_request(ClientRequest::AskUnanswered {
        session,
        call,
        done,
    });
    // The user may have answered just before the ask ended: that answer
    // stands.
    let _ = ended.recv_timeout(ENDING_AN_ASK);
    answered.try_recv().unwrap_or_else(|_| {
        Err(format!(
            "the user did not answer in {} seconds: act on it by ref, or ask again later",
            ASKING_FOR_A_WINDOW.as_secs()
        ))
    })
}

/// How long an ask for a window that went unanswered waits for the Wayland
/// thread to end it.
const ENDING_AN_ASK: std::time::Duration = std::time::Duration::from_secs(2);

/// How long `domicile configure-display` waits for the Wayland thread to lay
/// the desktop out again.
const CONFIGURING_A_DISPLAY: std::time::Duration = std::time::Duration::from_secs(5);

/// How long `domicile exec` waits for the Wayland thread to start a program.
const STARTING_A_PROGRAM: std::time::Duration = std::time::Duration::from_secs(2);

/// Start `command` for `domicile exec`, or say why it did not start. Refused
/// while locked, as the shell's own spawns are. `agent` is the session it
/// is started for, if any.
fn exec(hub: &ChromeHub, command: Vec<String>, agent: Option<u32>) -> Result<(), String> {
    if hub.the_desk_is_locked() {
        return Err("the desktop is locked".to_string());
    }
    let (answer, answered) = Answer::new();
    hub.send_request(ClientRequest::Spawn {
        command,
        from: None,
        answer: Some(answer),
        agent,
    });
    answered
        .recv_timeout(STARTING_A_PROGRAM)
        .map_err(|_| "the desktop did not answer in time".to_string())?
}

/// Ask the Wayland thread to change a monitor's setup, and wait for its word.
fn configure_display(
    hub: &ChromeHub,
    display: String,
    change: DisplayChange,
) -> Result<(), String> {
    let (answer, answered) = Answer::new();
    hub.send_request(ClientRequest::ConfigureDisplay {
        display,
        change,
        answer,
    });
    answered
        .recv_timeout(CONFIGURING_A_DISPLAY)
        .map_err(|_| "the desktop did not answer in time".to_string())?
}

/// How long the Wayland thread may take to change the config.
const CHANGING_THE_CONFIG: std::time::Duration = std::time::Duration::from_secs(10);

/// `theme` as a temporary change of `theme.mode`.
fn the_theme_mode(theme: Theme) -> ConfigChange {
    ConfigChange::Set {
        path: vec![
            ConfigKey::Name("theme".to_string()),
            ConfigKey::Name("mode".to_string()),
        ],
        value: serde_json::Value::String(
            match theme {
                Theme::Dark => "dark",
                Theme::Light => "light",
            }
            .to_string(),
        ),
    }
}

/// Has the Wayland thread do `change`, and returns the temporary changes after
/// it.
fn change_the_config(
    hub: &ChromeHub,
    change: ConfigChange,
) -> Result<Vec<domicile_protocol::ConfigOverride>, String> {
    let (answer, answered) = crate::config_overrides::Answer::new();
    hub.send_request(ClientRequest::ChangeConfig { change, answer });
    answered
        .recv_timeout(CHANGING_THE_CONFIG)
        .map_err(|_| "the desktop did not answer in time".to_string())?
}

/// Answers a chrome's request of the temporary changes: the changes after it,
/// or why it was refused with the changes as they stand.
fn config_overrides(hub: &ChromeHub, change: Result<ConfigChange, String>) -> Vec<HostMessage> {
    let done = change.and_then(|change| change_the_config(hub, change));
    let refused = done.as_ref().err().cloned();
    let overrides = match done {
        Ok(overrides) => overrides,
        // The changes as the hub last heard them: asking again could fail
        // the same way.
        Err(_) => hub.config_overrides.lock().unwrap().clone(),
    };
    vec![HostMessage::ConfigOverrides { overrides, refused }]
}

/// Answer a message from an app's connection: a system call it may make, or
/// nothing.
fn answer_an_app(
    hub: &ChromeHub,
    system: &Arc<System>,
    line: &str,
    said: Result<ChromeMessage, serde_json::Error>,
) -> Vec<HostMessage> {
    match said {
        Ok(ChromeMessage::SystemRequest { id, request }) => match refused_to_an_app(id, &request) {
            Some(refusal) => vec![refusal],
            None => call_the_system(hub, system, Caller::App, id, request, || {}),
        },
        Ok(_) => {
            warn!("an app sent a message only a shell may send; dropped");
            Vec::new()
        }
        Err(err) => {
            error!(%err, "{}", grepped::UNPARSEABLE);
            system.refuse_unreadable(line, &err).into_iter().collect()
        }
    }
}

/// `request`, with the window a shell command's `--window` names named as
/// the shell knows it: a native window's app id or a browser window's engine
/// id, for one given by its `list-windows` id. An agent's command that names
/// none names the window its own keyboard is in, never the user's focus, or
/// none while its keyboard is in no window: the shell runs a command on no
/// window on the agent's own desk. Errs when an agent's command names a
/// window its seat doesn't hold, so an agent acts only on its own windows.
fn aimed(hub: &ChromeHub, request: SystemRequest) -> Result<SystemRequest, String> {
    let SystemRequest::SendShell { command, agent } = request else {
        return Ok(request);
    };
    let (window, mut command) = named_window(&command)?;
    let host = hub.host.lock().unwrap();
    let window = match (window, agent) {
        (None, None) => None,
        // An agent's command acts on its own focus, not the user's.
        (None, Some(session)) => host
            .windows
            .focused_by(&format!("agent-{session}"))
            .map(str::to_string),
        (Some(said), agent) => {
            let window = host
                .windows
                .window_listed_as(&said)
                .unwrap_or_else(|| said.clone());
            if let Some(session) = agent {
                if host.windows.held_by(&window) != Some(format!("agent-{session}").as_str()) {
                    return Err(format!(
                        "your seat doesn't hold window {said}: focus_window it first, or act on it by ref"
                    ));
                }
            }
            Some(window)
        }
    };
    command.extend(
        window
            .into_iter()
            .flat_map(|window| [WINDOW_FLAG.to_string(), window]),
    );
    Ok(SystemRequest::SendShell { command, agent })
}

/// Who makes a system call.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Caller {
    /// The shell, which draws the lock screen.
    Shell,
    /// An app module's page.
    App,
}

/// What becomes of a system call.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Judgment {
    Runs,
    /// The desktop is locked, and polkit's rules decide.
    AsksPolkit,
    Refused(Refusal),
}

/// Whether `caller`'s `request` runs. A rule speaks only for the lock screen,
/// so an app is never asked about.
fn judged(locked: bool, caller: Caller, request: &SystemRequest) -> Judgment {
    if !locked {
        return Judgment::Runs;
    }
    match (crate::lock::refused(Asked::System(reach(request))), caller) {
        (None, _) => Judgment::Runs,
        (Some(_), Caller::Shell) if may_be_asked_about(request) => Judgment::AsksPolkit,
        (Some(refusal), _) => Judgment::Refused(refusal),
    }
}

/// Run a system call for `caller`, unless the lock refuses it. A D-Bus call
/// is made once `first` returns. See [`System::handle_after`].
///
/// Answers go straight to the page from `system`'s threads. The only response
/// returned here is a refusal. See `docs/SHELL-SYSTEM-ACCESS.md`.
fn call_the_system(
    hub: &ChromeHub,
    system: &Arc<System>,
    caller: Caller,
    id: u32,
    request: SystemRequest,
    first: impl FnOnce() + Send + 'static,
) -> Vec<HostMessage> {
    let handled = match judged(hub.the_desk_is_locked(), caller, &request) {
        Judgment::Refused(refusal) => {
            say_what_the_lock_refused(refusal);
            return locked_out(id, &request).into_iter().collect();
        }
        Judgment::Runs => system.handle_after(id, request, move || {
            first();
            Ok(())
        }),
        Judgment::AsksPolkit => {
            let (policy, asked) = (hub.lock_policy.clone(), request.clone());
            let allowed = move || {
                first();
                allowed_by(&policy, &asked)
            };
            match request {
                SystemRequest::DbusMatch { .. } => {
                    started_once_allowed(system, id, request, allowed);
                    Handled::Done
                }
                _ => system.handle_after(id, request, allowed),
            }
        }
    };
    match handled {
        Handled::Done => {}
        Handled::NothingRunning => debug!(id, "a system call drove an id that has ended"),
        Handled::Malformed => error!(
            id,
            "a system call drove an id with a request that does not fit it"
        ),
    }
    Vec::new()
}

/// Start `request` once `allowed`, or tell the page why not.
///
/// [`System::handle_after`] starts a match on the caller's thread, which reads
/// the passphrase, so another one waits. A page that leaves meanwhile, as when
/// the shell reloads, takes `system` with it, and nothing starts.
fn started_once_allowed(
    system: &Arc<System>,
    id: u32,
    request: SystemRequest,
    allowed: impl FnOnce() -> Result<(), SystemError> + Send + 'static,
) {
    let page = Arc::downgrade(system);
    thread::spawn(move || {
        let allowed = allowed();
        if let Some(system) = page.upgrade() {
            system.handle_after(id, request, || allowed);
        }
    });
}

/// Whether polkit's rules allow `request` at a locked desktop. Waits for
/// polkit.
///
/// What a rule allows is logged at any levels, so the desktop's owner can see
/// what the lock screen did. It is in the message, since `journalctl` prints no
/// fields.
fn allowed_by(policy: &LockPolicy, request: &SystemRequest) -> Result<(), SystemError> {
    policy
        .allows(request)
        .inspect(|()| match request {
            SystemRequest::DbusCall {
                destination,
                path,
                interface,
                member,
                ..
            } => warn!(
                target: ALLOWED_WHILE_LOCKED,
                "this desktop is locked; a polkit rule allowed the lock screen's D-Bus call: \
                 {interface}.{member} of {destination} at {path}"
            ),
            SystemRequest::DbusMatch {
                sender: Some(sender),
                path,
                interface,
                member,
                ..
            } => warn!(
                target: ALLOWED_WHILE_LOCKED,
                "this desktop is locked; a polkit rule allowed the lock screen's D-Bus match: \
                 {}.{} of {sender} at {}",
                interface.as_deref().unwrap_or("*"),
                member.as_deref().unwrap_or("*"),
                path.as_deref().unwrap_or("any path"),
            ),
            _ => unreachable!("polkit is asked only about a D-Bus call, or a match of a sender"),
        })
        .map_err(|why| {
            debug!(%why, "this desktop is locked; polkit's rules did not allow what the lock screen asked");
            SystemError {
                kind: SystemErrorKind::Locked,
                message: "the desktop is locked".into(),
            }
        })
}

/// Answer a connection request.
fn answered_on_the_connection(hub: &ChromeHub, request: ConnectionRequest) -> Vec<HostMessage> {
    match request {
        ConnectionRequest::WhichTheme => vec![hub.host.lock().unwrap().desktop.describe_theme()],
        // So Settings can offer HDR only on the monitors that take it.
        ConnectionRequest::WhichMonitors => vec![hub.host.lock().unwrap().desktop.monitors()],
        // For `domicile list-displays` and `list-windows`.
        ConnectionRequest::WhichDisplays => vec![hub.host.lock().unwrap().desktop.list_displays()],
        ConnectionRequest::WhichWindows => vec![hub.host.lock().unwrap().windows.list_windows()],
        // For `domicile status`, which works while locked to say so.
        ConnectionRequest::WhichStatus => vec![hub.status()],
        // For `domicile list-shell-commands`: what `send-shell` takes.
        ConnectionRequest::WhichShellCommands => vec![HostMessage::ShellCommandList {
            commands: hub.shell_commands.described(),
        }],
        // For `domicile list-bindings`.
        ConnectionRequest::WhichShellBindings => vec![HostMessage::ShellBindingList {
            bindings: hub.shell_commands.bindings(),
        }],
        // For Settings' list of every shortcut.
        ConnectionRequest::WhichGlobalShortcuts => vec![HostMessage::GlobalShortcutList {
            shortcuts: hub.portals.global_shortcuts(),
        }],
        // For `domicile list-inputs`.
        ConnectionRequest::WhichInputs => vec![hub.host.lock().unwrap().desktop.list_inputs()],
        // For `domicile idle-time`, which Electron apps' powerMonitor asks.
        ConnectionRequest::WhichIdleTime => {
            vec![hub.last_input.lock().unwrap().idle_time(Instant::now())]
        }
        // A page has no filesystem, so the compositor searches for it. Safe
        // because `search_files` names no path; this side decides what is read.
        //
        // Only matches are sent. Sending a large home's whole index to every
        // page would cost tens of megabytes per change through the engine's
        // control channel.
        ConnectionRequest::SearchFiles { query } => {
            // Release the lock before searching, so publishing the next index
            // does not wait on this search.
            let offered = hub.offered.lock().unwrap().clone();
            offered
                .map(|offered| {
                    let found = offered.search.find(&query, FOUND);
                    HostMessage::FoundFiles {
                        query,
                        files: found.files,
                        matched: u32::try_from(found.matched)
                            .expect("a home of fewer than four billion paths"),
                        indexing: offered.indexing,
                    }
                })
                // No index (no `HOME`, or it would not open) gets no response
                // rather than an empty list. An empty list would show a broken
                // desktop as an empty home. The launcher still works for paths,
                // URLs and queries.
                .into_iter()
                .collect()
        }
    }
}

#[cfg(test)]
mod tests {
    use std::ffi::OsString;
    use std::io::{BufRead, BufReader};
    use std::net::Shutdown;
    use std::os::unix::net::UnixStream;
    use std::sync::{Arc, Mutex};
    use std::thread;
    use std::thread::sleep;
    use std::time::{Duration, Instant};

    use domicile_host::ipc::to_line;
    use domicile_launch::handshake::Handshake;
    use domicile_protocol::{Bus, HostMessage, Passphrase, SystemRequest};
    use smithay::reexports::calloop::channel::channel;

    use super::{
        answer_on_the_connection, chrome_connection, freshened, judged, screen_key_taps,
        write_responses, Caller, ConnectionRequest, Judgment,
    };
    use crate::chrome_hub::fixture::{hub_with_an_app, queued};
    use crate::chrome_hub::{Chrome, ChromeHub};
    use crate::client_requests::ClientRequest;
    use crate::file_indexing::Offered;
    use crate::lock::{Lock, Offer, Refusal, Unlocking, Verdict, Verifier};
    use crate::portals::Portals;

    #[test]
    fn a_screen_key_types_a_character_as_text_and_names_a_keysym() {
        use domicile_protocol::EmulatedInput;
        assert_eq!(
            screen_key_taps("A".to_string()),
            vec![EmulatedInput::Text {
                text: "A".to_string()
            }]
        );
        assert_eq!(
            screen_key_taps("Return".to_string()),
            vec![
                EmulatedInput::Key {
                    key: "Return".to_string(),
                    pressed: true
                },
                EmulatedInput::Key {
                    key: "Return".to_string(),
                    pressed: false
                },
            ]
        );
    }

    /// A system call as the lock judges it: unlocked, then locked, from the
    /// shell and from an app.
    fn judgments(request: &SystemRequest) -> [Judgment; 4] {
        [
            judged(false, Caller::Shell, request),
            judged(false, Caller::App, request),
            judged(true, Caller::Shell, request),
            judged(true, Caller::App, request),
        ]
    }

    fn system_bus_call(
        destination: &str,
        path: &str,
        interface: &str,
        body: &str,
    ) -> SystemRequest {
        SystemRequest::DbusCall {
            bus: Bus::System,
            destination: destination.into(),
            path: path.into(),
            interface: interface.into(),
            member: "GetAll".into(),
            signature: "s".into(),
            body: body.into(),
        }
    }

    #[test]
    fn polkit_is_asked_only_about_the_lock_screens_other_calls() {
        assert_eq!(
            judgments(&system_bus_call(
                "net.example.Light",
                "/net/example/Light",
                "net.example.Light1",
                r#"["on"]"#,
            )),
            [
                Judgment::Runs,
                Judgment::Runs,
                Judgment::AsksPolkit,
                Judgment::Refused(Refusal::Command),
            ]
        );
    }

    #[test]
    fn polkit_is_asked_about_the_lock_screens_other_matches() {
        let matching = |sender: Option<&str>| SystemRequest::DbusMatch {
            bus: Bus::System,
            sender: sender.map(Into::into),
            path: None,
            interface: None,
            member: None,
        };
        assert_eq!(
            judgments(&matching(Some("net.example.Light"))),
            [
                Judgment::Runs,
                Judgment::Runs,
                Judgment::AsksPolkit,
                Judgment::Refused(Refusal::Command),
            ]
        );
        assert_eq!(
            judgments(&matching(None))[2],
            Judgment::Refused(Refusal::Command)
        );
    }

    #[test]
    fn a_readout_runs_without_asking_polkit() {
        assert_eq!(
            judgments(&system_bus_call(
                "org.freedesktop.UPower",
                "/org/freedesktop/UPower/devices/DisplayDevice",
                "org.freedesktop.DBus.Properties",
                r#"["org.freedesktop.UPower.Device"]"#,
            )),
            [Judgment::Runs; 4]
        );
    }

    #[test]
    fn what_no_rule_can_allow_is_refused_without_asking_polkit() {
        assert_eq!(
            judgments(&system_bus_call(
                "org.freedesktop.systemd1",
                "/org/freedesktop/systemd1",
                "org.freedesktop.systemd1.Manager",
                r#"["on"]"#,
            ))[2],
            Judgment::Refused(Refusal::Command)
        );
    }

    #[test]
    fn a_chrome_that_goes_away_is_forgotten() {
        // Otherwise only a failed broadcast prunes `chromes`, which an idle
        // desktop never sends, so each reload would leak a writer.
        //
        // Uses a real socket pair, since only EOF ends the connection loop.
        let (request_tx, _requests) = channel::<ClientRequest>();
        let (hub, _outbound) = ChromeHub::new(
            request_tx,
            1,
            OsString::from("wayland-1"),
            0,
            Portals::to_nobody(),
        );
        let (page, compositor) = UnixStream::pair().expect("a socket pair");
        let writer = Arc::new(Mutex::new(
            compositor.try_clone().expect("the stream clones"),
        ));
        hub.chromes.lock().unwrap().push(Chrome {
            writer: writer.clone(),
            syncs_frames: false,
        });

        let serving = {
            let hub = hub.clone();
            thread::spawn(move || {
                chrome_connection(hub, compositor, writer, Arc::new(Handshake::new()))
            })
        };
        drop(page);
        serving.join().expect("the connection thread ends at EOF");

        assert!(
            hub.chromes.lock().unwrap().is_empty(),
            "the writer for a chrome that disconnected is not kept"
        );
    }

    #[test]
    fn a_socket_that_has_gone_away_ends_the_connection() {
        // `false` stops `read_chrome_messages` from reading a peer that is
        // gone. The caller's early return is not tested; a full close gives EOF
        // on the next read anyway.
        let (request_tx, _requests) = channel::<ClientRequest>();
        let (hub, _outbound) = ChromeHub::new(
            request_tx,
            1,
            OsString::from("wayland-1"),
            0,
            Portals::to_nobody(),
        );
        let (page, compositor) = UnixStream::pair().expect("a socket pair");
        let writer = Arc::new(Mutex::new(
            compositor.try_clone().expect("the stream clones"),
        ));
        drop(page);

        assert!(
            !write_responses(
                &hub,
                &writer,
                vec![HostMessage::Welcome {
                    protocol_version: domicile_protocol::PROTOCOL_VERSION,
                }],
            ),
            "a write to a peer that is gone ends the connection rather than looping"
        );
    }

    #[test]
    fn a_search_asked_while_a_passphrase_is_being_checked_is_answered_with_nothing() {
        // PAM deliberately delays on a wrong password, so the desktop can be
        // locked with a check pending for seconds. Searches must be refused
        // throughout.
        //
        // No sleep needed: the desktop stays `Checking` until the test hands
        // back the verdict.
        let (request_tx, _requests) = channel::<ClientRequest>();
        let (hub, _outbound) = ChromeHub::new(
            request_tx,
            1,
            OsString::from("wayland-1"),
            0,
            Portals::to_nobody(),
        );
        *hub.offered.lock().unwrap() = Some(Arc::new(Offered {
            search: domicile_host::file_search::FileSearch::new(vec!["plan.org".into()]),
            indexing: false,
        }));
        /// Opens to `"friend"`.
        struct Friendly;
        impl Verifier for Friendly {
            fn opens_the_desk(&self, passphrase: &Passphrase) -> Verdict {
                Ok(passphrase.as_str() == "friend")
            }

            fn checks_passphrases(&self) -> bool {
                true
            }
        }
        let (told, heard) = std::sync::mpsc::channel();
        let mut lock = Lock::held_by(Box::new(Friendly), move |verdict| {
            told.send(verdict).expect("the test is listening")
        });
        hub.lock.set(lock.seen()).expect("the hub has no lock yet");
        let search = || {
            answer_on_the_connection(
                &hub,
                ConnectionRequest::SearchFiles {
                    query: "plan".into(),
                },
            )
        };

        lock.shut();
        assert_eq!(
            lock.offered(&Passphrase::from("friend"), std::time::Instant::now()),
            Offer::Checking
        );
        assert!(
            search().is_empty(),
            "a desk with a passphrase being checked answered a search out of the home"
        );

        let verdict = heard
            .recv_timeout(Duration::from_secs(10))
            .expect("the verifier answers");
        assert_eq!(
            lock.answered(verdict, std::time::Instant::now()),
            Unlocking::Opened
        );
        assert_eq!(search().len(), 1, "and the verdict opens it to the search");
    }

    #[test]
    fn an_answer_with_nothing_in_it_does_not_wait_for_the_writer() {
        // Most messages have no response. Waiting here for a writer
        // `serve_outbound` holds would stop reading that chrome and drop its
        // messages.
        let (request_tx, _requests) = channel::<ClientRequest>();
        let (hub, _outbound) = ChromeHub::new(
            request_tx,
            1,
            OsString::from("wayland-1"),
            0,
            Portals::to_nobody(),
        );
        let (_page, compositor) = UnixStream::pair().expect("a socket pair");
        let writer = Arc::new(Mutex::new(
            compositor.try_clone().expect("the stream clones"),
        ));

        // Simulates `serve_outbound` blocked writing to a chrome that is not
        // reading.
        //
        // Wait for the holder to confirm it has the lock. A sleep could let the
        // main thread win, and a broken build would pass.
        let (took_it, holds) = channel();
        let held = writer.clone();
        let holder = thread::spawn(move || {
            let _guard = held.lock().unwrap();
            took_it.send(()).expect("the test is still listening");
            sleep(Duration::from_secs(1));
        });
        holds.recv().expect("the holder takes the lock and says so");

        let started = Instant::now();
        let answered = write_responses(&hub, &writer, Vec::new());
        let took = started.elapsed();
        holder.join().expect("the holder ends");

        assert!(
            answered,
            "an answer with nothing in it is not a failed write"
        );
        assert!(
            took < Duration::from_millis(500),
            "an empty answer waited {took:?} for a writer another thread was holding"
        );
    }

    #[test]
    fn the_answer_on_the_wire_carries_the_desktop_as_of_when_it_was_written() {
        // Tests `freshened` through its caller. Building the answers before
        // changing the desktop reproduces the race without timing.
        let (request_tx, _requests) = channel::<ClientRequest>();
        let (hub, _outbound) = ChromeHub::new(
            request_tx,
            1,
            OsString::from("wayland-1"),
            0,
            Portals::to_nobody(),
        );
        let (page, compositor) = UnixStream::pair().expect("a socket pair");
        let writer = Arc::new(Mutex::new(
            compositor.try_clone().expect("the stream clones"),
        ));

        let booted = vec![window_following("domicile-0", [1280, 800], 1)];
        hub.host.lock().unwrap().desktop.describe_displays(booted);
        let answers = vec![
            HostMessage::Welcome {
                protocol_version: domicile_protocol::PROTOCOL_VERSION,
            },
            hub.host.lock().unwrap().desktop.describe_desktop(),
        ];

        // The desktop changes between building and writing, as when
        // `set_output` lands in the gap.
        let now = vec![window_following("domicile-0", [1280, 800], 2)];
        hub.host
            .lock()
            .unwrap()
            .desktop
            .describe_displays(now.clone());

        assert!(
            write_responses(&hub, &writer, answers),
            "the socket is open"
        );
        drop(writer);
        drop(compositor);

        // Compare the bytes a chrome reads, using the caller's encoder.
        let written: Vec<String> = BufReader::new(page)
            .lines()
            .map(|line| line.expect("a line"))
            .collect();
        let expected: Vec<String> = [
            HostMessage::Welcome {
                protocol_version: domicile_protocol::PROTOCOL_VERSION,
            },
            HostMessage::Displays { displays: now },
        ]
        .iter()
        .map(|message| to_line(message).trim_end().to_string())
        .collect();
        assert_eq!(
            written, expected,
            "the welcome is the answer it was built as, and the desktop is the current one"
        );
    }

    #[test]
    fn a_stale_desktop_in_a_handshake_answer_is_replaced_before_it_is_written() {
        // `set_output` can broadcast a new desktop between building and writing
        // the answer. Unfixed, the stale copy arrives last and the chrome keeps
        // it.
        let (request_tx, _requests) = channel::<ClientRequest>();
        let (hub, _outbound) = ChromeHub::new(
            request_tx,
            1,
            OsString::from("wayland-1"),
            0,
            Portals::to_nobody(),
        );
        let described = vec![window_following("domicile-0", [1280, 800], 2)];
        hub.host
            .lock()
            .unwrap()
            .desktop
            .describe_displays(described.clone());

        let built_earlier = HostMessage::Displays {
            displays: vec![window_following("domicile-0", [1280, 800], 1)],
        };

        assert_eq!(
            freshened(&hub, built_earlier),
            HostMessage::Displays {
                displays: described
            },
            "the desktop written is the one described now, not the one the answer was built from"
        );
    }

    #[test]
    fn a_handshake_answer_that_is_not_state_is_written_as_it_was_built() {
        // `welcome` answers this chrome's request and must not be re-derived.
        let (request_tx, _requests) = channel::<ClientRequest>();
        let (hub, _outbound) = ChromeHub::new(
            request_tx,
            1,
            OsString::from("wayland-1"),
            0,
            Portals::to_nobody(),
        );
        let welcome = HostMessage::Welcome {
            protocol_version: domicile_protocol::PROTOCOL_VERSION,
        };

        assert_eq!(
            freshened(&hub, welcome.clone()),
            welcome,
            "a message that is not the desktop passes through untouched"
        );
    }

    #[test]
    fn every_state_in_a_handshake_is_written_as_the_host_holds_it_now() {
        // Another thread can change any state after the handshake is built and
        // broadcast it before this chrome joins the broadcast list. Unfixed,
        // the chrome hears neither. Every state the handshake carries is
        // changed here, so a state left out of `freshened`, or one read from
        // the wrong place, shows.
        let (request_tx, _requests) = channel::<ClientRequest>();
        let (hub, _outbound) = ChromeHub::new(
            request_tx,
            1,
            OsString::from("wayland-1"),
            0,
            Portals::to_nobody(),
        );
        let handshake = |hub: &ChromeHub| {
            let mut ready = false;
            domicile_host::ipc::apply_chrome_message(
                &mut hub.host.lock().unwrap(),
                &mut ready,
                domicile_protocol::ChromeMessage::Hello {
                    protocol_version: domicile_protocol::PROTOCOL_VERSION,
                    checked: false,
                },
            )
        };
        hold_every_state(&mut hub.host.lock().unwrap(), 1);
        let built = handshake(&hub);

        let unchanged: Vec<HostMessage> = built
            .iter()
            .map(|message| freshened(&hub, message.clone()))
            .collect();
        assert_eq!(
            unchanged, built,
            "a handshake whose state did not change is written as it was built"
        );

        hold_every_state(&mut hub.host.lock().unwrap(), 2);
        let now = handshake(&hub);
        let changed = built
            .iter()
            .zip(&now)
            .filter(|(then, now)| then != now)
            .count();
        assert_eq!(
            changed,
            built.len() - 1,
            "every state but the welcome changed, so the test can see each one"
        );
        let written: Vec<HostMessage> = built
            .into_iter()
            .map(|message| freshened(&hub, message))
            .collect();
        assert_eq!(
            written, now,
            "each state written is the one the host holds now, not the one the handshake was built from"
        );
    }

    /// Sets every state a handshake carries to values that differ by `which`.
    fn hold_every_state(host: &mut domicile_host::Host, which: u32) {
        let named = |what: &str| format!("{what}-{which}");
        let theme = if which.is_multiple_of(2) {
            domicile_protocol::Theme::Dark
        } else {
            domicile_protocol::Theme::Light
        };
        host.desktop
            .describe_displays(vec![window_following("domicile-0", [1280, 800], which)]);
        host.desktop.set_theme(theme);
        host.desktop.set_windows_theme(theme);
        let appearance = domicile_protocol::Appearance {
            accent_color: Some(format!("#00000{which}")),
            ..Default::default()
        };
        host.desktop.set_appearance(domicile_host::Appearances {
            dark: appearance.clone(),
            light: appearance,
        });
        host.desktop.set_force_dark(vec![named("site")]);
        host.desktop.set_keymap(named("keymap"));
        host.desktop
            .set_shell_config(Default::default(), named("options"));
        host.desktop
            .set_extensions(vec![named("extension")], Vec::new(), Default::default());
        host.desktop.set_browser_profiles(
            Vec::new(),
            named("profile"),
            named("private"),
            Default::default(),
            Default::default(),
        );
        host.desktop
            .set_spellcheck(which.is_multiple_of(2), vec![named("language")]);
        host.desktop.set_tray(vec![domicile_protocol::TrayItem {
            id: named("item"),
            title: named("title"),
            icon: None,
            bus: named("bus"),
            menu: None,
            item_is_menu: false,
        }]);
        host.desktop
            .set_notifications(vec![domicile_protocol::Notification {
                id: which,
                app_name: String::new(),
                summary: named("summary"),
                body: String::new(),
                icon: None,
                urgency: domicile_protocol::Urgency::Critical,
                actions: Vec::new(),
                clickable: false,
                timeout_ms: None,
                time: 0,
                browser_window: None,
            }]);
        host.desktop.set_portal_requests(
            vec![domicile_protocol::PortalRequest {
                id: which,
                app_id: named("app"),
                parent_app_id: None,
                kind: domicile_protocol::PortalKind::Inhibit(domicile_protocol::Inhibition {
                    what: Vec::new(),
                    reason: Some(named("reason")),
                }),
            }],
            Vec::new(),
        );
    }

    /// The single display of a window-following desktop: mode equals logical
    /// size, no transform.
    fn window_following(name: &str, size: [u32; 2], scale: u32) -> domicile_protocol::DisplayInfo {
        domicile_protocol::DisplayInfo {
            name: name.to_string(),
            position: [0, 0],
            size,
            scale,
            mode: size,
            refresh_mhz: 0,
            adaptive_sync: domicile_protocol::AdaptiveSync::Unsupported,
            hdr: domicile_protocol::DisplayHdr::Unsupported,
            peak_luminance: 0,
            sdr_white: 0,
            transform: domicile_protocol::DisplayTransform::Normal,
        }
    }

    #[test]
    fn a_chrome_asking_for_focus_is_answered_to_every_chrome() {
        // `chrome_connection` asks `Host` what changed after each message and
        // broadcasts it, so focus reaches every chrome, not only the sender.
        // Only a real connection reaches that code.
        //
        // One chrome suffices: a focus written back only to the sender would
        // never reach the queue. Fan-out to every chrome is tested in
        // `tests/desktop.rs`
        // (`a_density_one_chrome_reports_is_described_to_the_others`).
        //
        // Gap: no test drives `focus_changed` to two connected chromes at once.
        // A fan-out that sent `FocusChanged` only to the first chrome would
        // pass.
        let (hub, outbound, app_id) = hub_with_an_app();
        let (page, compositor) = UnixStream::pair().expect("a socket pair");
        let writer = Arc::new(Mutex::new(
            compositor.try_clone().expect("the stream clones"),
        ));
        hub.chromes.lock().unwrap().push(Chrome {
            writer: writer.clone(),
            syncs_frames: false,
        });
        let serving = {
            let hub = hub.clone();
            thread::spawn(move || {
                chrome_connection(hub, compositor, writer, Arc::new(Handshake::new()))
            })
        };

        {
            use std::io::Write as _;
            let version = domicile_protocol::PROTOCOL_VERSION;
            let mut writing = &page;
            for message in [
                format!("{{\"type\":\"hello\",\"protocol_version\":{version},\"checked\":false}}"),
                format!("{{\"type\":\"focus_app\",\"app_id\":\"{app_id}\"}}"),
            ] {
                writeln!(writing, "{message}").expect("the page can write");
            }
        }
        // Close only the page's write half. The connection reads both lines
        // and then EOF, and its `Welcome` still has a reader, so a failed
        // write cannot end it before the second line. Joined before draining,
        // so every broadcast is queued by then.
        page.shutdown(Shutdown::Write)
            .expect("the page stops writing");
        serving.join().expect("the connection thread ends at EOF");
        let seen = queued(&outbound);

        assert!(
            seen.contains(&HostMessage::FocusChanged {
                app_id: Some(app_id.clone()),
            }),
            "every chrome is told the window took the keyboard: {seen:?}"
        );
    }

    #[test]
    fn frames_sync_once_the_page_asks_until_it_starts_again() {
        // A page that sets `<app frame>` some other way, such as always 0,
        // would show a synced window's old frame, so the compositor syncs only
        // for a page that asks. A reload may run a shell that does not.
        let (request_tx, _requests) = channel::<ClientRequest>();
        let (hub, _outbound) = ChromeHub::new(
            request_tx,
            1,
            OsString::from("wayland-1"),
            0,
            Portals::to_nobody(),
        );
        assert!(!hub.syncs_frames(), "no page, no sync");
        let (page, compositor) = UnixStream::pair().expect("a socket pair");
        let writer = Arc::new(Mutex::new(
            compositor.try_clone().expect("the stream clones"),
        ));
        let serving = {
            let hub = hub.clone();
            thread::spawn(move || {
                chrome_connection(hub, compositor, writer, Arc::new(Handshake::new()))
            })
        };
        let say = |message: &str| {
            use std::io::Write as _;
            let mut writing = &page;
            writeln!(writing, "{message}").expect("the page can write");
        };
        let hello = format!(
            "{{\"type\":\"hello\",\"protocol_version\":{},\"checked\":false}}",
            domicile_protocol::PROTOCOL_VERSION
        );
        // Poll, since the connection thread reads these.
        let becomes = |syncs: bool| {
            (0..200).any(|_| {
                sleep(Duration::from_millis(10));
                hub.syncs_frames() == syncs
            })
        };

        say(&hello);
        say("{\"type\":\"sync_frames\"}");
        assert!(becomes(true), "a page that asked is synced for");
        say(&hello);
        assert!(becomes(false), "a page that started again has not asked");
        drop(page);
        serving.join().expect("the connection thread ends at EOF");
    }

    #[test]
    fn a_chrome_closing_a_window_asks_the_client_rather_than_the_brain() {
        // Closing a window must go to the Wayland thread, where its toplevel
        // is; only the client can end itself.
        let (request_tx, requests) = channel::<ClientRequest>();
        let (hub, _outbound) = ChromeHub::new(
            request_tx,
            1,
            OsString::from("wayland-1"),
            0,
            Portals::to_nobody(),
        );
        let (page, compositor) = UnixStream::pair().expect("a socket pair");
        let writer = Arc::new(Mutex::new(
            compositor.try_clone().expect("the stream clones"),
        ));
        let serving = {
            let hub = hub.clone();
            thread::spawn(move || {
                chrome_connection(hub, compositor, writer, Arc::new(Handshake::new()))
            })
        };

        {
            use std::io::Write as _;
            let version = domicile_protocol::PROTOCOL_VERSION;
            let mut writing = &page;
            // Handshake first, as a real page does.
            for message in [
                format!("{{\"type\":\"hello\",\"protocol_version\":{version},\"checked\":false}}"),
                "{\"type\":\"close_app\",\"app_id\":\"term\"}".to_string(),
            ] {
                writeln!(writing, "{message}").expect("the page can write");
            }
        }
        // Collect before closing the page (see above). Poll, since another
        // thread sends these.
        let mut asked = Vec::new();
        for _ in 0..200 {
            while let Ok(request) = requests.try_recv() {
                asked.push(request);
            }
            if asked.len() >= 2 {
                break;
            }
            sleep(Duration::from_millis(10));
        }
        drop(page);
        serving.join().expect("the connection thread ends at EOF");

        assert!(
            matches!(
                asked.as_slice(),
                [
                    ClientRequest::ChromeHello { .. },
                    ClientRequest::CloseApp { app_id }
                ] if app_id == "term"
            ),
            "the handshake, and then the one client asked to close"
        );
    }

    /// The page side of a connection to `hub`, and the thread serving it.
    fn a_page_of(hub: &Arc<ChromeHub>) -> (UnixStream, thread::JoinHandle<()>) {
        let (page, compositor) = UnixStream::pair().expect("a socket pair");
        page.set_read_timeout(Some(Duration::from_secs(10)))
            .expect("a read timeout");
        let writer = Arc::new(Mutex::new(
            compositor.try_clone().expect("the stream clones"),
        ));
        let hub = hub.clone();
        let serving = thread::spawn(move || {
            chrome_connection(hub, compositor, writer, Arc::new(Handshake::new()));
        });
        (page, serving)
    }

    /// A page hears that the desk is locked before the Wayland thread announces
    /// it, so before any window, which only then can be broadcast to it.
    #[test]
    fn a_page_at_a_locked_desk_hears_so_before_it_hears_of_any_window() {
        use std::io::{BufRead as _, Write as _};

        let (request_tx, requests) = channel::<ClientRequest>();
        let (hub, _outbound) = ChromeHub::new(
            request_tx,
            1,
            OsString::from("wayland-1"),
            0,
            Portals::to_nobody(),
        );
        hold_every_state(&mut hub.host.lock().unwrap(), 1);
        hub.lock
            .set(crate::lock::Seen::a_locked_desk())
            .expect("the hub has no lock yet");
        // Held so the page cannot join the broadcasts, as when another chrome
        // is being written to.
        let joining = hub.chromes.lock().unwrap();
        let (page, serving) = a_page_of(&hub);
        writeln!(
            &page,
            "{{\"type\":\"hello\",\"protocol_version\":{},\"checked\":false}}",
            domicile_protocol::PROTOCOL_VERSION
        )
        .expect("the page can write");
        let mut heard = BufReader::new(page.try_clone().expect("the stream clones"));
        let mut line = String::new();
        heard.read_line(&mut line).expect("the page is written to");
        assert_eq!(
            serde_json::from_str::<HostMessage>(&line).unwrap(),
            HostMessage::Locked { locked: true }
        );
        drop(joining);
        drop((page, heard));
        serving.join().expect("the connection thread ends at EOF");
        drop(requests);
    }

    /// An app's connection, as the engine opens one for an app document. See
    /// `docs/architecture/APP-MODULES.md`.
    mod apps {
        use std::io::Write as _;

        use domicile_protocol::{SystemErrorKind, SystemReply};

        use super::*;

        /// The page side of an app connection after its `app_hello`, the
        /// compositor's requests, and the thread serving it.
        fn an_app() -> (
            UnixStream,
            BufReader<UnixStream>,
            Arc<ChromeHub>,
            smithay::reexports::calloop::channel::Channel<ClientRequest>,
            thread::JoinHandle<()>,
        ) {
            let (request_tx, requests) = channel::<ClientRequest>();
            let (hub, _outbound) = ChromeHub::new(
                request_tx,
                1,
                OsString::from("wayland-1"),
                0,
                Portals::to_nobody(),
            );
            hub.lock
                .set(crate::lock::Seen::an_open_desk())
                .expect("the hub has no lock yet");
            let (page, serving) = a_page_of(&hub);
            let version = domicile_protocol::PROTOCOL_VERSION;
            writeln!(
                &page,
                "{{\"type\":\"app_hello\",\"protocol_version\":{version}}}"
            )
            .expect("the page can write");
            let heard = BufReader::new(page.try_clone().expect("the stream clones"));
            (page, heard, hub, requests, serving)
        }

        fn next(heard: &mut BufReader<UnixStream>) -> HostMessage {
            let mut line = String::new();
            heard.read_line(&mut line).expect("a line in time");
            serde_json::from_str(&line).expect("a host message")
        }

        #[test]
        fn an_app_is_welcomed_and_hears_nothing_of_the_desktop() {
            let (page, mut heard, hub, requests, serving) = an_app();

            assert_eq!(
                next(&mut heard),
                HostMessage::Welcome {
                    protocol_version: domicile_protocol::PROTOCOL_VERSION,
                }
            );
            assert!(
                hub.chromes.lock().unwrap().is_empty(),
                "an app is not sent broadcasts"
            );
            drop((page, heard));
            serving.join().expect("the connection thread ends at EOF");
            assert!(
                requests.try_recv().is_err(),
                "an app is not announced to the Wayland thread as a chrome"
            );
        }

        #[test]
        fn an_app_reads_a_file() {
            let home = tempfile::tempdir().expect("a temp dir");
            let file = home.path().join("notes.txt");
            std::fs::write(&file, "hi").expect("the file is written");
            let (page, mut heard, _hub, _requests, serving) = an_app();
            next(&mut heard);

            writeln!(
                &page,
                "{}",
                serde_json::json!({
                    "type": "system_request",
                    "id": 1,
                    "request": {"call": "read_file", "path": file},
                })
            )
            .expect("the page can write");

            assert!(matches!(
                next(&mut heard),
                HostMessage::SystemReply {
                    id: 1,
                    reply: SystemReply::Read { .. },
                }
            ));
            drop((page, heard));
            serving.join().expect("the connection thread ends at EOF");
        }

        #[test]
        fn an_app_may_not_drive_the_desktop() {
            let (page, mut heard, _hub, requests, serving) = an_app();
            next(&mut heard);

            for message in [
                "{\"type\":\"close_app\",\"app_id\":\"term\"}",
                "{\"type\":\"spawn\",\"command\":[\"kitty\"]}",
                "{\"type\":\"system_request\",\"id\":2,\"request\":{\"call\":\"shell_commands\"}}",
            ] {
                writeln!(&page, "{message}").expect("the page can write");
            }

            let HostMessage::SystemReply {
                id: 2,
                reply: SystemReply::Failed { error },
            } = next(&mut heard)
            else {
                panic!("expected call 2 to fail");
            };
            assert_eq!(error.kind, SystemErrorKind::PermissionDenied);
            drop((page, heard));
            serving.join().expect("the connection thread ends at EOF");
            assert!(
                requests.try_recv().is_err(),
                "nothing an app sends reaches the Wayland thread"
            );
        }
    }
}

/// A match that waits for polkit.
#[cfg(test)]
mod waiting_matches {
    use std::sync::mpsc::{channel, Receiver};
    use std::sync::Arc;
    use std::time::Duration;

    use domicile_host::system::System;
    use domicile_protocol::{
        Bus, HostMessage, SystemError, SystemErrorKind, SystemReply, SystemRequest,
    };

    use super::started_once_allowed;

    const PATIENCE: Duration = Duration::from_secs(10);

    /// A system that tells `heard` what its page would hear, and `joined` each
    /// bus it tries to join: none is there.
    fn a_page() -> (Arc<System>, Receiver<HostMessage>, Receiver<Bus>) {
        let (tell, heard) = channel();
        let (join, joined) = channel();
        let system = System::new("/".into(), Vec::new(), 0, move |message| {
            let _ = tell.send(message);
        })
        .connecting_with(move |bus| {
            let _ = join.send(bus);
            Err(zbus::Error::Failure("no bus".into()))
        });
        (Arc::new(system), heard, joined)
    }

    fn a_match() -> SystemRequest {
        SystemRequest::DbusMatch {
            bus: Bus::System,
            sender: Some("net.example.Light".into()),
            path: None,
            interface: None,
            member: None,
        }
    }

    #[test]
    fn a_match_joins_its_bus_only_once_it_is_allowed() {
        let (system, heard, joined) = a_page();
        let (decide, decided) = channel();

        started_once_allowed(&system, 1, a_match(), move || {
            decided.recv().expect("the test decides")
        });
        assert!(joined.try_recv().is_err());
        decide.send(Ok(())).unwrap();

        assert_eq!(joined.recv_timeout(PATIENCE), Ok(Bus::System));
        assert!(heard.recv_timeout(PATIENCE).is_ok());
    }

    #[test]
    fn a_match_that_is_not_allowed_joins_no_bus() {
        let (system, heard, joined) = a_page();
        let locked = SystemError {
            kind: SystemErrorKind::Locked,
            message: "the desktop is locked".into(),
        };
        let error = locked.clone();

        started_once_allowed(&system, 1, a_match(), || Err(locked));

        assert_eq!(
            heard.recv_timeout(PATIENCE),
            Ok(HostMessage::SystemReply {
                id: 1,
                reply: SystemReply::Failed { error },
            })
        );
        assert!(joined.try_recv().is_err());
    }

    #[test]
    fn a_match_starts_nothing_for_a_page_that_left() {
        let (system, heard, joined) = a_page();
        let (decide, decided) = channel();
        started_once_allowed(&system, 1, a_match(), move || {
            decided.recv().expect("the test decides")
        });

        drop(system);
        decide.send(Ok(())).unwrap();

        // Both channels close with the last of the system.
        assert_eq!(heard.iter().count(), 0);
        assert_eq!(joined.iter().count(), 0);
    }
}
