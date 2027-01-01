//! `domicile mcp`: a Model Context Protocol server over stdio, so an agent
//! such as Claude Code can drive the running desktop.
//!
//! Each tool runs one `domicile` verb and answers what it printed. Reading the
//! desktop goes through the CLI, so a tool and its verb cannot disagree. See
//! `docs/CLI.md#domicile-mcp`.
//!
//! The first tool call asks the user to let the agent in, through `domicile
//! agent`: the whole desk, or only some windows. Every call after is checked
//! against what they allowed, and listed in the shell as what the agent did.
//! See `docs/AGENTS.md`.

mod acme;
mod browser;
mod changes;
mod http;
mod http_server;
mod oauth;
mod said;
mod validity;
pub mod web;

use std::collections::HashMap;
use std::io::{self, BufRead, Write};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::OnceLock;
use std::thread;
use std::time::Duration;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use browser::Browser;
pub use http::{serve_http, Web, IDLE_MS};
pub use http_server::Limits;
pub use oauth::{sign_out, signed_in, Answer, Asks, Said, SignedIn, ASK_MS, SIGNED_IN_FILE};
pub use said::{say_through, Say};

use domicile_protocol::{named_window, AgentReach, DeskShot, WindowKind};
use oauth::{reorders, MOST_NAME_CHARS};
use serde_json::{json, Map, Value};

/// The protocol versions this server speaks, newest first.
const PROTOCOL_VERSIONS: [&str; 3] = ["2025-06-18", "2025-03-26", "2024-11-05"];

/// JSON-RPC error codes.
const PARSE_ERROR: i64 = -32700;
const METHOD_NOT_FOUND: i64 = -32601;
const INVALID_PARAMS: i64 = -32602;

/// The build `initialize` names, as [`versioned`] set it.
static VERSION: OnceLock<String> = OnceLock::new();

/// Names `version` as the server's from now on, rather than this crate's. The
/// first call wins; a binary calls it once, before serving.
pub fn versioned(version: String) {
    // A second call changes nothing: the binary named its build already.
    let _ = VERSION.set(version);
}

/// What a run of `domicile` printed, and whether it succeeded.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ran {
    pub success: bool,
    pub stdout: String,
    pub stderr: String,
}

/// What the user let an agent do, from `domicile agent`.
pub struct Grant {
    /// Its session, whose own seat its pointer and keys go to.
    pub session: u32,
    /// What the user lets it reach now; they may change it.
    pub reach: Box<dyn Fn() -> AgentReach>,
    /// Whether the user has stopped it since.
    pub stopped: Box<dyn Fn() -> bool>,
    /// Whether the desktop is locked, when no tool runs, or why that can't be
    /// told.
    pub locked: Box<dyn Fn() -> Result<bool, String>>,
    /// Whether it ended with no word from the user, as when the compositor
    /// restarts. The next call asks again.
    pub gone: Box<dyn Fn() -> bool>,
    /// Lists what it did, in the shell.
    pub did: Box<dyn FnMut(&str)>,
}

/// Why an agent asking to be let in has no [`Grant`].
pub enum NotLetIn {
    /// The user refused it, or left it unanswered. It asks again only when
    /// told to.
    Refused(String),
    /// The desktop could not put it to the user, as while its compositor
    /// restarts. The next call asks again.
    Unreachable(String),
}

/// What an agent calls itself when its client gives no name.
const UNNAMED: &str = "An agent";

/// How long a program shown to the user is given to show its window. A slower
/// one still opens beside the user's, unless the agent opens another first.
const SHOWS_WITHIN: Duration = Duration::from_secs(5);

/// The agent this server serves, and what the user let it do.
struct Session {
    /// As its client names itself in `initialize`.
    name: String,
    /// `None` until a tool call asks the user; then the grant, or how they
    /// refused it.
    grant: Option<Result<Grant, String>>,
    /// Each window's title, as last listed, to say where the agent acted.
    titles: HashMap<String, String>,
    /// The last screenshot, whose pixels the pointer tools take.
    view: Option<View>,
    /// Each window's outline, by id, as the agent last read it, to answer
    /// an act with what it changed.
    read: HashMap<String, String>,
    /// For a window-limited agent, the origin each shared browser window
    /// showed when the agent first reached it, read live from `list-windows`:
    /// `Some(origin)` pins the window to that site, `None` marks one that
    /// showed no `scheme://host` then (an unheld window). Captured once per
    /// window so the pin can't drift as the agent navigates.
    sites: HashMap<String, Option<String>>,
}

impl Session {
    /// The grant, while the agent is in.
    fn held(&self) -> Option<&Grant> {
        match &self.grant {
            Some(Ok(grant)) if !(grant.stopped)() && !(grant.gone)() => Some(grant),
            _ => None,
        }
    }
}

/// Runs the `domicile` binary with the arguments it is given.
type Runs<'a> = dyn FnMut(&[String]) -> io::Result<Ran> + 'a;

/// Asks the user to let the agent it names in.
type Admits<'a> = dyn FnMut(&str) -> Result<Grant, NotLetIn> + 'a;

/// Which desktop the tools drive, for a server that may outlive it: an agent's
/// app outlives a desktop restarted under it, and its server keeps the
/// socket the old one had.
///
/// Each answers `None` while the tools drive the same desktop, a sentence for
/// the agent once they drive another, or why they drive none.
pub trait Desktops {
    /// Asked before each tool call.
    fn check(&mut self) -> Result<Option<String>, String>;
    /// The agent named the desktop at `socket` in `ask_to_use_desktop`.
    fn choose(&mut self, socket: &str) -> Result<Option<String>, String>;
}

/// The desktop this server runs in, which it cannot leave: `domicile mcp
/// --http`, which the desktop serves.
pub struct ThisDesktop;

impl Desktops for ThisDesktop {
    fn check(&mut self) -> Result<Option<String>, String> {
        Ok(None)
    }

    fn choose(&mut self, _socket: &str) -> Result<Option<String>, String> {
        Err("This server runs in the desktop it drives, so it drives no other.".to_string())
    }
}

/// One agent's conversation with this server: what it is called, what the
/// user let it do, and the `domicile` it drives. Each transport keeps one per
/// session.
pub struct Agent<'a> {
    session: Session,
    domicile: Box<Runs<'a>>,
    admit: Box<Admits<'a>>,
    desktops: Box<dyn Desktops + 'a>,
}

impl<'a> Agent<'a> {
    /// `domicile` runs the `domicile` binary with the arguments it is given.
    /// `admit` asks the user to let the agent it names in, and holds it in
    /// until this is dropped.
    pub fn new(
        domicile: impl FnMut(&[String]) -> io::Result<Ran> + 'a,
        admit: impl FnMut(&str) -> Result<Grant, NotLetIn> + 'a,
    ) -> Agent<'a> {
        Agent {
            session: Session {
                name: UNNAMED.to_string(),
                grant: None,
                titles: HashMap::new(),
                view: None,
                read: HashMap::new(),
                sites: HashMap::new(),
            },
            domicile: Box::new(domicile),
            admit: Box::new(admit),
            desktops: Box::new(ThisDesktop),
        }
    }

    /// This agent with its tools driving the desktop `desktops` picks, rather
    /// than always the one `domicile` reaches.
    pub fn following(mut self, desktops: impl Desktops + 'a) -> Agent<'a> {
        self.desktops = Box::new(desktops);
        self
    }

    /// The reply to one JSON-RPC message, or `None` for a notification.
    pub fn answer(&mut self, message: &Value) -> Option<Value> {
        answer(
            message,
            &mut self.domicile,
            &mut self.admit,
            self.desktops.as_mut(),
            &mut self.session,
        )
    }

    /// Lets go of the desk after the agent called nothing for a while, ending
    /// its `domicile agent` and its place in the bar. It keeps what it read
    /// and its last screenshot, since its next call may still use them. A
    /// grant the user stopped stays, so the next call says so rather than
    /// asking again.
    fn let_go_idle(&mut self) {
        if let Some(Ok(grant)) = &self.session.grant {
            if !(grant.stopped)() {
                self.session.grant = None;
            }
        }
    }

    /// The reply to one line of JSON-RPC, which may not parse. Its client names
    /// itself, where a web agent's name comes from its sign-in.
    pub fn answer_line(&mut self, line: &str) -> Option<Value> {
        match serde_json::from_str::<Value>(line) {
            Ok(mut message) => {
                if message["method"] == "initialize" && message["params"].is_object() {
                    let name = presentable(&named(&message["params"]));
                    message["params"]["clientInfo"] = json!({"name": name});
                }
                self.answer(&message)
            }
            Err(why) => Some(error(&Value::Null, PARSE_ERROR, &why.to_string())),
        }
    }
}

/// How long an agent may go without a message before it lets go of the desk,
/// as `stop_using_desktop` does. Its next tool call asks again.
pub const LET_GO_AFTER: Duration = Duration::from_secs(2 * 60);

/// Answers each JSON-RPC message on `input`, one per line, on `output`, until
/// `input` ends, as one [`Agent`], which lets go of the desk whenever no
/// message comes for `let_go_after`.
pub fn serve(
    input: impl BufRead + Send + 'static,
    output: impl Write,
    domicile: impl FnMut(&[String]) -> io::Result<Ran>,
    admit: impl FnMut(&str) -> Result<Grant, NotLetIn>,
    let_go_after: Duration,
) -> io::Result<()> {
    serve_following(input, output, domicile, admit, ThisDesktop, let_go_after)
}

/// [`serve`], its tools driving the desktop `desktops` picks.
pub fn serve_following(
    input: impl BufRead + Send + 'static,
    mut output: impl Write,
    domicile: impl FnMut(&[String]) -> io::Result<Ran>,
    admit: impl FnMut(&str) -> Result<Grant, NotLetIn>,
    desktops: impl Desktops,
    let_go_after: Duration,
) -> io::Result<()> {
    let (lines, read) = mpsc::channel();
    // Read on a thread of its own, so the agent can let go while it waits.
    thread::spawn(move || {
        for line in input.split(b'\n') {
            // A line that is not text is answered as one that is not JSON.
            let line = line.map(|line| String::from_utf8_lossy(&line).into_owned());
            if lines.send(line).is_err() {
                return;
            }
        }
    });
    let mut agent = Agent::new(domicile, admit).following(desktops);
    answered_until_idle(&read, let_go_after, &mut agent, |agent, line| {
        let line = line?;
        if line.trim().is_empty() {
            return Ok(());
        }
        if let Some(reply) = agent.answer_line(&line) {
            writeln!(output, "{reply}")?;
            output.flush()?;
        }
        Ok(())
    })
}

