//! The `domicile` binary: runs a desktop, or sends a command to a running one.
//!
//! Logic with decisions lives in `domicile_launch` with unit tests. This file
//! only reads the environment and starts processes, which CI cannot test
//! without a display. These scripts cover the wiring:
//! - `tools/testing/harnesses/e2e/tests/test-the-control-socket.sh`
//! - `tools/testing/harnesses/e2e/tests/test-a-desktop-that-fails-says-why.sh` (restart loop with real
//!   processes)
//! - `tools/testing/harnesses/e2e/tests/test-a-running-desktop-takes-a-new-shell.sh` (`load-shell`
//!   end to end)

#![allow(
    clippy::print_stderr,
    reason = "a command's stderr is for whoever ran it; the desktop's own lines go through launcher_log, and agents' through domicile_log::desk"
)]

use std::borrow::Cow;
use std::io::{BufRead, BufReader, IsTerminal, Write};
use std::os::fd::AsRawFd;
use std::os::unix::net::UnixStream;
use std::os::unix::process::CommandExt as _;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver};
use std::sync::{Arc, Mutex, Once, OnceLock, PoisonError};
use std::time::{Duration, Instant};

use domicile_atspi::{self as accessibility, AtSpi, Element};
use domicile_config::{is_module, Written};
use domicile_control::history::CLEAR_WITHIN;
use domicile_control::socket::{
    address, advertised_in_env, answers, ask, hold, listen, running_desktops, this_desktop,
    NotInADesktop, PATIENCE as ANSWER_WITHIN, VARIABLE,
};
use domicile_control::{ExportTo, Request, Response, SettingsFiles, EXPORT_WITHIN};
use domicile_host::app_origins::named_root;
use domicile_host::open_files;
use domicile_launch::agent_lending::{admit, forward_actions, DECIDING_WITHIN, STOPPED};
use domicile_launch::app_entry::{app_entry, at_a_kept_address, kept_at, AppEntry};
use domicile_launch::build_progress::{bar, heard, Heard as BuilderHeard, Step};
use domicile_launch::cli::{invocation, CliError, Invocation, Listing, MonitorMode};
use domicile_launch::command_socket::{
    browser_profiles, browser_windows, clear_browsing_data, clear_site_data, config_extensions,
    configure_extension, delete_history, devtools, disable_while_typing, engine_flags, extensions,
    history, import_visits, load_shell, load_unpacked, media_devices, open_app, open_devtools,
    open_url, pin_browser_site, private_areas, remove_imported_visits, reset_engine_flags, run_app,
    set_engine_flag, set_extension_enabled, set_log_levels as set_engine_log_levels,
    set_media_device, set_site_permission, set_site_privacy, site_data, site_permissions,
    site_privacy, uninstall_extension, visits, CommandError,
};
use domicile_launch::commands;
use domicile_launch::completion::{complete, Completion, Sources};
use domicile_launch::component_log::{self, Sink};
use domicile_launch::components::{
    app_module, builder, components, electron_host, engine as engine_path, our_shell,
    perfetto as perfetto_path, project_of, version_file, Components,
};
use domicile_launch::compositor_socket::{
    act_on_window, agents, ask_for_window, complete_shell, config_overrides, configure_display,
    displays, emulate, forget_agent, global_shortcuts, idle_time, inputs, launch, lock, monitors,
    open_link, power_displays, screen_record, screenshot, send_shell, set_log_levels,
    shell_bindings, shell_commands, shoot_desk, status, stop_agent, theme, windows,
    CompositorError,
};
use domicile_launch::config_check::check;
use domicile_launch::config_notice::{ConfigNotice, ConfigNoticeUp, DID_NOT_BUILD};
use domicile_launch::config_path::{config_file, ConfigFile};
use domicile_launch::config_shell::shell_in;
use domicile_launch::config_watch;
use domicile_launch::console_lock::GuardedConsole;
use domicile_launch::control::{answer, AgentLetIn, Desktop as ControlDesktop};
use domicile_launch::control_socket::{serve_one, take, Control, Lenders};
use domicile_launch::debug_lending::{drive, Desk, Patience as ScriptPatience};
use domicile_launch::desk_keys::desk_keys;
use domicile_launch::dev::{dev_socket, going_back, loaded, loading};
use domicile_launch::egl_vendor;
use domicile_launch::electron_app::{app_icon, app_name, electron_app, journal_name};
use domicile_launch::electron_host_run::{self, failure};
use domicile_launch::electron_schemes::{self, schemes_switch, with_known};
use domicile_launch::electron_wrapper::{record, through_wrappers, WrapperError, RECORD};
use domicile_launch::engine_log::{self, EngineLog};
use domicile_launch::engine_log_levels::{engine_levels, starting_switches};
use domicile_launch::engine_starts::{flags_chosen, EngineStarts, Verdict, WITHOUT_FLAGS};
use domicile_launch::environment::process_env;
use domicile_launch::first_run::{opens_setup, Login};
use domicile_launch::freeze::{watch, Part, Patience};
use domicile_launch::graphical_session;
use domicile_launch::heard::Heard;
use domicile_launch::help::{command_help, error, overview, version_lines, with_usage};
use domicile_launch::idle_inhibit::{exit_code, inhibit_idle};
use domicile_launch::install_app::{data_home, install_app, Fetched};
use domicile_launch::kept_lock::KeptLock;
use domicile_launch::last_config::{last_config, passed_over};
use domicile_launch::launcher_log;
use domicile_launch::listing::{
    agents_table, bindings_table, displays_table, inputs_table, log_levels_table,
    shell_commands_table, status_table, windows_table,
};
use domicile_launch::login_variables;
use domicile_launch::man;
use domicile_launch::milestones::{reach, Milestone, Stalled};
use domicile_launch::monitor_lending::{forward_sizes, lend};
use domicile_launch::notification;
use domicile_launch::open::{
    app_opening, check_own_app, claimable, opener, opening, AppOpening, Opening, OwnApp, Places,
};
use domicile_launch::paint::{Paint, Style};
use domicile_launch::platform::platform;
use domicile_launch::power::{confirmed, Power, Program};
use domicile_launch::profile_claim::claim;
use domicile_launch::profile_path::profile_directory;
use domicile_launch::recent_log::{self, from_the_journal};
use domicile_launch::restart::{
    both_down, clear_the_last_compositor, clear_the_last_engine, clear_the_last_one,
    keep_a_desktop_up, keep_the_parts_up, restarts, Attempt, BothDown, Ending, PartAttempt, Policy,
    Started, CLEANLY,
};
use domicile_launch::serving::{serve, serve_in_place_of, serve_the_configs, Replaced, Serving};
use domicile_launch::session::Session;
use domicile_launch::settings_files::settings_files;
use domicile_launch::shell_manifest::origins_in;
use domicile_launch::shell_path::{Shell, ShellFiles};
use domicile_launch::shell_source::{shell_source, ShellSource, DEFAULT_SHELL};
use domicile_launch::shims;
use domicile_launch::software_compositing::{self, on_the_cpu};
use domicile_launch::spawn::{
    composite_on_the_cpu, compositor, draw_alone_with_the_vendor, draw_with_the_vendor, engine,
    give_agents_full_control, let_the_config_come_later, let_the_config_not_load,
    let_the_engine_open_links, let_the_engine_take_input, send_frames_in_memory,
    skip_the_vulkan_drivers, the_engine_takes_input, Runtime,
};
use domicile_launch::splash::{lay_out, tell, the_page_ends, Progress, ENDED};
use domicile_launch::startup::{self, at_home, built_in, done, heading, row, up_line, Chosen};
use domicile_launch::subscription::follow;
use domicile_launch::supervise::{
    catch_interrupts, interrupted, Exit, Listener, Running, ASK_EVERY,
};
use domicile_launch::trace::{self, producer_socket};
use domicile_launch::uninstall_app::uninstall_app;
use domicile_launch::unsaved_capture::unsaved;
use domicile_launch::version::engine as engine_version;
use domicile_launch::vulkan_drivers;
use domicile_log::journal::{self, stderr_is_the_journal};
use domicile_mcp as mcp;
use domicile_protocol::{
    focused_window, AgentReach, ChromeMessage, LogLevels, Theme, WatchTopic, WindowKind,
    ASKING_FOR_A_WINDOW,
};
use domicile_xdg::base_dirs::{domicile_state, setup_pending};

/// How long each startup milestone may take. A debug build on a loaded
/// machine takes seconds.
const PATIENCE: Duration = Duration::from_secs(30);

/// How long the supervisor waits for the engine to answer `load_shell`. The
/// engine waits for its shell window's first page, then for the new shell to
/// say whether it ran (`kShellRunsWithin` in domicile_command_socket.cc), so
/// a shell that did not run is refused rather than timed out.
const LOAD_WITHIN: Duration = Duration::from_secs(10);

/// How long a screenshot may take: the compositor reads back every monitor
/// and encodes a PNG, which for several 4K monitors takes seconds.
const CAPTURE_WITHIN: Duration = Duration::from_secs(10);

/// How long the engine has to answer `devtools`: past the 10s it gives the
/// page, so its own refusal arrives rather than a timeout.
const DEVTOOLS_WITHIN: Duration = Duration::from_secs(12);

/// How long the supervisor waits for the compositor to lay the desktop out
/// again after `configure-display`. Longer than the compositor's own 5s, so
/// its refusal reaches the terminal rather than a timeout.
const CONFIGURE_WITHIN: Duration = Duration::from_secs(8);

/// How long the compositor may take to send a shell command. Longer than the
/// shell's page gets to run it (5 s, in domicile-host), and shorter than the
/// client waits for the supervisor, so the reason reaches the terminal rather
/// than a timeout.
const SEND_WITHIN: Duration = Duration::from_secs(6);

/// How long the shell may take to give a browser window the keyboard, as long
/// as the compositor gives it for a native window.
const FOCUS_WITHIN: Duration = Duration::from_secs(5);

/// How long the compositor may take to send emulated input. Longer than the
/// shell gets to give a named window the keyboard (5 s, in the compositor),
/// and shorter than the client waits for the supervisor, so the reason reaches
/// the terminal rather than a timeout.
const EMULATE_WITHIN: Duration = Duration::from_secs(6);

/// How long the last session may take to stop: past the 90 s systemd gives a
/// service.
const STOPS_WITHIN: Duration = Duration::from_secs(120);

/// How long a first build may take before the splash shows. A cached build
/// answers well within it, so the desk starts on its shell.
const SPLASH_AFTER: Duration = Duration::from_millis(500);

/// Seconds `install-app` gives each fetch.
const FETCH_WITHIN: &str = "30";

/// How many of the compositor's last stderr lines to repeat when a run gives
/// up.
///
/// Fits a typical config error (about six lines) without repeating a whole
/// panic backtrace.
const WORTH_REPEATING: usize = 20;

/// Prints a command's answer to stdout. A reader that has seen enough, such as
/// `head`, ends the command quietly. The standard macros panic instead.
fn print_or_end(said: std::fmt::Arguments) {
    match std::io::stdout().write_fmt(said) {
        Ok(()) => {}
        Err(why) if why.kind() == std::io::ErrorKind::BrokenPipe => std::process::exit(0),
        Err(why) => panic!("cannot print to stdout: {why}"),
    }
}

/// [`print_or_end`], for every command here. What the running desktop prints
/// is `std::println!`: exiting there would leave its parts behind.
macro_rules! print {
    ($($said:tt)*) => { print_or_end(format_args!($($said)*)) };
}

/// [`print!`], with a newline.
macro_rules! println {
    ($($said:tt)*) => { print_or_end(format_args!("{}\n", format_args!($($said)*))) };
}

fn main() -> ExitCode {
    // The MCP server's own lines follow the desktop's log levels.
    domicile_mcp::say_through(domicile_log::desk::say);
    // An Electron app's wrappers reached its program: see `electron_wrapper`.
    let args: Vec<std::ffi::OsString> = std::env::args_os().skip(1).collect();
    if args.first().is_some_and(|first| first == RECORD) {
        return match record(&args[1..]) {
            Ok(()) => ExitCode::SUCCESS,
            Err(said) => {
                eprintln!("domicile: {said}");
                ExitCode::FAILURE
            }
        };
    }
    match run() {
        Ok(code) => code,
        Err(said) => fail(&said),
    }
}

/// How to paint what goes to stdout.
fn out() -> Paint {
    Paint::for_stream(std::io::stdout().is_terminal(), &process_env)
}

/// How to paint what goes to stderr.
fn err() -> Paint {
    Paint::for_stream(std::io::stderr().is_terminal(), &process_env)
}

/// Prints `said` as an error and fails.
fn fail(said: &str) -> ExitCode {
    eprint!("{}", error(err(), said));
    ExitCode::FAILURE
}

/// A refused command line, with the usage of the command it named.
fn refused(why: &CliError) -> String {
    let named = std::env::args()
        .nth(1)
        .and_then(|first| commands::command(&first));
    match (why, named) {
        (CliError::UnknownCommand { .. }, _) | (_, None) => why.to_string(),
        (_, Some(command)) => with_usage(err(), &why.to_string(), command),
    }
}

fn run() -> Result<ExitCode, String> {
    match invocation(std::env::args().skip(1)).map_err(|why| refused(&why))? {
        // A typo of a command, rather than a shell: no path, no package.
        Invocation::Run {
            shell: Some(word), ..
        } if !word.contains(['/', '.', '@', ':'])
            && !Path::new(&word).exists()
            && commands::meant(&word).is_some() =>
        {
            Err(CliError::UnknownCommand {
                meant: commands::meant(&word),
                said: word,
            }
            .to_string())
        }
        Invocation::Run {
            shell,
            config,
            agents_full_control,
        } => desktop(shell.as_deref(), config.as_deref(), agents_full_control),
        Invocation::Ask { request } => asked(&request),
        Invocation::Load { shell } => asked(&shell_to_load(&shell)?),
        // Absolute here, since the engine does not share this working
        // directory.
        Invocation::LoadExtension { directory } => asked(&Request::LoadUnpacked {
            directory: std::path::absolute(&directory)
                .map_err(|why| format!("cannot tell where {directory} is: {why}"))?,
        }),
        Invocation::Dev { entry } => developed(&entry),
        Invocation::Open {
            target,
            profile,
            agent,
        } => opened(&target, profile, agent),
        Invocation::Opener { target } => {
            let id = opener(&target, &typed_in()?, &Places::of_this_process())
                .map_err(|why| why.to_string())?;
            if let Some(id) = id {
                println!("{id}");
            }
            Ok(ExitCode::SUCCESS)
        }
        Invocation::OpenElectron { target, command } => electron_opened(&target, &command),
        Invocation::OpenAsApp {
            target,
            id,
            reuse,
            profile,
            name,
        } => {
            let here = typed_in()?;
            match app_opening(&target, &here).map_err(|why| why.to_string())? {
                AppOpening::Module { .. } | AppOpening::OwnApp(_) if id.is_some() => Err(format!(
                    "--id is for a site; {target} is an app module, which opens \
                     a window of its own each time"
                )),
                AppOpening::Module { .. } | AppOpening::OwnApp(_) if profile.is_some() => {
                    Err(format!(
                        "--profile is for a site; {target} is an app module, whose \
                         page is its app's, in no browser profile"
                    ))
                }
                AppOpening::OwnApp(_) | AppOpening::Address(_) if name.is_some() => Err(format!(
                    "--name is for an app module; {target} keeps the address \
                         it has"
                )),
                AppOpening::Module { entry, fragment } => {
                    ran_app(&entry, fragment, name.as_deref(), &here)
                }
                AppOpening::OwnApp(app) => own_app_ran(app, &here),
                AppOpening::Address(url) => asked(&Request::OpenApp {
                    url,
                    id,
                    reuse,
                    profile,
                }),
            }
        }
        // Absolute here, since the compositor does not share this working
        // directory.
        Invocation::Screenshot { file } => asked(&Request::Screenshot {
            file: file
                .map(|file| {
                    std::path::absolute(&file)
                        .map_err(|why| format!("cannot tell where {file} is: {why}"))
                })
                .transpose()?,
        }),
        // Absolute here, as for `Screenshot`.
        Invocation::ShootDesk {
            file,
            fit,
            area,
            hide_private,
        } => asked(&Request::ShootDesk {
            file: std::path::absolute(&file)
                .map_err(|why| format!("cannot tell where {file} is: {why}"))?,
            fit,
            area,
            hide_private,
        }),
        Invocation::Check { config } => check(&config).map(|()| ExitCode::SUCCESS),
        Invocation::Power { power } => powered(power),
        Invocation::Monitor { name, mode } => monitored(name, mode),
        Invocation::List { listing, json } => listed(listing, json),
        Invocation::Subscribe { topics } => subscribed(topics),
        Invocation::InhibitIdle { command } => {
            let status = inhibit_idle(&command, |said| eprintln!("domicile: {said}"))?;
            Ok(ExitCode::from(exit_code(status)))
        }
        Invocation::Mcp { http: None } => agents_served(),
        Invocation::Mcp { http: Some(http) } => agents_served_over_http(http),
        Invocation::McpRelay { relay } => agents_served_through_relay(relay),
        Invocation::Agent { name, sign_in } => admitted(name, sign_in),
        Invocation::DebugPipe { name, shell } => debugged(name, shell),
        Invocation::Accessibility {
            window,
            agent,
            json,
        } => {
            let (pid, title) = native_window(window.as_deref(), agent)?;
            let mut bus = AtSpi::connected()?;
            let root = accessibility::window(&mut bus, pid, &title)?;
            if json {
                let tree = accessibility::tree(&mut bus, &root)?;
                println!(
                    "{}",
                    serde_json::to_string(&tree).expect("a tree serializes")
                );
            } else {
                print!("{}", accessibility::outline(&mut bus, &root)?);
            }
            Ok(ExitCode::SUCCESS)
        }
        Invocation::AccessibilityAct {
            window,
            agent,
            element,
            act,
        } => {
            let (pid, _) = native_window(window.as_deref(), agent)?;
            let element = Element::named(&element).ok_or_else(|| {
                format!("{element} is not an element's ref, as accessibility prints them")
            })?;
            accessibility::act_on(&mut AtSpi::connected()?, pid, &element, &act)?;
            Ok(ExitCode::SUCCESS)
        }
        Invocation::Help { command: None } => {
            print!("{}", overview(out()));
            Ok(ExitCode::SUCCESS)
        }
        Invocation::Help {
            command: Some(name),
        } => {
            let command = commands::command(&name).expect("the parser asks only for commands");
            print!("{}", command_help(out(), command));
            Ok(ExitCode::SUCCESS)
        }
        Invocation::Manuals { dir } => {
            std::fs::create_dir_all(&dir)
                .map_err(|why| format!("cannot make {}: {why}", dir.display()))?;
            for (file, page) in man::pages() {
                let path = dir.join(file);
                std::fs::write(&path, page)
                    .map_err(|why| format!("cannot write {}: {why}", path.display()))?;
            }
            Ok(ExitCode::SUCCESS)
        }
        Invocation::Version => versioned(),
        Invocation::Completions { shell } => {
            print!("{}", shell.script());
            Ok(ExitCode::SUCCESS)
        }
        Invocation::Complete { words, current } => {
            print!("{}", completed(&words, &current).printed());
            Ok(ExitCode::SUCCESS)
        }
        Invocation::Trace {
            file,
            seconds,
            categories,
        } => {
            // Absolute here, since the recorder may not share this working
            // directory.
            let file = std::path::absolute(&file)
                .map_err(|why| format!("cannot tell where {file} is: {why}"))?;
            traced_to(&file, Duration::from_secs(seconds), &categories)
        }
        Invocation::Logs { follow } => logs_printed(follow),
        Invocation::ExportLogs { file, redact } => {
            // Absolute here, since the desktop does not share this working
            // directory.
            let absolute = |path: &str| {
                std::path::absolute(path)
                    .map_err(|why| format!("cannot tell where {path} is: {why}"))
            };
            let to = match file {
                Some(file) => ExportTo::File(absolute(&file)?),
                None => ExportTo::Folder(absolute(".")?),
            };
            asked(&Request::ExportLogs { to, redact })
        }
        Invocation::InstallApp { url } => installed(&url),
        Invocation::UninstallApp { url } => uninstalled(&url),
    }
}