/// Hands `agent` each of `asked` to `answer`, until `asked` ends, letting go
/// of the desk whenever none comes for `let_go_after`.
fn answered_until_idle<T>(
    asked: &Receiver<T>,
    let_go_after: Duration,
    agent: &mut Agent<'_>,
    mut answer: impl FnMut(&mut Agent<'_>, T) -> io::Result<()>,
) -> io::Result<()> {
    loop {
        match asked.recv_timeout(let_go_after) {
            Ok(message) => answer(agent, message)?,
            Err(RecvTimeoutError::Timeout) => agent.let_go_idle(),
            Err(RecvTimeoutError::Disconnected) => return Ok(()),
        }
    }
}

/// The reply to `message`, or `None` for a notification.
fn answer(
    message: &Value,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
    admit: &mut impl FnMut(&str) -> Result<Grant, NotLetIn>,
    desktops: &mut dyn Desktops,
    session: &mut Session,
) -> Option<Value> {
    let id = message.get("id")?;
    let params = &message["params"];
    let reply = match message["method"].as_str() {
        Some("initialize") => {
            session.name = named(params);
            result(id, initialized(params))
        }
        Some("ping") => result(id, json!({})),
        Some("tools/list") => result(id, json!({"tools": listed_tools()})),
        Some("tools/call") => match params["name"].as_str().and_then(tool) {
            Some(tool) => match moved(tool, &params["arguments"], desktops) {
                Err(why) => result(id, said(false, why)),
                Ok(moved) => {
                    if moved.is_some() {
                        forget(session);
                    }
                    let (mut answered, _) =
                        tried(tool, &params["arguments"], domicile, admit, session, false);
                    if let (Some(moved), Some(content)) =
                        (moved, answered["content"].as_array_mut())
                    {
                        content.insert(0, json!({"type": "text", "text": moved}));
                    }
                    result(id, answered)
                }
            },
            None => error(id, INVALID_PARAMS, &format!("no tool {}", params["name"])),
        },
        _ => error(
            id,
            METHOD_NOT_FOUND,
            &format!("no method {}", message["method"]),
        ),
    };
    Some(reply)
}

/// Whether the tools drive another desktop from this call on, and why, or why
/// they drive none. `ask_to_use_desktop` may name one; letting go needs none.
fn moved(
    tool: Tool,
    arguments: &Value,
    desktops: &mut dyn Desktops,
) -> Result<Option<String>, String> {
    match (tool, &arguments["desktop"]) {
        (Tool::StopUsing, _) => Ok(None),
        (Tool::AskToUse, Value::String(socket)) => desktops.choose(socket),
        (Tool::AskToUse, Value::Null) => desktops.check(),
        (Tool::AskToUse, other) => Err(format!("desktop is a socket's path, not {other}")),
        _ => desktops.check(),
    }
}

/// Drops what the agent had of a desktop it no longer drives, or one that
/// restarted: the grant, which ends its `domicile agent` there, and what it
/// saw and read.
fn forget(session: &mut Session) {
    session.grant = None;
    session.view = None;
    session.read.clear();
    session.titles.clear();
    session.sites.clear();
}

/// `initialize`'s result: the client's protocol version when this server
/// speaks it, else the newest this server does.
fn initialized(params: &Value) -> Value {
    let asked = params["protocolVersion"].as_str();
    let version = PROTOCOL_VERSIONS
        .into_iter()
        .find(|version| Some(*version) == asked)
        .unwrap_or(PROTOCOL_VERSIONS[0]);
    json!({
        "protocolVersion": version,
        "capabilities": {"tools": {}},
        "serverInfo": {"name": "domicile", "version": VERSION.get().map_or(env!("CARGO_PKG_VERSION"), String::as_str)},
        "instructions": INSTRUCTIONS,
    })
}

/// Where an agent's windows open unless the user should see them, for the
/// instructions and each tool that opens or moves a window: clients that load
/// tools late may show a tool's description before the instructions, or
/// without them.
macro_rules! out_of_the_way {
    () => {
        "What you open opens on a workspace of your own, one the user isn't on, where it \
        keeps working unseen: the shell picks one, or send_shell [\"workspace\", \"<name>\"] \
        chooses it, <name> being one list_shell_commands takes, such as \"9\" in manganese. \
        Only when what the user asked clearly belongs in front of them, such as showing \
        them something, pass show_to_user to open or exec."
    };
}

/// The rule for when an agent is done, for the tools an agent starts and ends
/// its work with: clients that load tools late may never show the
/// instructions.
macro_rules! let_go_when_done {
    () => {
        "Call stop_using_desktop as soon as you are done with the desktop, and before you \
        wait on anything else, such as an approval or the user."
    };
}

/// How an agent should use the tools, sent in `initialize`. Reading a window
/// as text takes fewer steps and tokens than looking at the desk. Where its
/// windows open leads, for clients that cut or skim it.
const INSTRUCTIONS: &str = concat!(
    out_of_the_way!(),
    " Read and act on windows as text first: list_windows, then \
    browser_snapshot or app_snapshot, then the browser_ and app_ tools by ref. To read \
    a page's words, such as an article or results, take browser_text: a fraction of a \
    snapshot's size. To find one fact, link or field on a long page, take browser_find \
    with its words: a few lines, each with its ref. To search a site, load its search address with browser_navigate \
    when you know it, rather than typing into its search box. The \
    browser_ tools reach the shell's own bars, panels and dialogs as window \"shell\". \
    Each act answers what it changed in the window, so there is no need to look again. \
    Each call costs a round trip, so when you know several steps ahead, such as click a \
    field, type, then press Enter, run them in one batch. \
    Use screenshot only for what a tree can't show: images, layout, or an app that \
    doesn't support accessibility. Zoom into an area rather than taking the whole desk \
    again. The user may be using the desktop as you work. click, key, type_text and the \
    other pointer tools use your own pointer and keyboard, which never move theirs, in \
    native and browser windows alike, so they reach a canvas or anything else a tree \
    can't. The pointer tools reach only what is on screen: on a page that isn't, take \
    browser_screenshot, then the browser_ tools by point. They are refused in a window the user is in, and over the shell, which you \
    act on by ref. When a ref can't do it, ask_for_window asks the user for the \
    window. A tool that acts on a window acts on the one your own keyboard is in \
    when you name none, never the user's: send_shell too, to move a window of yours to \
    another workspace say. \
    Call stop_using_desktop as soon as you are done with \
    the desktop. Before you wait on anything else, such as an approval, a background \
    job or the user, call stop_using_desktop too: asking again later is quick, and a \
    remembered agent is not asked at all. An agent that calls nothing for two minutes \
    is let go."
);

/// What the client calls itself in `initialize`: its title, else its name.
fn named(params: &Value) -> String {
    let client = &params["clientInfo"];
    [&client["title"], &client["name"]]
        .into_iter()
        .filter_map(Value::as_str)
        .map(str::trim)
        .find(|name| !name.is_empty())
        .map_or_else(|| UNNAMED.to_string(), str::to_string)
}

/// `name`, which a client gives itself, as the desk's dialog can name it in
/// its title: with nothing that breaks, reorders or hides text, and no longer
/// than a name. [`UNNAMED`] when no letter or digit is left.
fn presentable(name: &str) -> String {
    let shown = name
        .chars()
        .filter(|at| !reorders(*at) && !is_invisible(*at))
        .collect::<String>();
    let cut = shown
        .trim()
        .chars()
        .take(MOST_NAME_CHARS)
        .collect::<String>();
    if cut.chars().any(char::is_alphanumeric) {
        cut
    } else {
        UNNAMED.to_string()
    }
}

/// Whether `character` draws nothing. Not the joiners, which some scripts and
/// emoji need.
fn is_invisible(character: char) -> bool {
    matches!(
        character,
        '\u{ad}'
            | '\u{115f}'
            | '\u{1160}'
            | '\u{200b}'
            | '\u{2060}'
            | '\u{2800}'
            | '\u{3164}'
            | '\u{feff}'
            | '\u{e0000}'..='\u{e007f}'
    )
}

fn result(id: &Value, result: Value) -> Value {
    json!({"jsonrpc": "2.0", "id": id, "result": result})
}

fn error(id: &Value, code: i64, message: &str) -> Value {
    json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}})
}