/// Prints the desktop's logs: with `journalctl` when they go to the journal,
/// following them if `follow`; else the lines the desktop kept.
fn logs_printed(follow: bool) -> Result<ExitCode, String> {
    let socket = this_desktop().map_err(|why| why.to_string())?;
    match ask(&socket, &Request::RecentLogs, Some(ANSWER_WITHIN)).map_err(|why| why.to_string())? {
        Response::RecentLogs { journal: true, .. } => {
            let status = Command::new("journalctl")
                .args(recent_log::journal_args())
                .args(follow.then_some("--follow"))
                .status()
                .map_err(|why| format!("cannot run journalctl: {why}"))?;
            Ok(ExitCode::from(exit_code(status)))
        }
        Response::RecentLogs { lines, .. } => {
            for line in lines {
                println!("{line}");
            }
            match follow {
                false => Ok(ExitCode::SUCCESS),
                true => Err("this desktop's logs go to the terminal or file it started \
                     with, not the journal, so follow them there. Above are the newest \
                     lines it kept."
                    .to_string()),
            }
        }
        Response::Refused { why } => Err(why),
        other => Err(format!(
            "the desktop answered recent_logs with {other:?}, which is not its logs"
        )),
    }
}

/// Runs Perfetto's service where this desktop's engine reports, waits for the
/// engine to attach, and records `duration` of trace events, with
/// `categories` beside the usual ones, to `file`. See `domicile_launch::trace`.
fn traced_to(file: &Path, duration: Duration, categories: &[String]) -> Result<ExitCode, String> {
    let control = this_desktop().map_err(|why| why.to_string())?;
    let env = process_env;
    let perfetto = perfetto_path(&myself()?, &env, &|path| path.exists()).map_err(|missing| {
        format!(
            "recording a trace needs Perfetto, and there is none in {} or /usr. Install \
             your distribution's perfetto package, or unpack a Perfetto release into a \
             directory's bin and set {} to that directory.",
            missing.looked.display(),
            missing.variable
        )
    })?;
    let producer = producer_socket(&control);
    if producer.exists() {
        return Err(format!(
            "{} exists, so another domicile trace is recording this desktop. \
             If none is, it was left by one that was killed: delete it.",
            producer.display()
        ));
    }
    let consumer = std::env::temp_dir().join(format!("domicile-trace.{}.sock", std::process::id()));
    let service = trace::traced(&perfetto, &producer, &consumer);
    let mut service = Command::new(&service.program)
        .envs(service.env)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|why| format!("cannot run {}: {why}", service.program.display()))?;
    let recorded = recorded_with(
        &perfetto,
        &consumer,
        file,
        duration,
        categories,
        &mut service,
    );
    // `traced` leaves its sockets behind when killed.
    let _ = service.kill();
    let _ = service.wait();
    for socket in [&producer, &consumer] {
        let _ = std::fs::remove_file(socket);
    }
    recorded?;
    let paint = out();
    println!(
        "{} Wrote {}. Open it at {}",
        paint.style(Style::Good, "✓"),
        paint.style(Style::Bold, &file.display().to_string()),
        paint.style(Style::Placeholder, "https://ui.perfetto.dev"),
    );
    Ok(ExitCode::SUCCESS)
}

/// Waits for the engine to attach to `service`, then records `duration`, with
/// `categories` beside the usual ones, to `file`.
fn recorded_with(
    perfetto: &Path,
    consumer: &Path,
    file: &Path,
    duration: Duration,
    categories: &[String],
    service: &mut std::process::Child,
) -> Result<(), String> {
    let paint = err();
    eprintln!(
        "{} Waiting {} s for the engine to attach",
        paint.style(Style::Dim, "○"),
        trace::ATTACH_WITHIN.as_secs()
    );
    std::thread::sleep(trace::ATTACH_WITHIN);
    if let Some(status) = service.try_wait().map_err(|why| why.to_string())? {
        return Err(format!(
            "Perfetto's traced stopped before recording: {status}"
        ));
    }
    eprintln!(
        "{} Recording for {} s",
        paint.style(Style::Placeholder, "●"),
        duration.as_secs()
    );
    let recorder = trace::record(perfetto, consumer, file);
    let mut recorder = Command::new(&recorder.program)
        .args(&recorder.args)
        .envs(recorder.env)
        .stdin(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|why| format!("cannot run {}: {why}", recorder.program.display()))?;
    recorder
        .stdin
        .take()
        .expect("the recorder's stdin is piped")
        .write_all(trace::config(duration, categories).as_bytes())
        .map_err(|why| format!("cannot give perfetto its config: {why}"))?;
    let status = recorder.wait().map_err(|why| why.to_string())?;
    match status.success() {
        true => Ok(()),
        false => Err(format!("perfetto did not record: {status}")),
    }
}

/// The build `binary` is of, such as `domicile stable 229ac5589416`: the first
/// line of the version file beside it, or `None` for one cargo built.
fn build(binary: &Path) -> Option<String> {
    let said = std::fs::read_to_string(version_file(binary)).ok()?;
    said.lines().next().map(str::to_string)
}

/// Tells the MCP server which build it serves from, for `initialize`.
fn name_the_build(binary: &Path) {
    if let Some(build) = build(binary) {
        mcp::versioned(build.trim_start_matches("domicile ").to_string());
    }
}

/// Prints the version file beside the binary, then the engine's provenance.
fn versioned() -> Result<ExitCode, String> {
    let binary = myself()?;
    let read = |path: &Path| {
        std::fs::read_to_string(path)
            .map_err(|why| format!("cannot read {}: {why}", path.display()))
    };
    let env = process_env;
    let engine =
        engine_path(&binary, &env, &|path| path.exists()).map_err(|missing| missing.to_string())?;
    let built = read(&version_file(&binary))?;
    let provenance = engine.join("PROVENANCE");
    let engine = engine_version(&read(&provenance)?)
        .map_err(|why| format!("{why}, at {}", provenance.display()))?;
    print!("{}", version_lines(out(), &format!("{built}{engine}\n")));
    Ok(ExitCode::SUCCESS)
}

/// Opens `target` with what opens its type, started by the running desktop's
/// compositor, or in a browser window of the running desktop, in browser profile `profile` when
/// given; see `domicile_launch::open`. Only a web address takes a profile.
/// What opens it, a browser window or a program's windows, starts held by
/// agent session `agent`'s seat, if given. Domicile's own addresses
/// (`domicile_launch::open::own_app`) run their app, and take neither.
fn opened(target: &str, profile: Option<String>, agent: Option<u32>) -> Result<ExitCode, String> {
    // A shell page that claims the link's scheme, such as manganese's inbox
    // picker for `mailto:`, opens it instead of an application.
    if claimable(target) && profile.is_none() && link_taken(target)? {
        return Ok(ExitCode::SUCCESS);
    }
    let here = typed_in()?;
    match opening(target, &here, &Places::of_this_process()).map_err(|why| why.to_string())? {
        Opening::Browse(url) => asked(&Request::OpenUrl {
            url,
            profile,
            agent,
        }),
        Opening::OwnApp(app) => {
            check_own_app(target, profile.as_deref(), agent).map_err(|why| why.to_string())?;
            own_app_ran(app, &here)
        }
        Opening::Run(_) if profile.is_some() => Err(CliError::ProfileForAFile {
            target: target.to_string(),
        }
        .to_string()),
        // The compositor starts it, as the launcher would: whoever asked,
        // such as the engine's `xdg-open`, may lack the desktop's
        // environment.
        Opening::Run(command) => asked(&Request::Launch { command, agent }),
    }
}

/// Hands `url` to the shell page that claims its scheme: true when one took
/// it, false when none claims it.
fn link_taken(url: &str) -> Result<bool, String> {
    let socket = this_desktop().map_err(|why| why.to_string())?;
    let request = Request::OpenLink {
        url: url.to_string(),
    };
    match ask(&socket, &request, Some(ANSWER_WITHIN)).map_err(|why| why.to_string())? {
        Response::Opened => Ok(true),
        Response::Unclaimed => Ok(false),
        Response::Refused { why } => Err(why),
        other => Err(format!("the desktop answered open_link with {other:?}")),
    }
}

/// How long an app's wrappers may take to reach its program.
const WRAPPERS_WAIT: std::time::Duration = std::time::Duration::from_secs(10);

/// Runs the installed Electron app `target` on the engine, through
/// `electron-host`; see `domicile_launch::electron_app`. An app the engine
/// can't run doesn't open: a notification says why, as it does for a host
/// that fails or crashes.
fn electron_opened(target: &str, command: &[String]) -> Result<ExitCode, String> {
    let applications: Vec<PathBuf> = Places::of_this_process()
        .data_dirs
        .iter()
        .map(|dir| dir.join("applications"))
        .collect();
    let path = std::env::var_os("PATH");
    let found = typed_in().and_then(|here| {
        electron_app(target, command, &here, &applications, path.as_deref())
            .map_err(|why| why.to_string())
    });
    let app = match found {
        Ok(app) => app,
        Err(why) => {
            // Named by its entry, when it has one: no install was found.
            let (name, icon) = match target.contains('/') {
                true => (target.to_string(), String::new()),
                false => {
                    let id = target.strip_suffix(".desktop").unwrap_or(target);
                    let entry = domicile_xdg::app_names::app(id, &applications);
                    (entry.name, entry.icon)
                }
            };
            notify_of_app(target, &icon, &format!("{name} couldn't open"), &why);
            return Err(why);
        }
    };
    // The app by its own name: `target` may be a store path.
    let name = app_name(&app.resources).unwrap_or_else(|why| {
        eprintln!("domicile: {target} names itself nothing readable: {why}");
        target.to_string()
    });
    let icon = app_icon(target, &app.resources, &applications);
    let couldnt_open = |why: String| {
        notify_of_app(target, &icon, &format!("{name} couldn't open"), &why);
        why
    };
    let env = process_env;
    let host = electron_host(&myself().map_err(couldnt_open)?, &env, &|path| {
        path.exists()
    })
    .map_err(|missing| couldnt_open(missing.to_string()))?;
    let recorder = myself().map_err(couldnt_open)?;
    let mut run = Command::new(&host);
    run.arg(&app.resources);
    // The host's Bun reads the login name and shell from these, where Node
    // reads the passwd entry: see `domicile_launch::login_variables`.
    let login = login_variables::missing_here().unwrap_or_else(|why| {
        eprintln!("domicile: {target} runs on the engine without USER or SHELL: {why}");
        Vec::new()
    });
    // What the app's wrappers set (a preloaded library, programs on PATH,
    // flags) reaches it on the engine too. An app run straight from its
    // binary has none.
    match app
        .command
        .as_deref()
        .map(|command| through_wrappers(command, &app.resources, &recorder, WRAPPERS_WAIT))
    {
        Some(Ok(launch)) => {
            // The recorded environment is this one plus what the wrappers
            // set, so it lacks what this one does, unless a wrapper set it.
            run.args(&launch.args)
                .env_clear()
                .envs(login)
                .envs(launch.env);
        }
        Some(Err(WrapperError::NotBash { .. })) | None => {
            run.args(&app.args).envs(login);
        }
        Some(Err(why)) => {
            eprintln!("domicile: {target} runs on the engine without what its wrappers set: {why}");
            run.args(&app.args).envs(login);
        }
    }
    let (out, on_journal) = output(&mut run, &journal_name(target, &app.resources))
        .map_err(|why| couldnt_open(format!("cannot open its output: {why}")))?;
    let ran = electron_host_run::run(&mut run, out, on_journal)
        .map_err(|why| couldnt_open(format!("cannot run {}: {why}", host.display())))?;
    if let Some((summary, body)) = failure(&name, ran.status, ran.reason.as_deref()) {
        notify_of_app(target, &icon, &summary, &body);
    }
    let status = ran.status;
    ran.pass_on_the_rest(|why| notify_of_app(target, &icon, &format!("{name} couldn't open"), why))
        .map_err(|why| format!("cannot pass on what {target} writes: {why}"))?;
    Ok(ExitCode::from(exit_code(status)))
}

/// Shows the notification `summary` and `body` about the app `target`, drawn
/// with `icon`.
fn notify_of_app(target: &str, icon: &str, summary: &str, body: &str) {
    let said =
        notification::session_bus().and_then(|bus| notification::notify(&bus, icon, summary, body));
    if let Err(why) = said {
        eprintln!("domicile: cannot say \"{summary}\" of {target}: {why}");
    }
}

/// Where an Electron app's output goes, and whether that is the journal: a
/// journal stream of its own under `name` when this command's output is the
/// journal, so the app's lines are not the `domicile` command's; else this
/// command's stderr. Its stdout goes there too.
fn output(run: &mut Command, name: &str) -> std::io::Result<(std::fs::File, bool)> {
    use std::os::fd::{AsFd as _, OwnedFd};
    if journal::is_the_journal(std::io::stdout().as_fd()) {
        match journal::stream(
            Path::new(journal::STREAM_SOCKET),
            name,
            journal::Priority::Info,
        ) {
            Ok(stream) => {
                run.stdout(OwnedFd::from(stream.try_clone()?));
                return Ok((std::fs::File::from(OwnedFd::from(stream)), true));
            }
            Err(why) => {
                eprintln!(
                    "domicile: {name} writes where this command does: no journal stream: {why}"
                );
            }
        }
    }
    Ok((
        std::io::stderr().as_fd().try_clone_to_owned()?.into(),
        false,
    ))
}

/// Runs the app module `entry`, relative to `here`, in an app window, at
/// `#<fragment>` when there is one, from the root kept under `name` when given.
fn ran_app(
    entry: &str,
    fragment: Option<String>,
    name: Option<&str>,
    here: &Path,
) -> Result<ExitCode, String> {
    let app = app_entry(Path::new(entry), here)?;
    let app = match name {
        Some(name) => {
            let state = domicile_state(&process_env).ok_or("there is no state directory")?;
            let root = named_root(&state, name).map_err(|bad| bad.to_string())?;
            kept_at(app, &root)?
        }
        None => app,
    };
    asked(&Request::RunApp {
        root: app.root,
        module: app.module,
        fragment,
    })
}

/// Runs Domicile's own app `app` in an app window, at `#<page>` when its
/// address names one, as `domicile-settings <page>` does. A relative
/// `DOMICILE_APP_MODULES` is relative to `here`, where this was typed, as it
/// is for `domicile-settings`.
fn own_app_ran(app: OwnApp, here: &Path) -> Result<ExitCode, String> {
    let module = app_module(&myself()?, app.name, &process_env, &|path| path.exists())
        .map_err(|missing| missing.to_string())?;
    let state = domicile_state(&process_env).ok_or("there is no state directory")?;
    let entry = at_a_kept_address(app_entry(&module, here)?, app.name, &state)?;
    asked(&Request::RunApp {
        root: entry.root,
        module: entry.module,
        fragment: app.page,
    })
}

/// Runs the command for `power` once the user says yes in the desktop's
/// Access dialog.
///
/// - The command is resolved first, so one that cannot run never asks.
/// - The session bus has no call timeout: the dialog waits on the user.
fn powered(power: Power) -> Result<ExitCode, String> {
    let session = std::env::var("XDG_SESSION_ID").ok();
    let (program, args) = power.command(session.as_deref())?;
    let bus = zbus::block_on(zbus::Connection::session())
        .map_err(|why| format!("cannot reach the session bus: {why}"))?;
    let (name, mut command) = match program {
        Program::Systemctl => ("systemctl", Command::new("systemctl")),
        Program::Loginctl => ("loginctl", Command::new("loginctl")),
    };
    match confirmed(&bus, power)? {
        true => Err(format!("cannot run {name}: {}", command.args(args).exec())),
        false => Ok(ExitCode::SUCCESS),
    }
}

/// Installs the site at `url` as an app and says where its entry went.
fn installed(url: &str) -> Result<ExitCode, String> {
    let home = data_home(&process_env)
        .ok_or("nowhere to install apps -- neither XDG_DATA_HOME nor HOME is set")?;
    let entry = install_app(url, &home, &curl).map_err(|why| why.to_string())?;
    println!("{}", entry.display());
    Ok(ExitCode::SUCCESS)
}

/// Removes the app installed from or opening `url` and says which files went.
fn uninstalled(url: &str) -> Result<ExitCode, String> {
    let home = data_home(&process_env)
        .ok_or("no apps to uninstall -- neither XDG_DATA_HOME nor HOME is set")?;
    for removed in uninstall_app(url, &home).map_err(|why| why.to_string())? {
        println!("removed {}", removed.display());
    }
    Ok(ExitCode::SUCCESS)
}

/// Fetches `url` with the `curl` on `PATH`, following redirects. Only http and
/// https, redirects included: the site picks its icons' addresses, and `file:`
/// or another scheme would let it read what curl can.
fn curl(url: &str) -> Result<Fetched, String> {
    let answer = Command::new("curl")
        .args(["--silent", "--show-error", "--fail", "--location"])
        .args(["--proto", "=http,https", "--proto-redir", "=http,https"])
        .args(["--max-time", FETCH_WITHIN])
        // After the body, on its own line: where it landed.
        .args(["--write-out", "\\n%{url_effective}", "--", url])
        .output()
        .map_err(|why| format!("cannot run curl, which fetches the site: {why}"))?;
    if !answer.status.success() {
        return Err(String::from_utf8_lossy(&answer.stderr).trim().to_string());
    }
    let mut body = answer.stdout;
    let landed = body
        .iter()
        .rposition(|&byte| byte == b'\n')
        .ok_or("curl did not say where the site landed")?;
    let url = String::from_utf8_lossy(&body[landed + 1..]).into_owned();
    body.truncate(landed);
    Ok(Fetched { url, body })
}

/// Resolves the shell for `domicile load-shell` on the client side.
///
/// Relative paths and `~` must resolve in the user's terminal, since neither
/// the desktop nor the engine shares its working directory. Builds happen here
/// too, so the user sees errors and progress. `DOMICILE_PAGE` is ignored.
fn shell_to_load(shell: &str) -> Result<Request, String> {
    let page = shell_named(shell, None, None)?;
    Ok(Request::LoadShell {
        dev_server: false,
        module: page.module,
        origins: page.origins,
        root: page.root,
    })
}

/// The module `shell` names, built first if it is an entry or a package.
///
/// `from` is the base for relative paths when the shell came from a config
/// file: the config's directory. Otherwise the working directory is used.
fn shell_named(shell: &str, handed_in: Option<&str>, from: Option<&Path>) -> Result<Shell, String> {
    match wanted(shell, handed_in, from)? {
        Wanted::Ready(page) | Wanted::Ours(page) => Ok(page),
        Wanted::Built(asked) => built(&myself()?, &asked, &mut |_| {}).and_then(as_shell),
    }
}

/// A shell to serve as it is, or the builder arguments that make one.
enum Wanted {
    Ready(Shell),
    /// One of Domicile's prebuilt shells, which has no source to edit.
    Ours(Shell),
    Built(Vec<std::ffi::OsString>),
}

impl Wanted {
    /// The shell as asked for: a package by its name, anything else by its
    /// file.
    fn shown(&self) -> String {
        match self {
            Wanted::Ready(page) | Wanted::Ours(page) => {
                page.root.join(&page.module).display().to_string()
            }
            Wanted::Built(asked) => asked
                .last()
                .expect("the builder is asked for something")
                .to_string_lossy()
                .into_owned(),
        }
    }

    /// The file the shell is written in, which the Settings app edits: a
    /// module served as is, or an entry the builder builds. A package has
    /// none.
    fn source(&self) -> Option<PathBuf> {
        match self {
            Wanted::Ready(page) => Some(page.root.join(&page.module)),
            Wanted::Ours(_) => None,
            Wanted::Built(asked) => match asked.as_slice() {
                [flag, entry] if flag == "--entry" => Some(PathBuf::from(entry)),
                _ => None,
            },
        }
    }
}

/// What `shell` needs before it can be served; see [`shell_named`].
fn wanted(shell: &str, handed_in: Option<&str>, from: Option<&Path>) -> Result<Wanted, String> {
    let env = process_env;
    let here = match from {
        Some(directory) => directory.to_path_buf(),
        None => std::env::current_dir()
            .map_err(|why| format!("cannot tell where this was typed: {why}"))?,
    };
    let home = env("HOME").map(PathBuf::from);
    let source = shell_source(
        shell,
        handed_in,
        &here,
        home.as_deref(),
        &|path| path.metadata().ok().map(|found| found.is_dir()),
        &|path| std::fs::read_to_string(path).ok(),
    )
    .map_err(|why| why.to_string())?;
    match source {
        ShellSource::Module(page) => Ok(Wanted::Ready(page)),
        // Prebuilt in the install, so no build is needed.
        ShellSource::Ours(name) => our_shell(&myself()?, &name, &env, &|path| path.exists())
            .map_err(|missing| missing.to_string())
            .and_then(|root| {
                let origins = origins_in(&root, &|path| std::fs::read_to_string(path).ok())
                    .map_err(|why| why.to_string())?;
                Ok(Wanted::Ours(Shell {
                    root,
                    module: PathBuf::from("shell.js"),
                    files: ShellFiles::Directory,
                    origins,
                }))
            }),
        ShellSource::Entry(entry) => Ok(Wanted::Built(vec![
            "--entry".into(),
            entry.into_os_string(),
        ])),
        ShellSource::Package(spec) => Ok(Wanted::Built(vec!["--package".into(), spec.into()])),
    }
}

/// This binary, which the other components are found beside.
fn myself() -> Result<PathBuf, String> {
    std::env::current_exe().map_err(|why| format!("cannot find myself: {why}"))
}

/// The shell builder of the install `binary` is in, as an absolute path: it
/// starts in the shell's project, where a relative one could name another file.
fn our_builder(binary: &Path) -> Result<PathBuf, String> {
    let found = builder(binary, &process_env, &|path| path.exists())
        .map_err(|missing| missing.to_string())?;
    std::path::absolute(&found).map_err(|why| format!("cannot find {}: {why}", found.display()))
}

/// Runs the shell builder and returns its final result, showing progress.
///
/// On a terminal the bar redraws in place; otherwise each step is one line.
/// Each step also goes to `stepped`. Build log lines are printed only if the
/// build fails.
fn built(
    binary: &Path,
    asked: &[std::ffi::OsString],
    stepped: &mut dyn FnMut(&Step),
) -> Result<BuilderHeard, String> {
    let builder = our_builder(binary)?;
    let mut command = Command::new(&builder);
    match asked {
        // A path as it was typed means nothing in the project.
        [flag, file] if flag != "--package" => {
            let file = std::path::absolute(file)
                .map_err(|why| format!("cannot find {}: {why}", Path::new(file).display()))?;
            command
                .current_dir(project_of(&file, &|path| path.exists()))
                .arg(flag)
                .arg(file);
        }
        _ => {
            command.args(asked);
        }
    }
    let mut child = command
        .arg("--cache")
        .arg(shells_cache()?)
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .map_err(|why| {
            format!(
                "cannot start the shell builder {}: {why}",
                builder.display()
            )
        })?;
    let stdout = child
        .stdout
        .take()
        .ok_or("the shell builder has no stdout")?;
    let terminal = std::io::stderr().is_terminal();
    let mut log = Vec::new();
    let mut answer = None;
    for line in BufReader::new(stdout).lines() {
        let line = line.map_err(|why| format!("cannot read the shell builder: {why}"))?;
        match heard(&line) {
            // Off a terminal, the splash shows the progress; the log stays
            // quiet.
            BuilderHeard::Step(step) => {
                if terminal {
                    eprint!("\r\x1b[K{}", bar(err(), &step));
                    let _ = std::io::stderr().flush();
                }
                stepped(&step);
            }
            BuilderHeard::Log(said) => log.push(said),
            BuilderHeard::Failed(why) => answer = Some(Err(why)),
            done => answer = Some(Ok(done)),
        }
    }
    if terminal {
        eprint!("\r\x1b[K");
    }
    let status = child
        .wait()
        .map_err(|why| format!("cannot wait for the shell builder: {why}"))?;
    match answer {
        Some(Ok(done)) if status.success() => Ok(done),
        Some(Err(why)) => Err(format!("{DID_NOT_BUILD}{why}\n{}", log.join("\n"))),
        _ => Err(format!(
            "the shell builder stopped ({status}) without saying it built anything\n{}",
            log.join("\n")
        )),
    }
}

/// Where the builder keeps built shells and dev servers' dependencies.
fn shells_cache() -> Result<PathBuf, String> {
    let env = process_env;
    Ok(env("XDG_CACHE_HOME")
        .map(PathBuf::from)
        .or_else(|| env("HOME").map(|home| PathBuf::from(home).join(".cache")))
        .ok_or("nowhere to keep built shells -- neither XDG_CACHE_HOME nor HOME is set")?
        .join("domicile")
        .join("shells"))
}

/// `domicile dev <entry>`: serves the shell whose source starts at `entry`
/// from the builder's dev server, with hot module replacement, until Ctrl-C;
/// then loads the shell it replaced again and stops the dev server.
///
/// The dev server's log, such as each update it sends, goes to this
/// terminal.
fn developed(entry: &str) -> Result<ExitCode, String> {
    let desktop = this_desktop().map_err(|why| why.to_string())?;
    let typed = typed_in()?.join(entry);
    let entry = std::fs::canonicalize(&typed)
        .ok()
        .filter(|found| found.is_file())
        .ok_or_else(|| {
            format!(
                "there is no file at {} to serve. dev takes the file your \
                 shell's source starts at, such as src/shell.tsx.",
                typed.display()
            )
        })?;
    let back = going_back(
        ask(&desktop, &Request::WhichShell, Some(ANSWER_WITHIN)).map_err(|why| why.to_string())?,
    )?;
    let runtime = std::env::var_os("XDG_RUNTIME_DIR").ok_or(
        "XDG_RUNTIME_DIR is not set, and the dev server's socket goes there so \
         only you can open it",
    )?;
    let socket = dev_socket(Path::new(&runtime), std::process::id());
    let builder = our_builder(&myself()?)?;
    // Ctrl-C reaches only this process, which loads the old shell before it
    // stops the dev server, so the page never asks a server that is gone.
    catch_interrupts();
    let mut server = Command::new(&builder)
        .current_dir(project_of(&entry, &|path| path.exists()))
        .arg("--serve")
        .arg(&entry)
        .arg("--socket")
        .arg(&socket)
        .arg("--cache")
        .arg(shells_cache()?)
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .process_group(0)
        .spawn()
        .map_err(|why| {
            format!(
                "cannot start the shell builder {}: {why}",
                builder.display()
            )
        })?;
    let stdout = server
        .stdout
        .take()
        .ok_or("the shell builder has no stdout")?;
    let (said, heard_from) = channel();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            let heard = match line {
                Ok(line) => heard(&line),
                Err(why) => BuilderHeard::Failed(format!("cannot read the dev server: {why}")),
            };
            // Nobody listens once `domicile dev` is stopping.
            if said.send(heard).is_err() {
                break;
            }
        }
    });
    let mut on_the_desk = false;
    let served = developing(&desktop, &entry, &heard_from, &mut on_the_desk);
    // Also after a failure: the page cannot load from a server that is gone.
    let asked = Instant::now();
    let restored = on_the_desk.then(|| {
        // The engine has `PATIENCE` to start, so this outlasts a restart.
        asked_quietly(&desktop, &back, &|| asked.elapsed() > 2 * PATIENCE)
    });
    let stopped = stop(&mut server);
    if let Some(Err(why)) = restored {
        return Err(format!(
            "the dev server stopped, and the shell it replaced did not load \
             again: {why}. Load it yourself with domicile load-shell."
        ));
    }
    served.and(stopped).map(|()| ExitCode::SUCCESS)
}

/// Stops the dev server, which closes Vite and its socket, and waits for it.
fn stop(server: &mut std::process::Child) -> Result<(), String> {
    // SAFETY: `kill` takes any pid and signal. The child is unreaped, so its
    // pid is still its own.
    if unsafe { libc::kill(server.id() as libc::pid_t, libc::SIGTERM) } != 0 {
        return Err(format!(
            "cannot stop the dev server: {}",
            std::io::Error::last_os_error()
        ));
    }
    match server.wait() {
        Ok(status) if status.success() => Ok(()),
        Ok(status) => Err(format!("the dev server did not stop cleanly ({status})")),
        Err(why) => Err(format!("cannot wait for the dev server to stop: {why}")),
    }
}

/// Loads the dev server's shell once it serves, setting `on_the_desk`, and passes
/// on its log, until a stop or why the dev server failed.
fn developing(
    desktop: &Path,
    entry: &Path,
    heard_from: &Receiver<BuilderHeard>,
    on_the_desk: &mut bool,
) -> Result<(), String> {
    let terminal = std::io::stderr().is_terminal();
    while !interrupted() {
        match heard_from.recv_timeout(ASK_EVERY) {
            Ok(BuilderHeard::Step(step)) => {
                if terminal {
                    eprint!("\r\x1b[K{}", bar(err(), &step));
                    let _ = std::io::stderr().flush();
                }
            }
            Ok(BuilderHeard::Serving(shell)) => {
                if terminal {
                    eprint!("\r\x1b[K");
                }
                asked_quietly(desktop, &loading(&shell), &|| true)?;
                *on_the_desk = true;
                eprintln!(
                    "domicile: serving {} with hot module replacement. Press \
                     Ctrl-C to go back to the shell it replaced.",
                    entry.display()
                );
            }
            Ok(BuilderHeard::Log(said)) => {
                if terminal {
                    eprint!("\r\x1b[K");
                }
                eprintln!("{said}");
            }
            Ok(BuilderHeard::Failed(why)) => {
                return Err(format!("the dev server failed: {why}"));
            }
            Ok(other) => {
                return Err(format!("the shell builder answered dev with {other:?}"));
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                return Err("the dev server stopped by itself".into());
            }
        }
    }
    Ok(())
}

/// Sends the `load_shell` `request` to the desktop until `given_up`, saying so
/// when it waits; see [`loaded`].
fn asked_quietly(
    desktop: &Path,
    request: &Request,
    given_up: &dyn Fn() -> bool,
) -> Result<(), String> {
    let told = Once::new();
    loaded(
        &|| ask(desktop, request, Some(LOAD_WITHIN + ANSWER_WITHIN)),
        given_up,
        &|| {
            told.call_once(|| eprintln!("Waiting for the desktop's engine to start again…"));
            std::thread::sleep(ASK_EVERY);
        },
    )
}

/// Extracts the built module from the builder's result.
fn as_shell(heard: BuilderHeard) -> Result<Shell, String> {
    match heard {
        BuilderHeard::Built(page) => Ok(page),
        other => Err(format!("the shell builder answered a build with {other:?}")),
    }
}

/// Evaluates the module config at `config` to JSON with the builder. Returns
/// the JSON's file, and whether the config exports a `Shell`.
fn evaluated_json(binary: &Path, config: &Path) -> Result<(PathBuf, bool), String> {
    match built(
        binary,
        &["--evaluate".into(), config.as_os_str().to_os_string()],
        &mut |_| {},
    )? {
        BuilderHeard::Evaluated { config, shell } => Ok((config, shell)),
        other => Err(format!(
            "the shell builder answered an evaluation with {other:?}"
        )),
    }
}

/// The directory containing `config`, which a shell it names is relative to.
fn beside(config: &Path) -> PathBuf {
    config
        .parent()
        .map_or_else(|| PathBuf::from("."), Path::to_path_buf)
}

/// Sends one request to the running desktop and prints its response.
/// The directory the command was typed in, which a relative address is
/// relative to.
fn typed_in() -> Result<PathBuf, String> {
    std::env::current_dir().map_err(|why| format!("cannot tell where this was typed: {why}"))
}

fn asked(request: &Request) -> Result<ExitCode, String> {
    let socket = this_desktop().map_err(|why| why.to_string())?;
    let patience = match request {
        // Longer than the supervisor waits for the compositor, so the
        // compositor's own failure reaches this terminal rather than a timeout.
        Request::Screenshot { file: Some(_) } => Some(CAPTURE_WITHIN + ANSWER_WITHIN),
        // The user picks the area, however long that takes. A desktop that
        // dies hangs up, which ends the wait.
        Request::Screenshot { file: None } => None,
        // The user stops it, however long that takes.
        Request::ScreenRecord { .. } => None,
        // Longer than the supervisor waits for the engine, so why a shell
        // did not run reaches this terminal rather than a timeout.
        Request::LoadShell { .. } => Some(LOAD_WITHIN + ANSWER_WITHIN),
        // Longer than the supervisor waits for the engine, so the engine's
        // refusal reaches this terminal rather than a timeout.
        Request::LoadUnpacked { .. } => Some(ANSWER_WITHIN + ANSWER_WITHIN),
        Request::ConfigureDisplay { .. } => Some(CONFIGURE_WITHIN + ANSWER_WITHIN),
        Request::ShootDesk { .. } => Some(CAPTURE_WITHIN + ANSWER_WITHIN),
        Request::DevTools { .. } => Some(DEVTOOLS_WITHIN + ANSWER_WITHIN),
        // Longer than the supervisor waits for the compositor, so why the shell
        // did not run it reaches this terminal rather than a timeout.
        Request::SendShell { .. } => Some(SEND_WITHIN + ANSWER_WITHIN),
        // Longer than the supervisor waits for the compositor, so why the
        // window has no keyboard reaches this terminal rather than a timeout.
        Request::Emulate { .. } => Some(EMULATE_WITHIN + ANSWER_WITHIN),
        // The user answers, however long that takes up to the compositor's
        // limit, which the desktop waits a little longer for.
        Request::AskForWindow { .. } => Some(ASKING_FOR_A_WINDOW + 3 * ANSWER_WITHIN),
        Request::ExportLogs { .. } => Some(EXPORT_WITHIN),
        // Longer than the supervisor waits for the compositor, so its own
        // failure reaches this terminal rather than a timeout.
        Request::Launch { .. } => Some(ANSWER_WITHIN + ANSWER_WITHIN + ANSWER_WITHIN),
        _ => Some(ANSWER_WITHIN),
    };
    let answer = ask(&socket, request, patience).map_err(|why| why.to_string())?;
    match answer {
        Response::Shell { module, .. } => {
            println!("{}", module.display());
            Ok(ExitCode::SUCCESS)
        }
        Response::Sent { output } => {
            // A query's answer, such as Manganese's `get-tree`.
            if let Some(output) = output {
                println!("{}", output.trim_end());
            }
            Ok(ExitCode::SUCCESS)
        }
        Response::Opened | Response::Powered | Response::Done => Ok(ExitCode::SUCCESS),
        Response::DisableWhileTyping { enabled } => {
            println!("{}", if enabled { "on" } else { "off" });
            Ok(ExitCode::SUCCESS)
        }
        Response::DevTools { result } => {
            println!("{result}");
            Ok(ExitCode::SUCCESS)
        }
        Response::LogLevels { levels } => {
            print!("{}", log_levels_table(out(), &levels));
            Ok(ExitCode::SUCCESS)
        }
        // `domicile logs` reads these itself; see `logs_printed`.
        Response::RecentLogs { lines, .. } => {
            for line in lines {
                println!("{line}");
            }
            Ok(ExitCode::SUCCESS)
        }
        Response::ExportedLogs { file, unhidden } => {
            let paint = out();
            println!(
                "{} Wrote {}",
                paint.style(Style::Good, "✓"),
                paint.style(Style::Bold, &file.display().to_string()),
            );
            if let Some(unhidden) = unhidden {
                eprintln!("domicile: {unhidden}");
            }
            Ok(ExitCode::SUCCESS)
        }
        Response::Theme { theme } => {
            println!(
                "{}",
                match theme {
                    Theme::Light => "light",
                    Theme::Dark => "dark",
                }
            );
            Ok(ExitCode::SUCCESS)
        }
        Response::Captured { file } => {
            println!("{}", file.display());
            Ok(ExitCode::SUCCESS)
        }
        Response::LoadedUnpacked { id } => {
            println!("{id}");
            Ok(ExitCode::SUCCESS)
        }
        Response::DeskShot { shot } => {
            println!(
                "{}",
                serde_json::to_string(&shot).expect("a desk shot serializes")
            );
            Ok(ExitCode::SUCCESS)
        }
        // Nothing on stdout: there is no file. Said only to a person: run by
        // a binding, its stderr is the journal.
        Response::Copied => {
            if !stderr_is_the_journal() {
                eprintln!(
                    "{} Copied the screenshot to the clipboard",
                    err().style(Style::Good, "✓")
                );
            }
            Ok(ExitCode::SUCCESS)
        }
        // A failure, so `f=$(domicile screenshot) && …` stops here. Said only
        // to a person: run by a binding, its stderr is the journal, and a
        // person pressing Escape is no error there.
        Response::Canceled if stderr_is_the_journal() => {
            Ok(ExitCode::FAILURE)
        }
        Response::Canceled => {
            Ok(fail(match request {
                Request::ScreenRecord { .. } => "the screen recording was canceled",
                _ => "the screenshot was canceled",
            }))
        }
        // Only `domicile monitor` asks for this, and holds the connection.
        Response::VirtualMonitor { .. }
        // Only `domicile agent` and `domicile debug-pipe` ask for these, and
        // hold the connection.
        | Response::Agent { .. }
        | Response::NotAsked { .. }
        // `subscribed` asks for these.
        | Response::Heard { .. }
        // Only `link_taken` asks for this.
        | Response::Unclaimed
        // Only `domicile-app-host` asks for these.
        | Response::SettingsFiles { .. }
        | Response::SitePermissions(_)
        | Response::SitePrivacy { .. }
        | Response::Stored
        | Response::Uninstalled
        | Response::ConfigExtensions { .. }
        | Response::MediaDevices(_)
        | Response::Extensions { .. }
        | Response::BrowserProfiles(_)
        | Response::History { .. }
        | Response::Visits { .. }
        | Response::Deleted
        | Response::ImportedVisits { .. }
        | Response::Cleared
        | Response::SiteData { .. }
        | Response::EngineFlags(_)
        | Response::Monitors { .. }
        | Response::ConfigOverrides { .. }
        | Response::DeskKeys(_)
        // `listed` asks for these.
        | Response::Displays { .. }
        | Response::Windows { .. }
        | Response::Status { .. }
        | Response::ShellCommands { .. }
        | Response::ShellValues { .. }
        | Response::ShellBindings { .. }
        | Response::Inputs { .. }
        | Response::IdleTime { .. }
        | Response::Agents { .. } => Err(format!(
            "the desktop answered {answer:?}, which no command asks for"
        )),
        // Print the desktop's own reason.
        Response::EngineStarting { why } | Response::Refused { why } => {
            if let Some(unsaved) = unsaved(request, stderr_is_the_journal()) {
                notify_of_app("a capture", "dialog-error", unsaved, &why);
            }
            Ok(fail(&why))
        }
    }
}

/// Whether the desktop at `socket` is locked.
fn locked(socket: &Path) -> Result<bool, String> {
    match ask(socket, &Request::Status, Some(ANSWER_WITHIN)).map_err(|why| why.to_string())? {
        Response::Status { status, .. } => Ok(status.locked),
        other => Err(format!("the desktop answered status with {other:?}")),
    }
}

/// The process and title of native window `id`, as `list-windows` lists it,
/// while the desktop is unlocked.
fn native_window(id: Option<&str>, agent: Option<u32>) -> Result<(u32, String), String> {
    let socket = this_desktop().map_err(|why| why.to_string())?;
    let asked =
        |request| ask(&socket, &request, Some(ANSWER_WITHIN)).map_err(|why| why.to_string());
    if locked(&socket)? {
        return Err("the desktop is locked".to_string());
    }
    let Response::Windows { windows } = asked(Request::Windows)? else {
        return Err("the desktop did not answer with its windows".to_string());
    };
    let window = match id {
        Some(id) => windows
            .into_iter()
            .find(|window| window.id == id)
            .ok_or_else(|| format!("there is no window {id}; list-windows lists them"))?,
        None => focused_window(&windows, agent)?.clone(),
    };
    let id = window.id.clone();
    match (window.kind, window.pid) {
        (WindowKind::Native, Some(pid)) => Ok((
            u32::try_from(pid).map_err(|_| format!("window {id} has process id {pid}"))?,
            window.title,
        )),
        (WindowKind::Native, None) => {
            Err(format!("the desktop does not know window {id}'s process"))
        }
        (WindowKind::Browser, _) => Err(format!(
            "window {id} is a browser window; devtools, and an agent's browser_ tools, read and drive those"
        )),
    }
}