/// A tool: the `domicile` verb it runs.
#[derive(Debug, Clone, Copy)]
enum Tool {
    /// A verb whose `--json` listing is the answer.
    Listing(&'static str),
    SendShell,
    Exec,
    Open,
    /// A verb that takes a `list-windows` id.
    WindowAct(&'static str),
    Theme,
    Screenshot,
    Click,
    MovePointer,
    Drag,
    Scroll,
    Key,
    TypeText,
    /// A browser window driven through `domicile call-devtools`.
    Browser(Browser),
    /// `accessibility`: a native window's tree.
    AppSnapshot,
    /// `accessibility-act` with this act, which takes no text but `set-text`.
    AppAct(&'static str),
    /// `ask-for-window`: asks the user for a window they are using.
    AskForWindow,
    /// Asks the user again, after they stopped the agent or turned it away.
    AskToUse,
    /// Lets go of the desktop, ending the agent's grant.
    StopUsing,
    /// Runs other tools in order, reading the windows they act on once.
    Batch,
}

/// Where the last screenshot's top-left corner is on the desk, and how many
/// pixels of the desk each of its pixels is, across and down.
#[derive(Debug, Clone, Copy)]
struct View {
    left: f64,
    top: f64,
    across: f64,
    down: f64,
    /// Its size, in its own pixels.
    width: f64,
    height: f64,
}

/// The longest side of a screenshot, in pixels. Models see larger images
/// shrunk, which would move every point they read off one.
const FIT: u32 = 1280;

/// Each tool, by name, in the order `tools/list` gives them.
const TOOLS: [(&str, Tool); 40] = [
    ("list_windows", Tool::Listing("list-windows")),
    ("list_displays", Tool::Listing("list-displays")),
    ("list_inputs", Tool::Listing("list-inputs")),
    ("status", Tool::Listing("status")),
    ("list_shell_commands", Tool::Listing("list-shell-commands")),
    ("list_bindings", Tool::Listing("list-bindings")),
    ("send_shell", Tool::SendShell),
    ("exec", Tool::Exec),
    ("open", Tool::Open),
    ("focus_window", Tool::WindowAct("focus-window")),
    ("close_window", Tool::WindowAct("close-window")),
    ("ask_for_window", Tool::AskForWindow),
    ("theme", Tool::Theme),
    ("screenshot", Tool::Screenshot),
    ("click", Tool::Click),
    ("move_pointer", Tool::MovePointer),
    ("drag", Tool::Drag),
    ("scroll", Tool::Scroll),
    ("key", Tool::Key),
    ("type_text", Tool::TypeText),
    ("browser_snapshot", Tool::Browser(Browser::Snapshot)),
    ("browser_text", Tool::Browser(Browser::Text)),
    ("browser_find", Tool::Browser(Browser::Find)),
    ("browser_click", Tool::Browser(Browser::Click)),
    ("browser_hover", Tool::Browser(Browser::Hover)),
    ("browser_drag", Tool::Browser(Browser::Drag)),
    ("browser_scroll", Tool::Browser(Browser::Scroll)),
    ("browser_type", Tool::Browser(Browser::Type)),
    ("browser_key", Tool::Browser(Browser::Key)),
    ("browser_navigate", Tool::Browser(Browser::Navigate)),
    ("browser_screenshot", Tool::Browser(Browser::Screenshot)),
    ("browser_choose_files", Tool::Browser(Browser::ChooseFiles)),
    ("browser_eval", Tool::Browser(Browser::Evaluate)),
    ("app_snapshot", Tool::AppSnapshot),
    ("app_click", Tool::AppAct("click")),
    ("app_focus", Tool::AppAct("focus")),
    ("app_set_text", Tool::AppAct("set-text")),
    ("ask_to_use_desktop", Tool::AskToUse),
    ("stop_using_desktop", Tool::StopUsing),
    ("batch", Tool::Batch),
];

fn tool(name: &str) -> Option<Tool> {
    TOOLS
        .into_iter()
        .find(|(named, _)| *named == name)
        .map(|(_, tool)| tool)
}

fn listed_tools() -> Vec<Value> {
    TOOLS
        .into_iter()
        .map(|(name, tool)| {
            let (description, properties, required) = described(tool);
            json!({
                "name": name,
                "description": description,
                "inputSchema": {
                    "type": "object",
                    "properties": properties,
                    "required": required,
                },
            })
        })
        .collect()
}

/// A tool's description, its arguments' JSON schemas and which are required.
fn described(tool: Tool) -> (&'static str, Value, Vec<&'static str>) {
    let window_id =
        json!({"id": {"type": "string", "description": "The window's id, from list_windows."}});
    let yours = json!({"type": "string", "description": "A window's id, from list_windows. Left out, the window your keyboard is in."});
    let coordinate = json!({"type": "number", "description": "In the last screenshot's pixels."});
    let point = json!({"type": "array", "items": coordinate, "minItems": 2, "maxItems": 2});
    let native = json!({"type": "string", "description": "A native window's id, from list_windows. Left out, the window your keyboard is in."});
    let app_element =
        json!({"type": "string", "description": "An element's ref, from app_snapshot."});
    let show_to_user = json!({"type": "boolean", "description": "Open it beside the user's windows, on their workspace, rather than on your own. Only when what the user asked clearly belongs in front of them, such as showing them something."});
    match tool {
        Tool::Listing("list-windows") => (
            concat!(
                "List the windows, native and browser, as JSON: id, kind, title, app, pid, size, focused, url, private (with no title or url), held_by (the agent seat whose pointer or keyboard is in it, absent when it is the user's), and the views a browser window holds. Then read and act on them as text, with browser_text, browser_snapshot or app_snapshot and the browser_ and app_ tools by ref, rather than with screenshot. ",
                let_go_when_done!()
            ),
            json!({}),
            vec![],
        ),
        Tool::Listing("list-displays") => (
            "List the displays as JSON: name, mode, scale, position, and whether each is on.",
            json!({}),
            vec![],
        ),
        Tool::Listing("list-inputs") => (
            "List the keyboards, pointers and touch devices as JSON.",
            json!({}),
            vec![],
        ),
        Tool::Listing("status") => (
            "The desktop's state as JSON: shell, theme, keymap, lock, screens, and what keeps them on or captures the desktop.",
            json!({}),
            vec![],
        ),
        Tool::Listing("list-shell-commands") => (
            "List the commands send_shell takes, as the shell describes them, as JSON.",
            json!({}),
            vec![],
        ),
        Tool::Listing(_) => (
            "List the shell's keys and gestures in each binding mode and what they run, as JSON.",
            json!({}),
            vec![],
        ),
        Tool::SendShell => (
            concat!(
                "Run a shell command, as a keybinding does, on a window of yours, and answer what it printed. list_shell_commands lists them; those that act on a window take --window <id> after their first word. It acts on the window your keyboard is in, or on the one --window names, which it takes with your keyboard first, as focus_window does. Never on the user's focus: refused in a window the user is in. A command that acts on no window acts on your own desk where the shell allows it, such as workspace <name>, which opens your windows there; others are refused. ",
                out_of_the_way!()
            ),
            json!({
                "words": {"type": "array", "items": {"type": "string"}, "description": "The command and its arguments, such as [\"floating\", \"toggle\"] or [\"move\", \"--window\", \"n1\", \"container\", \"to\", \"workspace\", \"3\"]."}
            }),
            vec!["words"],
        ),
        Tool::Exec => (
            concat!(
                "Start a program as the desktop starts apps, without a shell, its name found on the desktop's PATH. Its windows open held by your own pointer and keyboard, with your keyboard in them, and never take the user's. Fails saying why when it does not start. ",
                out_of_the_way!()
            ),
            json!({
                "argv": {"type": "array", "items": {"type": "string"}, "minItems": 1, "description": "The program and its arguments, such as [\"kitty\", \"--hold\", \"btop\"]."},
                "show_to_user": show_to_user,
            }),
            vec!["argv"],
        ),
        Tool::Open => (
            concat!(
                "Open a file, folder or URL with its default app. What it opens, a file's app or a URL's new browser window, is held by your own pointer and keyboard from the start, and never takes the user's. Answers with its window's id and title, a page's once it loads, or that no window of yours showed it. To read a text file, read it yourself: an app that is already running may show it in a window of the user's. A site opened as an app is the user's, since it may be their open one. ",
                out_of_the_way!()
            ),
            json!({
                "target": {"type": "string", "description": "An absolute path or a URL."},
                "app": {"type": "boolean", "description": "Open a site as an app, with no address bar."},
                "profile": {"type": "string", "description": "The browser profile a URL opens in."},
                "show_to_user": show_to_user,
            }),
            vec!["target"],
        ),
        Tool::WindowAct("focus-window") => (
            "Give a window, native or browser, your own keyboard, for key and type_text. The user's focus stays where it is, and the window is not raised.",
            window_id,
            vec!["id"],
        ),
        Tool::WindowAct(_) => (
            "Ask a window of yours to close: the one your keyboard is in, or the one you name, which it takes with your keyboard first, as focus_window does. Refused in a window the user is in.",
            json!({"window": yours.clone()}),
            vec![],
        ),
        Tool::AskForWindow => (
            "Ask the user to hand you a window they are using, or took from you, after your pointer or keys were refused there. The user sees why on the window, and this waits for their answer, up to two minutes. Only when acting by ref (browser_ and app_ tools) can't do it. Handed over, your pointer and keyboard can use it until the user clicks or types in it again. Not now, or no answer, is an error: carry on by ref or without it, and don't ask for that window again soon.",
            json!({
                "window": {"type": "string", "description": "The window's id, from list_windows."},
                "why": {"type": "string", "description": "What you need it for, in a short sentence the user reads, such as \"To drag the photo into your notes.\""},
            }),
            vec!["window", "why"],
        ),
        Tool::Theme => (
            "Set the theme to light or dark, or toggle it. With no change, answer the current theme.",
            json!({"change": {"type": "string", "enum": ["light", "dark", "toggle"]}}),
            vec![],
        ),
        Tool::Screenshot => (
            "Take a PNG of every monitor, or of an area of the last screenshot, at most 1280 pixels across, with private windows blacked out. The pointer tools take points in its pixels. Slower and larger than browser_snapshot and app_snapshot: use it only for what they can't show. To read small text, take an area rather than changing windows or the layout.",
            json!({"area": {"type": "array", "items": coordinate, "minItems": 4, "maxItems": 4, "description": "[x, y, width, height] of the last screenshot, to zoom into."}}),
            vec![],
        ),
        Tool::Click => (
            "Click at a point of the last screenshot with your own pointer, which never moves the user's, giving that window your keyboard. Works in native and browser windows on screen that the user isn't in, but not on the shell. In a browser window on another workspace, take browser_click with `at`. Where a tree has what you want, browser_click or app_click by ref is surer.",
            json!({
                "x": coordinate,
                "y": coordinate,
                "button": {"type": "string", "enum": ["left", "right", "middle"]},
                "count": {"type": "integer", "enum": [1, 2], "description": "2 double-clicks the left button."},
            }),
            vec!["x", "y"],
        ),
        Tool::MovePointer => (
            "Move your own pointer to a point of the last screenshot, over a native or browser window on screen. In a browser window on another workspace, take browser_hover with `at`.",
            json!({"x": coordinate, "y": coordinate}),
            vec!["x", "y"],
        ),
        Tool::Drag => (
            "Press the left button at one point of the last screenshot and release it at another, in or across native and browser windows on screen. In a browser window on another workspace, take browser_drag.",
            json!({"from": point, "to": point}),
            vec!["from", "to"],
        ),
        Tool::Scroll => (
            "Scroll at a point of the last screenshot, by dx and dy of its pixels; positive is right and down. In a browser window on another workspace, take browser_scroll.",
            json!({"x": coordinate, "y": coordinate, "dx": coordinate, "dy": coordinate}),
            vec!["x", "y", "dx", "dy"],
        ),
        Tool::Key => (
            "Press a chord of XKB keysym names, such as ctrl+l or Return, with your own keyboard, in the window you name, which it takes with your keyboard first, or the one you last clicked or focused. The shell's own bindings are the user's: use send_shell.",
            json!({"chord": {"type": "string"}, "window": yours.clone()}),
            vec!["chord"],
        ),
        Tool::TypeText => (
            "Type text with your own keyboard, into the window you name, which it takes with your keyboard first, or the one you last clicked or focused. In a window with a tree, browser_type or app_set_text instead.",
            json!({"text": {"type": "string"}, "window": yours}),
            vec!["text"],
        ),
        Tool::Browser(browser) => browser::described(browser),
        Tool::AppSnapshot => (
            "Read a native window's accessibility tree: one element a line, with the ref the other app tools take. Needs an app that supports accessibility; works on hidden windows.",
            json!({"window": native}),
            vec![],
        ),
        Tool::AppAct("click") => (
            "Click an element of a native window by its ref, running its own click or press action. Answers what it changed in the window.",
            json!({"window": native, "ref": app_element}),
            vec!["ref"],
        ),
        Tool::AppAct("focus") => (
            "Give an element of a native window the keyboard focus, by its ref. Answers what it changed in the window.",
            json!({"window": native, "ref": app_element}),
            vec!["ref"],
        ),
        Tool::AppAct(_) => (
            "Replace the text of an editable element of a native window, by its ref. Answers what it changed in the window.",
            json!({"window": native, "ref": app_element, "text": {"type": "string"}}),
            vec!["ref", "text"],
        ),
        Tool::AskToUse => (
            "Ask the user again to let you use the desktop, after they stopped you or turned you away. Only when the user asks you to: it shows them a dialog. When several desktops are running, a tool's error lists their sockets: name the one the user means as desktop.",
            json!({"desktop": {"type": "string", "description": "A desktop's control socket, as an error listed it."}}),
            vec![],
        ),
        Tool::StopUsing => (
            "Let go of the desktop once you are done with it, or before you wait on anything else, so the user sees you are gone. Your next tool call asks the user again.",
            json!({}),
            vec![],
        ),
        Tool::Batch => (
            concat!(
                "Run several tools in one call, in order, such as clicking a field, typing into it and pressing Enter. Stops at the first step that fails. Answers each step's result, numbered, then what changed in each window the steps acted on, read once at the end. Use it whenever you know the next steps without seeing what the first ones did. ",
                out_of_the_way!()
            ),
            json!({"steps": {
                "type": "array",
                "minItems": 1,
                "maxItems": MOST_STEPS,
                "items": {
                    "type": "object",
                    "properties": {
                        "tool": {"type": "string", "description": "Any tool but batch, ask_to_use_desktop and stop_using_desktop."},
                        "arguments": {"type": "object"},
                    },
                    "required": ["tool"],
                },
            }}),
            vec!["steps"],
        ),
    }
}

/// [`guarded`], answering why a tool could not run, such as with more text
/// than an argument holds, so the server goes on and a batch says which step it was.
fn tried(
    tool: Tool,
    arguments: &Value,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
    admit: &mut impl FnMut(&str) -> Result<Grant, NotLetIn>,
    session: &mut Session,
    quiet: bool,
) -> (Value, Option<String>) {
    guarded(tool, arguments, domicile, admit, session, quiet)
        .unwrap_or_else(|why| (said(false, why.to_string()), None))
}

/// `tools/call`'s result for `tool` with `arguments`, once the user lets the
/// agent in and only within what they allowed. An act on a window answers
/// what it changed, unless `quiet`. With it, the window the tool named or
/// was given, once it ran.
fn guarded(
    tool: Tool,
    arguments: &Value,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
    admit: &mut impl FnMut(&str) -> Result<Grant, NotLetIn>,
    session: &mut Session,
    quiet: bool,
) -> io::Result<(Value, Option<String>)> {
    let alone = |answer| Ok((answer, None));
    // A call with no arguments may leave them out.
    let none = Map::new();
    let arguments = match arguments {
        Value::Null => &none,
        Value::Object(arguments) => arguments,
        other => return alone(said(false, format!("arguments are an object, not {other}"))),
    };
    if let Some(Ok(grant)) = &session.grant {
        if (grant.gone)() {
            forget(session);
        }
    }
    let name = session.name.clone();
    match tool {
        Tool::AskToUse => return alone(asked_again(admit, session)),
        Tool::StopUsing => return alone(let_go(session)),
        Tool::Batch => return alone(batched(arguments, domicile, admit, session)?),
        _ => {}
    }
    let grant = match admitted(admit, &name, &mut session.grant) {
        Ok(grant) => grant,
        Err(why) => return alone(said(false, why)),
    };
    if (grant.stopped)() {
        return alone(said(false, stopped(&name)));
    }
    match (grant.locked)() {
        Ok(false) => {}
        Ok(true) => return alone(said(false, "the desktop is locked".to_string())),
        Err(why) => return alone(said(false, why)),
    }
    // Read once per call: a change the user makes applies from the next.
    let reach = (grant.reach)();
    let focused;
    let arguments = match your_focus(tool, arguments, grant.session, &reach, domicile)? {
        Ok(None) => arguments,
        Ok(Some(filled)) => {
            focused = filled;
            &focused
        }
        Err(why) => return alone(said(false, why)),
    };
    if let AgentReach::Windows { windows } = &reach {
        if let Err(why) = within(tool, arguments, windows, &name) {
            return alone(said(false, why));
        }
        if let Err(why) =
            on_the_shared_site(tool, arguments, windows, &mut session.sites, domicile)?
        {
            return alone(said(false, why));
        }
        for window in windows {
            session
                .titles
                .entry(window.id.clone())
                .or_insert_with(|| window.title.clone());
        }
    }
    let mut answered = called(
        tool,
        arguments,
        grant.session,
        reach == AgentReach::Desk,
        domicile,
        &mut session.view,
        &mut session.read,
        &mut session.titles,
        quiet,
    )?;
    if answered["isError"] == json!(false) {
        if let AgentReach::Windows { .. } = &reach {
            if let Err(why) = still_on_the_shared_site(tool, arguments, &session.sites, domicile)? {
                answered = said(false, why);
            }
        }
    }
    if answered["isError"] == json!(false) {
        if tool_is_listing_windows(tool) {
            answered = listed_windows(answered, &reach, &mut session.titles);
        }
        (grant.did)(&what_it_did(tool, arguments, &session.titles));
    }
    let window = arguments.get("window").and_then(Value::as_str);
    Ok((answered, window.map(str::to_string)))
}

/// Why a call by an agent the user shared only some windows with is refused
/// when it names no window.
const NAME_THE_WINDOW: &str =
    "Name the window: the user shared only some windows with you, and list_windows lists them.";

/// `arguments` with the window seat `seat`'s keyboard is in, for a tool that
/// reads or drives a window by ref and names none, or `None` when they need
/// no window, or why there is none. An agent the user shared only some
/// windows with has no keyboard, so it names one.
fn your_focus(
    tool: Tool,
    arguments: &Map<String, Value>,
    seat: u32,
    reach: &AgentReach,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
) -> io::Result<Result<Option<Map<String, Value>>, String>> {
    if !matches!(tool, Tool::Browser(_) | Tool::AppSnapshot | Tool::AppAct(_))
        || arguments.contains_key("window")
    {
        return Ok(Ok(None));
    }
    if let AgentReach::Windows { .. } = reach {
        return Ok(Err(NAME_THE_WINDOW.to_string()));
    }
    let ran = domicile(&["list-windows".to_string(), "--json".to_string()])?;
    if !ran.success {
        return Ok(Err(ran.stderr));
    }
    let windows: Vec<domicile_protocol::ListedWindow> = serde_json::from_str(&ran.stdout)?;
    Ok(
        domicile_protocol::focused_window(&windows, Some(seat)).map(|window| {
            let mut filled = arguments.clone();
            filled.insert("window".to_string(), Value::String(window.id.clone()));
            Some(filled)
        }),
    )
}

/// The most steps a batch takes.
const MOST_STEPS: usize = 20;

/// `batch`'s result: each step's answer, numbered, up to the first that
/// fails, then what changed in each window its steps acted on, read once
/// after one wait for the windows to settle.
fn batched(
    arguments: &Map<String, Value>,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
    admit: &mut impl FnMut(&str) -> Result<Grant, NotLetIn>,
    session: &mut Session,
) -> io::Result<Value> {
    let steps = match stepped(arguments) {
        Ok(steps) => steps,
        Err(why) => return Ok(said(false, why)),
    };
    let mut content = Vec::new();
    let mut failed = false;
    // Each window a step acted on, in order, whether it is a browser's, and
    // where in it steps pressed or keyed: its page, or a view.
    let mut acted: Vec<(String, bool, Vec<Option<String>>)> = Vec::new();
    // Whether a step acted since the windows last settled.
    let mut unsettled = false;
    for (number, (tool, arguments)) in steps.iter().enumerate() {
        // A read after an act waits as an act's own answer does, so what the
        // act set off, such as a navigation, has started.
        if unsettled && reads_a_window(*tool) {
            std::thread::sleep(changes::SETTLE);
            unsettled = false;
        }
        let (answer, window) = tried(*tool, arguments, domicile, admit, session, true);
        // Each step's text numbered, with its images after it.
        for part in answer["content"].as_array().into_iter().flatten() {
            match part["text"].as_str() {
                Some(said) => content.push(
                    json!({"type": "text", "text": format!("{}. {}", number + 1, said.trim_end())}),
                ),
                None => content.push(part.clone()),
            }
        }
        if answer["isError"] != json!(false) {
            failed = true;
            let (next, last) = (number + 2, steps.len());
            match next.cmp(&last) {
                std::cmp::Ordering::Less => content.push(
                    json!({"type": "text", "text": format!("Steps {next} to {last} did not run.")}),
                ),
                std::cmp::Ordering::Equal => content
                    .push(json!({"type": "text", "text": format!("Step {next} did not run.")})),
                std::cmp::Ordering::Greater => {}
            }
            break;
        }
        let (browser, pressed) = match tool {
            Tool::Browser(browser) if browser::acts(*browser) => {
                let pressed = match browser::presses(*browser) {
                    true => Some(view_acted_in(arguments)),
                    false => None,
                };
                (true, pressed)
            }
            Tool::AppAct(_) => (false, None),
            _ => continue,
        };
        unsettled = true;
        if let Some(window) = window {
            match acted.iter_mut().find(|(seen, _, _)| *seen == window) {
                Some((_, _, already)) => {
                    already.extend(pressed.filter(|view| !already.contains(view)))
                }
                None => acted.push((window, browser, pressed.into_iter().collect())),
            }
        }
    }
    // Read again only what the user still lets the agent reach.
    let reach = session.held().map(|grant| (grant.reach)());
    acted.retain(|(window, _, _)| match &reach {
        Some(AgentReach::Desk) => true,
        Some(AgentReach::Windows { windows }) => windows.iter().any(|shared| shared.id == *window),
        None => false,
    });
    if !acted.is_empty() {
        std::thread::sleep(changes::SETTLE);
    }
    for (window, browser, pressed) in acted {
        // A browser window a window-limited agent pinned may have left its
        // site since the step's own check — the act set off a navigation that
        // the settle above let finish. Withhold the whole consolidated read,
        // so off-site content can't come back through the batch.
        if browser {
            if let Some(pinned) = session.sites.get(&window).cloned().flatten() {
                if let Err(note) = off_the_shared_site(&window, &pinned, domicile)? {
                    content.push(json!({"type": "text", "text": format!("In {window}: {note}")}));
                    continue;
                }
            }
        }
        let mut notes = String::new();
        for view in pressed {
            let place = view.as_ref().map(|view| format!("In view {view}: "));
            if let Some(note) = browser::chooser_note(&window, view, domicile)? {
                notes.push_str(&format!("{}{note}\n", place.unwrap_or_default()));
            }
        }
        let changes = match browser {
            true => browser::read_again(&window, domicile, &mut session.read, &mut session.titles)?,
            false => app_read_again(&window, domicile, &mut session.read)?,
        };
        content.push(
            json!({"type": "text", "text": format!("In {window}: {notes}{}", changes.trim_end())}),
        );
    }
    Ok(json!({"content": one_text_a_line(content), "isError": failed}))
}

/// The view a browser act that ran with `arguments` acted in, or none for its
/// window's page.
fn view_acted_in(arguments: &Value) -> Option<String> {
    let arguments = arguments
        .as_object()
        .expect("an act that ran had arguments");
    let (view, _) = browser::aimed(arguments).expect("an act that ran was aimed");
    view
}

/// Whether `tool` reads a window, rather than acting on it.
fn reads_a_window(tool: Tool) -> bool {
    match tool {
        Tool::Browser(browser) => !browser::acts(browser),
        Tool::AppSnapshot | Tool::Screenshot => true,
        _ => false,
    }
}

/// `content` with each run of texts made one text, a line each: a client
/// runs a result's texts together, so "clicked element 12" then "2. typed"
/// would read "clicked element 122. typed". Images stay between them.
fn one_text_a_line(content: Vec<Value>) -> Vec<Value> {
    let mut parts: Vec<Value> = Vec::new();
    for part in content {
        let was = parts.last().and_then(|last| last["text"].as_str());
        match (was, part["text"].as_str()) {
            (Some(was), Some(text)) => {
                let text = format!("{was}\n{text}");
                *parts.last_mut().expect("a text was last") = json!({"type": "text", "text": text});
            }
            _ => parts.push(part),
        }
    }
    parts
}

/// A batch's steps, each a tool and its arguments, or why `arguments` hold
/// none it runs.
fn stepped(arguments: &Map<String, Value>) -> Result<Vec<(Tool, Value)>, String> {
    let steps = arguments
        .get("steps")
        .and_then(Value::as_array)
        .ok_or("batch takes steps, an array of {tool, arguments}")?;
    if steps.is_empty() || steps.len() > MOST_STEPS {
        return Err(format!("batch takes 1 to {MOST_STEPS} steps"));
    }
    steps
        .iter()
        .enumerate()
        .map(|(number, step)| {
            let name = step["tool"].as_str().unwrap_or_default();
            match tool(name) {
                Some(Tool::Batch | Tool::AskToUse | Tool::StopUsing) => Err(format!(
                    "step {}: a batch holds no {name}; call it on its own",
                    number + 1
                )),
                Some(tool) => Ok((tool, step["arguments"].clone())),
                None => Err(format!("step {}: no tool {}", number + 1, step["tool"])),
            }
        })
        .collect()
}

/// Agent `name`'s grant, asking the user for it when `grant` is `None`, or
/// why there is none.
fn admitted<'g>(
    admit: &mut impl FnMut(&str) -> Result<Grant, NotLetIn>,
    name: &str,
    grant: &'g mut Option<Result<Grant, String>>,
) -> Result<&'g mut Grant, String> {
    if grant.is_none() {
        *grant = Some(match admit(name) {
            Ok(granted) => Ok(granted),
            Err(NotLetIn::Refused(why)) => Err(format!(
                "The user did not let {name} use this desktop ({}). If they ask you to try \
                 again, call ask_to_use_desktop.",
                why.trim()
            )),
            Err(NotLetIn::Unreachable(why)) => {
                return Err(format!(
                    "{name} is not in yet: the desktop could not ask the user ({}). Try again \
                     in a moment.",
                    why.trim()
                ))
            }
        });
    }
    let asked = grant.as_mut().expect("it was asked for above");
    asked.as_mut().map_err(|why| why.clone())
}

fn stopped(name: &str) -> String {
    format!(
        "The user stopped {name} from the desktop. If they ask you to use it again, call \
         ask_to_use_desktop."
    )
}

/// `ask_to_use_desktop`'s result: asks the user again unless the agent has the
/// whole desktop now, dropping a grant that ended first. One with some windows
/// keeps them unless the user lets it in again.
fn asked_again(
    admit: &mut impl FnMut(&str) -> Result<Grant, NotLetIn>,
    session: &mut Session,
) -> Value {
    let name = session.name.clone();
    let limited = match session.held().map(|grant| (grant.reach)()) {
        Some(AgentReach::Desk) => {
            return said(
                true,
                format!("The user already lets {name} use this desktop."),
            )
        }
        Some(AgentReach::Windows { .. }) => session.grant.take(),
        None => None,
    };
    if limited.is_some() {
        let mut fresh = None;
        return match admitted(admit, &name, &mut fresh) {
            Ok(_) => {
                forget(session);
                session.grant = fresh;
                said(
                    true,
                    format!("The user let {name} use what they picked just now."),
                )
            }
            Err(why) => {
                session.grant = limited;
                said(
                    false,
                    format!("{why} {name} still has the windows they shared before."),
                )
            }
        };
    }
    session.grant = None;
    match admitted(admit, &name, &mut session.grant) {
        Ok(_) => said(true, format!("The user let {name} use this desktop.")),
        Err(why) => said(false, why),
    }
}

/// `stop_using_desktop`'s result: drops the grant, which ends the agent's
/// `domicile agent` and its place in the bar, and what it read through it. One
/// the user stopped or refused is kept, so it is still refused until it is
/// told to ask again.
fn let_go(session: &mut Session) -> Value {
    let name = &session.name;
    session.view = None;
    session.read.clear();
    let said = if session.held().is_some() {
        said(true, format!("{name} no longer uses this desktop."))
    } else {
        said(true, format!("{name} was not using this desktop."))
    };
    let refused = match &session.grant {
        Some(Ok(grant)) => (grant.stopped)(),
        Some(Err(_)) => true,
        None => false,
    };
    if !refused {
        session.grant = None;
    }
    said
}

fn tool_is_listing_windows(tool: Tool) -> bool {
    matches!(tool, Tool::Listing("list-windows"))
}

/// Whether `tool` with `arguments` acts only on `windows`, the ones the user
/// shared with agent `name`, or why not.
fn within(
    tool: Tool,
    arguments: &Map<String, Value>,
    windows: &[domicile_protocol::AgentWindow],
    name: &str,
) -> Result<(), String> {
    let window = match tool {
        Tool::Listing("list-windows") => return Ok(()),
        Tool::WindowAct("close-window") => arguments.get("window"),
        // A file is the user's, not a window's.
        Tool::Browser(Browser::ChooseFiles) if arguments.contains_key("paths") => {
            return Err(format!(
                "The user shared only some windows with {name}, and choosing files takes the \
                 whole desktop. Cancel the chooser, or ask the user to choose."
            ))
        }
        Tool::Browser(_) | Tool::AppSnapshot | Tool::AppAct(_) => arguments.get("window"),
        _ => {
            return Err(format!(
                "The user shared only some windows with {name}, and this tool reaches the \
                 whole desktop. Use list_windows, then the browser_ and app_ tools on the \
                 windows it lists."
            ))
        }
    };
    match window.and_then(Value::as_str) {
        Some(id) if windows.iter().any(|shared| shared.id == id) => Ok(()),
        Some(id) => Err(format!(
            "The user did not share window {id} with {name}. list_windows lists the ones they did."
        )),
        // Not the one its keyboard is in: that may be one from before the user
        // narrowed what it reaches.
        None => Err(NAME_THE_WINDOW.to_string()),
    }
}

/// The origin browser window `id` shows now, read afresh through
/// `list-windows`, or `None` when it is gone, shows no `scheme://host`, or the
/// desk's window list can't be read. A window whose origin can't be read is
/// left unpinned, like a native one — `list-windows` is the desk's own
/// trusted output, never the agent's, so this can't be used to slip a pin.
fn window_origin(
    id: &str,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
) -> io::Result<Option<String>> {
    let ran = domicile(&["list-windows".to_string(), "--json".to_string()])?;
    if !ran.success {
        return Ok(None);
    }
    let Ok(windows) = serde_json::from_str::<Vec<domicile_protocol::ListedWindow>>(&ran.stdout)
    else {
        return Ok(None);
    };
    Ok(windows
        .into_iter()
        .find(|window| window.id == id)
        .and_then(|window| window.url)
        .and_then(|url| domicile_protocol::pinned_origin(&url)))
}

/// Why a browser tool a window-limited agent names can't run, or `Ok` when
/// it stays on the site the window was shared on. `browser_eval` is a
/// full-control power: a script could start a cross-site request or
/// navigation, so it is refused on a shared window. Every other browser tool
/// pins the window, the first time the agent reaches it, to the origin it
/// shows then (read live, and remembered in `sites` so it can't drift): the
/// window may be navigated only within that origin, and read or acted on only
/// while it is still there — read afresh so a navigation that finished since
/// is seen. A window that showed no `scheme://host` when first reached (a
/// native one, or a browser one on `about:blank`) is left unheld.
fn on_the_shared_site(
    tool: Tool,
    arguments: &Map<String, Value>,
    windows: &[domicile_protocol::AgentWindow],
    sites: &mut HashMap<String, Option<String>>,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
) -> io::Result<Result<(), String>> {
    let Tool::Browser(browser) = tool else {
        return Ok(Ok(()));
    };
    if browser == Browser::Evaluate {
        return Ok(Err(
            "browser_eval needs full control, so it can't run on a window you were shared. \
             Read the window with browser_text, browser_snapshot or browser_find; to run \
             scripts, ask the user for full control with ask_to_use_desktop."
                .to_string(),
        ));
    }
    let Some(id) = arguments.get("window").and_then(Value::as_str) else {
        return Ok(Ok(()));
    };
    if !windows.iter().any(|shared| shared.id == id) {
        return Ok(Ok(()));
    }
    if !sites.contains_key(id) {
        let origin = window_origin(id, domicile)?;
        sites.insert(id.to_string(), origin);
    }
    let Some(pinned) = sites[id].clone() else {
        return Ok(Ok(()));
    };
    if browser == Browser::Navigate {
        let target = arguments
            .get("url")
            .and_then(Value::as_str)
            .and_then(domicile_protocol::pinned_origin);
        return Ok(match target.as_deref() {
            Some(origin) if origin == pinned => Ok(()),
            _ => Err(went_off_site(id, &pinned)),
        });
    }
    off_the_shared_site(id, &pinned, domicile)
}

/// Why a read or an act can't run because window `id` left the origin it was
/// shared on, `pinned`, or `Ok` when it is still there.
fn off_the_shared_site(
    id: &str,
    pinned: &str,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
) -> io::Result<Result<(), String>> {
    Ok(match window_origin(id, domicile)?.as_deref() {
        Some(origin) if origin == pinned => Ok(()),
        _ => Err(left_the_site(id, pinned)),
    })
}

/// Why a browser tool's result is withheld because the window it read or
/// acted on is no longer on the origin it was pinned to — a navigation that
/// finished between the check and the result — or `Ok` when it stayed. Reads
/// the pin captured by [`on_the_shared_site`] earlier in the same call, so an
/// unheld or never-pinned window passes.
fn still_on_the_shared_site(
    tool: Tool,
    arguments: &Map<String, Value>,
    sites: &HashMap<String, Option<String>>,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
) -> io::Result<Result<(), String>> {
    let Tool::Browser(_) = tool else {
        return Ok(Ok(()));
    };
    let Some(id) = arguments.get("window").and_then(Value::as_str) else {
        return Ok(Ok(()));
    };
    let Some(Some(pinned)) = sites.get(id) else {
        return Ok(Ok(()));
    };
    off_the_shared_site(id, pinned, domicile)
}

/// Why a window-limited agent can't take a shared window to `pinned`'s
/// neighbor.
fn went_off_site(id: &str, pinned: &str) -> String {
    format!(
        "The user shared window {id} on {pinned}. A window you were shared stays on the site \
         they shared it on, so it can't go to another site. Ask the user to share it again \
         there, or ask for full control with ask_to_use_desktop."
    )
}

/// Why a window-limited agent can't use a shared window that left `pinned`.
fn left_the_site(id: &str, pinned: &str) -> String {
    format!(
        "Window {id} is no longer on {pinned}, the site the user shared it on, so you can't use \
         it there. Ask the user to share it again, or ask for full control with \
         ask_to_use_desktop."
    )
}

/// `list_windows`'s answer with only the windows `reach` reaches, a private
/// window's title and address left out, noting each other one's title in
/// `titles`.
fn listed_windows(
    answered: Value,
    reach: &AgentReach,
    titles: &mut HashMap<String, String>,
) -> Value {
    let Some(Ok(mut windows)) = answered["content"][0]["text"]
        .as_str()
        .map(serde_json::from_str::<Vec<Value>>)
    else {
        return answered;
    };
    let private = |window: &Value| window["private"] == json!(true);
    for window in windows.iter().filter(|window| !private(window)) {
        if let (Some(id), Some(title)) = (window["id"].as_str(), window["title"].as_str()) {
            titles.insert(id.to_string(), title.to_string());
        }
    }
    let shared = match reach {
        AgentReach::Windows { windows: shared } => Some(shared),
        AgentReach::Desk if windows.iter().any(private) => None,
        AgentReach::Desk => return answered,
    };
    if let Some(shared) = shared {
        windows.retain(|window| {
            shared
                .iter()
                .any(|shared| window["id"] == shared.id.as_str())
        });
    }
    for window in windows.iter_mut().filter(|window| private(window)) {
        window["title"] = json!("");
        window["url"] = Value::Null;
    }
    let mut printed = serde_json::to_string_pretty(&windows).expect("windows serialize");
    printed.push('\n');
    said(true, printed)
}

/// What the shell lists the agent as having done with `tool`. Never what
/// it typed, which may be a password.
fn what_it_did(
    tool: Tool,
    arguments: &Map<String, Value>,
    titles: &HashMap<String, String>,
) -> String {
    let window = |key: &str| {
        arguments
            .get(key)
            .and_then(Value::as_str)
            .map(|id| match titles.get(id) {
                Some(title) if !title.is_empty() => title.clone(),
                _ => "a window".to_string(),
            })
            .unwrap_or_else(|| "a window".to_string())
    };
    match tool {
        Tool::Listing("list-windows") => "Listed the windows".to_string(),
        Tool::Listing("list-displays") => "Listed the displays".to_string(),
        Tool::Listing("list-inputs") => "Listed the keyboards and pointers".to_string(),
        Tool::Listing("status") => "Read the desktop's status".to_string(),
        Tool::Listing(_) => "Read the shell's commands".to_string(),
        Tool::SendShell => "Ran a shell command".to_string(),
        Tool::Exec => "Started a program".to_string(),
        Tool::Open => "Opened something".to_string(),
        Tool::WindowAct("focus-window") => format!("Focused {}", window("id")),
        Tool::WindowAct(_) => format!("Closed {}", window("window")),
        Tool::AskForWindow => format!("Asked for {}", window("window")),
        Tool::Theme => "Changed the theme".to_string(),
        Tool::Screenshot => "Took a screenshot".to_string(),
        Tool::Click => "Clicked".to_string(),
        Tool::MovePointer => "Moved the pointer".to_string(),
        Tool::Drag => "Dragged".to_string(),
        Tool::Scroll => "Scrolled".to_string(),
        Tool::Key => "Pressed a key".to_string(),
        Tool::TypeText => "Typed".to_string(),
        Tool::Browser(Browser::Snapshot | Browser::Text) | Tool::AppSnapshot => {
            format!("Read {}", window("window"))
        }
        Tool::Browser(Browser::Find) => format!("Searched {}", window("window")),
        Tool::Browser(Browser::Click) | Tool::AppAct("click") => {
            format!("Clicked in {}", window("window"))
        }
        Tool::Browser(Browser::Type) | Tool::AppAct("set-text") => {
            format!("Typed in {}", window("window"))
        }
        Tool::Browser(Browser::Hover) => format!("Pointed in {}", window("window")),
        Tool::Browser(Browser::Drag) => format!("Dragged in {}", window("window")),
        Tool::Browser(Browser::Scroll) => format!("Scrolled in {}", window("window")),
        Tool::Browser(Browser::Key) => format!("Pressed a key in {}", window("window")),
        Tool::Browser(Browser::Navigate) => format!("Loaded a page in {}", window("window")),
        Tool::Browser(Browser::Screenshot) => format!("Took a screenshot of {}", window("window")),
        Tool::Browser(Browser::Evaluate) => format!("Ran a script in {}", window("window")),
        Tool::Browser(Browser::ChooseFiles) => {
            format!("Answered a file chooser in {}", window("window"))
        }
        Tool::AppAct(_) => format!("Moved the focus in {}", window("window")),
        Tool::AskToUse | Tool::StopUsing | Tool::Batch => {
            unreachable!("guarded answers ask_to_use_desktop, stop_using_desktop and batch itself")
        }
    }
}

/// Whether `tool` with `arguments` points or types with the agent's own
/// pointer and keyboard, which never move the user's (`--agent`), starts a
/// program whose windows that seat holds, or acts on a window that seat
/// holds: a shell command, or closing one.
fn on_its_own_seat(tool: Tool) -> bool {
    matches!(
        tool,
        Tool::SendShell
            | Tool::Exec
            | Tool::Open
            | Tool::Click
            | Tool::MovePointer
            | Tool::Drag
            | Tool::Scroll
            | Tool::Key
            | Tool::TypeText
            | Tool::WindowAct(_)
            | Tool::AskForWindow
    )
}

/// `tools/call`'s result for `tool` with `arguments`. An act on a window
/// answers what it changed, unless `quiet`.
#[allow(clippy::too_many_arguments)] // Each is a separate part of the session.
fn called(
    tool: Tool,
    arguments: &Map<String, Value>,
    seat: u32,
    on_the_desk: bool,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
    view: &mut Option<View>,
    read: &mut HashMap<String, String>,
    titles: &mut HashMap<String, String>,
    quiet: bool,
) -> io::Result<Value> {
    // Held before it acts, once its arguments are read, so the shell marks
    // the window as the agent's for as long as the act takes and after,
    // until the agent leaves. An agent the user shared only some windows
    // with has no seat to hold them: the user chose those windows.
    let held = on_the_desk.then(|| held_first(tool, arguments)).flatten();
    match tool {
        Tool::Screenshot => return screenshot(arguments, domicile, view),
        Tool::Browser(browser) => {
            let hold = held.is_some().then_some(seat);
            let answer = browser::called(
                browser, arguments, seat, hold, domicile, read, titles, quiet,
            )?;
            return holding(tool, arguments, seat, domicile, answer);
        }
        _ => {}
    }
    // An app gives the elements of all its windows refs alike, so an agent
    // the user shared only some windows with acts on those it read there.
    if let (false, Tool::AppAct(_), Ok(Some(window)), Ok(Some(element))) = (
        on_the_desk,
        tool,
        string(arguments, "window"),
        string(arguments, "ref"),
    ) {
        let shown = read
            .get(&window)
            .is_some_and(|outline| domicile_atspi::lists(outline, &element));
        if !shown {
            return Ok(said(
                false,
                format!("app_snapshot of {window} showed no {element}: take another"),
            ));
        }
    }
    let mut runs = match commands(tool, arguments, *view) {
        Ok(runs) => runs,
        Err(why) => return Ok(said(false, why)),
    };
    if let Some(window) = held {
        let ran = domicile(&[
            "hold-window".to_string(),
            "--agent".to_string(),
            seat.to_string(),
            window,
        ])?;
        if !ran.success {
            return Ok(said(false, ran.stderr));
        }
    }
    if on_its_own_seat(tool) {
        for run in &mut runs {
            run.splice(1..1, ["--agent".to_string(), seat.to_string()]);
        }
    }
    // A shell with no workspaces of an agent's own refuses to place its
    // windows: they open where the shell puts them, and the answer says so.
    let mut printed = String::new();
    let mut shown = false;
    if let Some(shows) = shows_the_user(tool, arguments) {
        let shows = match shows {
            Ok(shows) => shows,
            Err(why) => return Ok(said(false, why)),
        };
        let placed = domicile(&placing(shows, seat))?;
        shown = shows && placed.success;
        if !placed.success {
            printed.push_str(&format!(
                "The shell opens it where it chooses: {}\n",
                placed.stderr.trim_end()
            ));
        }
    }
    // The windows before one opens that is waited for, to tell it from them:
    // a page's, a file's, or a program's shown to the user.
    let waited_for = opens(tool, arguments).filter(|opens| shown || *opens != Opens::Program);
    let before = match waited_for.is_some() {
        true => match browser::listed(domicile)? {
            Ok(windows) => Some(
                windows
                    .into_iter()
                    .map(|window| window.id)
                    .collect::<Vec<_>>(),
            ),
            Err(why) => return unopened(shown, seat, domicile, why),
        },
        false => None,
    };
    // Each run in turn, up to the first that fails.
    for args in runs {
        let ran = domicile(&args)?;
        if !ran.success {
            let why = match off_screen(tool) {
                Some(instead) => format!("{}\n{instead}", ran.stderr.trim_end()),
                None => ran.stderr,
            };
            return unopened(shown, seat, domicile, why);
        }
        printed.push_str(&ran.stdout);
    }
    if let (Some(opens), Some(before)) = (waited_for, before) {
        let opened = match opens {
            Opens::Page => browser::opened(seat, &before, domicile)?,
            Opens::File => browser::opened_a_file(seat, &before, SHOWS_WITHIN, domicile)?,
            Opens::Program => {
                browser::showed(seat, &[WindowKind::Native], &before, SHOWS_WITHIN, domicile)?
            }
        };
        printed.push_str(&opened.said);
        // Only this window is the user's to see: the next one the agent's
        // programs open is on its own workspace again. One still to show keeps
        // the user's until the next open.
        if shown && opened.window.is_some() {
            printed.push_str(&placed_again(seat, domicile)?);
        }
    }
    let window = string(arguments, "window").ok().flatten();
    match (tool, window) {
        (Tool::AppSnapshot, Some(window)) => {
            read.insert(window, printed.clone());
        }
        (Tool::AppAct(_), Some(window)) if !quiet => {
            std::thread::sleep(changes::SETTLE);
            printed.push_str(&app_read_again(&window, domicile, read)?);
        }
        _ => {}
    }
    holding(tool, arguments, seat, domicile, said(true, printed))
}

/// What to use instead of `tool` when the window meant is on a workspace that
/// isn't on screen: the pointer then lands on whatever is there instead.
fn off_screen(tool: Tool) -> Option<&'static str> {
    match tool {
        Tool::Click | Tool::MovePointer | Tool::Drag | Tool::Scroll => Some(
            "A point is of what is on screen now. For a browser window on another workspace, \
             take browser_screenshot, then browser_click, browser_hover, browser_drag or \
             browser_scroll at a point of that.",
        ),
        _ => None,
    }
}