/// Serves the Model Context Protocol on stdio, each tool running this
/// binary.
fn agents_served() -> Result<ExitCode, String> {
    let binary = myself()?;
    name_the_build(&binary);
    let following = Following {
        socket: Arc::new(Mutex::new(advertised_in_env().map(PathBuf::from))),
        runtime_dir: std::env::var("XDG_RUNTIME_DIR").ok(),
    };
    let socket = Arc::clone(&following.socket);
    let admitting = Arc::clone(&following.socket);
    mcp::serve_following(
        std::io::BufReader::new(std::io::stdin()),
        std::io::stdout().lock(),
        |args| {
            let mut command = Command::new(&binary);
            if let Some(socket) = socket.lock().unwrap().as_ref() {
                command.env(VARIABLE, socket);
            }
            let output = command.args(args).output()?;
            Ok(mcp::Ran {
                success: output.status.success(),
                stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
                stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
            })
        },
        |name| let_in(&binary, name, None, admitting.lock().unwrap().as_deref()),
        following,
        mcp::LET_GO_AFTER,
    )
    .map_err(|why| format!("mcp: {why}"))?;
    Ok(ExitCode::SUCCESS)
}

/// The desktop `domicile mcp` on stdio drives. It starts as [`VARIABLE`] says,
/// and outlives that desktop as an agent's app does: when its socket stops
/// answering, the tools drive the one desktop that answers instead. Among
/// several it picks none, for the agent to name one; a desktop the agent
/// moves to asks the user to let it in, as any does.
struct Following {
    /// What the tools' verbs get as [`VARIABLE`]; `None` until found.
    socket: Arc<Mutex<Option<PathBuf>>>,
    runtime_dir: Option<String>,
}

impl Following {
    fn running(&self) -> Result<Vec<PathBuf>, String> {
        running_desktops(self.runtime_dir.as_deref()).map_err(|why| why.to_string())
    }

    fn several(sockets: &[PathBuf]) -> String {
        let listed: Vec<String> = sockets
            .iter()
            .map(|path| path.display().to_string())
            .collect();
        format!(
            "Several desktops are running: {}. Call ask_to_use_desktop with desktop set to the \
             one the user means, and ask them if you cannot tell.",
            listed.join(", ")
        )
    }
}

impl mcp::Desktops for Following {
    fn check(&mut self) -> Result<Option<String>, String> {
        let mut socket = self.socket.lock().unwrap();
        let was = socket.clone();
        if let Some(was) = &was {
            if answers(was) {
                return Ok(None);
            }
        }
        match self.running()?.as_slice() {
            [] => Err(match &was {
                Some(was) => format!(
                    "No desktop is running: nothing answers at {}, and no other desktop runs.",
                    was.display()
                ),
                None => NotInADesktop::Nowhere.to_string(),
            }),
            // It answered the search after all: a slow answer, not a restart.
            [only] if was.as_ref() == Some(only) => Ok(None),
            [only] => {
                *socket = Some(only.clone());
                Ok(was.map(|was| {
                    format!(
                        "The desktop at {} is gone, so your tools now drive the one running, at \
                         {}. The user is asked to let you in there.",
                        was.display(),
                        only.display()
                    )
                }))
            }
            several => Err(Self::several(several)),
        }
    }

    fn choose(&mut self, socket: &str) -> Result<Option<String>, String> {
        let chosen = PathBuf::from(socket);
        if !answers(&chosen) {
            let running = self.running()?;
            return Err(match running.as_slice() {
                [] => format!("No desktop answers at {socket}, and none other runs."),
                [only] => format!(
                    "No desktop answers at {socket}. The one running is at {}.",
                    only.display()
                ),
                running => format!("No desktop answers at {socket}. {}", Self::several(running)),
            });
        }
        let mut socket = self.socket.lock().unwrap();
        if socket.as_ref() == Some(&chosen) {
            return Ok(None);
        }
        *socket = Some(chosen.clone());
        Ok(Some(format!(
            "Your tools now drive the desktop at {}.",
            chosen.display()
        )))
    }
}

/// Serves the Model Context Protocol over HTTP at `http`, each session's
/// tools running this binary, signed in as [`mcp::Web`] describes.
fn agents_served_over_http(http: domicile_launch::cli::McpHttp) -> Result<ExitCode, String> {
    let listener = std::net::TcpListener::bind(http.listen)
        .map_err(|why| format!("mcp: could not listen on {}: {why}", http.listen))?;
    let base = http
        .url
        .unwrap_or_else(|| format!("http://{}", http.listen));
    eprintln!("domicile: serving agents at {base}/mcp");
    agents_served_at(listener, base)
}

/// Says `said` as an error of the agents this process serves.
fn agents_error(said: &str) {
    domicile_log::desk::say(
        domicile_protocol::Subsystem::Agents,
        domicile_protocol::LogLevel::Error,
        said,
    );
}

/// Serves agents on the web through the relay at `relay`, or Domicile's: an
/// HTTP server on this computer, which the relay's connections reach once
/// the desk ends their TLS; see `domicile_mcp::web`.
fn agents_served_through_relay(relay: Option<String>) -> Result<ExitCode, String> {
    let listener = std::net::TcpListener::bind("127.0.0.1:0")
        .map_err(|why| format!("mcp: could not listen on this computer: {why}"))?;
    let local = listener.local_addr().map_err(|why| format!("mcp: {why}"))?;
    let relay = mcp::web::DeskPort::at(relay.as_deref().unwrap_or(mcp::web::RELAY))
        .map_err(|why| format!("mcp: {why}"))?;
    let host = mcp::web::reach(mcp::web::Reach {
        relay: relay.clone(),
        state: domicile_state(&process_env).map(|directory| directory.join("relay.json")),
        directory: mcp::web::LETS_ENCRYPT.to_string(),
        local,
        clock: Arc::new(milliseconds_now),
        status: mcp::web::status_file(&process_env),
    })
    .map_err(|why| format!("mcp: could not reach the relay at {relay}: {why}"))?;
    agents_served_at(listener, format!("https://{host}"))
}

fn milliseconds_now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| {
            u64::try_from(since.as_millis()).unwrap_or(u64::MAX)
        })
}

/// Serves agents on `listener`, which they reach at `base`.
fn agents_served_at(listener: std::net::TcpListener, base: String) -> Result<ExitCode, String> {
    // An agent's connection through the relay is about ten files.
    open_files::raise().map_err(|why| format!("mcp: could not open more files: {why}"))?;
    let binary = myself()?;
    name_the_build(&binary);
    let web = mcp::Web {
        listener,
        base,
        state: domicile_state(&process_env).map(|directory| directory.join(mcp::SIGNED_IN_FILE)),
        ask: Box::new(
            |client: &str, site: &str, matching: &str, answer: mcp::Answer| {
                let (client, site, matching) =
                    (client.to_string(), site.to_string(), matching.to_string());
                std::thread::spawn(move || {
                    answer.give(sign_in_asked(&client, &site, &matching));
                });
            },
        ),
        clock: Arc::new(milliseconds_now),
        random: Box::new(mcp::web::secret),
        sweep_every: std::time::Duration::from_secs(60),
        let_go_after: mcp::LET_GO_AFTER,
        limits: mcp::Limits::default(),
        debug: Box::new(|said: &str| {
            domicile_log::desk::say(
                domicile_protocol::Subsystem::Agents,
                domicile_protocol::LogLevel::Debug,
                said,
            )
        }),
    };
    mcp::serve_http(web, move |sign_in: &str| {
        let binary = binary.clone();
        let sign_in = sign_in.to_string();
        let admitting = binary.clone();
        mcp::Agent::new(
            move |args: &[String]| {
                let output =
                    open_files::as_started_with(Command::new(&binary).args(args)).output()?;
                Ok(mcp::Ran {
                    success: output.status.success(),
                    stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
                    stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
                })
            },
            move |name| let_in(&admitting, name, Some(&sign_in), None),
        )
    })
    .map_err(|why| format!("mcp: {why}"))?;
    Ok(ExitCode::SUCCESS)
}

/// Asks the user, in the shell's dialog, whether `client` may sign in, going
/// back to `site`, if their browser shows `matching`. The dialog is Domicile's own, so it names no application;
/// it goes away after [`mcp::ASK_MS`], when the sign-in no longer waits.
fn sign_in_asked(client: &str, site: &str, matching: &str) -> mcp::Said {
    /// Each ask's `Request` object, which closes the dialog.
    static ASKED: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let handle = format!(
        "/org/freedesktop/portal/desktop/request/domicile_mcp_{}/sign_in_{}",
        std::process::id(),
        ASKED.fetch_add(1, std::sync::atomic::Ordering::SeqCst)
    );
    let asked = sign_in_dialog(client, site, matching, &handle);
    match asked {
        Ok(0) => mcp::Said::Allowed,
        Ok(1) => mcp::Said::Declined,
        Ok(response) => {
            agents_error(&format!(
                "could not ask whether {client} may sign in: the portal answered {response}"
            ));
            mcp::Said::Failed(format!(
                "Your desktop couldn't ask: its dialog ended without an answer ({response})."
            ))
        }
        Err(why) => {
            agents_error(&format!(
                "could not ask whether {client} may sign in: {why}"
            ));
            mcp::Said::Failed(format!("Your desktop couldn't ask: {why}"))
        }
    }
}

/// Puts the sign-in to the shell through Domicile's `Access` portal: the
/// portal's response.
fn sign_in_dialog(
    client: &str,
    site: &str,
    matching: &str,
    handle: &str,
) -> Result<u32, zbus::Error> {
    use zbus::{ObjectPath, Variant};
    let bus = zbus::block_on(
        zbus::connection::Builder::session()
            .method_timeout(std::time::Duration::from_millis(mcp::ASK_MS))
            .build(),
    )?;
    let options = std::collections::HashMap::from([
        ("grant_label", Variant::from("Allow")),
        ("deny_label", Variant::from("Cancel")),
    ]);
    let called = zbus::block_on(bus.call_method(
        Some("org.freedesktop.impl.portal.desktop.domicile"),
        "/org/freedesktop/portal/desktop",
        Some("org.freedesktop.impl.portal.Access"),
        "AccessDialog",
        &(
            ObjectPath::try_from(handle)?,
            domicile_protocol::SHELL_APP_ID,
            "",
            format!("Let {client} sign in to your desktop?"),
            "",
            format!(
                "Only allow this if your browser shows {matching}. \
                 It goes back to {site}, and still asks before it uses anything, unless \
                 you chose Remember for it."
            ),
            options,
        ),
    ));
    match called {
        Ok(reply) => {
            let (response, _): (u32, std::collections::HashMap<String, zbus::OwnedVariant>) =
                reply.body().deserialize()?;
            Ok(response)
        }
        Err(why) => {
            // Unanswered in time, or the call failed: the sign-in no longer
            // waits, so the dialog goes too.
            let closed = zbus::block_on(bus.call_method(
                Some("org.freedesktop.impl.portal.desktop.domicile"),
                handle,
                Some("org.freedesktop.impl.portal.Request"),
                "Close",
                &(),
            ));
            if let Err(closing) = closed {
                agents_error(&format!("could not close the sign-in dialog: {closing}"));
            }
            match why {
                // Unanswered in time counts as declined, as `Cancel` does.
                zbus::Error::InputOutput(io) if io.kind() == std::io::ErrorKind::TimedOut => Ok(1),
                why => Err(why),
            }
        }
    }
}

/// Runs `domicile agent name`, which asks the user to let it in, and holds
/// the agent in for as long as this process runs. `sign_in` is the sign-in it
/// comes by, if it signed in. On the desktop at `socket`, or else the one
/// [`VARIABLE`] names.
fn let_in(
    binary: &Path,
    name: &str,
    sign_in: Option<&str>,
    socket: Option<&Path>,
) -> Result<mcp::Grant, mcp::NotLetIn> {
    let mut command = Command::new(binary);
    open_files::as_started_with(&mut command);
    if let Some(socket) = socket {
        command.env(VARIABLE, socket);
    }
    command.arg("agent");
    if let Some(sign_in) = sign_in {
        command.args(["--sign-in", sign_in]);
    }
    let mut agent = command
        .arg(name)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|why| {
            mcp::NotLetIn::Unreachable(format!("domicile agent did not start: {why}"))
        })?;
    let mut said = BufReader::new(agent.stdout.take().expect("stdout is piped"));
    let mut allowed = String::new();
    let _ = said.read_line(&mut allowed);
    let AgentLetIn { reach, session } = match serde_json::from_str(allowed.trim()) {
        Ok(let_in) => let_in,
        Err(_) => {
            let mut why = String::new();
            if let Some(mut stderr) = agent.stderr.take() {
                let _ = std::io::Read::read_to_string(&mut stderr, &mut why);
            }
            let why = why.trim().trim_start_matches("domicile: ").to_string();
            let code = agent.wait().ok().and_then(|exit| exit.code());
            return Err(if code == Some(STOPPED.into()) {
                mcp::NotLetIn::Refused(why)
            } else {
                mcp::NotLetIn::Unreachable(why)
            });
        }
    };
    // Each later line is a change the user made. Its output ends as it exits,
    // which says whether the user stopped it.
    let stopped = Arc::new(AtomicBool::new(false));
    let gone = Arc::new(AtomicBool::new(false));
    let reach = Arc::new(Mutex::new(reach));
    // It runs until the grant is dropped, as this process or its session
    // ends, which closes its stdin and lets the agent go.
    let mut actions = agent.stdin.take().expect("stdin is piped");
    std::thread::spawn({
        let (stopped, gone) = (Arc::clone(&stopped), Arc::clone(&gone));
        let reach = Arc::clone(&reach);
        move || {
            for line in said.lines() {
                let Ok(changed) = line.map_err(|_| ()).and_then(|line| {
                    serde_json::from_str::<domicile_protocol::AgentReach>(line.trim())
                        .map_err(|_| ())
                }) else {
                    break;
                };
                *reach.lock().unwrap() = changed;
            }
            // Waited for also so `--http`, which outlives many agents, leaves
            // none a zombie.
            let code = agent.wait().ok().and_then(|exit| exit.code());
            let ended = if code == Some(STOPPED.into()) {
                stopped
            } else {
                gone
            };
            ended.store(true, Ordering::SeqCst);
        }
    });
    let socket = socket.map(Path::to_path_buf);
    Ok(mcp::Grant {
        session,
        reach: Box::new(move || reach.lock().unwrap().clone()),
        stopped: Box::new(move || stopped.load(Ordering::SeqCst)),
        locked: Box::new(move || match &socket {
            Some(socket) => locked(socket),
            None => locked(&this_desktop().map_err(|why| why.to_string())?),
        }),
        gone: Box::new(move || gone.load(Ordering::SeqCst)),
        did: Box::new(move |said| {
            // Gone once it ended, which the next call finds.
            let _ = writeln!(actions, "{}", said.replace('\n', " "));
        }),
    })
}

/// Asks the running desktop for `listing` and prints it as a table, or with
/// `json` as the JSON array it answered with.
fn listed(listing: Listing, json: bool) -> Result<ExitCode, String> {
    let socket = this_desktop().map_err(|why| why.to_string())?;
    let answer =
        ask(&socket, &listing.request(), Some(ANSWER_WITHIN)).map_err(|why| why.to_string())?;
    let printed = match (answer, json) {
        (Response::Displays { displays }, false) => displays_table(out(), &displays),
        (Response::Windows { windows }, false) => windows_table(out(), &windows),
        (Response::Displays { displays }, true) => as_json(&displays),
        (Response::Windows { windows }, true) => as_json(&windows),
        (Response::Status { shell, status }, false) => status_table(out(), &shell, &status),
        (Response::Status { shell, status }, true) => {
            as_json(&serde_json::json!({ "shell": shell, "status": status }))
        }
        (Response::ShellCommands { commands }, false) => shell_commands_table(out(), &commands),
        (Response::ShellCommands { commands }, true) => as_json(&commands),
        (Response::ShellBindings { bindings }, false) => bindings_table(out(), &bindings),
        (Response::ShellBindings { bindings }, true) => as_json(&bindings),
        (Response::Inputs { inputs }, false) => inputs_table(out(), &inputs),
        (Response::Inputs { inputs }, true) => as_json(&inputs),
        (Response::IdleTime { seconds, .. }, false) => format!("{seconds}\n"),
        (
            Response::IdleTime {
                seconds,
                local_seconds,
            },
            true,
        ) => as_json(&serde_json::json!({ "seconds": seconds, "local_seconds": local_seconds })),
        (Response::Agents { agents }, false) => agents_table(out(), &agents),
        (Response::Agents { agents }, true) => as_json(&agents),
        (Response::Refused { why }, _) => return Ok(fail(&why)),
        (answer, _) => {
            return Err(format!(
                "the desktop answered {answer:?} to a listing of {listing:?}"
            ))
        }
    };
    print!("{printed}");
    Ok(ExitCode::SUCCESS)
}

/// How long completion waits for the desktop: a tab press that hangs is
/// worse than one that offers less.
const COMPLETE_WITHIN: Duration = Duration::from_millis(750);

/// What can go in place of `current` after `words`, with values from the
/// running desktop. Outside a desktop, or when it does not answer, those
/// values are left out: completion prints nothing to the terminal it runs in.
fn completed(words: &[String], current: &str) -> Completion {
    let socket = this_desktop().ok();
    let asked = |request: Request| {
        socket
            .as_deref()
            .and_then(|socket| ask(socket, &request, Some(COMPLETE_WITHIN)).ok())
    };
    complete(
        words,
        current,
        &Sources {
            windows: &|| match asked(Request::Windows) {
                Some(Response::Windows { windows }) => windows,
                _ => Vec::new(),
            },
            displays: &|| match asked(Request::Displays) {
                Some(Response::Displays { displays }) => displays,
                _ => Vec::new(),
            },
            agents: &|| match asked(Request::Agents) {
                Some(Response::Agents { agents }) => agents,
                _ => Default::default(),
            },
            profiles: &|| match asked(Request::BrowserProfiles) {
                Some(Response::BrowserProfiles(list)) => list
                    .profiles
                    .into_iter()
                    .map(|profile| (profile.id, profile.name))
                    .collect(),
                _ => Vec::new(),
            },
            shell_commands: &|| match asked(Request::ShellCommands) {
                Some(Response::ShellCommands { commands }) => commands,
                _ => Vec::new(),
            },
            shell_values: &|typed| match asked(Request::CompleteShell {
                command: typed.to_vec(),
            }) {
                Some(Response::ShellValues { values }) => values,
                _ => Vec::new(),
            },
            programs: &programs_on_path,
        },
    )
}

/// The programs on `PATH` whose names start with `start`, each once.
fn programs_on_path(start: &str) -> Vec<String> {
    use std::os::unix::fs::PermissionsExt as _;
    let path = std::env::var_os("PATH").unwrap_or_default();
    let mut programs: Vec<String> = std::env::split_paths(&path)
        .filter_map(|dir| std::fs::read_dir(dir).ok())
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let executable = std::fs::metadata(entry.path())
                .is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0);
            (name.starts_with(start) && executable).then_some(name)
        })
        .collect();
    programs.sort();
    programs.dedup();
    programs
}

/// `listed` as pretty JSON, one line per field.
fn as_json(listed: &impl serde::Serialize) -> String {
    let mut json = serde_json::to_string_pretty(listed).expect("a listing always serializes");
    json.push('\n');
    json
}

/// Adds a virtual monitor and prints its output, then resizes it to each size
/// on stdin. Ends, removing it, when stdin does; fails when the desktop takes
/// it away first.
fn monitored(name: String, mode: MonitorMode) -> Result<ExitCode, String> {
    let socket = this_desktop().map_err(|why| why.to_string())?;
    let request = Request::VirtualMonitor {
        name,
        width: mode.size.0,
        height: mode.size.1,
        refresh_mhz: mode.refresh_mhz,
        scale: mode.scale,
    };
    // As long as the desktop waits for the compositor to add it.
    let (answer, held) = hold(&socket, &request, Some(ANSWER_WITHIN + ANSWER_WITHIN))
        .map_err(|why| why.to_string())?;
    match answer {
        Response::VirtualMonitor { output } => println!("{output}"),
        Response::Refused { why } => return Ok(fail(&why)),
        answer => return Err(format!("the desktop answered {answer:?} to a monitor")),
    }
    let held = held.into_inner();
    held.set_read_timeout(None)
        .map_err(|why| format!("cannot keep the monitor: {why}"))?;
    let gone = held
        .try_clone()
        .map_err(|why| format!("cannot keep the monitor: {why}"))?;
    // The desktop says nothing more: anything it does is a hang-up.
    std::thread::spawn(move || {
        let _ = std::io::Read::read(&mut &gone, &mut [0]);
        eprint!("{}", error(err(), "the desktop took the monitor away"));
        std::process::exit(1);
    });
    forward_sizes(std::io::stdin().lock(), &held, std::io::stderr())
        .map_err(|why| format!("the monitor's sizes did not reach the desktop: {why}"))?;
    Ok(ExitCode::SUCCESS)
}

/// Asks the user to let script `name` in and prints what they allowed as a
/// JSON line, then carries DevTools Protocol messages, one a line: stdin's to
/// the desktop's pages, the shell's too with `shell`, and theirs to stdout.
/// Ends when stdin does; fails when the user refuses, or stops it first.
fn debugged(name: String, shell: bool) -> Result<ExitCode, String> {
    let socket = this_desktop().map_err(|why| why.to_string())?;
    // As long as the user may take to decide, then the engine to answer.
    let (answer, mut told) = hold(
        &socket,
        &Request::DebugPipe { agent: name, shell },
        Some(DECIDING_WITHIN + ANSWER_WITHIN + ANSWER_WITHIN),
    )
    .map_err(|why| why.to_string())?;
    match answer {
        Response::Agent { reach, session } => print_let_in(session, reach),
        Response::Refused { why } => return Ok(fail(&why)),
        answer => return Err(format!("the desktop answered {answer:?} to a script")),
    }
    let mut asking = told
        .get_ref()
        .set_read_timeout(None)
        .and_then(|()| told.get_ref().set_write_timeout(None))
        .and_then(|()| told.get_ref().try_clone())
        .map_err(|why| format!("cannot keep the desktop's pages: {why}"))?;
    // Ending stdin is how a script says it is done. A desktop that is gone
    // ends the copy below, which says so.
    std::thread::spawn(move || {
        if std::io::copy(&mut std::io::stdin().lock(), &mut asking).is_ok() {
            std::process::exit(0);
        }
    });
    // Unbuffered past each read, for a script waiting on a line. A script
    // that closed stdout is as done as one that closed stdin.
    let mut said = String::new();
    while told.read_line(&mut said).is_ok_and(|read| read > 0) {
        let mut stdout = std::io::stdout().lock();
        if stdout
            .write_all(said.as_bytes())
            .and_then(|()| stdout.flush())
            .is_err()
        {
            return Ok(ExitCode::SUCCESS);
        }
        said.clear();
    }
    Err("the desktop stopped this script driving its pages".to_string())
}

/// Prints agent session `session` and what the user let it reach as a JSON
/// line.
fn print_let_in(session: u32, reach: AgentReach) {
    let mut stdout = std::io::stdout().lock();
    let _ = writeln!(
        stdout,
        "{}",
        serde_json::to_string(&AgentLetIn { session, reach }).expect("a reach serializes")
    )
    .and_then(|()| stdout.flush());
}

/// Asks the user to let agent `name` in and prints what they allowed as a
/// JSON line, then lists each line of stdin as what it did. Ends when stdin
/// does, which lets it go; fails when the desktop goes away, and exits with
/// [`STOPPED`] when the user refuses it, or stops it first.
fn admitted(name: String, sign_in: Option<String>) -> Result<ExitCode, String> {
    let socket = this_desktop().map_err(|why| why.to_string())?;
    // As long as the user may take to decide.
    let (answer, told) = hold(
        &socket,
        &Request::Agent {
            agent: name,
            sign_in,
        },
        Some(DECIDING_WITHIN + ANSWER_WITHIN),
    )
    .map_err(|why| why.to_string())?;
    match answer {
        Response::Agent { reach, session } => print_let_in(session, reach),
        Response::Refused { why } => {
            eprint!("{}", error(err(), &why));
            return Ok(ExitCode::from(STOPPED));
        }
        Response::NotAsked { why } => return Err(why),
        answer => return Err(format!("the desktop answered {answer:?} to an agent")),
    }
    told.get_ref()
        .set_read_timeout(None)
        .map_err(|why| format!("cannot keep the agent in: {why}"))?;
    let held = told
        .get_ref()
        .try_clone()
        .map_err(|why| format!("cannot keep the agent in: {why}"))?;
    // Each change the user makes comes as another reach, printed as the
    // first was, and the user stopping it as a refusal. Anything else, or a
    // hang-up, is the desktop going away.
    std::thread::spawn(move || {
        for line in told.lines() {
            let (reach, session) = match line
                .map_err(|_| ())
                .and_then(|line| serde_json::from_str(&line).map_err(|_| ()))
            {
                Ok(Response::Agent { reach, session }) => (reach, session),
                Ok(Response::Refused { why }) => {
                    eprint!("{}", error(err(), &why));
                    std::process::exit(STOPPED.into());
                }
                _ => break,
            };
            print_let_in(session, reach);
        }
        eprint!("{}", error(err(), "the desktop went away"));
        std::process::exit(1);
    });
    forward_actions(std::io::stdin().lock(), &held)
        .map_err(|why| format!("the agent's actions did not reach the desktop: {why}"))?;
    Ok(ExitCode::SUCCESS)
}

/// Prints what the running desktop says about `topics`, one JSON line each,
/// until it stops or stdout closes.
fn subscribed(topics: Vec<WatchTopic>) -> Result<ExitCode, String> {
    let socket = this_desktop().map_err(|why| why.to_string())?;
    // A desktop where nothing changes gives no line whose write would fail.
    std::thread::spawn(|| {
        until_reader_goes(&std::io::stdout());
        std::process::exit(0);
    });
    let mut code = ExitCode::SUCCESS;
    let mut stdout = std::io::stdout().lock();
    listen(
        &socket,
        &Request::Subscribe { topics },
        |response| match response {
            Response::Heard { message } => {
                // Flushed per line, for a pipe reading as it goes. A closed
                // stdout, as from `| head`, ends it.
                writeln!(
                    stdout,
                    "{}",
                    serde_json::to_string(&message).expect("a message serializes")
                )
                .and_then(|()| stdout.flush())
                .is_ok()
            }
            Response::Refused { why } => {
                code = fail(&why);
                false
            }
            answer => {
                eprintln!("domicile: the desktop answered {answer:?} to a subscription");
                code = ExitCode::FAILURE;
                false
            }
        },
    )
    .map_err(|why| why.to_string())?;
    Ok(code)
}

/// Waits until nothing can read what is written to `output`: its pipe's or
/// socket's other end closed, or its terminal hung up. A file always can be.
fn until_reader_goes(output: &impl AsRawFd) {
    let mut gone = libc::pollfd {
        fd: output.as_raw_fd(),
        // `poll` reports an error or a hangup unasked.
        events: 0,
        revents: 0,
    };
    // SAFETY: `gone` is one live entry, and `output` holds its fd open.
    while unsafe { libc::poll(&mut gone, 1, -1) } < 0 {
        let why = std::io::Error::last_os_error();
        assert_eq!(
            why.kind(),
            std::io::ErrorKind::Interrupted,
            "polling the output failed: {why}"
        );
    }
}

/// Domicile's own shell, for a login whose config names one that does not
/// build, as `why` says. `mistake` becomes what the desk says about it, unless
/// it has something to say of the config already.
///
/// Without one in the install, `why` is the error.
fn ours_instead(
    why: String,
    config: Option<&Path>,
    mistake: &mut Option<ConfigNotice>,
) -> Result<Shell, String> {
    match wanted(DEFAULT_SHELL, None, None) {
        Ok(Wanted::Ours(ours)) => {
            launcher_log::error(&format!(
                "the config's shell does not build, so the desktop starts on Domicile's own: {why}"
            ));
            *mistake = mistake
                .take()
                .or_else(|| config.map(|config| ConfigNotice::shell_did_not_start(config, &why)));
            Ok(ours)
        }
        _ => Err(why),
    }
}

/// Runs desktops on `shell`, restarting them while [`Policy`] allows.
///
/// The config path is passed to the compositor without being read here, so
/// only one process reports errors in it. A module config is first evaluated
/// to JSON by the builder, since the compositor runs no JavaScript. With no
/// `shell`, the config's `Shell` export or `shell` key is used, relative to
/// the config, and with neither [`DEFAULT_SHELL`].
fn desktop(
    shell: Option<&str>,
    flag: Option<&Path>,
    agents_full_control: bool,
) -> Result<ExitCode, String> {
    let env = process_env;
    let config = config_file(flag, &env, &|path| path.exists());

    // One named with `--config` is refused instead: see `last_config`.
    let last = match flag {
        Some(_) => None,
        None => last_config(&env),
    };
    // A mistake that keeps the config's module or shell out of the desktop,
    // as the desk says it.
    let mut mistake = None;
    // Whether the config module evaluated, at login or since. Until it does,
    // Settings has no settings of it to show.
    let evaluates = Arc::new(AtomicBool::new(true));

    let binary = std::env::current_exe().map_err(|why| format!("cannot find myself: {why}"))?;
    let (compositor_config, named) = match config.path() {
        None => match (&config, &last) {
            (ConfigFile::Several(configs), Some(last)) => {
                launcher_log::error(&format!("config: {config}"));
                mistake = Some(ConfigNotice::several(configs));
                let named = match shell {
                    Some(_) => None,
                    None => shell_in(last).unwrap_or(None),
                };
                (
                    Some(last.clone()),
                    named.map(|named| (named, beside(&configs[0]))),
                )
            }
            (ConfigFile::Several(_), None) => return Err(format!("config: {config}")),
            _ => (None, None),
        },
        Some(path) if is_module(path) => match (evaluated_json(&binary, path), &last) {
            (Ok((json, exports_shell)), _) => (
                Some(json),
                exports_shell.then(|| (path.display().to_string(), beside(path))),
            ),
            (Err(why), Some(last)) => {
                launcher_log::error(&format!(
                    "the desktop starts without {}: {why}",
                    path.display()
                ));
                mistake = Some(ConfigNotice::mistake(
                    path,
                    &why,
                    "The desktop started without it, and loads it once you fix it.",
                ));
                evaluates.store(false, Ordering::SeqCst);
                (Some(last.clone()), None)
            }
            (Err(why), None) => return Err(why),
        },
        Some(path) => (
            Some(path.to_path_buf()),
            match shell {
                Some(_) => None,
                None => match &last {
                    // The desk says what the mistake is once it is up.
                    Some(last) => shell_in(path).or_else(|_| shell_in(last)).unwrap_or(None),
                    None => shell_in(path)?,
                }
                .map(|named| (named, beside(path))),
            },
        ),
    };
    let components =
        components(&binary, &env, &|path| path.exists()).map_err(|missing| missing.to_string())?;
    // `BROWSER` for apps in this desktop, installed next to this binary.
    let browser = binary.with_file_name("domicile-open-url");

    // `DOMICILE_PAGE` names the module like the argument does, for packaged
    // desktops.
    let wanted = match (shell, named) {
        (Some(shell), _) => wanted(shell, env("DOMICILE_PAGE").as_deref(), None)?,
        (None, Some((named, from))) => match (wanted(&named, None, Some(&from)), &last) {
            (Ok(wanted), _) => wanted,
            (Err(why), Some(_)) => Wanted::Ours(ours_instead(why, config.path(), &mut mistake)?),
            (Err(why), None) => return Err(why),
        },
        (None, None) => wanted(DEFAULT_SHELL, None, None)?,
    };

    // The profile persists across runs to keep sign-ins. Fail rather than
    // guess a location, so the user can always find and delete it.
    let kept = profile_directory(&env)
        .ok_or("nowhere to keep the engine's profile -- neither XDG_STATE_HOME nor HOME is set")?;
    let ran_before = kept.exists();
    // Held for the whole run: two engines cannot share a profile.
    let profile = claim(&kept)
        .map_err(|why| format!("cannot claim a profile beside {}: {why}", kept.display()))?;

    // A per-run directory for sockets, so concurrent desktops do not collide.
    let runtime = tempdir().map_err(|why| format!("no runtime directory: {why}"))?;
    let control = address(env("XDG_RUNTIME_DIR").as_deref(), std::process::id());

    let platform = platform(
        env("OZONE").as_deref(),
        env("WAYLAND_DISPLAY").as_deref(),
        env("DISPLAY").as_deref(),
        env("XDG_VTNR").as_deref(),
    )
    .map_err(|why| why.to_string())?;
    let on_the_cpu = on_the_cpu(
        &platform,
        env(software_compositing::VARIABLE).as_deref(),
        Path::new("/sys/class/drm"),
        software_compositing::vmwgfx_has_3d,
    )
    .map_err(|why| why.to_string())?;
    let egl_vendor = match platform.as_str() {
        "drm" if !on_the_cpu => egl_vendor::picked(
            env(egl_vendor::VARIABLE).as_deref(),
            env(egl_vendor::DIRS_VARIABLE).as_deref(),
            Path::new("/sys/class/drm"),
        )
        .map_err(|why| format!("cannot list the graphics cards in /sys/class/drm: {why}"))?,
        _ => None,
    };
    let skipped_vulkan_drivers = match platform.as_str() {
        "drm" if !on_the_cpu => vulkan_drivers::skipped(
            env(vulkan_drivers::VARIABLE).as_deref(),
            Path::new("/sys/class/drm"),
        )
        .map_err(|why| format!("cannot list the graphics cards in /sys/class/drm: {why}"))?,
        _ => None,
    };
    let version = build(&binary);
    let version = version.as_deref();

    // On a terminal, print the choices before starting anything, so later
    // failures can be read against them. A login session's journal stays
    // quiet.
    let interactive = std::io::stdout().is_terminal();
    if interactive {
        let paint = out();
        let home = env("HOME").map(PathBuf::from);
        let at_home = |said: &str| at_home(said, home.as_deref());
        std::println!("{}", heading(paint, version));
        // What was asked for, so a wrong shell is visible.
        std::println!("{}", row(paint, "shell", &at_home(&wanted.shown())));
        // A wrong config is a common cause of a wrong monitor layout.
        std::println!("{}", row(paint, "config", &at_home(&config.to_string())));
        // The profile decides which sign-ins the desktop has.
        std::println!(
            "{}",
            row(
                paint,
                "profile",
                &at_home(&profile.path.display().to_string())
            )
        );
        std::println!("{}", row(paint, "platform", &platform.to_string()));
        if on_the_cpu {
            std::println!("{}", row(paint, "engine", "composites on the CPU"));
        }
        // What `DOMICILE_SOCK` is in a terminal outside the desktop.
        std::println!("{}", row(paint, "socket", &control.display().to_string()));
        std::println!();
    }
    // Said at any levels, on the terminal or in the journal, since it lets any
    // agent that connects use the whole computer without asking.
    if agents_full_control {
        launcher_log::notice(FULL_CONTROL_WARNING);
    }

    let setup = match setup_app(&binary, &config, shell.is_some(), &platform, ran_before) {
        Ok(setup) => setup,
        Err(why) => {
            launcher_log::error(&format!("cannot open setup: {why}"));
            None
        }
    };

    // With no config, the one Settings creates on the first change. The
    // compositor watches its directory, so that is made now.
    let to_create = match config.to_create() {
        Some(path) => match std::fs::create_dir_all(beside(&path)) {
            Ok(()) => Some(path),
            Err(why) => {
                launcher_log::error(&format!(
                    "cannot make {}, so Settings cannot save: {why}",
                    beside(&path).display()
                ));
                None
            }
        },
        None => None,
    };

    // What the Settings app edits. A module config is evaluated to
    // `config.json` in the runtime directory, below. The shell's options are
    // beside the module served when the app asks. Of several configs, the
    // first is a module, which Settings only shows.
    let several = match &config {
        ConfigFile::Several(configs) => Some(configs[0].clone()),
        _ => None,
    };
    let files = SettingsFiles {
        config: config
            .path()
            .map(Path::to_path_buf)
            .or_else(|| to_create.clone())
            .or_else(|| several.clone()),
        evaluated: config
            .path()
            .or(several.as_deref())
            .is_some_and(is_module)
            .then(|| runtime.join("config.json")),
        shell: wanted.source(),
        options: None,
    };

    // A shell that builds quickly is built before anything starts, so a broken
    // one named at a terminal starts nothing, and the config's starts Domicile's
    // own. A slower build continues behind the splash.
    let splash = runtime.join("splash");
    let (page, building) = match wanted {
        Wanted::Ready(page) | Wanted::Ours(page) => (page, None),
        Wanted::Built(asked) => match first_build(&binary, asked, &splash) {
            Err(why) if shell.is_none() && last.is_some() => {
                (ours_instead(why, config.path(), &mut mistake)?, None)
            }
            built => built?,
        },
    };
    let mistake = Mutex::new(mistake);
    let notice_up = Arc::new(ConfigNoticeUp::default());
    let places = Runtime {
        broker: runtime.join("broker"),
        chrome_socket: runtime.join("chrome.sock"),
        command: runtime.join("command.sock"),
        electron: runtime.join("electron.sock"),
        control,
        profile: profile.path.clone(),
        shims: runtime.join("bin"),
        session: runtime.join("session.json"),
        electron_entries: runtime.join("share"),
        launches: runtime.join("launches.json"),
        kept_config: last
            .clone()
            .unwrap_or_else(|| runtime.join("kept-config.json")),
        agents_full_control_ended: runtime.join("agents-full-control-ended"),
    };
    for (name, program) in shims::programs(&binary) {
        shim(&places.shims, name, &program)?;
    }

    let module = page.root.join(&page.module);

    // One named with `--config` stays the one, whatever is in the config
    // directory.
    let looked_up = flag.is_none();
    let kept_config = places.kept_config.clone();
    let module_evaluates = Arc::clone(&evaluates);
    let files = move || {
        let files = SettingsFiles {
            evaluated: files
                .evaluated
                .clone()
                .filter(|_| module_evaluates.load(Ordering::SeqCst)),
            ..files.clone()
        };
        if looked_up {
            let exists = |path: &Path| path.exists();
            let there = config_file(None, &process_env, &exists);
            settings_files(&files, &there, &kept_config, &exists)
        } else {
            files
        }
    };

    // Bind before starting components, which inherit the path. The
    // supervisor owns it because it routes commands to the engine and the
    // compositor, and it is keyed on the pid because no Wayland display exists
    // yet.
    let control = take(&places.control).map_err(|why| why.to_string())?;
    let first = page.clone();
    let serving = Arc::new(Serving::new(page));
    // The levels `domicile set-log-level` set, which a restarted part starts
    // at too. They reset with the run.
    let levels = Arc::new(Mutex::new(LogLevels::default()));
    let starts = Arc::new(EngineStarts::default());
    // The line the desktop says when it is up, for `domicile export-logs`.
    let up_said = Arc::new(OnceLock::new());
    answering(
        &control,
        Arc::clone(&serving),
        Arc::clone(&levels),
        Arc::clone(&starts),
        Arc::clone(&up_said),
        Arc::new(files),
        places.command.clone(),
        places.chrome_socket.clone(),
    )?;
    if let Some(building) = building {
        replacing_the_splash(
            building,
            splash,
            first,
            Arc::clone(&serving),
            places.command.clone(),
            (shell.is_none() && last.is_some())
                .then(|| config.path())
                .flatten()
                .map(|config| (config.to_path_buf(), places.session.clone())),
            Arc::clone(&notice_up),
        );
    }

    // Watch a module config's directory. On an edit, re-evaluate it into the
    // JSON the compositor watches, and if the config is also the shell,
    // rebuild and load it. A failure is reported and changes nothing.
    //
    // The last config is copied too, as the compositor writes the original and
    // would take that for an edit.
    let compositor_config = match (config.path().or(several.as_deref()), compositor_config) {
        (Some(module_config), Some(evaluated)) if is_module(module_config) => {
            let stable = runtime.join("config.json");
            // The last config, which stands in for one that did not evaluate,
            // is missing at a first login.
            if evaluated.exists() {
                std::fs::copy(&evaluated, &stable)
                    .map_err(|why| format!("cannot place the evaluated config: {why}"))?;
            }
            Some(stable)
        }
        (_, other) => other,
    };
    let _watching = match config.path() {
        Some(module_config) if is_module(module_config) => Some(watching_the_config(
            &binary,
            module_config,
            compositor_config
                .clone()
                .expect("a module config was evaluated"),
            evaluates,
            shell
                .is_none()
                .then(|| (Arc::clone(&serving), places.command.clone())),
            Arc::clone(&notice_up),
        )?),
        _ => None,
    };

    // Off a terminal, the one line the desktop says when it is up.
    let up = up_line(&Chosen {
        version,
        shell: &module,
        config: &config.to_string(),
        profile: &places.profile,
        platform: &platform.to_string(),
        on_the_cpu,
        socket: &places.control,
    });
    up_said
        .set(up.clone())
        .expect("the desktop comes up once a run");

    // Install before starting components. Each runs in its own process
    // group, so Ctrl-C reaches only this process, whose default action would
    // exit without stopping them.
    catch_interrupts();

    // Everything above runs once, since retrying would give the same result.
    // Below, the engine or the compositor restarts while the other lives, and
    // the whole desktop restarts when one keeps failing. See
    // `domicile_launch::restart`.
    let policy = Policy::default();
    // Held for the whole run. Dropping it ends the graphical session.
    let said = SaidSession::new(&platform);
    let sink = Arc::new(Sink::here());
    let kept_lock = Mutex::new(KeptLock::open());
    // Started from a login shell, whose console this one's end gives back. The
    // guard runs however this function ends, and after it says why.
    let _console = (the_engine_takes_input(&platform) && std::io::stdin().is_terminal())
        .then(|| GuardedConsole::new(&kept_lock, &components.compositor, &places.kept_config));
    let desktop = Desktop {
        browser: &browser,
        components: &components,
        config: compositor_config.as_deref().or(to_create.as_deref()),
        may_be_passed_over: last.as_ref().and(config.path().or(several.as_deref())),
        mistake: &mistake,
        notice_up: &notice_up,
        awaiting_the_fix: &Mutex::new(None),
        config_may_come_later: to_create.is_some(),
        env: &env,
        places: &places,
        platform: &platform,
        on_the_cpu,
        egl_vendor: egl_vendor.as_deref(),
        skipped_vulkan_drivers,
        agents_full_control,
        policy: &policy,
        said: &said,
        serving: &serving,
        levels: &levels,
        starts: &starts,
        kept_lock: &kept_lock,
        sink: &sink,
        up: &up,
        setup: &Mutex::new(setup),
    };
    // The last desktop's compositor output, repeated if the run gives up.
    // Only the last, since each attempt usually fails the same way.
    let mut said = None;
    let ending = keep_a_desktop_up(
        &policy,
        &mut || one_desktop(&desktop, &mut said),
        &interrupted,
        &mut wait_or_notice_a_stop,
        &mut |next| launcher_log::error(&next.to_string()),
    );
    Ok(match ending {
        Ending::Over => ExitCode::SUCCESS,
        // An interrupted run did not finish what was asked.
        Ending::Stopped => ExitCode::FAILURE,
        // End on the compositor's own error, since the last line is what users
        // read. If the compositor never ran, point to the output above.
        Ending::GaveUp { .. } => {
            match &said {
                Some(said) => launcher_log::error(&format!("the last compositor said:\n\n{said}")),
                None => launcher_log::error("every one of them said why above."),
            }
            ExitCode::FAILURE
        }
        // The engine's own code, so a session manager can tell it apart.
        Ending::RendererUnavailable => {
            launcher_log::error(
                "renderer unavailable: the engine cannot draw on this \
                 graphics card, even on the CPU, so the desktop is not started again.",
            );
            ExitCode::from(RENDERER_UNAVAILABLE)
        }
    })
}