/// `why` a tool failed before a window opened. Where that was to be `shown` to
/// the user, the next one opens on the agent's own workspace again.
fn unopened(
    shown: bool,
    seat: u32,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
    why: String,
) -> io::Result<Value> {
    let left = match shown {
        true => placed_again(seat, domicile)?,
        false => String::new(),
    };
    Ok(said(false, format!("{why}{left}")))
}

/// Has agent `seat`'s next window open on its own workspace again. Returns
/// what to say if the shell refuses.
fn placed_again(
    seat: u32,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
) -> io::Result<String> {
    let placed = domicile(&placing(false, seat))?;
    Ok(match placed.success {
        true => String::new(),
        false => format!(
            "\nThe next window may open beside the user's too: {}",
            placed.stderr.trim_end()
        ),
    })
}

/// The window `tool` with `arguments` acts on by ref, which the agent's seat
/// holds before it acts: every browser and app act, in a view of the window
/// too, but none on the shell's own bars. `None` for a read, and for a tool
/// whose seat holds what it acts on itself: the pointer and keyboard tools,
/// and those that take the window with the seat's keyboard first or start
/// what it opens.
fn held_first(tool: Tool, arguments: &Map<String, Value>) -> Option<String> {
    let acts = match tool {
        Tool::Browser(browser) => browser::acts(browser),
        Tool::AppAct(_) => true,
        _ => false,
    };
    match string(arguments, "window") {
        Ok(Some(window)) if acts && window != browser::SHELL => Some(window),
        _ => None,
    }
}