/// The exit code for [`Ending::RendererUnavailable`]: `EX_UNAVAILABLE`, as
/// the engine exits. See `domicile_launch::restart::NO_USABLE_GPU`.
const RENDERER_UNAVAILABLE: u8 = 69;

/// Why a desktop came down.
enum Down {
    /// A part failed or was stopped, as the message says.
    Failed(String),
    /// See `domicile_launch::restart::renderer_unavailable`.
    RendererUnavailable,
}

impl From<String> for Down {
    fn from(why: String) -> Self {
        Down::Failed(why)
    }
}

/// Inputs shared by every desktop a run starts.
struct Desktop<'a> {
    browser: &'a Path,
    components: &'a Components,
    config: Option<&'a Path>,
    /// The user's file that `config` is or comes from, when a mistake in it
    /// does not stop a login. See `domicile_launch::last_config`.
    may_be_passed_over: Option<&'a Path>,
    /// Why the desktop started without the config, its module or its shell,
    /// until the desk has said so.
    mistake: &'a Mutex<Option<ConfigNotice>>,
    /// What the desk says about the config.
    notice_up: &'a Arc<ConfigNoticeUp>,
    /// Takes that down once a config passed over loads.
    awaiting_the_fix: &'a Mutex<Option<config_watch::Watching>>,
    /// Whether `config` is where Settings creates one, so may be missing.
    config_may_come_later: bool,
    env: &'a dyn Fn(&str) -> Option<String>,
    places: &'a Runtime,
    platform: &'a str,
    /// Whether the engine composites on the CPU. See
    /// `domicile_launch::software_compositing`.
    on_the_cpu: bool,
    /// The manifest of the EGL vendor the desktop draws with, when libglvnd
    /// would pick the wrong one. See `domicile_launch::egl_vendor`.
    egl_vendor: Option<&'a Path>,
    /// The Vulkan drivers the engine must not load. See
    /// `domicile_launch::vulkan_drivers`.
    skipped_vulkan_drivers: Option<&'static str>,
    /// `--agents-full-control`: agents are let reach the whole desk without
    /// the dialog.
    agents_full_control: bool,
    /// The restart policy, shared by the engine, compositor and desktop. Each
    /// counts its own failures.
    policy: &'a Policy,
    /// The graphical session registration, renewed by each desktop.
    said: &'a SaidSession,
    /// The shell the engine serves, which a new engine starts on.
    serving: &'a Serving,
    /// The log levels set this run, which a new engine or compositor starts
    /// at.
    levels: &'a Mutex<LogLevels>,
    /// What this run knows about its engine's starts.
    starts: &'a EngineStarts,
    /// Whether the desk is locked, which a new compositor starts as.
    kept_lock: &'a Mutex<KeptLock>,
    /// Where the components' stderr goes.
    sink: &'a Arc<Sink>,
    /// What a desktop says when it is up, off a terminal; see
    /// `domicile_launch::startup`.
    up: &'a str,
    /// Setup, for the first desktop of a run that opens it.
    setup: &'a Mutex<Option<AppEntry>>,
}

/// Runs one desktop until it ends or one of its parts keeps failing.
///
/// Engine and compositor restarts happen inside [`up`]. Returning drops the
/// [`Running`], which stops every process group.
fn one_desktop(desktop: &Desktop, said: &mut Option<String>) -> Attempt {
    // One per desktop, so the tail holds only this compositor's output.
    let heard = Arc::new(Mutex::new(Heard::new(WORTH_REPEATING)));
    let started = Instant::now();
    let attempt = match up(desktop, &heard) {
        Ok(()) => Attempt::Ended,
        Err(Down::RendererUnavailable) => Attempt::RendererUnavailable,
        Err(Down::Failed(why)) => {
            launcher_log::error(&why);
            Attempt::Failed {
                lived: started.elapsed(),
            }
        }
    };
    // `up` dropped its `Running`, which joins the stderr listener, so all
    // output is captured. See `supervise::Running::drop`.
    *said = heard
        .lock()
        .expect("nothing panics holding what a component said")
        .said();
    attempt
}

/// The app that sets a new desktop up, if this login opens it.
fn setup_app(
    binary: &Path,
    config: &ConfigFile,
    names_shell: bool,
    platform: &str,
    ran_before: bool,
) -> Result<Option<AppEntry>, String> {
    let pending = setup_pending(&process_env).ok_or("there is no state directory")?;
    let opens = opens_setup(&Login {
        config,
        names_shell,
        platform,
        ran_before,
        pending: &pending,
    })
    .map_err(|why| format!("cannot use {}: {why}", pending.display()))?;
    match opens {
        true => {
            let module = app_module(binary, "settings", &process_env, &|path| path.exists())
                .map_err(|missing| missing.to_string())?;
            app_entry(&module, Path::new("/")).map(Some)
        }
        false => Ok(None),
    }
}

/// Opens setup, the first time a desktop of this run is up. One that restarts
/// keeps its windows.
fn open_setup(desktop: &Desktop) {
    let setup = desktop
        .setup
        .lock()
        .expect("nothing panics holding setup")
        .take();
    if let Some(app) = setup {
        let opened = run_app(
            &desktop.places.command,
            &app.root,
            &app.module,
            Some("setup"),
            ANSWER_WITHIN,
        );
        if let Err(why) = opened {
            launcher_log::error(&format!("cannot open setup: {why}"));
        }
    }
}

/// Starts the engine, then the compositor, and restarts either one that dies
/// under the other.
fn up(desktop: &Desktop, heard: &Arc<Mutex<Heard>>) -> Result<(), Down> {
    // Remove the last desktop's files. A stale session document would make
    // the wait below succeed too early.
    clear_the_last_one(desktop.places).map_err(|leftover| leftover.to_string())?;

    let mut running = Running::new();
    start_an_engine(desktop, &mut running)?;
    start_a_compositor(desktop, &mut running, heard)?;

    // Scripts wait for this line, so it prints as it is off a terminal.
    match std::io::stdout().is_terminal() {
        true => {
            std::println!();
            std::println!("{}", startup::running(out()));
        }
        false => std::println!("{}", desktop.up),
    }
    open_setup(desktop);

    // Restart each part that dies; see `domicile_launch::restart`. `over`
    // records the exit that ended the desktop, because the loop's own result
    // describes the parts.
    let mut over = None;
    let mut replacing = None;
    let ending = keep_the_parts_up(
        desktop.policy,
        &mut || one_part(desktop, &mut running, heard, &mut replacing, &mut over),
        &interrupted,
        &mut wait_or_notice_a_stop,
        &mut |next| launcher_log::error(&next.to_string()),
    );
    match ending {
        Ending::Over => over
            .expect("the parts' loop ends on an exit it recorded")
            .map_err(Down::Failed),
        Ending::Stopped => Err("a stop was asked for".to_string().into()),
        // The caller restarts the whole desktop.
        Ending::GaveUp { started, failures } => Err(format!(
            "{failures} {started}s in a row have failed in this desktop, so the desktop goes \
             with them"
        )
        .into()),
        Ending::RendererUnavailable => Err(Down::RendererUnavailable),
    }
}

/// Runs the desktop's parts until one exits.
///
/// `replacing` names the part that died last time, which starts here after
/// the backoff, under the part still serving. If that one is down too, the
/// desktop ends as [`both_down`] says. A part's death returns
/// [`PartAttempt::Failed`] and leaves it in `replacing`. An exit that ends the
/// desktop returns [`PartAttempt::Ended`] and stores the result in `over` for
/// [`up`].
fn one_part(
    desktop: &Desktop,
    running: &mut Running,
    heard: &Arc<Mutex<Heard>>,
    replacing: &mut Option<Started>,
    over: &mut Option<Result<(), String>>,
) -> PartAttempt {
    if let Some(part) = replacing.take() {
        // The part being replaced was let go of, so this is the other one.
        if let Some(exit) = running.exited() {
            let lived = running.lived(exit.what);
            // Asked first: a flag chosen in Settings may be why it can't draw.
            let down = match engine_verdict(desktop, &exit) {
                Some(Verdict::Asked | Verdict::LeavingOut) => BothDown::NewDesktop,
                Some(Verdict::CannotDraw) => BothDown::RendererUnavailable,
                Some(Verdict::Failed) | None => {
                    both_down(&exit, lived, desktop.platform, desktop.policy)
                }
            };
            return match down {
                BothDown::NewDesktop => {
                    *over = Some(Err(exit.to_string()));
                    PartAttempt::Ended
                }
                BothDown::Over => ended(&exit, over),
                BothDown::RendererUnavailable => {
                    launcher_log::error(&exit.to_string());
                    PartAttempt::RendererUnavailable
                }
            };
        }
        let started = Instant::now();
        // Clear only the dead part's files; the other is still live. See
        // `clear_the_last_engine` and `clear_the_last_compositor`.
        let replaced = match part {
            Started::Engine => clear_the_last_engine(desktop.places)
                .map_err(|leftover| Down::Failed(leftover.to_string()))
                .and_then(|()| start_an_engine(desktop, running)),
            Started::Compositor => clear_the_last_compositor(desktop.places)
                .map_err(|leftover| Down::Failed(leftover.to_string()))
                .and_then(|()| start_a_compositor(desktop, running, heard)),
            Started::Desktop => unreachable!("`restarts` names a part, never the desktop"),
        };
        match replaced {
            Ok(()) => {}
            Err(Down::RendererUnavailable) => return PartAttempt::RendererUnavailable,
            // The engine died under the starting compositor: neither part is
            // left to keep, and no compositor can start without an engine.
            Err(Down::Failed(why))
                if part == Started::Compositor && !desktop.starts.has_engine() =>
            {
                *over = Some(Err(why));
                return PartAttempt::Ended;
            }
            Err(Down::Failed(why)) => {
                launcher_log::error(&why);
                // It exited, or still runs without having come up.
                running.let_go_of(&part.to_string());
                *replacing = Some(part);
                return PartAttempt::Failed {
                    part,
                    lived: started.elapsed(),
                };
            }
        }
    }
    end_the_part_that_freezes(desktop, running);
    let exit = running.until_one_exits();
    match engine_verdict(desktop, &exit) {
        Some(Verdict::Asked) => {
            launcher_log::info("starting the engine again, as asked");
            running.let_go_of(exit.what);
            *replacing = Some(Started::Engine);
            return PartAttempt::Asked;
        }
        Some(Verdict::CannotDraw) => {
            launcher_log::error(&exit.to_string());
            return PartAttempt::RendererUnavailable;
        }
        Some(Verdict::Failed | Verdict::LeavingOut) | None => {}
    }
    match restarts(&exit, desktop.platform) {
        // The other part keeps serving. A compositor rejoins the next engine
        // (`rejoin_the_engine` in the compositor), and a shell's control
        // channel dials the next compositor (ENGINE-FORK.md, "A compositor
        // restart").
        Some(part) => {
            // Print here: no caller reports a part's exit while the desktop is
            // still up.
            launcher_log::error(&exit.to_string());
            let lived = running.lived(exit.what);
            running.let_go_of(exit.what);
            *replacing = Some(part);
            PartAttempt::Failed { part, lived }
        }
        None => ended(&exit, over),
    }
}

/// Watches the engine and the compositor until one exits, ending one that
/// freezes. See `domicile_launch::freeze`.
fn end_the_part_that_freezes(desktop: &Desktop, running: &Running) {
    let part = |what, ask| {
        let (pid, pid_fd) = running.process(what);
        Part {
            what,
            pid,
            pid_fd,
            ask,
        }
    };
    let engine = desktop.places.command.clone();
    let compositor = desktop.places.chrome_socket.clone();
    // The compositor waits for the engine, so the engine is first.
    let parts = vec![
        part(
            "engine",
            Arc::new(move || until_the_engine_answers(&engine)),
        ),
        part(
            "compositor",
            Arc::new(move || until_the_compositor_answers(&compositor)),
        ),
    ];
    std::thread::spawn(move || watch(parts, &Patience::default()));
}

/// Longer than a freeze lasts, for a question only its part's end cuts short.
const HOWEVER_LONG: Duration = Duration::from_secs(60 * 60);

/// Returns once the engine's main thread answers, or it is gone.
fn until_the_engine_answers(socket: &Path) {
    // Any answer will do, and an engine that hung up is gone.
    let _ = browser_windows(socket, HOWEVER_LONG);
}

/// Returns once the compositor's main thread answers, or it is gone.
fn until_the_compositor_answers(socket: &Path) {
    // The connection has a thread of its own, which gives up on a frozen main
    // thread after a while and refuses. A refusal at once is the main thread's.
    loop {
        let asked = Instant::now();
        let answer = config_overrides(
            socket,
            ChromeMessage::WhichConfigOverrides,
            Some(HOWEVER_LONG),
        );
        let gave_up = matches!(answer, Err(CompositorError::Refused { .. }))
            && asked.elapsed() >= Duration::from_secs(1);
        if !gave_up {
            return;
        }
    }
}

/// Ends the desktop on `exit`, recorded in `over` for [`up`].
fn ended(exit: &Exit, over: &mut Option<Result<(), String>>) -> PartAttempt {
    *over = Some(match exit.how == CLEANLY {
        // The up line's counterpart: a clean end says why on stdout.
        true => {
            std::println!("domicile is down: {exit}");
            Ok(())
        }
        false => Err(exit.to_string()),
    });
    PartAttempt::Ended
}

/// Starts a compositor under the running engine and waits for its session
/// document, then tells the user manager about it.
///
/// Only the compositor's stderr is captured; see `domicile_launch::heard`.
/// What `--agents-full-control` warns as the desktop starts.
const FULL_CONTROL_WARNING: &str = "agents have FULL CONTROL: --agents-full-control lets every agent that connects use your whole computer without asking";

fn start_a_compositor(
    desktop: &Desktop,
    running: &mut Running,
    heard: &Arc<Mutex<Heard>>,
) -> Result<(), Down> {
    let mut spawn = compositor(
        &desktop.components.compositor,
        &desktop.components.engine,
        desktop.browser,
        &data_of(desktop.browser)?,
        desktop.places,
        desktop.config,
        desktop.said.scope_clients,
        desktop.env,
    );
    if desktop.config_may_come_later {
        let_the_config_come_later(&mut spawn);
    }
    if desktop.may_be_passed_over.is_some() {
        let_the_config_not_load(&mut spawn);
    }
    desktop.notice_up.forget();
    if desktop.on_the_cpu {
        send_frames_in_memory(&mut spawn);
    }
    if let Some(vendor) = desktop.egl_vendor {
        draw_alone_with_the_vendor(&mut spawn, vendor);
    }
    if desktop.agents_full_control {
        give_agents_full_control(&mut spawn, &desktop.places.agents_full_control_ended);
    }
    if the_engine_takes_input(desktop.platform) {
        let_the_engine_take_input(&mut spawn);
    }
    let kept_lock: Stdio = desktop
        .kept_lock
        .lock()
        .expect("nothing panics holding the kept lock")
        .lend()
        .map_err(|why| format!("cannot keep the compositor's lock: {why}"))?
        .into();
    let sink = Arc::clone(desktop.sink);
    let journal = sink.is_the_journal();
    let heard = Arc::clone(heard);
    let stderr: Listener = Box::new(move |line| {
        heard
            .lock()
            .expect("nothing panics holding what a component said")
            .line(line);
        sink.say(
            &component_log::compositor(line),
            line,
            &mut std::io::stderr(),
        );
    });
    match journal {
        // Its tracing goes straight to the journal.
        true => running.start_heard("compositor", &spawn, kept_lock, stderr),
        // Its tracing is formatted to stdout, and kept for `domicile logs` on
        // the way through.
        false => running.start_heard_whole(
            "compositor",
            &spawn,
            kept_lock,
            stderr,
            Box::new(|line| {
                recent_log::keep(recent_log::compositor_line(line, recent_log::now()));
                // Nowhere is left to say a failed write.
                let _ = component_log::write_whole(&mut std::io::stdout(), line);
            }),
        ),
    }
    .map_err(|why| why.to_string())?;
    wait_for(
        &session(&desktop.places.session),
        &desktop.places.session,
        running,
        desktop,
    )?;
    // A compositor starts at its starting levels; give it those set since.
    let levels = set_levels(desktop.levels);
    if levels != LogLevels::default() {
        set_log_levels(&desktop.places.chrome_socket, &levels, Some(ANSWER_WITHIN))
            .map_err(|why| why.to_string())
            .and_then(|set| set)
            .map_err(|why| {
                format!("the compositor did not take the log levels set before: {why}")
            })?;
    }
    desktop.said.say(desktop.places);
    if let (Some(written), Some(taken)) = (desktop.may_be_passed_over, desktop.config) {
        let mistake = desktop
            .mistake
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take();
        let notice = mistake.or_else(|| {
            passed_over(taken, &desktop.places.kept_config).map(|why| {
                // `watching_the_config` watches a module.
                if !is_module(written) {
                    *desktop
                        .awaiting_the_fix
                        .lock()
                        .expect("nothing panics holding the watch") =
                        awaiting_the_fix(written, Arc::clone(desktop.notice_up));
                }
                launcher_log::error(&format!("{} has a mistake: {why}", written.display()));
                ConfigNotice::mistake(
                    written,
                    &why,
                    "The desktop is on the last settings that worked, until you fix it.",
                )
            })
        });
        if let Some(notice) = notice {
            say_on_the_desk(desktop.notice_up, &notice);
        }
    }
    if std::io::stdout().is_terminal() {
        let display = format!(
            "WAYLAND_DISPLAY={}",
            published(desktop.places)?.wayland_display
        );
        std::println!("{}", done(out(), "Compositor up", Some(&display)));
    }
    Ok(())
}

/// The session document the compositor published.
fn published(places: &Runtime) -> Result<Session, String> {
    let at = places.session.display();
    let published = std::fs::read_to_string(&places.session)
        .map_err(|why| format!("cannot read {at}: {why}"))?;
    serde_json::from_str(&published).map_err(|why| format!("{at} is not a session: {why}"))
}

/// The log levels set this run.
fn set_levels(levels: &Mutex<LogLevels>) -> LogLevels {
    levels
        .lock()
        .expect("nothing panics holding the log levels")
        .clone()
}

/// What is said as an engine starts without the flags chosen in Settings.
const LEAVING_OUT: &str = "the engine failed; it starts next without the flags chosen in \
                           Settings, which may be why";

/// Whether any of Chromium's flags is chosen. A profile that can't be read is
/// taken to have some, since leaving them out is how a broken start recovers.
fn has_chosen_flags(desktop: &Desktop) -> bool {
    flags_chosen(&desktop.places.profile).unwrap_or_else(|why| {
        launcher_log::error(&why);
        true
    })
}

/// What `exit` means for the next engine, if the engine is what exited.
fn engine_verdict(desktop: &Desktop, exit: &Exit) -> Option<Verdict> {
    (exit.what == "engine").then(|| {
        let verdict = desktop
            .starts
            .exited(exit, desktop.policy, has_chosen_flags(desktop));
        say_what_is_left_out(verdict);
        verdict
    })
}

/// Says so when the next engine leaves the flags out.
fn say_what_is_left_out(verdict: Verdict) {
    if verdict == Verdict::LeavingOut {
        launcher_log::error(LEAVING_OUT);
    }
}

/// Starts an engine and waits for its broker socket.
///
/// The wait also watches for exits, so a crash is reported at once.
fn start_an_engine(desktop: &Desktop, running: &mut Running) -> Result<(), Down> {
    let mut spawn = engine(
        &desktop.components.engine,
        &desktop.serving.shell(),
        desktop.platform,
        desktop.places,
        (desktop.env)("DOMICILE_ENGINE_ARGS").as_deref(),
    );
    if desktop.on_the_cpu {
        composite_on_the_cpu(&mut spawn);
    }
    if let Some(vendor) = desktop.egl_vendor {
        draw_with_the_vendor(&mut spawn, vendor);
    }
    if let Some(skipped) = desktop.skipped_vulkan_drivers {
        skip_the_vulkan_drivers(&mut spawn, skipped);
    }
    if desktop.starts.without_flags() {
        spawn.args.push(WITHOUT_FLAGS.into());
    }
    let_the_engine_open_links(
        &mut spawn,
        &data_of(desktop.browser)?,
        desktop.places,
        desktop.env,
    );
    if let Some(schemes) = electron_schemes(desktop.env) {
        spawn.args.push(schemes.into());
    }
    spawn.args.extend(
        starting_switches(&set_levels(desktop.levels))
            .into_iter()
            .map(Into::into),
    );
    let sink = Arc::clone(desktop.sink);
    // A restarted engine keeps the levels `domicile set-log-level` set.
    let levels = set_levels(desktop.levels);
    match levels == LogLevels::default() {
        true => engine_log::start((desktop.env)("DOMICILE_ENGINE_ARGS").as_deref()),
        false => engine_log::set(&levels),
    }
    let mut log = EngineLog::new();
    running
        .start_heard(
            "engine",
            &spawn,
            Stdio::inherit(),
            Box::new(move |line| {
                if let Some(entry) = log.heard(line) {
                    let line = match entry.identifier == engine_log::SHELL {
                        true => Cow::Owned(engine_log::unfolded(line)),
                        false => Cow::Borrowed(line),
                    };
                    sink.say(&entry, &line, &mut std::io::stderr());
                }
            }),
        )
        .map_err(|why| why.to_string())?;
    desktop.starts.started(
        running
            .handle_on("engine")
            .expect("the engine was just started"),
    );
    wait_for(
        &broker(&desktop.places.broker, &desktop.components.engine),
        &desktop.places.broker,
        running,
        desktop,
    )?;
    if std::io::stdout().is_terminal() {
        std::println!("{}", done(out(), "Engine up", None));
    }
    Ok(())
}

/// The engine switch registering the Electron apps' own schemes, read again
/// at each engine start, so an app that brought a new scheme runs on the
/// engine from the next one. See `domicile_launch::electron_schemes`.
///
/// Known apps' schemes always register. A record that can't be read
/// registers only those, with an error in the log: the other apps don't
/// open until it's fixed.
fn electron_schemes(env: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    let Some(state) = domicile_state(env) else {
        return schemes_switch(electron_schemes::KNOWN).expect("the known schemes register");
    };
    let path = state.join(electron_schemes::RECORD);
    let record = match std::fs::read_to_string(&path) {
        Ok(record) => record,
        Err(why) if why.kind() == std::io::ErrorKind::NotFound => "{}".to_string(),
        Err(why) => {
            launcher_log::error(&format!("cannot read {}: {why}", path.display()));
            "{}".to_string()
        }
    };
    with_known(&record)
        .and_then(|record| schemes_switch(&record))
        .unwrap_or_else(|why| {
            launcher_log::error(&format!(
                "registering only known Electron apps' schemes, since {} is wrong: {why}",
                path.display()
            ));
            schemes_switch(electron_schemes::KNOWN).expect("the known schemes register")
        })
}

/// Sleeps for the backoff, returning early on a stop request.
///
/// The caller checks [`interrupted`] again on return.
fn wait_or_notice_a_stop(wait: Duration) {
    let until = Instant::now() + wait;
    while Instant::now() < until && !interrupted() {
        std::thread::sleep(ASK_EVERY);
    }
}

/// Serves the control socket on a thread, routing engine commands to `engine`
/// and screenshots and shell commands to the compositor's `chrome` socket.
///
/// A separate thread because the supervisor blocks on its children, and a
/// thread per connection because an interactive screenshot waits on the user.
/// A failed connection is logged and skipped, so one bad client cannot stop
/// the socket. `serving` tracks the current shell; see [`load_the_shell`].
#[allow(clippy::too_many_arguments)] // Each from a different part of the run.
fn answering(
    control: &Control,
    serving: Arc<Serving>,
    levels: Arc<Mutex<LogLevels>>,
    starts: Arc<EngineStarts>,
    up: Arc<OnceLock<String>>,
    files: Arc<dyn Fn() -> SettingsFiles + Send + Sync>,
    engine: PathBuf,
    chrome: PathBuf,
) -> Result<(), String> {
    let listener = control
        .listener()
        .map_err(|why| format!("cannot answer the control socket: {why}"))?;
    let (engine, chrome) = (Arc::new(engine), Arc::new(chrome));
    std::thread::spawn(move || {
        for connection in listener.incoming() {
            match connection {
                Ok(stream) => {
                    let (serving, levels, starts, up, files, engine, chrome) = (
                        serving.clone(),
                        levels.clone(),
                        starts.clone(),
                        up.clone(),
                        files.clone(),
                        engine.clone(),
                        chrome.clone(),
                    );
                    std::thread::spawn(move || {
                        answer_a_command(
                            stream, &serving, &levels, &starts, &up, &*files, &engine, &chrome,
                        )
                    });
                }
                Err(why) => launcher_log::error(&format!("a command did not arrive: {why}")),
            }
        }
    });
    Ok(())
}

/// Answers the one command on `stream`; see [`answering`].
#[allow(clippy::too_many_arguments)] // Each from a different part of the run.
fn answer_a_command(
    stream: UnixStream,
    serving: &Serving,
    levels: &Mutex<LogLevels>,
    starts: &EngineStarts,
    up: &OnceLock<String>,
    files: &(dyn Fn() -> SettingsFiles + Send + Sync),
    engine: &Path,
    chrome: &Path,
) {
    let journal = stderr_is_the_journal();
    let lending = |lent| lend(lent, chrome, ANSWER_WITHIN);
    let following = |subscription| follow(subscription, chrome);
    let admitting = |admission| admit(admission, chrome, DECIDING_WITHIN);
    let driving = |script| {
        drive(
            script,
            Desk { chrome, engine },
            ScriptPatience {
                deciding: DECIDING_WITHIN,
                opening: ANSWER_WITHIN,
            },
        );
    };
    if let Err(why) = serve_one(
        stream,
        ANSWER_WITHIN,
        &|line| {
            let page = serving.shell();
            let files = files();
            answer(
                line,
                &ControlDesktop {
                    shell: &page,
                    files: &files,
                    // Asked once: the client stops waiting after `LOAD_WITHIN`
                    // plus `ANSWER_WITHIN`, so a retry could load a shell after
                    // it reported a failure.
                    load: &|page| load_the_shell(engine, page, serving, &|| true),
                    open: &|url, profile, agent| {
                        open_url(engine, url, profile, agent, ANSWER_WITHIN)
                            .map_err(|why| why.to_string())
                    },
                    open_app: &|url, id, reuse, profile| {
                        open_app(engine, url, id, reuse, profile, ANSWER_WITHIN)
                            .map_err(|why| why.to_string())
                    },
                    run_app: &|root, module, fragment| {
                        run_app(engine, root, module, fragment, ANSWER_WITHIN)
                            .map_err(|why| why.to_string())
                    },
                    launch: &|command, agent| {
                        launch(chrome, command, agent, Some(ANSWER_WITHIN + ANSWER_WITHIN))
                            .map_err(|why| why.to_string())
                    },
                    open_link: &|url| {
                        open_link(chrome, url, Some(ANSWER_WITHIN)).map_err(|why| why.to_string())
                    },
                    // The interactive one waits for the user, however long that
                    // takes.
                    capture: &|file| {
                        screenshot(chrome, file, file.map(|_| CAPTURE_WITHIN))
                            .map_err(|why| why.to_string())
                    },
                    // Until the user stops it, however long that takes.
                    record: &|scripted| {
                        screen_record(chrome, scripted).map_err(|why| why.to_string())
                    },
                    permissions: &|| {
                        site_permissions(engine, ANSWER_WITHIN).map_err(|why| why.to_string())
                    },
                    set_permission: &|site| {
                        set_site_permission(engine, site, ANSWER_WITHIN)
                            .map_err(|why| why.to_string())
                    },
                    // Waits for every profile to load, as `browser_profiles`
                    // does.
                    site_privacy: &|| {
                        site_privacy(engine, ANSWER_WITHIN).map_err(|why| why.to_string())
                    },
                    set_site_privacy: &|change| {
                        set_site_privacy(engine, change, ANSWER_WITHIN)
                            .map_err(|why| why.to_string())
                    },
                    send: &|command, agent| {
                        send_shell(chrome, command, agent, Some(SEND_WITHIN))
                            .map_err(|why| why.to_string())
                    },
                    load_unpacked: &|directory| {
                        load_unpacked(engine, directory, ANSWER_WITHIN)
                            .map_err(|why| why.to_string())
                    },
                    uninstall_extension: &|id| {
                        uninstall_extension(engine, id, ANSWER_WITHIN)
                            .map_err(|why| why.to_string())
                    },
                    config_extensions: &|| {
                        config_extensions(engine, ANSWER_WITHIN).map_err(|why| why.to_string())
                    },
                    media_devices: &|| {
                        media_devices(engine, ANSWER_WITHIN).map_err(|why| why.to_string())
                    },
                    set_media_device: &|kind, id| {
                        set_media_device(engine, kind, id, ANSWER_WITHIN)
                            .map_err(|why| why.to_string())
                    },
                    extensions: &|| {
                        extensions(engine, ANSWER_WITHIN).map_err(|why| why.to_string())
                    },
                    set_extension_enabled: &|id, enabled, profile| {
                        set_extension_enabled(engine, id, enabled, profile, ANSWER_WITHIN)
                            .map_err(|why| why.to_string())
                    },
                    browser_profiles: &|| {
                        browser_profiles(engine, ANSWER_WITHIN).map_err(|why| why.to_string())
                    },
                    pin_browser_site: &|site, profile| {
                        pin_browser_site(engine, site, profile, ANSWER_WITHIN)
                            .map_err(|why| why.to_string())
                    },
                    configure_extension: &|id, settings| {
                        configure_extension(engine, id, settings, ANSWER_WITHIN)
                            .map_err(|why| why.to_string())
                    },
                    history: &|query| {
                        history(engine, query, ANSWER_WITHIN).map_err(|why| why.to_string())
                    },
                    visits: &|url| {
                        visits(engine, url, ANSWER_WITHIN).map_err(|why| why.to_string())
                    },
                    delete_history: &|times| {
                        delete_history(engine, times, ANSWER_WITHIN).map_err(|why| why.to_string())
                    },
                    import_visits: &|visits| {
                        import_visits(engine, visits, ANSWER_WITHIN).map_err(|why| why.to_string())
                    },
                    // Reads the whole history.
                    remove_imported_visits: &|| {
                        remove_imported_visits(engine, CLEAR_WITHIN).map_err(|why| why.to_string())
                    },
                    clear_browsing_data: &|data| {
                        clear_browsing_data(engine, data, CLEAR_WITHIN)
                            .map_err(|why| why.to_string())
                    },
                    // Both read every kind of storage from disk, as clearing does.
                    site_data: &|| site_data(engine, CLEAR_WITHIN).map_err(|why| why.to_string()),
                    clear_site_data: &|host| {
                        clear_site_data(engine, host, CLEAR_WITHIN).map_err(|why| why.to_string())
                    },
                    engine_flags: &|| {
                        engine_flags(engine, ANSWER_WITHIN).map_err(|why| why.to_string())
                    },
                    set_engine_flag: &|choice| {
                        set_engine_flag(engine, choice, ANSWER_WITHIN)
                            .map_err(|why| why.to_string())
                    },
                    reset_engine_flags: &|| {
                        reset_engine_flags(engine, ANSWER_WITHIN).map_err(|why| why.to_string())
                    },
                    restart_engine: &|| starts.restart(),
                    disable_while_typing: &|enabled| {
                        disable_while_typing(engine, enabled, ANSWER_WITHIN)
                            .map_err(|why| why.to_string())
                    },
                    theme: &|to| {
                        theme(chrome, to, Some(ANSWER_WITHIN)).map_err(|why| why.to_string())
                    },
                    power_displays: &|power, display| {
                        power_displays(chrome, power, display, Some(ANSWER_WITHIN))
                            .map_err(|why| why.to_string())
                    },
                    lock: &|| lock(chrome, Some(ANSWER_WITHIN)).map_err(|why| why.to_string()),
                    act_on_window: &|id, act| {
                        act_on_window(chrome, id, act, Some(ANSWER_WITHIN))
                            .map_err(|why| why.to_string())?
                    },
                    shoot_desk: &|file, fit, area| {
                        shoot_desk(chrome, file, fit, area, Some(CAPTURE_WITHIN))
                            .map_err(|why| why.to_string())?
                    },
                    private_areas: &|| {
                        private_areas(engine, ANSWER_WITHIN).map_err(|why| why.to_string())
                    },
                    emulate: &|input, agent| {
                        emulate(chrome, input, agent, Some(EMULATE_WITHIN))
                            .map_err(|why| why.to_string())?
                    },
                    // The compositor answers once the user does, or says
                    // they did not.
                    ask_for_window: &|agent, window, why| {
                        ask_for_window(
                            chrome,
                            agent,
                            window,
                            why,
                            Some(ASKING_FOR_A_WINDOW + 2 * ANSWER_WITHIN),
                        )
                        .map_err(|why| why.to_string())?
                    },
                    devtools: &|window, agent, method, params| {
                        devtools(engine, window, agent, method, params, DEVTOOLS_WITHIN)
                            .map_err(|why| why.to_string())
                    },
                    open_devtools: &|window| {
                        open_devtools(engine, window, DEVTOOLS_WITHIN)
                            .map(|_| ())
                            .map_err(|why| why.to_string())
                    },
                    // The compositor waits up to 5s for the desktop to be laid
                    // out again.
                    configure_display: &|display, change| {
                        configure_display(chrome, display, change, Some(CONFIGURE_WITHIN))
                            .map_err(|why| why.to_string())?
                    },
                    log_levels: &|| set_levels(levels),
                    // Kept, so a part that restarts starts at them too.
                    set_log_levels: &|asked| {
                        let mut set = levels
                            .lock()
                            .expect("nothing panics holding the log levels");
                        set_log_levels(chrome, asked, Some(ANSWER_WITHIN))
                            .map_err(|why| why.to_string())??;
                        let engine_levels = engine_levels(asked);
                        set_engine_log_levels(
                            engine,
                            engine_levels.min_level,
                            &engine_levels.vmodule,
                            ANSWER_WITHIN,
                        )
                        .map_err(|why| why.to_string())?;
                        launcher_log::set(asked);
                        engine_log::set(asked);
                        *set = asked.clone();
                        Ok(())
                    },
                    up: up
                        .get()
                        .map_or("The desktop was not up yet.", String::as_str),
                    logs_in_the_journal: journal,
                    logs: &|| match journal {
                        true => from_the_journal(),
                        false => Ok(recent_log::kept()),
                    },
                    monitors: &|| {
                        monitors(chrome, Some(ANSWER_WITHIN)).map_err(|why| why.to_string())
                    },
                    config_overrides: &|request| {
                        config_overrides(chrome, request, Some(ANSWER_WITHIN))
                            .map_err(|why| why.to_string())
                    },
                    displays: &|| {
                        displays(chrome, Some(ANSWER_WITHIN)).map_err(|why| why.to_string())
                    },
                    windows: &|| {
                        windows(chrome, Some(ANSWER_WITHIN)).map_err(|why| why.to_string())
                    },
                    browser_layouts: &|| {
                        browser_windows(engine, ANSWER_WITHIN).map_err(|why| why.to_string())
                    },
                    status: &|| status(chrome, Some(ANSWER_WITHIN)).map_err(|why| why.to_string()),
                    shell_commands: &|| {
                        shell_commands(chrome, Some(ANSWER_WITHIN)).map_err(|why| why.to_string())
                    },
                    complete_shell: &|typed| {
                        complete_shell(chrome, typed, Some(ANSWER_WITHIN))
                            .map_err(|why| why.to_string())
                    },
                    shell_bindings: &|| {
                        shell_bindings(chrome, Some(ANSWER_WITHIN)).map_err(|why| why.to_string())
                    },
                    desk_keys: &|| {
                        let asked = || {
                            Ok::<_, CompositorError>(desk_keys(
                                shell_bindings(chrome, Some(ANSWER_WITHIN))?,
                                &shell_commands(chrome, Some(ANSWER_WITHIN))?,
                                global_shortcuts(chrome, Some(ANSWER_WITHIN))?,
                                &domicile_xdg::app_names::application_dirs(
                                    &Places::of_this_process().data_dirs,
                                ),
                            ))
                        };
                        asked().map_err(|why| why.to_string())
                    },
                    inputs: &|| inputs(chrome, Some(ANSWER_WITHIN)).map_err(|why| why.to_string()),
                    idle_time: &|| {
                        idle_time(chrome, Some(ANSWER_WITHIN)).map_err(|why| why.to_string())
                    },
                    agents: &|| agents(chrome, Some(ANSWER_WITHIN)).map_err(|why| why.to_string()),
                    stop_agent: &|session| {
                        stop_agent(chrome, session, Some(ANSWER_WITHIN))
                            .map_err(|why| why.to_string())
                    },
                    forget_agent: &|agent| {
                        forget_agent(chrome, agent, Some(ANSWER_WITHIN))
                            .map_err(|why| why.to_string())
                    },
                    focus_within: FOCUS_WITHIN,
                },
            )
        },
        Lenders {
            monitor: &lending,
            subscribe: &following,
            agent: &admitting,
            debug: &driving,
        },
    ) {
        launcher_log::error(&format!("a command went unanswered: {why}"));
    }
}