/// Whether what `tool` opens goes beside the user's windows, as `arguments`
/// ask with `show_to_user`, rather than on the agent's own workspace. `None`
/// for a tool that opens no window, or why `show_to_user` is wrong.
fn shows_the_user(tool: Tool, arguments: &Map<String, Value>) -> Option<Result<bool, String>> {
    if !matches!(tool, Tool::Open | Tool::Exec) {
        return None;
    }
    Some(match arguments.get("show_to_user") {
        None => Ok(false),
        Some(Value::Bool(shown)) => Ok(*shown),
        Some(other) => Err(format!(
            "show_to_user is true or false, and was given {other}"
        )),
    })
}

/// The `domicile` run that tells the shell where the windows agent `seat`
/// opens next go: beside the user's when `shown`, else on the agent's own
/// workspace. Sent before each open, so one whose window never showed leaves
/// the next one alone.
fn placing(shown: bool, seat: u32) -> Vec<String> {
    let place = if shown { "with_user" } else { "own" };
    [
        "send-shell",
        "--agent",
        &seat.to_string(),
        "workspace",
        place,
    ]
    .map(str::to_string)
    .to_vec()
}

/// What opens in a window of the agent's own.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Opens {
    /// A web address, in a browser window.
    Page,
    /// A file or folder, in a browser window or its app's. An app already
    /// running may show it in a window that is not the agent's.
    File,
    /// A program, which may have no window.
    Program,
}