/// Watches the module config's directory and reloads on edits.
///
/// Re-evaluates into `evaluated`, which the compositor watches, and says in
/// `evaluates` once it did. With `shell`
/// (the served module and the engine socket), also rebuilds the config as the
/// shell and loads it, or Domicile's own when it exports none, unless a shell loaded by hand is served.
fn watching_the_config(
    binary: &Path,
    config: &Path,
    evaluated: PathBuf,
    evaluates: Arc<AtomicBool>,
    shell: Option<(Arc<Serving>, PathBuf)>,
    notice_up: Arc<ConfigNoticeUp>,
) -> Result<config_watch::Watching, String> {
    let binary = binary.to_path_buf();
    let module_config = config.to_path_buf();
    config_watch::watch(&beside(config), Duration::from_millis(250), move || {
        let fresh = reevaluated(&binary, &module_config, &evaluated, &evaluates);
        let reloaded = fresh.and_then(|exports_shell| {
            let Some((serving, engine)) = &shell else {
                return Ok(Replaced::Yes);
            };
            let page = match exports_shell {
                true => built(
                    &binary,
                    &["--entry".into(), module_config.clone().into_os_string()],
                    &mut |_| {},
                )
                .and_then(as_shell)?,
                false => shell_named(DEFAULT_SHELL, None, None)?,
            };
            // Domicile's own is prebuilt, so an edit changes nothing in it.
            if !exports_shell && page == serving.shell() {
                return Ok(Replaced::Yes);
            }
            // A reload can land while the engine restarts after a crash.
            serve_the_configs(
                &page,
                serving,
                &|page| load_shell(engine, page, LOAD_WITHIN),
                &while_the_engine_starts(),
                &mut || std::thread::sleep(ASK_EVERY),
            )
            .map_err(|why| why.to_string())
        });
        match reloaded {
            Ok(replaced) => {
                launcher_log::info(&format!(
                    "{} reloaded{}",
                    module_config.display(),
                    match replaced {
                        Replaced::Yes => "",
                        Replaced::No => ", and the shell loaded over its own stays",
                    }
                ));
                take_back_the_notice(&notice_up);
            }
            Err(why) => {
                launcher_log::error(&format!(
                    "{} did not reload, and the desk is as it was: {why}",
                    module_config.display()
                ));
                say_on_the_desk(
                    &notice_up,
                    &ConfigNotice::did_not_reload(&module_config, &why),
                );
            }
        }
    })
}

/// Reports what is wrong with a config as a notification, since the user is
/// not watching the terminal.
fn say_on_the_desk(up: &ConfigNoticeUp, notice: &ConfigNotice) {
    let said = notification::session_bus().and_then(|bus| up.say(&bus, notice));
    if let Err(unsaid) = said {
        launcher_log::error(&format!("cannot say so on the desk: {unsaid}"));
    }
}

/// Takes down what the desk says about the config, which loads now.
fn take_back_the_notice(up: &ConfigNoticeUp) {
    if let Err(why) = up.fixed(notification::session_bus) {
        launcher_log::error(&format!(
            "the notification about the config stays up, though it is fixed: {why}"
        ));
    }
}

/// Watches `config`, which the compositor passed over, and takes the
/// notification about it down once it loads. The compositor takes up the
/// edits, and says what is still wrong.
fn awaiting_the_fix(config: &Path, up: Arc<ConfigNoticeUp>) -> Option<config_watch::Watching> {
    let written = config.to_path_buf();
    config_watch::watch(&beside(config), Duration::from_millis(250), move || {
        if Written::load(&written).is_ok() {
            take_back_the_notice(&up);
        }
    })
    .inspect_err(|why| launcher_log::warn(why))
    .ok()
}

/// Re-evaluates `config` into `evaluated` atomically, so the compositor never
/// reads a partial file. Returns whether the config exports a `Shell`.
fn reevaluated(
    binary: &Path,
    config: &Path,
    evaluated: &Path,
    evaluates: &AtomicBool,
) -> Result<bool, String> {
    let (fresh, exports_shell) = evaluated_json(binary, config)?;
    // Before the compositor reads the file and Settings asks what it holds.
    evaluates.store(true, Ordering::SeqCst);
    let staged = evaluated.with_extension("json.next");
    std::fs::copy(&fresh, &staged)
        .and_then(|_| std::fs::rename(&staged, evaluated))
        .map(|()| exports_shell)
        .map_err(|why| format!("cannot place the evaluated config: {why}"))
}

/// Sends `load_shell` to the engine until `given_up` and records the new
/// shell; see [`serve`].
fn load_the_shell(
    engine: &Path,
    page: &Shell,
    serving: &Serving,
    given_up: &dyn Fn() -> bool,
) -> Result<(), CommandError> {
    serve(
        page,
        serving,
        &|page| load_shell(engine, page, LOAD_WITHIN),
        given_up,
        &mut || std::thread::sleep(ASK_EVERY),
    )
}

/// Gives up on the engine after twice [`PATIENCE`] from now, or on a stop
/// request. The engine has [`PATIENCE`] to start, so this outlasts a start or
/// restart.
fn while_the_engine_starts() -> impl Fn() -> bool {
    let asked = Instant::now();
    move || interrupted() || asked.elapsed() > 2 * PATIENCE
}

/// A built shell, or why it did not build.
type Building = Receiver<Result<Shell, String>>;

/// Starts the first build of the shell and waits [`SPLASH_AFTER`] for it.
///
/// Returns the built shell, or, while the build continues, the splash laid out
/// in `splash` and the build to wait on. Each step is told to the splash.
fn first_build(
    binary: &Path,
    asked: Vec<std::ffi::OsString>,
    splash: &Path,
) -> Result<(Shell, Option<Building>), String> {
    std::fs::create_dir_all(splash)
        .and_then(|()| tell(splash, &Progress::Starting))
        .map_err(|why| format!("cannot make the splash at {}: {why}", splash.display()))?;
    let (answer, building) = channel();
    let (builder_of, told) = (binary.to_path_buf(), splash.to_path_buf());
    std::thread::spawn(move || {
        let page = built(&builder_of, &asked, &mut |step| {
            if let Err(why) = tell(&told, &Progress::from(step)) {
                launcher_log::warn(&format!("the splash missed a step: {why}"));
            }
        })
        .and_then(as_shell);
        // The receiver is gone only if the run ended, and then nobody waits.
        let _ = answer.send(page);
    });
    let started = Instant::now();
    match building.recv_timeout(SPLASH_AFTER) {
        Ok(page) => page.map(|page| {
            if std::io::stdout().is_terminal() {
                std::println!("{}", built_in(out(), started.elapsed()));
            }
            (page, None)
        }),
        Err(_) => {
            let env = process_env;
            let bundle = our_shell(binary, "splash", &env, &|path| path.exists())
                .map_err(|missing| missing.to_string())?;
            let page = lay_out(&bundle, splash)
                .map_err(|why| format!("cannot lay out the splash: {why}"))?;
            launcher_log::info("the shell is still building, so the desk starts on the splash");
            Ok((page, Some(building)))
        }
    }
}

/// Loads the shell `building` makes in place of `shown`, the splash in the
/// directory `splash`, on a thread. A shell loaded over the splash meanwhile
/// stays.
///
/// The splash plays its ending first, which it says by writing [`ENDED`]. With
/// `named_by`, the config that named the shell and the session document of the
/// desktop, a failed build loads Domicile's own shell and the desk says why.
/// Any other failure stays on the splash, which shows why and logs out on a
/// key.
fn replacing_the_splash(
    building: Building,
    splash: PathBuf,
    shown: Shell,
    serving: Arc<Serving>,
    engine: PathBuf,
    named_by: Option<(PathBuf, PathBuf)>,
    notice_up: Arc<ConfigNoticeUp>,
) {
    std::thread::spawn(move || {
        let built = building
            .recv()
            .unwrap_or_else(|_| Err("the shell builder's thread ended without an answer".into()));
        let mut mistake = None;
        let page = match built {
            Err(why) if named_by.is_some() && serving.shell() == shown => {
                let config = named_by.as_ref().map(|(config, _)| config.as_path());
                ours_instead(why, config, &mut mistake)
            }
            built => built,
        };
        let loaded = page.and_then(|page| {
            let module = page.root.join(&page.module);
            if serving.shell() == shown {
                let ended = splash.join(ENDED);
                if let Err(why) = tell(&splash, &Progress::Built { ended: &ended }) {
                    launcher_log::warn(&format!("the splash missed its ending: {why}"));
                }
                // The engine has `PATIENCE` to start, and the splash cannot
                // end before it draws.
                if !the_page_ends(&ended, PATIENCE) {
                    launcher_log::warn("the splash did not end, so the shell loads over it");
                }
            }
            serve_in_place_of(
                &shown,
                &page,
                &serving,
                &|page| load_shell(&engine, page, LOAD_WITHIN),
                &while_the_engine_starts(),
                &mut || std::thread::sleep(ASK_EVERY),
            )
            .map(|replaced| (replaced, module))
            .map_err(|why| why.to_string())
        });
        match loaded {
            Ok((Replaced::Yes, module)) => {
                launcher_log::info(&format!("the splash gave way to {}", module.display()))
            }
            Ok((Replaced::No, module)) => launcher_log::info(&format!(
                "another shell was loaded over the splash, so {} is not",
                module.display()
            )),
            Err(why) if serving.shell() != shown => launcher_log::warn(&format!(
                "the first build failed, and the shell loaded over the splash stays: {why}"
            )),
            Err(why) => {
                let failed = Progress::Failed {
                    supervisor: std::process::id(),
                    // `built` ends a failure with the build log, often empty.
                    why: why.trim_end(),
                };
                if let Err(unsaid) = tell(&splash, &failed) {
                    launcher_log::error(&format!("the splash cannot say so: {unsaid}"));
                }
                // Last, so whoever reads this finds the splash told.
                launcher_log::error(&format!("the desk stays on the splash: {why}"));
            }
        }
        if let (Some(notice), Some((_, session))) = (mistake, named_by) {
            // The compositor shows the notification, and may still be starting.
            let given_up = while_the_engine_starts();
            while !session.exists() && !given_up() {
                std::thread::sleep(ASK_EVERY);
            }
            say_on_the_desk(&notice_up, &notice);
        }
    });
}

/// Waits for a milestone file, watching for exits and stop requests.
///
/// An engine that exits as a renderer unavailable meanwhile is
/// [`Down::RendererUnavailable`], so the run ends there too.
///
/// Checking for a stop here matters because startup can take a minute; see
/// [`reach`] for what an ignored Ctrl-C leaves on a tty.
///
/// An engine that dies here counts as any other does, since a chosen flag may
/// be why, whichever part is awaited.
fn wait_for(
    milestone: &Milestone,
    path: &Path,
    running: &mut Running,
    desktop: &Desktop,
) -> Result<(), Down> {
    let started = Instant::now();
    reach(
        milestone,
        &|| path.exists(),
        &mut || running.exited(),
        &interrupted,
        &mut || {
            std::thread::sleep(ASK_EVERY);
            started.elapsed()
        },
    )
    .map_err(|stalled| {
        let cannot_draw = match &stalled {
            Stalled::Exited { exit, .. } => {
                engine_verdict(desktop, exit) == Some(Verdict::CannotDraw)
            }
            Stalled::Waited { .. } => {
                say_what_is_left_out(
                    desktop
                        .starts
                        .stalled(desktop.policy, has_chosen_flags(desktop)),
                );
                false
            }
            Stalled::Stopped { .. } => false,
        };
        match cannot_draw {
            true => {
                launcher_log::error(&stalled.to_string());
                Down::RendererUnavailable
            }
            false => Down::Failed(stalled.to_string()),
        }
    })
}

/// The engine's broker socket, which must exist before the compositor starts.
fn broker(broker: &Path, engine: &Path) -> Milestone {
    Milestone {
        awaited: format!("the engine's broker socket at {}", broker.display()),
        check: format!(
            "The engine is {} and its own output is above -- an engine that \
             refused a flag, could not take the display, or stopped before it \
             got this far says so there.",
            engine.join("chrome").display()
        ),
        patience: PATIENCE,
    }
}

/// The compositor's session document, written once it is ready to serve.
fn session(session: &Path) -> Milestone {
    Milestone {
        awaited: format!("the compositor's session document at {}", session.display()),
        check: "The compositor writes it once every socket is bound and its \
                window is open, so anything it could not do comes first in its \
                own output above."
            .to_string(),
        patience: PATIENCE,
    }
}

/// Registers the run's desktops as the graphical session; see
/// `domicile_launch::graphical_session`.
///
/// - Each desktop registers again (its display may differ), but the session
///   ends only once, when the run ends. The session it took over from another
///   run (see `graphical_session::begin`) is the one from its first
///   registration. Ending is irreversible, and a desktop
///   restarted while the session is shutting down would be refused.
/// - Only on the DRM platform. A nested desktop leaves this to its host.
/// - Best effort: without a systemd user manager or `domicile-session.target`,
///   the portal does not start and a warning is printed. If the launcher is
///   killed, its variables remain until the next session sets its own.
/// - Clients get their own scopes only when a user manager answers, since
///   `systemd-run --user` fails without one and no app would start.
struct SaidSession {
    is_the_session: bool,
    scope_clients: bool,
    manager: Mutex<Option<zbus::Connection>>,
    /// The session's variables that naming this desktop replaced.
    before: Vec<String>,
    /// This run's control socket and the session it took over, once said.
    took_over: Mutex<Option<(PathBuf, Vec<String>)>>,
    /// Whether the run has ended, for a start that waits on the last session.
    ended: Arc<Mutex<bool>>,
}

impl SaidSession {
    /// Names the desktop to the user manager when it is the session, before
    /// any component starts; see `graphical_session::name`.
    fn new(platform: &str) -> Self {
        let is_the_session = platform == "drm";
        let (manager, before) = match is_the_session.then(Self::named).flatten() {
            Some((manager, before)) => (Some(manager), before),
            None => (None, Vec::new()),
        };
        SaidSession {
            is_the_session,
            scope_clients: is_the_session && Self::a_user_manager_answers(),
            manager: Mutex::new(manager),
            before,
            took_over: Mutex::new(None),
            ended: Arc::new(Mutex::new(false)),
        }
    }

    /// Exports the desktop's name, and returns the variables it replaced. Says
    /// why on stderr when it cannot.
    fn named() -> Option<(zbus::Connection, Vec<String>)> {
        let named = notification::session_bus().and_then(|manager| {
            let before = graphical_session::name(&manager)?;
            Ok((manager, before))
        });
        match named {
            Ok(named) => Some(named),
            Err(why) => {
                launcher_log::error(&format!(
                    "the user manager was not told this desktop's name before the \
                     desktop started: {why}"
                ));
                None
            }
        }
    }

    /// Whether `org.freedesktop.systemd1` answers on the session bus. Says why
    /// on stderr when not.
    ///
    /// It pings the manager rather than asking whether the name has an owner:
    /// at a tty login this launcher is often the bus's first client, so the
    /// bus is only starting as it asks, and the manager joins it a moment
    /// later. The bus holds a call to the manager until then (as it held
    /// `named`'s), where an owner check says no and every app would go
    /// unscoped for the whole session.
    fn a_user_manager_answers() -> bool {
        let answered = notification::session_bus().and_then(|bus| {
            zbus::block_on(bus.call_method(
                Some("org.freedesktop.systemd1"),
                "/org/freedesktop/systemd1",
                Some("org.freedesktop.DBus.Peer"),
                "Ping",
                &(),
            ))
        });
        match answered {
            Ok(_) => true,
            Err(zbus::Error::MethodError(name, ..))
                if name == "org.freedesktop.DBus.Error.ServiceUnknown"
                    || name == "org.freedesktop.DBus.Error.NameHasNoOwner" =>
            {
                launcher_log::warn(
                    "no systemd user manager is on the session bus, so apps share the \
                     desktop's cgroup",
                );
                false
            }
            Err(why) => {
                launcher_log::warn(&format!(
                    "the session bus did not say whether a user manager runs, so apps \
                     share the desktop's cgroup: {why}"
                ));
                false
            }
        }
    }

    /// Registers the desktop that just came up.
    fn say(&self, places: &Runtime) {
        if self.is_the_session {
            match self.said(places) {
                Ok((manager, earlier)) => {
                    *self.manager.lock().expect("nothing panics holding it") = Some(manager);
                    self.took_over
                        .lock()
                        .expect("nothing panics holding it")
                        .get_or_insert_with(|| (places.control.clone(), earlier));
                }
                Err(why) => launcher_log::error(&format!(
                    "the user manager was not told this desktop is the session, so \
                     the portal will not start in it: {why}"
                )),
            }
        }
    }

    fn said(&self, places: &Runtime) -> Result<(zbus::Connection, Vec<String>), String> {
        let session = published(places)?;
        let manager = notification::session_bus().map_err(|why| why.to_string())?;
        let earlier = graphical_session::begin(
            &manager,
            &session.wayland_display,
            &places.control,
            &self.before,
        )
        .map_err(|why| why.to_string())?;
        match graphical_session::start(&manager, &self.ended, &mut || false) {
            Err(why) if graphical_session::still_stopping(&why) => {
                self.start_once_stopped(manager.clone());
            }
            started => started.map_err(|why| why.to_string())?,
        }
        Ok((manager, earlier))
    }

    /// Starts the session on a thread once the last one, which a service can
    /// take a minute and a half to leave, has stopped.
    fn start_once_stopped(&self, manager: zbus::Connection) {
        launcher_log::info("the last session is still stopping, so this one starts after it");
        let ended = Arc::clone(&self.ended);
        std::thread::spawn(move || {
            let asked = Instant::now();
            let started = graphical_session::start(&manager, &ended, &mut || {
                std::thread::sleep(Duration::from_secs(1));
                asked.elapsed() < STOPS_WITHIN
            });
            if let Err(why) = started {
                launcher_log::error(&format!(
                    "the graphical session did not start, so the portal will not \
                     either: {why}"
                ));
            }
        });
    }
}

impl Drop for SaidSession {
    fn drop(&mut self) {
        // Before the session ends, so no start comes after it.
        *self.ended.lock().expect("nothing panics holding it") = true;
        let manager = self.manager.get_mut().expect("nothing panics holding it");
        let took_over = self.took_over.get_mut().expect("nothing panics holding it");
        // A run that never said its desktop started no session to end, and
        // stopping one could stop another run's.
        if let (Some(manager), Some((control, earlier))) = (manager, took_over) {
            if let Err(why) = graphical_session::end(manager, control, earlier) {
                launcher_log::warn(&format!(
                    "the user manager still holds this desktop's session: {why}"
                ));
            }
        }
    }
}

/// Links `program` as `name` in `shims`, first on the apps' `PATH`. See
/// `domicile_launch::open`.
///
/// A symlink, not a copy, so the program can find `domicile` next to its real
/// path.
fn shim(shims: &Path, name: &str, program: &Path) -> Result<(), String> {
    std::fs::create_dir_all(shims)
        .map_err(|why| format!("cannot make {}: {why}", shims.display()))?;
    std::os::unix::fs::symlink(program, shims.join(name))
        .map_err(|why| format!("cannot put {name} in {}: {why}", shims.display()))
}

/// The installation's `share` directory, which holds `domicile-mimeapps.list`
/// and the `domicile-open-url` desktop entry.
///
/// In a checkout it does not exist, and missing data directories are skipped.
fn data_of(browser: &Path) -> Result<PathBuf, String> {
    browser
        .parent()
        .and_then(Path::parent)
        .map(|installation| installation.join("share"))
        .ok_or_else(|| format!("{} is in no installation of its own", browser.display()))
}

/// Creates this run's directory under `XDG_RUNTIME_DIR` (mode 700), or the
/// temp directory as a fallback.
///
/// The temp directory is world-readable, so there the sockets' own permissions
/// protect them.
fn tempdir() -> std::io::Result<std::path::PathBuf> {
    let base = std::env::var("XDG_RUNTIME_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    let mine = base.join(format!("domicile-{}", std::process::id()));
    std::fs::create_dir_all(&mine)?;
    Ok(mine)
}