/// What `tool` opens. `None` for a tool that opens no window, and for a site
/// opened as an app, which may reuse the user's.
fn opens(tool: Tool, arguments: &Map<String, Value>) -> Option<Opens> {
    match tool {
        Tool::Exec => Some(Opens::Program),
        Tool::Open => {
            // `commands` refused an open with no target.
            let target = arguments["target"].as_str().expect("open has a target");
            let page = target.starts_with("https://") || target.starts_with("http://");
            let app = arguments.get("app") == Some(&Value::Bool(true));
            match (page, app) {
                (true, true) => None,
                (true, false) => Some(Opens::Page),
                (false, false) if target.starts_with('/') || target.starts_with("file:") => {
                    Some(Opens::File)
                }
                (false, _) => Some(Opens::Program),
            }
        }
        _ => None,
    }
}

/// `answer` to `tool`, after an act gives the window it acted on agent
/// `seat`'s keyboard, as a hand's click or typing there would, so the shell
/// shows the window as the agent's while it drives it, and `key` and
/// `type_text` type there. Says so when the window can't have it, such as one
/// the user is typing in: an act by ref runs anyway. Reads take nothing, and
/// nor does an act that failed, one on the shell's bars, which take no
/// keyboard, or one in a view: the seat focuses a window's own page.
fn holding(
    tool: Tool,
    arguments: &Map<String, Value>,
    seat: u32,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
    mut answer: Value,
) -> io::Result<Value> {
    let acts = match tool {
        Tool::Browser(browser) => {
            browser::acts(browser) && matches!(browser::aimed(arguments), Ok((None, _)))
        }
        Tool::AppAct(_) => true,
        _ => false,
    };
    let window = match string(arguments, "window") {
        Ok(Some(window)) if acts && window != browser::SHELL && answer["isError"] == false => {
            window
        }
        _ => return Ok(answer),
    };
    let ran = domicile(&[
        "focus-window".to_string(),
        "--agent".to_string(),
        seat.to_string(),
        window,
    ])?;
    if !ran.success {
        let text = &mut answer["content"][0]["text"];
        *text = Value::String(format!(
            "{}\nYour keyboard is not in it, so key and type_text can't type there: {}",
            text.as_str().expect("an act answers text"),
            ran.stderr.trim_end()
        ));
    }
    Ok(answer)
}

/// What changed in native window `window` since it was last read, reading
/// it again into `read`, or that it could not be read again.
fn app_read_again(
    window: &str,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
    read: &mut HashMap<String, String>,
) -> io::Result<String> {
    let ran = domicile(&[
        "accessibility".to_string(),
        "--window".to_string(),
        window.to_string(),
    ])?;
    if !ran.success {
        return Ok(format!("It could not be read again: {}", ran.stderr));
    }
    let changes = changes::changed(
        read.get(window).map(String::as_str),
        &ran.stdout,
        "app_snapshot",
    );
    read.insert(window.to_string(), ran.stdout);
    Ok(changes)
}

/// The runs of `domicile` that carry out `tool`, or why `arguments` don't
/// make any.
fn commands(
    tool: Tool,
    arguments: &Map<String, Value>,
    view: Option<View>,
) -> Result<Vec<Vec<String>>, String> {
    let words = |words: &[&str]| words.iter().map(|word| word.to_string()).collect();
    match tool {
        Tool::Listing(verb) => Ok(vec![words(&[verb, "--json"])]),
        Tool::SendShell => {
            let said = arguments
                .get("words")
                .and_then(Value::as_array)
                .ok_or("send_shell takes words, an array of strings")?;
            let said = said
                .iter()
                .map(|word| word.as_str().map(str::to_string))
                .collect::<Option<Vec<_>>>()
                .ok_or("send_shell's words are strings")?;
            // A window it names is taken with the agent's keyboard first, as
            // `window` is for the other tools.
            let (window, _) = named_window(&said)?;
            let send = [words(&["send-shell"]), said].concat();
            Ok(match window {
                None => vec![send],
                Some(window) => vec![words(&["focus-window", &window]), send],
            })
        }
        Tool::Exec => {
            let argv = arguments
                .get("argv")
                .and_then(Value::as_array)
                .ok_or("exec takes argv, an array of strings")?;
            let argv = argv
                .iter()
                .map(|word| word.as_str().map(str::to_string))
                .collect::<Option<Vec<_>>>()
                .ok_or("exec's argv are strings")?;
            match argv.is_empty() {
                true => Err("exec's argv names no program".to_string()),
                false => Ok(vec![[words(&["exec"]), argv].concat()]),
            }
        }
        Tool::Open => {
            let target = string(arguments, "target")?.ok_or("open takes a target")?;
            let app = match arguments.get("app") {
                None => false,
                Some(app) => app.as_bool().ok_or("open's app is true or false")?,
            };
            let profile = string(arguments, "profile")?;
            Ok(vec![[
                words(&["open"]),
                app.then(|| "--app".to_string()).into_iter().collect(),
                profile
                    .map(|profile| vec!["--profile".to_string(), profile])
                    .unwrap_or_default(),
                vec![target],
            ]
            .concat()])
        }
        Tool::WindowAct("focus-window") => {
            let id = string(arguments, "id")?.ok_or("focus_window takes a window id")?;
            Ok(vec![words(&["focus-window", &id])])
        }
        Tool::WindowAct(verb) => taking(arguments, words(&[verb])),
        Tool::AskForWindow => {
            let window = string(arguments, "window")?.ok_or("ask_for_window takes a window id")?;
            let why = string(arguments, "why")?
                .filter(|why| !why.trim().is_empty())
                .ok_or("ask_for_window takes why, a short sentence the user reads")?;
            Ok(vec![words(&["ask-for-window", &window, &why])])
        }
        Tool::Theme => Ok(vec![[
            words(&["theme"]),
            string(arguments, "change")?.into_iter().collect(),
        ]
        .concat()]),
        Tool::Screenshot | Tool::Browser(_) => {
            unreachable!("screenshot and the browser tools are not single runs")
        }
        Tool::Click => {
            let at = on_the_desk(view, number(arguments, "x")?, number(arguments, "y")?)?;
            let action = match (string(arguments, "button")?.as_deref(), arguments.get("count")) {
                (None | Some("left"), None) => "click",
                (None | Some("left"), Some(count)) if count == 1 => "click",
                (None | Some("left"), Some(count)) if count == 2 => "double-click",
                (Some("right"), None) => "right-click",
                (Some("middle"), None) => "middle-click",
                _ => return Err("click takes a left, right or middle button, and a count of 1 or 2 for the left one".to_string()),
            };
            Ok(vec![words(&["pointer", &at, action])])
        }
        Tool::MovePointer => {
            let at = on_the_desk(view, number(arguments, "x")?, number(arguments, "y")?)?;
            Ok(vec![words(&["pointer", &at])])
        }
        Tool::Drag => {
            let (from, to) = (pair(arguments, "from")?, pair(arguments, "to")?);
            Ok(vec![words(&[
                "drag",
                &on_the_desk(view, from.0, from.1)?,
                &on_the_desk(view, to.0, to.1)?,
            ])])
        }
        Tool::Scroll => {
            let at = on_the_desk(view, number(arguments, "x")?, number(arguments, "y")?)?;
            let by = across_the_desk(view, number(arguments, "dx")?, number(arguments, "dy")?)?;
            Ok(vec![words(&["pointer", &at]), words(&["scroll", &by])])
        }
        // The seat's keyboard takes a named window as it presses.
        Tool::Key => {
            let chord = string(arguments, "chord")?.ok_or("key takes a chord")?;
            Ok(vec![
                [words(&["key"]), aimed(arguments)?, vec![chord]].concat()
            ])
        }
        Tool::TypeText => {
            let text = string(arguments, "text")?.ok_or("type_text takes text")?;
            Ok(vec![
                [words(&["type"]), aimed(arguments)?, vec![text]].concat()
            ])
        }
        Tool::AppSnapshot => {
            let window = string(arguments, "window")?.ok_or("app_snapshot takes a window id")?;
            Ok(vec![words(&["accessibility", "--window", &window])])
        }
        Tool::AppAct(act) => {
            let window = string(arguments, "window")?.ok_or("this tool takes a window id")?;
            let element = string(arguments, "ref")?.ok_or("this tool takes an element's ref")?;
            let text = match act {
                "set-text" => vec![string(arguments, "text")?.ok_or("app_set_text takes text")?],
                _ => Vec::new(),
            };
            Ok(vec![[
                words(&["accessibility-act", "--window", &window]),
                vec![element, act.to_string()],
                text,
            ]
            .concat()])
        }
        Tool::AskToUse | Tool::StopUsing | Tool::Batch => {
            unreachable!("guarded answers ask_to_use_desktop, stop_using_desktop and batch itself")
        }
    }
}

/// `--window` and the window `arguments` name, or nothing for the window the
/// seat's keyboard is in.
fn aimed(arguments: &Map<String, Value>) -> Result<Vec<String>, String> {
    Ok(match string(arguments, "window")? {
        Some(window) => vec!["--window".to_string(), window],
        None => Vec::new(),
    })
}

/// `run` aimed as [`aimed`] aims it, after the seat takes the window it names
/// with its keyboard: the compositor and the launcher act only on a window the
/// seat holds.
fn taking(arguments: &Map<String, Value>, run: Vec<String>) -> Result<Vec<Vec<String>>, String> {
    let (verb, rest) = run.split_first().expect("a run names its verb");
    Ok(match string(arguments, "window")? {
        None => vec![run],
        Some(window) => vec![
            vec!["focus-window".to_string(), window.clone()],
            [vec![verb.clone()], aimed(arguments)?, rest.to_vec()].concat(),
        ],
    })
}

/// `x`, `y` in the last screenshot's pixels as `x,y` in the desk's, as
/// `domicile pointer` and `scroll` take them, or why it is no point there.
fn on_the_desk(view: Option<View>, x: f64, y: f64) -> Result<String, String> {
    let view = taken(view)?;
    if !(0.0..view.width).contains(&x) || !(0.0..view.height).contains(&y) {
        return Err(format!(
            "{x}, {y} is outside the last screenshot, which is {} by {} pixels",
            view.width, view.height
        ));
    }
    Ok(format!(
        "{},{}",
        view.left + x * view.across,
        view.top + y * view.down
    ))
}

/// A distance `dx`, `dy` in the last screenshot's pixels as one in the
/// desk's, as `domicile scroll` takes it.
fn across_the_desk(view: Option<View>, dx: f64, dy: f64) -> Result<String, String> {
    let view = taken(view)?;
    Ok(format!("{},{}", dx * view.across, dy * view.down))
}

/// The last screenshot's view, or why there is none.
fn taken(view: Option<View>) -> Result<View, String> {
    view.ok_or_else(|| "take a screenshot first: points are in its pixels".to_string())
}

/// Argument `area`, `[x, y, width, height]` of the last screenshot, as the
/// area of the desk `domicile screenshot --area` takes, rounded out to whole
/// pixels.
fn desk_area(view: Option<View>, arguments: &Map<String, Value>) -> Result<Option<String>, String> {
    let Some(area) = arguments.get("area") else {
        return Ok(None);
    };
    let not_an_area = || format!("area is [x, y, width, height], not {area}");
    let numbers: Vec<f64> = area
        .as_array()
        .ok_or_else(not_an_area)?
        .iter()
        .map(Value::as_f64)
        .collect::<Option<_>>()
        .ok_or_else(not_an_area)?;
    let [x, y, width, height] = numbers.as_slice() else {
        return Err(not_an_area());
    };
    let view = taken(view)?;
    let left = (view.left + x * view.across).floor();
    let top = (view.top + y * view.down).floor();
    let right = (view.left + (x + width) * view.across).ceil();
    let bottom = (view.top + (y + height) * view.down).ceil();
    Ok(Some(format!(
        "{left},{top},{}x{}",
        right - left,
        bottom - top
    )))
}

/// Argument `name`, a number.
fn number(arguments: &Map<String, Value>, name: &str) -> Result<f64, String> {
    arguments
        .get(name)
        .and_then(Value::as_f64)
        .ok_or_else(|| format!("{name} is a number"))
}

/// Argument `name`, a point as `[x, y]`.
fn pair(arguments: &Map<String, Value>, name: &str) -> Result<(f64, f64), String> {
    match arguments
        .get(name)
        .and_then(Value::as_array)
        .map(Vec::as_slice)
    {
        Some([x, y]) => match (x.as_f64(), y.as_f64()) {
            (Some(x), Some(y)) => Ok((x, y)),
            _ => Err(format!("{name} is two numbers, [x, y]")),
        },
        _ => Err(format!("{name} is two numbers, [x, y]")),
    }
}

/// Argument `name`, if given, or why it is not a string.
fn string(arguments: &Map<String, Value>, name: &str) -> Result<Option<String>, String> {
    match arguments.get(name) {
        None => Ok(None),
        Some(Value::String(value)) => Ok(Some(value.clone())),
        Some(other) => Err(format!("{name} is a string, and was given {other}")),
    }
}

/// Runs `domicile screenshot --fit --hide-private` into a temporary file, of
/// argument `area` of the last screenshot if given, answers the PNG, and keeps how its
/// pixels map to the desk's in `view`.
fn screenshot(
    arguments: &Map<String, Value>,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
    view: &mut Option<View>,
) -> io::Result<Value> {
    let area = match desk_area(*view, arguments) {
        Ok(area) => area,
        Err(why) => return Ok(said(false, why)),
    };
    let directory = tempfile::tempdir()?;
    let file = directory.path().join("screenshot.png");
    let ran = domicile(
        &[
            "screenshot".to_string(),
            "--fit".to_string(),
            FIT.to_string(),
        ]
        .into_iter()
        .chain(
            area.into_iter()
                .flat_map(|area| ["--area".to_string(), area]),
        )
        // Agents never see private windows.
        .chain(["--hide-private".to_string()])
        .chain([file.to_string_lossy().into_owned()])
        .collect::<Vec<_>>(),
    )?;
    if !ran.success {
        return Ok(said(false, ran.stderr));
    }
    let shot: DeskShot = serde_json::from_str(&ran.stdout).map_err(|why| {
        io::Error::other(format!(
            "domicile screenshot --fit printed {:?}, which is not what a shot shows: {why}",
            ran.stdout
        ))
    })?;
    *view = Some(View {
        left: f64::from(shot.place.position.0),
        top: f64::from(shot.place.position.1),
        across: f64::from(shot.place.size.0) / f64::from(shot.width),
        down: f64::from(shot.place.size.1) / f64::from(shot.height),
        width: f64::from(shot.width),
        height: f64::from(shot.height),
    });
    let png = std::fs::read(&file)?;
    Ok(json!({
        "content": [
            {"type": "image", "data": STANDARD.encode(&png), "mimeType": "image/png"},
            {"type": "text", "text": format!("{}x{} pixels; the pointer tools take points in them.", shot.width, shot.height)},
        ],
        "isError": false,
    }))
}

/// A tool result of text.
fn said(success: bool, text: String) -> Value {
    json!({"content": [{"type": "text", "text": text}], "isError": !success})
}
