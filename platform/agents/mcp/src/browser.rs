//! `domicile mcp`'s browser tools: a browser window's page, and each view it
//! holds, read as its accessibility tree and driven by the elements in it,
//! through `domicile call-devtools`. They need no screenshot and work on a window
//! the desk hides.

use std::collections::{HashMap, HashSet};
use std::io;
use std::rc::Rc;
use std::time::{Duration, Instant};

use domicile_protocol::{ListedView, ListedWindow, WindowKind};
use serde_json::{json, Map, Value};

use super::changes::{changed, SETTLE};
use super::{number, pair, said, string, Ran};
use domicile_atspi::MOST;

/// A browser tool.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Browser {
    Snapshot,
    Text,
    Find,
    Click,
    Hover,
    Drag,
    Scroll,
    Type,
    Key,
    Navigate,
    Screenshot,
    ChooseFiles,
    Evaluate,
}

/// The window the browser tools name to reach the shell's own page: its
/// bars, panels and dialogs.
pub(super) const SHELL: &str = domicile_protocol::SHELL_WINDOW;

/// The longest name or value a snapshot shows of one element, in characters.
const LONGEST: usize = 200;

/// The most a snapshot answers in bytes, or `browser_text` in characters,
/// before it is cut: about 10,000 tokens. Claude Code spills an answer over
/// 50,000 characters into a file the agent then has to search, so this
/// leaves room under that for the lines said around it, such as where it
/// was cut.
const MOST_ANSWER: usize = 40_000;

/// The most elements browser_find answers.
const MOST_FOUND: usize = 20;

/// How long a read waits for a page to stop loading, and `open` for its
/// window to be listed.
const LOADS_WITHIN: Duration = Duration::from_secs(10);

/// How long `open` waits for the shell to give its window a size. Short, since
/// a shell may give a window it doesn't show none.
const SIZED_WITHIN: Duration = Duration::from_secs(2);

/// How often a read asks whether the page still loads.
const ASKS_EVERY: Duration = Duration::from_millis(50);

/// Domicile's own method that answers whether a page still loads.
const LOADING: &str = "Domicile.loading";

/// The roles of the fields a page splits into parts, such as a time's hour
/// and minute, which take keys and no inserted text.
const KEYED_FIELDS: [&str; 3] = ["Date", "DateTime", "InputTime"];

/// A browser tool's description, its arguments' JSON schemas and which are
/// required.
pub(super) fn described(tool: Browser) -> (&'static str, Value, Vec<&'static str>) {
    let window = json!({"type": "string", "description": "A browser window's id, from list_windows, or \"shell\" for the shell's own bars, panels and dialogs. Left out, the window your keyboard is in."});
    let element =
        json!({"type": "string", "description": "An element's ref, from browser_snapshot."});
    let view = json!({"type": "string", "description": "One of the window's views, from browser_snapshot or list_windows. Left out, the window's own page."});
    let at = json!({"type": "array", "items": {"type": "number"}, "minItems": 2, "maxItems": 2, "description": "[x, y] in the pixels of browser_screenshot of the same page or view."});
    match tool {
        Browser::Snapshot => (
            "Read a browser window's page, then each view it holds, as accessibility trees: one element a line, with the ref the other browser tools take, once the page stops loading. An Electron app such as Claude or Slack draws its page in views. Works on hidden windows; private ones are refused, and the shell shows what it holds of them as \"(hidden: private window)\". A long page is cut: read on with `from`, or read one part with its `ref`. To read less of one, take `interactive`, `depth` or `limit`.",
            json!({
                "window": window,
                "ref": {"type": "string", "description": "Read only this element and what it holds."},
                "view": view.clone(),
                "from": {"type": "integer", "minimum": 0, "description": "Skip this many elements, to read on where a snapshot was cut."},
                "interactive": {"type": "boolean", "description": "true lists only links, buttons, fields and whatever else takes the focus. A part that only listens for clicks is left out."},
                "depth": {"type": "integer", "minimum": 1, "description": "List only this many levels of elements. One that holds more ends in …: read it with its ref."},
                "limit": {"type": "integer", "minimum": 1, "maximum": MOST, "description": format!("List at most this many elements of the page and of each view. Left out, {MOST}.")},
            }),
            vec![],
        ),
        Browser::Text => (
            "Read a browser window's page, or one of its views, as plain text once it stops loading: a line for each paragraph, list item and table row, headings marked with #, and no refs. A fraction of browser_snapshot's size: use it to read an article or a result, and browser_snapshot to find what to act on. An Electron app such as Claude or Slack draws its page in views: name one with `view`. A long page is cut at a line: read on with `from`, or read one part with its `ref`.",
            json!({
                "window": window,
                "ref": {"type": "string", "description": "Read only the text this element holds."},
                "view": view.clone(),
                "from": {"type": "integer", "minimum": 0, "description": "Skip this many characters, to read on where the text was cut."},
            }),
            vec![],
        ),
        Browser::Find => (
            "Find the elements of a browser window's page, or one of its views, whose words hold any of `query`'s, once it stops loading: up to 20, those holding the most of its words first, each a line with its role, a little of its text and the ref the other browser tools take. Far smaller than browser_snapshot or browser_text: use it to find one fact, link or field on a long page, such as a date in an article or a button to click. With `role`, finds only elements of that role, such as the links that say \"next\", or every one with no `query`.",
            json!({
                "window": window,
                "view": view.clone(),
                "query": {"type": "string", "description": "Words to find, such as \"first release\" or \"sign in\", matched whatever their case."},
                "role": {"type": "string", "description": "A role as browser_snapshot names it, such as link, button, textbox or heading."},
            }),
            vec![],
        ),
        Browser::Click => (
            "Click an element of a browser window's page or view by its ref, scrolling it into view first, or at a point `at` of the page, for a canvas or anything else with no ref. The user's pointer and focus stay where they are. Answers what it changed in the window.",
            json!({
                "window": window,
                "ref": element,
                "view": view,
                "at": at.clone(),
                "button": {"type": "string", "enum": ["left", "right", "middle"], "description": "Left out, the left one."},
                "count": {"type": "integer", "enum": [1, 2, 3], "description": "2 double-clicks, 3 triple-clicks. Left out, 1."},
                "modifiers": held_schema("the click, such as [\"shift\"] to select a range"),
            }),
            vec![],
        ),
        Browser::Hover => (
            "Move the pointer over an element of a browser window's page or view by its ref, scrolling it into view first, or over a point `at` of the page, and press nothing: for a menu or a tooltip that shows on hover. The user's pointer stays where it is. Answers what it changed in the window.",
            json!({"window": window, "ref": element, "view": view, "at": at.clone()}),
            vec![],
        ),
        Browser::Drag => (
            "Press the left button at point `from` of a browser window's page or view, move to `to` and let go, as on a canvas. The user's pointer and focus stay where they are. Answers what it changed in the window.",
            json!({"window": window, "view": view, "from": at.clone(), "to": at.clone(), "modifiers": held_schema("the drag, such as [\"shift\"] to keep a line straight")}),
            vec!["from", "to"],
        ),
        Browser::Scroll => (
            "Scroll a browser window's page or view with the wheel at point `at`, by `by`, [right, down], in the same pixels. The user's pointer stays where it is. Answers what it changed in the window.",
            json!({"window": window, "view": view, "at": at.clone(), "by": {"type": "array", "items": {"type": "number"}, "minItems": 2, "maxItems": 2, "description": "[right, down]; negative goes left or up."}, "modifiers": held_schema("the turn, such as [\"ctrl\"] to zoom")}),
            vec!["at", "by"],
        ),
        Browser::Type => (
            "Type text into a browser window's page or view: into the element with ref, focusing it first, or where its focus is. A date or time field takes the text as it shows it, such as 10:30 AM. Never into the window the user is typing in. Answers what it changed in the window.",
            json!({"window": window, "ref": element, "view": view, "text": {"type": "string"}}),
            vec!["text"],
        ),
        Browser::Key => (
            "Press and release a key in a browser window's page or view, holding `modifiers`, such as key a with [\"ctrl\"] to select all. Answers what it changed in the window.",
            json!({"window": window, "view": view, "key": {"type": "string", "description": format!("One of {}, or a letter or digit.", KEYS.iter().map(|key| key.0).collect::<Vec<_>>().join(", "))}, "modifiers": held_schema("the press, each pressed before it and released after it")}),
            vec!["key"],
        ),
        Browser::Navigate => (
            "Load an http or https address in a browser window, or `go` back, forward or reload its page. Answers once it loads, with what it changed in the window.",
            json!({
                "window": window,
                "url": {"type": "string", "description": "The address to load, unless given `go`."},
                "go": {"type": "string", "enum": ["back", "forward", "reload"], "description": "Where to go instead of to a `url`."},
            }),
            vec![],
        ),
        Browser::Screenshot => (
            "Take a WebP of a browser window's page or view as it draws, on screen or not, such as on another workspace. The shell's is refused while it shows a private window: take screenshot instead, which blacks them out. To read small text, take an `area`.",
            json!({"window": window, "view": view, "area": {"type": "array", "items": {"type": "number"}, "minItems": 4, "maxItems": 4, "description": "[x, y, width, height] in the pixels of the whole page's or view's browser_screenshot, to take only that part."}}),
            vec![],
        ),
        Browser::Evaluate => (
            "Run JavaScript in a browser window's page or view, or in the shell's own page as window \"shell\" when you reach the whole desktop and no private window is open, and answer its value as JSON, once a promise it gives settles. Prefer the other browser tools: use this only for what they can't do, such as reading a page's state or calling its own functions. Answers what it changed in the window.",
            json!({"window": window, "view": view, "expression": {"type": "string", "description": "The JavaScript to run, such as document.title. Its last expression's value is the answer."}}),
            vec!["expression"],
        ),
        Browser::ChooseFiles => (
            "Answer the file chooser your click or key opened in a browser window's page or view, such as an upload button's: give it `paths`, absolute, or `cancel`. The acts say when a page waits on one; the user never sees it. Answers what it changed in the window.",
            json!({
                "window": window,
                "view": view,
                "paths": {"type": "array", "items": {"type": "string"}, "description": "Absolute paths: files to open, a folder, or where to save, as the chooser asks. Refused when the user shared only some windows."},
                "cancel": {"type": "boolean", "description": "true cancels the chooser instead."},
            }),
            vec![],
        ),
    }
}

/// `tools/call`'s result for browser tool `tool` with `arguments`. A read
/// keeps the window's outline in `read`; an act answers what it changed,
/// unless `quiet`, for a batch that reads the window once at its end. Each
/// read notes the title of the page the window shows in `titles`. Its methods
/// are sent for agent session `seat`, so a page it drives copies to and pastes
/// from that agent's own clipboard. With `hold`, the agent session's seat
/// holds the window before the page is sent anything.
#[allow(clippy::too_many_arguments)] // Each is a separate part of the session.
pub(super) fn called(
    tool: Browser,
    arguments: &Map<String, Value>,
    seat: u32,
    hold: Option<u32>,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
    read: &mut HashMap<String, String>,
    titles: &mut HashMap<String, String>,
    quiet: bool,
) -> io::Result<Value> {
    let window = match string(arguments, "window") {
        Ok(Some(window)) => window,
        Ok(None) => return Ok(said(false, "this tool takes a window id".to_string())),
        Err(why) => return Ok(said(false, why)),
    };
    let (view, element) = match aimed(arguments) {
        Ok(aim) => aim,
        Err(why) => return Ok(said(false, why)),
    };
    let mut page = Page {
        window,
        agent: Some(seat),
        view,
        domicile,
        title: None,
        hold,
    };
    let answer = carried_out(tool, arguments, element, &mut page);
    if let Some(title) = page.title.take() {
        titles.insert(page.window.clone(), title);
    }
    let answer = match answer? {
        Ok(answer) => answer,
        Err(why) => return Ok(said(false, why)),
    };
    if quiet || !acts(tool) {
        // A part of the page is no outline to answer the next act's changes
        // against.
        if tool == Browser::Snapshot && whole(arguments) {
            let outline = answer["content"][0]["text"]
                .as_str()
                .expect("a browser tool answers text");
            read.insert(page.window.clone(), outline.to_string());
        }
        return Ok(answer);
    }
    let did = answer["content"][0]["text"]
        .as_str()
        .expect("a browser tool answers text");
    std::thread::sleep(SETTLE);
    let did = match presses(tool) {
        true => match chooser_note(&page.window, page.view.clone(), page.domicile)? {
            Some(note) => format!("{did}\n{note}"),
            None => did.to_string(),
        },
        false => did.to_string(),
    };
    let changes = read_again(&page.window, page.domicile, read, titles)?;
    Ok(said(true, format!("{did}\n{changes}")))
}

/// Whether a snapshot with `arguments` reads the whole window: its page and
/// every view, from the first element, leaving nothing out.
fn whole(arguments: &Map<String, Value>) -> bool {
    each_view(arguments)
        && !["interactive", "depth", "limit"]
            .iter()
            .any(|filter| arguments.contains_key(*filter))
}

/// Whether a snapshot with `arguments` reads the window's page and every view
/// it holds, rather than one part.
fn each_view(arguments: &Map<String, Value>) -> bool {
    !["ref", "view", "from"]
        .iter()
        .any(|part| arguments.contains_key(*part))
}

/// Whether `tool` acts on a window, rather than reading it.
pub(super) fn acts(tool: Browser) -> bool {
    match tool {
        Browser::Snapshot | Browser::Text | Browser::Find | Browser::Screenshot => false,
        Browser::Click
        | Browser::Hover
        | Browser::Drag
        | Browser::Scroll
        | Browser::Type
        | Browser::Key
        | Browser::Navigate
        | Browser::ChooseFiles
        | Browser::Evaluate => true,
    }
}

/// Whether `tool` presses or keys in a page, the only acts that let it open
/// a file chooser.
pub(super) fn presses(tool: Browser) -> bool {
    matches!(
        tool,
        Browser::Click | Browser::Drag | Browser::Key | Browser::ChooseFiles
    )
}

/// That browser window `window`'s page, or its view `view`, waits on a file
/// chooser, or that whether it does could not be read, if either.
pub(super) fn chooser_note(
    window: &str,
    view: Option<String>,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
) -> io::Result<Option<String>> {
    let mut page = Page {
        window: window.to_string(),
        agent: None,
        view,
        domicile,
        title: None,
        hold: None,
    };
    Ok(match waiting_chooser(&mut page)? {
        Ok(chooser) => chooser,
        Err(why) => Some(format!(
            "Whether it opened a file chooser could not be read: {why}"
        )),
    })
}

/// What changed in browser window `window` since it was last read, reading
/// it again into `read`, or that it could not be read again.
pub(super) fn read_again(
    window: &str,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
    read: &mut HashMap<String, String>,
    titles: &mut HashMap<String, String>,
) -> io::Result<String> {
    let mut page = Page {
        window: window.to_string(),
        agent: None,
        view: None,
        domicile,
        title: None,
        hold: None,
    };
    let after = match outline_of(&mut page, &Listing::default())? {
        Ok(after) => after,
        Err(why) => return Ok(format!("It could not be read again: {why}")),
    };
    if let Some(title) = page.title.take() {
        titles.insert(window.to_string(), title);
    }
    let changes = changed(
        read.get(window).map(String::as_str),
        &after,
        "browser_snapshot",
    );
    read.insert(window.to_string(), after);
    Ok(changes)
}

/// A browser window's page, or its view `view`, which `domicile call-devtools`
/// sends methods to.
struct Page<'a, D> {
    window: String,
    /// The agent session its input methods are sent for, for an act; none
    /// for a read.
    agent: Option<u32>,
    view: Option<String>,
    domicile: &'a mut D,
    /// The title of the window's page as last read, if it was.
    title: Option<String>,
    /// The agent session whose seat holds the window before the first
    /// method is sent, once all the act's arguments are read: see
    /// `held_first`.
    hold: Option<u32>,
}

impl<D: FnMut(&[String]) -> io::Result<Ran>> Page<'_, D> {
    /// `method`'s result, or why there is none.
    fn send(&mut self, method: &str, params: Value) -> io::Result<Result<Value, String>> {
        if let Some(seat) = self.hold.take() {
            let ran = (self.domicile)(&[
                "hold-window".to_string(),
                "--agent".to_string(),
                seat.to_string(),
                self.window.clone(),
            ])?;
            if !ran.success {
                return Ok(Err(ran.stderr));
            }
        }
        // Only input says who drove the page, which is what the engine keys
        // the page's clipboard on.
        let agent = self
            .agent
            .filter(|_| method.starts_with("Input."))
            .into_iter()
            .flat_map(|agent| ["--agent".to_string(), agent.to_string()]);
        let view = self
            .view
            .iter()
            .flat_map(|view| ["--view".to_string(), view.clone()]);
        let ran = (self.domicile)(
            &std::iter::once("call-devtools".to_string())
                .chain(agent)
                .chain(["--window".to_string(), self.window.clone()])
                .chain(view)
                .chain([method.to_string(), params.to_string()])
                .collect::<Vec<_>>(),
        )?;
        if !ran.success {
            return Ok(Err(ran.stderr));
        }
        serde_json::from_str(&ran.stdout).map(Ok).map_err(|why| {
            io::Error::other(format!(
                "domicile call-devtools printed {:?}, which is not JSON: {why}",
                ran.stdout
            ))
        })
    }

    /// How many of a screenshot's pixels make one of the page's CSS pixels, as
    /// [`scale_of`] reads it.
    fn scale(&mut self) -> io::Result<Result<f64, String>> {
        let answer = match self.send("Page.getLayoutMetrics", json!({}))? {
            Ok(answer) => answer,
            Err(why) => return Ok(Err(why)),
        };
        Ok(scale_of(&answer))
    }

    /// The views the window holds, as `domicile list-windows` lists them, or
    /// why there are none.
    fn views(&mut self) -> io::Result<Result<Vec<ListedView>, String>> {
        let windows = match self.listed()? {
            Ok(windows) => windows,
            Err(why) => return Ok(Err(why)),
        };
        Ok(windows
            .into_iter()
            .find(|listed| listed.id == self.window)
            .map(|listed| listed.views)
            .ok_or_else(|| format!("window {} closed", self.window)))
    }

    /// The titles and addresses of the private windows open, or why they
    /// can't be listed. A window with no title is named after its site.
    fn private_texts(&mut self) -> io::Result<Result<Vec<String>, String>> {
        let windows = match self.listed()? {
            Ok(windows) => windows,
            Err(why) => return Ok(Err(why)),
        };
        let mut texts = Vec::new();
        for window in windows.into_iter().filter(|window| window.private) {
            let site = window.url.as_deref().and_then(|url| {
                let host = url.split_once("://")?.1.split(['/', '?', '#']).next()?;
                Some(host.to_string())
            });
            let title = (!window.title.is_empty()).then_some(window.title);
            texts.extend(title.or(site).into_iter().chain(window.url));
        }
        texts.retain(|text| !text.trim().is_empty());
        Ok(Ok(texts))
    }

    /// The windows `domicile list-windows` lists, or why it can't.
    fn listed(&mut self) -> io::Result<Result<Vec<ListedWindow>, String>> {
        listed(&mut self.domicile)
    }
}

/// How many of a screenshot's pixels make one of the page's CSS pixels: its
/// device pixel ratio, which Page.captureScreenshot draws at and
/// Input.dispatchMouseEvent divides out. `metrics`, Page.getLayoutMetrics's
/// answer, gives the visual viewport's width in device pixels and in CSS
/// pixels, unrounded; the layout viewport's are rounded.
fn scale_of(metrics: &Value) -> Result<f64, String> {
    let device = metrics["visualViewport"]["clientWidth"].as_f64();
    let css = metrics["cssVisualViewport"]["clientWidth"].as_f64();
    device
        .zip(css)
        .filter(|(device, css)| *device > 0.0 && *css > 0.0)
        .map(|(device, css)| device / css)
        .ok_or_else(|| format!("the page answered no viewport width: {metrics}"))
}

/// Sends `$method` with `$params`, returning the tool's refusal if it fails.
macro_rules! sent {
    ($page:expr, $method:expr, $params:expr) => {
        match $page.send($method, $params)? {
            Ok(result) => result,
            Err(why) => return Ok(Err(why)),
        }
    };
}

/// [`whole_tree`]'s tree, answering why when it can't be read, as [`sent`]
/// does.
macro_rules! read_tree {
    ($page:expr) => {
        match whole_tree($page)? {
            Ok(tree) => tree,
            Err(why) => return Ok(Err(why)),
        }
    };
}

/// What stands in a frame that can't be read, such as one from another site,
/// which runs in a process of its own.
const UNREAD_FRAME: &str = "(a frame from another site, which can't be read: see a screenshot)";

/// The page or view's accessibility tree, each frame's document within the
/// element that shows it. DevTools answers for one document at a time.
fn whole_tree<D: FnMut(&[String]) -> io::Result<Ran>>(
    page: &mut Page<'_, D>,
) -> io::Result<Result<Value, String>> {
    let mut tree = sent!(page, "Accessibility.getFullAXTree", json!({}));
    let Some(nodes) = tree["nodes"].as_array_mut() else {
        return Ok(Ok(tree));
    };
    let shows_frame = |node: &Value| {
        node["role"]["value"]
            .as_str()
            .is_some_and(|role| role.starts_with("Iframe"))
            && node["childIds"].as_array().is_none_or(Vec::is_empty)
    };
    if !nodes.iter().any(shows_frame) {
        return Ok(Ok(tree));
    }
    let snapshot = sent!(
        page,
        "DOMSnapshot.captureSnapshot",
        json!({"computedStyles": []})
    );
    let frames = frames_of(&snapshot);
    // A frame's own frames are added to the end as it is read.
    let mut at = 0;
    while at < nodes.len() {
        if shows_frame(&nodes[at]) {
            let within = frame_nodes(page, &nodes[at], at, &frames)?;
            nodes[at]["childIds"] = json!([within[0]["nodeId"]]);
            nodes.extend(within);
        }
        at += 1;
    }
    Ok(Ok(tree))
}

/// The nodes of the document that `shower`, node `at` of its page's tree,
/// shows, root first, or one that says it can't be read. Their ids are told
/// apart from other documents' by `at`.
fn frame_nodes<D: FnMut(&[String]) -> io::Result<Ran>>(
    page: &mut Page<'_, D>,
    shower: &Value,
    at: usize,
    frames: &HashMap<u64, String>,
) -> io::Result<Vec<Value>> {
    let frame = shower["backendDOMNodeId"]
        .as_u64()
        .and_then(|element| frames.get(&element));
    // One that went away since the snapshot answers an error.
    let read = match frame {
        Some(frame) => page
            .send("Accessibility.getFullAXTree", json!({"frameId": frame}))?
            .ok(),
        None => None,
    };
    let told_apart = |id: &Value| json!(format!("{at}/{}", id.as_str().unwrap_or("")));
    let mut nodes = match read.as_ref().and_then(|tree| tree["nodes"].as_array()) {
        Some(nodes) if !nodes.is_empty() => nodes.clone(),
        _ => vec![json!({
            "nodeId": "",
            "ignored": false,
            "role": {"value": "StaticText"},
            "name": {"value": UNREAD_FRAME},
            "childIds": [],
        })],
    };
    for node in &mut nodes {
        node["nodeId"] = told_apart(&node["nodeId"]);
        if node["parentId"].is_string() {
            node["parentId"] = told_apart(&node["parentId"]);
        }
        for child in node["childIds"].as_array_mut().into_iter().flatten() {
            *child = told_apart(child);
        }
    }
    nodes[0]["parentId"] = shower["nodeId"].clone();
    Ok(nodes)
}

/// The id of the frame each element of DOMSnapshot.captureSnapshot's answer
/// shows, by the element's backend node id. A frame in another process has
/// none.
fn frames_of(snapshot: &Value) -> HashMap<u64, String> {
    let documents = snapshot["documents"]
        .as_array()
        .map_or(&[][..], Vec::as_slice);
    let place = |index: &Value| usize::try_from(index.as_u64()?).ok();
    documents
        .iter()
        .flat_map(|document| {
            let shown = &document["nodes"]["contentDocumentIndex"];
            let elements = shown["index"].as_array().into_iter().flatten();
            elements
                .zip(shown["value"].as_array().into_iter().flatten())
                .filter_map(move |(element, within)| {
                    let element = document["nodes"]["backendNodeId"]
                        .get(place(element)?)?
                        .as_u64()?;
                    let frame = place(&documents.get(place(within)?)?["frameId"])?;
                    Some((
                        element,
                        snapshot["strings"].get(frame)?.as_str()?.to_string(),
                    ))
                })
        })
        .collect()
}

/// The file chooser the page or view waits on for the agent, said for the
/// agent, or nothing when none waits. The shell's own page asks no agent.
fn waiting_chooser<D: FnMut(&[String]) -> io::Result<Ran>>(
    page: &mut Page<'_, D>,
) -> io::Result<Result<Option<String>, String>> {
    if page.window == SHELL {
        return Ok(Ok(None));
    }
    let answer = sent!(page, "Domicile.fileChooser", json!({}));
    let chooser = &answer["chooser"];
    if chooser.is_null() {
        return Ok(Ok(None));
    }
    let asks = match chooser["mode"].as_str() {
        Some("open") => "a file",
        Some("open-multiple") => "one or more files",
        Some("open-folder") => "a folder",
        Some("save") => "where to save",
        _ => {
            return Ok(Err(format!(
                "the engine described a chooser it can't: {chooser}"
            )))
        }
    };
    let Some(accept) = chooser["accept"].as_array().and_then(|accept| {
        accept
            .iter()
            .map(|extension| extension.as_str().map(|extension| format!(".{extension}")))
            .collect::<Option<Vec<_>>>()
    }) else {
        return Ok(Err(format!(
            "the engine described a chooser it can't: {chooser}"
        )));
    };
    let mut said = format!("The page waits on a file chooser for {asks}");
    if !accept.is_empty() {
        said.push_str(&format!(", accepting {}", accept.join(", ")));
    }
    match chooser["suggestedName"].as_str() {
        Some("") => {}
        Some(name) => said.push_str(&format!(", suggesting {name}")),
        None => {
            return Ok(Err(format!(
                "the engine described a chooser it can't: {chooser}"
            )))
        }
    }
    said.push_str(": answer it with browser_choose_files.");
    Ok(Ok(Some(said)))
}

/// Once the page or view stops loading, or [`LOADS_WITHIN`] passes, that it
/// still loads, if it does, or why whether it loads can't be read. A page
/// read while it loads is empty, or the one it leaves.
fn loaded<D: FnMut(&[String]) -> io::Result<Ran>>(
    page: &mut Page<'_, D>,
) -> io::Result<Result<Option<String>, String>> {
    let started = Instant::now();
    loop {
        let answer = sent!(page, LOADING, json!({}));
        match answer["loading"].as_bool() {
            Some(false) => return Ok(Ok(None)),
            Some(true) if started.elapsed() >= LOADS_WITHIN => {
                return Ok(Ok(Some(format!(
                    "It still loads after {} s, so it may show more when read again.",
                    LOADS_WITHIN.as_secs()
                ))))
            }
            Some(true) => std::thread::sleep(ASKS_EVERY),
            None => {
                return Ok(Err(format!(
                    "the engine answered {LOADING} with {answer}, not whether the page loads"
                )))
            }
        }
    }
}

/// Whether the page is the engine's own for an address that did not load, or
/// why that can't be read. The window's address is still the one asked for.
fn shows_an_error<D: FnMut(&[String]) -> io::Result<Ran>>(
    page: &mut Page<'_, D>,
) -> io::Result<Result<bool, String>> {
    let answer = sent!(
        page,
        "Runtime.evaluate",
        json!({"expression": "location.protocol", "returnByValue": true})
    );
    Ok(answer["result"]["value"]
        .as_str()
        .map(|protocol| protocol == "chrome-error:")
        .ok_or_else(|| format!("the page answered {answer}, not its address")))
}

/// Once the shell gives the page a size, or [`SIZED_WITHIN`] passes: whether
/// it has one, or why that can't be read. Until then its elements are not where
/// they will be, so a click sent there misses.
fn sized<D: FnMut(&[String]) -> io::Result<Ran>>(
    page: &mut Page<'_, D>,
) -> io::Result<Result<bool, String>> {
    let started = Instant::now();
    loop {
        let metrics = sent!(page, "Page.getLayoutMetrics", json!({}));
        if scale_of(&metrics).is_ok() {
            return Ok(Ok(true));
        } else if started.elapsed() >= SIZED_WITHIN {
            return Ok(Ok(false));
        }
        std::thread::sleep(ASKS_EVERY);
    }
}

/// `lines`, after `note` on a line of its own if there is one.
fn noted(note: Option<String>, lines: String) -> String {
    match note {
        Some(note) => format!("{note}\n{lines}"),
        None => lines,
    }
}

/// Once it loads, the window's page, then each view it holds, as outlines,
/// each listing what `listing` does, or why they can't be read.
fn outline_of<D: FnMut(&[String]) -> io::Result<Ran>>(
    page: &mut Page<'_, D>,
    listing: &Listing,
) -> io::Result<Result<String, String>> {
    let note = match loaded(page)? {
        Ok(note) => note,
        Err(why) => return Ok(Err(why)),
    };
    let tree = read_tree!(page);
    // The shell's page holds no views, and is no window list-windows lists.
    // It shows private windows' titles, which it marks: read after the tree,
    // so every element the tree has is in the DOM read.
    if page.window == SHELL {
        let marks = match marks_of(page)? {
            Ok(marks) => marks,
            Err(why) => return Ok(Err(why)),
        };
        page.title =
            Some(marks.unless_private(tree["nodes"][0]["name"]["value"].as_str().unwrap_or("")));
        return Ok(Ok(noted(note, outline(&tree, listing, 0, "", &marks))));
    }
    page.title = tree["nodes"][0]["name"]["value"]
        .as_str()
        .map(str::to_string);
    let mut lines = noted(
        note,
        outline(&tree, listing, 0, "", &PrivateMarks::default()),
    );
    let views = match page.views()? {
        Ok(views) => views,
        Err(why) => return Ok(Err(why)),
    };
    for view in views {
        page.view = Some(view.id.clone());
        let tree = read_tree!(page);
        let [x, y] = view.position;
        let [width, height] = view.size;
        lines.push_str(&format!(
            "- view {}, at {x},{y}, {width}x{height}\n",
            view.id
        ));
        lines.push_str(&outline(
            &tree,
            listing,
            1,
            &format!("{}:", view.id),
            &PrivateMarks::default(),
        ));
    }
    Ok(Ok(lines))
}

/// What the shell's page shows of private windows: the elements it marks
/// and the windows' titles and addresses, or why they can't be read.
fn marks_of<D: FnMut(&[String]) -> io::Result<Ran>>(
    page: &mut Page<'_, D>,
) -> io::Result<Result<PrivateMarks, String>> {
    let snapshot = sent!(
        page,
        "DOMSnapshot.captureSnapshot",
        json!({"computedStyles": []})
    );
    let nodes = match private_nodes(&snapshot) {
        Ok(nodes) => nodes,
        Err(why) => return Ok(Err(why)),
    };
    Ok(page
        .private_texts()?
        .map(|texts| PrivateMarks { nodes, texts }))
}

/// A page or view's accessibility tree, read once it loads.
struct Read {
    /// That it still loads, if it does.
    note: Option<String>,
    tree: Value,
    /// What the shell's page shows of private windows; nothing for others.
    marks: PrivateMarks,
    /// What its refs start with: its view's id and a colon, if it is one.
    prefix: String,
}

/// Once it loads, the page or view's accessibility tree, or why it can't be
/// read.
fn read<D: FnMut(&[String]) -> io::Result<Ran>>(
    page: &mut Page<'_, D>,
) -> io::Result<Result<Read, String>> {
    let note = match loaded(page)? {
        Ok(note) => note,
        Err(why) => return Ok(Err(why)),
    };
    let tree = read_tree!(page);
    // Read after the tree, as in outline_of.
    let marks = if page.window == SHELL {
        match marks_of(page)? {
            Ok(marks) => marks,
            Err(why) => return Ok(Err(why)),
        }
    } else {
        PrivateMarks::default()
    };
    let prefix = page
        .view
        .as_ref()
        .map_or(String::new(), |view| format!("{view}:"));
    Ok(Ok(Read {
        note,
        tree,
        marks,
        prefix,
    }))
}

/// Once it loads, the page or view as an outline of element `start` and what
/// it holds, or of all of it, listing what `listing` does, or why it can't be
/// read.
fn part_of<D: FnMut(&[String]) -> io::Result<Ran>>(
    page: &mut Page<'_, D>,
    start: Option<u64>,
    listing: &Listing,
) -> io::Result<Result<String, String>> {
    let Read {
        note,
        tree,
        marks,
        prefix,
    } = match read(page)? {
        Ok(read) => read,
        Err(why) => return Ok(Err(why)),
    };
    Ok(
        match outline_from(&tree, start, listing, 0, &prefix, &marks) {
            Some(lines) => Ok(noted(note, lines)),
            None => Err(gone(&prefix, start.expect("only a part names an element"))),
        },
    )
}

/// That a page or view, whose refs start with `prefix`, holds no `element`.
fn gone(prefix: &str, element: u64) -> String {
    format!("there is no element {prefix}{element} now: read it again with browser_snapshot")
}

/// Once it loads, the elements of the page or view whose words hold those of
/// `query` and whose role is `role`, if given, as [`found`] lists them, or why
/// they can't be read.
fn found_in<D: FnMut(&[String]) -> io::Result<Ran>>(
    page: &mut Page<'_, D>,
    query: &str,
    role: Option<&str>,
) -> io::Result<Result<String, String>> {
    let Read {
        note,
        tree,
        marks,
        prefix,
    } = match read(page)? {
        Ok(read) => read,
        Err(why) => return Ok(Err(why)),
    };
    // The shell's title may be a private window's, and a view's is no
    // window's.
    if page.window != SHELL && page.view.is_none() {
        page.title = tree["nodes"][0]["name"]["value"]
            .as_str()
            .map(str::to_string);
    }
    Ok(Ok(noted(note, found(&tree, query, role, &prefix, &marks))))
}

/// The elements of Accessibility.getFullAXTree's nodes whose name or value
/// holds any of `query`'s words, whatever their case: a line for each, up to
/// [`MOST_FOUND`], those holding the most words first, then those holding
/// the whole query, then in the page's order. A query's words under 3
/// characters are left out when it has a longer one. A text is found as the element
/// it is in, which a ref can click. Nothing of a private window is found.
/// With `wanted`, a role, whatever its case, only elements of that role are
/// found, words in what one holds included; with no words, all of them.
fn found(
    tree: &Value,
    query: &str,
    wanted: Option<&str>,
    prefix: &str,
    marks: &PrivateMarks,
) -> String {
    // Lowered as the page's words are.
    let all: Vec<String> = query
        .split_whitespace()
        .map(|word| lowered(word).0)
        .collect();
    let whole_query = all.join(" ");
    // A word under 3 characters, such as "in", is within too many others to
    // find by, unless the query has no longer one.
    let words: Vec<String> = match all.iter().any(|word| word.chars().count() >= 3) {
        true => all
            .into_iter()
            .filter(|word| word.chars().count() >= 3)
            .collect(),
        false => all,
    };
    let nodes: Vec<&Value> = tree["nodes"]
        .as_array()
        .map_or(Vec::new(), |nodes| nodes.iter().collect());
    let by_id: HashMap<&str, &Value> = nodes
        .iter()
        .filter_map(|node| Some((node["nodeId"].as_str()?, *node)))
        .collect();
    let of_the_role = |element: &Value| {
        wanted.is_none_or(|wanted| {
            element["role"]["value"]
                .as_str()
                .is_some_and(|role| role.eq_ignore_ascii_case(wanted))
        })
    };
    // What the page shows, as a snapshot lists it: nothing within an element
    // of a private window, which also keeps the elements a text is found as
    // out of one. Each with the element it is found as: for a text, the
    // nearest it is in that the page doesn't leave out, and for any, the
    // nearest of the role wanted.
    let mut shown: HashMap<&str, &Value> = HashMap::new();
    let mut unvisited: Vec<(&Value, Option<&Value>)> = nodes
        .first()
        .map(|root| (*root, None))
        .into_iter()
        .collect();
    while let Some((node, around)) = unvisited.pop() {
        if node["backendDOMNodeId"]
            .as_u64()
            .is_some_and(|element| marks.nodes.contains(&element))
        {
            continue;
        }
        let Some(id) = node["nodeId"].as_str() else {
            continue;
        };
        if shown.contains_key(id) {
            continue;
        }
        let passed_over = (wanted.is_none() && node["role"]["value"] == "StaticText")
            || !of_the_role(node)
            || node["ignored"].as_bool().unwrap_or(false)
            || node["backendDOMNodeId"].as_u64().is_none();
        let found_as = around.filter(|_| passed_over).unwrap_or(node);
        shown.insert(id, found_as);
        for child in node["childIds"].as_array().into_iter().flatten() {
            if let Some(child) = child.as_str().and_then(|id| by_id.get(id)) {
                unvisited.push((child, Some(found_as)));
            }
        }
    }
    // Each element found: its best score, its place in the page, and the
    // line that says it.
    let mut found: HashMap<u64, ((usize, bool), usize, String)> = HashMap::new();
    for (place, node) in nodes.iter().enumerate() {
        let role = node["role"]["value"].as_str().unwrap_or("");
        if node["ignored"].as_bool().unwrap_or(false) || role == "InlineTextBox" {
            continue;
        }
        let Some(element) = node["nodeId"].as_str().and_then(|id| shown.get(id)) else {
            continue;
        };
        let name = node["name"]["value"].as_str().unwrap_or("");
        let value = node["value"]["value"].as_str().unwrap_or("");
        let said = match (name.is_empty(), value.is_empty()) {
            (_, true) => name.to_string(),
            (true, false) => value.to_string(),
            (false, false) => format!("{name}: {value}"),
        };
        let said = marks.unless_private(&said);
        if said == HIDDEN {
            continue;
        }
        let (lower, _) = lowered(&said);
        let matched = words
            .iter()
            .filter(|word| lower.contains(word.as_str()))
            .count();
        if matched == 0 && !words.is_empty() {
            continue;
        }
        let spaced = lower.split_whitespace().collect::<Vec<_>>().join(" ");
        let score = (matched, spaced.contains(&whole_query));
        if words.is_empty() && !of_the_role(node) {
            continue;
        }
        let Some(id) = element["backendDOMNodeId"]
            .as_u64()
            .filter(|_| of_the_role(element))
        else {
            continue;
        };
        if found.get(&id).is_some_and(|(best, _, _)| *best >= score) {
            continue;
        }
        let role = element["role"]["value"].as_str().unwrap_or("");
        let line = match said.is_empty() {
            true => format!("- {role} [ref={prefix}{id}]\n"),
            false => format!("- {role} {:?} [ref={prefix}{id}]\n", around(&said, &words)),
        };
        let place = found.get(&id).map_or(place, |(_, first, _)| *first);
        found.insert(id, (score, place, line));
    }
    if found.is_empty() {
        return match wanted {
            None => format!("Nothing on the page holds any of the words of {query:?}.\n"),
            Some(role) if words.is_empty() => format!("The page has no {role}.\n"),
            Some(role) => {
                format!("No {role} on the page holds any of the words of {query:?}.\n")
            }
        };
    }
    let mut found: Vec<_> = found.into_values().collect();
    found.sort_by(|(score, place, _), (other, other_place, _)| {
        other.cmp(score).then(place.cmp(other_place))
    });
    let more = found.len().saturating_sub(MOST_FOUND);
    let mut lines: String = found
        .into_iter()
        .take(MOST_FOUND)
        .map(|(_, _, line)| line)
        .collect();
    if more > 0 {
        lines.push_str(&format!(
            "… and {more} more: find fewer with more of the words around what you want\n"
        ));
    }
    lines
}

/// `said` in lower case a character at a time, with a word's last sigma, ς,
/// as any other, σ, so a word matches however it is cased and wherever it
/// ends, and for each of its bytes the place in `said` of the character it
/// lowers, which may be longer or shorter in bytes.
fn lowered(said: &str) -> (String, Vec<usize>) {
    let mut lower = String::with_capacity(said.len());
    let mut places = Vec::with_capacity(said.len());
    for (place, character) in said.chars().enumerate() {
        for lowered in character.to_lowercase() {
            let lowered = if lowered == 'ς' { 'σ' } else { lowered };
            lower.push(lowered);
            places.extend(std::iter::repeat_n(place, lowered.len_utf8()));
        }
    }
    (lower, places)
}

/// Up to [`LONGEST`] characters of `said` around the first of `words` it
/// holds whatever their case, marked … where cut.
fn around(said: &str, words: &[String]) -> String {
    let count = said.chars().count();
    if count <= LONGEST {
        return said.to_string();
    }
    let (lower, places) = lowered(said);
    let at = words
        .iter()
        .filter_map(|word| lower.find(word.as_str()))
        .min()
        .map_or(0, |at| places[at]);
    let start = at.saturating_sub(LONGEST / 4).min(count - LONGEST);
    let shown: String = said.chars().skip(start).take(LONGEST).collect();
    format!(
        "{}{shown}{}",
        if start > 0 { "…" } else { "" },
        if start + LONGEST < count { "…" } else { "" }
    )
}

/// Where a click on `element` lets the user type: the first part of a field a
/// page splits into parts, such as a date's month, else `element`. The middle
/// of such a field is another of its parts.
fn typed_from<D: FnMut(&[String]) -> io::Result<Ran>>(
    page: &mut Page<'_, D>,
    element: u64,
) -> io::Result<Result<u64, String>> {
    match in_a_keyed_field(page, Some(element))? {
        Ok(true) => first_part(page, element),
        Ok(false) => Ok(Ok(element)),
        Err(why) => Ok(Err(why)),
    }
}

/// The first part that takes keys in `element`, a field a page splits into
/// parts or something in one. `element` itself when it is such a part, or
/// holds none, as the button that opens a date's calendar.
fn first_part<D: FnMut(&[String]) -> io::Result<Ran>>(
    page: &mut Page<'_, D>,
    element: u64,
) -> io::Result<Result<u64, String>> {
    let parts = sent!(
        page,
        "Accessibility.queryAXTree",
        json!({"backendNodeId": element, "role": "spinbutton"})
    );
    Ok(Ok(parts["nodes"][0]["backendDOMNodeId"]
        .as_u64()
        .unwrap_or(element)))
}

/// Whether element `element`, or the page's focus, is in a field a page
/// splits into parts, such as a time's hour and minute, or why it can't be
/// read.
fn in_a_keyed_field<D: FnMut(&[String]) -> io::Result<Ran>>(
    page: &mut Page<'_, D>,
    element: Option<u64>,
) -> io::Result<Result<bool, String>> {
    let tree = match element {
        Some(element) => sent!(
            page,
            "Accessibility.getPartialAXTree",
            json!({"backendNodeId": element, "fetchRelatives": true})
        ),
        None => read_tree!(page),
    };
    let Some(nodes) = tree["nodes"].as_array() else {
        return Ok(Err(format!(
            "the page answered {tree}, which is no accessibility tree"
        )));
    };
    let focused = |node: &&Value| {
        node["properties"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|property| property["name"] == "focused" && property["value"]["value"] == true)
    };
    let by_id: HashMap<&str, &Value> = nodes
        .iter()
        .filter_map(|node| Some((node["nodeId"].as_str()?, node)))
        .collect();
    let at = match element {
        Some(element) => nodes
            .iter()
            .find(|node| node["backendDOMNodeId"].as_u64() == Some(element)),
        // The document a focused element is in counts as focused, and comes first.
        None => nodes.iter().rfind(focused),
    };
    // Up through its parents, since the focus is in one of the field's parts.
    let keyed = std::iter::successors(at, |node| {
        node["parentId"]
            .as_str()
            .and_then(|parent| by_id.get(parent).copied())
    })
    .take(nodes.len())
    .any(|node| {
        node["role"]["value"]
            .as_str()
            .is_some_and(|role| KEYED_FIELDS.contains(&role))
    });
    Ok(Ok(keyed))
}

/// The window a call opened for the agent, and what to answer about it. The
/// window's id is `None` when none showed in time.
pub(super) struct Opened {
    pub window: Option<(String, WindowKind)>,
    pub said: String,
}

/// The window of one of `kinds` that agent `seat`'s keyboard is in and that is
/// none of `before`, the windows listed before the call opened it, waiting up
/// to `within` for it.
pub(super) fn showed(
    seat: u32,
    kinds: &[WindowKind],
    before: &[String],
    within: Duration,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
) -> io::Result<Opened> {
    let started = Instant::now();
    loop {
        let windows = match listed(domicile)? {
            Ok(windows) => windows,
            Err(why) => {
                return Ok(Opened {
                    window: None,
                    said: format!("Its window could not be listed: {why}"),
                })
            }
        };
        if let Some(window) = windows.into_iter().find(|window| {
            kinds.contains(&window.kind)
                && window.focused_by.as_deref() == Some(format!("agent-{seat}").as_str())
                && !before.contains(&window.id)
        }) {
            return Ok(Opened {
                said: format!("Opened window {}, {:?}.", window.id, window.title),
                window: Some((window.id, window.kind)),
            });
        }
        if started.elapsed() >= within {
            return Ok(Opened {
                window: None,
                said: format!(
                    "No window of yours showed it within {} s: list_windows lists it once it does.",
                    within.as_secs()
                ),
            });
        }
        std::thread::sleep(ASKS_EVERY);
    }
}

/// [`showed`] for the browser window `open` opened on a page, answering its
/// title once the page loads and has a size.
pub(super) fn opened(
    seat: u32,
    before: &[String],
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
) -> io::Result<Opened> {
    let opened = showed(seat, &[WindowKind::Browser], before, LOADS_WITHIN, domicile)?;
    match &opened.window {
        Some((id, _)) => Ok(Opened {
            said: page_opened(id, domicile)?,
            ..opened
        }),
        None => Ok(opened),
    }
}

/// [`showed`] for the window `open` opened on a file, the browser's or its
/// app's. A page answers as [`opened`]'s does.
pub(super) fn opened_a_file(
    seat: u32,
    before: &[String],
    within: Duration,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
) -> io::Result<Opened> {
    let kinds = [WindowKind::Browser, WindowKind::Native];
    let opened = showed(seat, &kinds, before, within, domicile)?;
    Ok(match &opened.window {
        Some((id, WindowKind::Browser)) => Opened {
            said: page_opened(id, domicile)?,
            ..opened
        },
        Some((_, WindowKind::Native)) => opened,
        None => Opened {
            said: format!(
                "{} An app that was already running may have opened it in a window of the user's.",
                opened.said
            ),
            ..opened
        },
    })
}

/// What to say of browser window `id`, which just opened, once its page loads
/// and has a size.
fn page_opened(
    id: &str,
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
) -> io::Result<String> {
    let mut page = Page {
        window: id.to_string(),
        agent: None,
        view: None,
        domicile,
        title: None,
        hold: None,
    };
    let note = match loaded(&mut page)? {
        Ok(None) => match shows_an_error(&mut page)? {
            Ok(false) => "It loaded.".to_string(),
            Ok(true) => "It did not load: the window shows an error page.".to_string(),
            Err(why) => format!("Whether it loaded could not be read: {why}"),
        },
        Ok(Some(note)) => note,
        Err(why) => format!("Whether it loaded could not be read: {why}"),
    };
    let size = match sized(&mut page)? {
        Ok(true) => String::new(),
        Ok(false) => " The shell has not drawn it, so a click may miss.".to_string(),
        Err(why) => format!(" Its size could not be read: {why}"),
    };
    let title = match listed(page.domicile)? {
        Ok(windows) => windows
            .into_iter()
            .find(|listed| listed.id == id)
            .map_or_else(
                || "closed".to_string(),
                |listed| format!("{:?}", listed.title),
            ),
        Err(why) => format!("its title could not be read: {why}"),
    };
    Ok(format!("Opened browser window {id}, {title}. {note}{size}"))
}

/// The windows `domicile list-windows` lists, or why it lists none.
pub(super) fn listed(
    domicile: &mut impl FnMut(&[String]) -> io::Result<Ran>,
) -> io::Result<Result<Vec<ListedWindow>, String>> {
    let ran = domicile(&["list-windows".to_string(), "--json".to_string()])?;
    if !ran.success {
        return Ok(Err(ran.stderr));
    }
    serde_json::from_str(&ran.stdout).map(Ok).map_err(|why| {
        io::Error::other(format!(
            "domicile list-windows printed {:?}, which is not its windows: {why}",
            ran.stdout
        ))
    })
}

fn carried_out<D: FnMut(&[String]) -> io::Result<Ran>>(
    tool: Browser,
    arguments: &Map<String, Value>,
    element: Option<u64>,
    page: &mut Page<'_, D>,
) -> io::Result<Result<Value, String>> {
    match tool {
        Browser::Snapshot => {
            let listing = match listing_of(arguments) {
                Ok(listing) => listing,
                Err(why) => return Ok(Err(why)),
            };
            let lines = match each_view(arguments) {
                true => outline_of(page, &listing)?,
                false => part_of(page, element, &listing)?,
            };
            Ok(lines.map(|lines| said(true, lines)))
        }
        Browser::Text if page.window == SHELL => Ok(Err(
            "browser_text reads a page, not the shell's own: read it with browser_snapshot"
                .to_string(),
        )),
        Browser::Text => {
            let from = match arguments.get("from") {
                None => 0,
                Some(from) => match from.as_u64() {
                    Some(from) => from as usize,
                    None => return Ok(Err(format!("from is a count of characters, not {from}"))),
                },
            };
            Ok(text_of(page, element, from)?.map(|text| said(true, text)))
        }
        Browser::Find => {
            let (query, role) = match (string(arguments, "query"), string(arguments, "role")) {
                (Ok(query), Ok(role)) => (query.unwrap_or_default(), role),
                (Err(why), _) | (_, Err(why)) => return Ok(Err(why)),
            };
            if query.trim().is_empty() && role.is_none() {
                return Ok(Err(
                    "browser_find takes the words to find in `query`, or a `role`".to_string(),
                ));
            }
            Ok(found_in(page, &query, role.as_deref())?.map(|lines| said(true, lines)))
        }
        Browser::Click => {
            let (button, count, modifiers) = match clicked_with(arguments) {
                Ok(how) => how,
                Err(why) => return Ok(Err(why)),
            };
            let pressed_at = match element {
                Some(element) => match typed_from(page, element)? {
                    Ok(part) => Some(part),
                    Err(why) => return Ok(Err(why)),
                },
                None => None,
            };
            let Place { point, named } =
                match pointed_at(page, "browser_click", arguments, pressed_at)? {
                    Ok(pointed) => pointed,
                    Err(why) => return Ok(Err(why)),
                };
            let named = element.map_or(named, |element| format!("element {element}"));
            if let Err(why) = pressed(page, point, button, count, modifiers)? {
                return Ok(Err(why));
            }
            Ok(Ok(said(true, format!("clicked {named}"))))
        }
        Browser::Hover => {
            let Place {
                point: (x, y),
                named,
            } = match pointed_at(page, "browser_hover", arguments, element)? {
                Ok(pointed) => pointed,
                Err(why) => return Ok(Err(why)),
            };
            sent!(
                page,
                "Input.dispatchMouseEvent",
                json!({"type": "mouseMoved", "x": x, "y": y})
            );
            Ok(Ok(said(true, format!("hovering over {named}"))))
        }
        Browser::Drag => {
            let (modifiers, scale) = match held_at_scale(page, arguments)? {
                Ok(read) => read,
                Err(why) => return Ok(Err(why)),
            };
            let ((x1, y1), (x2, y2)) = match (pair(arguments, "from"), pair(arguments, "to")) {
                (Ok(from), Ok(to)) => (
                    (from.0 / scale, from.1 / scale),
                    (to.0 / scale, to.1 / scale),
                ),
                (Err(why), _) | (_, Err(why)) => return Ok(Err(why)),
            };
            let moved = with_modifiers(json!({"type": "mouseMoved", "x": x1, "y": y1}), modifiers);
            sent!(page, "Input.dispatchMouseEvent", moved);
            let press = with_modifiers(
                json!({"type": "mousePressed", "x": x1, "y": y1, "button": "left", "buttons": 1, "clickCount": 1}),
                modifiers,
            );
            sent!(page, "Input.dispatchMouseEvent", press);
            // In steps, so a page that follows the pointer sees it travel.
            for step in 1..=DRAG_STEPS {
                let along = f64::from(step) / f64::from(DRAG_STEPS);
                let moved = with_modifiers(
                    json!({"type": "mouseMoved", "x": x1 + (x2 - x1) * along, "y": y1 + (y2 - y1) * along, "button": "left", "buttons": 1}),
                    modifiers,
                );
                sent!(page, "Input.dispatchMouseEvent", moved);
            }
            let released = with_modifiers(
                json!({"type": "mouseReleased", "x": x2, "y": y2, "button": "left", "buttons": 0, "clickCount": 1}),
                modifiers,
            );
            sent!(page, "Input.dispatchMouseEvent", released);
            Ok(Ok(said(true, "dragged".to_string())))
        }
        Browser::Scroll => {
            let (modifiers, scale) = match held_at_scale(page, arguments)? {
                Ok(read) => read,
                Err(why) => return Ok(Err(why)),
            };
            let ((x, y), (dx, dy)) = match (pair(arguments, "at"), pair(arguments, "by")) {
                (Ok(at), Ok(by)) => ((at.0 / scale, at.1 / scale), (by.0 / scale, by.1 / scale)),
                (Err(why), _) | (_, Err(why)) => return Ok(Err(why)),
            };
            let wheel = with_modifiers(
                json!({"type": "mouseWheel", "x": x, "y": y, "deltaX": dx, "deltaY": dy}),
                modifiers,
            );
            sent!(page, "Input.dispatchMouseEvent", wheel);
            Ok(Ok(said(true, "scrolled".to_string())))
        }
        Browser::Type => {
            let text = match string(arguments, "text") {
                Ok(Some(text)) => text,
                Ok(None) => return Ok(Err("browser_type takes text".to_string())),
                Err(why) => return Ok(Err(why)),
            };
            let keyed = match in_a_keyed_field(page, element)? {
                Ok(keyed) => keyed,
                Err(why) => return Ok(Err(why)),
            };
            if let Some(element) = element {
                let focused = if keyed {
                    match first_part(page, element)? {
                        Ok(part) => part,
                        Err(why) => return Ok(Err(why)),
                    }
                } else {
                    element
                };
                sent!(page, "DOM.focus", json!({"backendNodeId": focused}));
            }
            if !keyed {
                sent!(page, "Input.insertText", json!({"text": text}));
                return Ok(Ok(said(true, "typed".to_string())));
            }
            // A key for each character, as a hand types: a field in parts
            // takes no inserted text.
            for character in text.chars() {
                let key = character.to_string();
                sent!(
                    page,
                    "Input.dispatchKeyEvent",
                    json!({"type": "keyDown", "key": key, "text": key})
                );
                sent!(
                    page,
                    "Input.dispatchKeyEvent",
                    json!({"type": "keyUp", "key": key})
                );
            }
            Ok(Ok(said(
                true,
                "typed, a key for each character".to_string(),
            )))
        }
        Browser::Key => {
            let modifiers = match modifiers_held(arguments) {
                Ok(modifiers) => modifiers,
                Err(why) => return Ok(Err(why)),
            };
            let named = string(arguments, "key").ok().flatten();
            let Some((key, code, vk, text)) =
                named.as_deref().and_then(|named| keyed(named, modifiers))
            else {
                return Ok(Err(format!(
                    "browser_key takes a letter, a digit or one of {}",
                    KEYS.iter().map(|key| key.0).collect::<Vec<_>>().join(", ")
                )));
            };
            let mut down =
                json!({"type": "keyDown", "key": key, "code": code, "windowsVirtualKeyCode": vk});
            if let Some(text) = text {
                down["text"] = json!(text);
            }
            // Each modifier goes down before the key and up after it, holding
            // those pressed before it, as a hand presses a chord.
            let mut mask = 0;
            for &(_, bit, modifier, modifier_code, modifier_vk) in &MODIFIERS {
                if modifiers & bit != 0 {
                    mask |= bit;
                    sent!(
                        page,
                        "Input.dispatchKeyEvent",
                        json!({"type": "keyDown", "key": modifier, "code": modifier_code, "windowsVirtualKeyCode": modifier_vk, "modifiers": mask})
                    );
                }
            }
            sent!(
                page,
                "Input.dispatchKeyEvent",
                with_modifiers(down, modifiers)
            );
            let up =
                json!({"type": "keyUp", "key": key, "code": code, "windowsVirtualKeyCode": vk});
            sent!(
                page,
                "Input.dispatchKeyEvent",
                with_modifiers(up, modifiers)
            );
            for &(_, bit, modifier, modifier_code, modifier_vk) in MODIFIERS.iter().rev() {
                if modifiers & bit != 0 {
                    mask &= !bit;
                    let up = json!({"type": "keyUp", "key": modifier, "code": modifier_code, "windowsVirtualKeyCode": modifier_vk});
                    sent!(page, "Input.dispatchKeyEvent", with_modifiers(up, mask));
                }
            }
            Ok(Ok(said(
                true,
                format!("pressed {}", chord(modifiers, &key)),
            )))
        }
        Browser::Navigate => {
            let (url, go) = match (string(arguments, "url"), string(arguments, "go")) {
                (Ok(url), Ok(go)) => (url, go),
                (Err(why), _) | (_, Err(why)) => return Ok(Err(why)),
            };
            let url = match (url, go) {
                (Some(url), None) => url,
                (None, Some(go)) => return gone_to(page, &go),
                _ => {
                    return Ok(Err(
                        "browser_navigate takes a url, or a way to go".to_string()
                    ))
                }
            };
            let navigated = sent!(page, "Page.navigate", json!({"url": url}));
            if let Some(why) = navigated["errorText"]
                .as_str()
                .filter(|why| !why.is_empty())
            {
                return Ok(Err(format!("{url} did not load: {why}")));
            }
            Ok(loaded(page)?.map(|note| match note {
                None => said(true, format!("loaded {url}")),
                Some(note) => said(true, format!("loading {url}. {note}")),
            }))
        }
        Browser::ChooseFiles => {
            let cancel = match arguments.get("cancel") {
                None => false,
                Some(Value::Bool(cancel)) => *cancel,
                Some(other) => return Ok(Err(format!("cancel is true or false, not {other}"))),
            };
            let paths = match arguments.get("paths") {
                None => None,
                Some(Value::Array(paths)) => match paths
                    .iter()
                    .map(|path| path.as_str().filter(|path| path.starts_with('/')))
                    .collect::<Option<Vec<_>>>()
                {
                    Some(paths) => Some(paths),
                    None => return Ok(Err("paths are absolute paths, as strings".to_string())),
                },
                Some(other) => return Ok(Err(format!("paths is a list of paths, not {other}"))),
            };
            match (paths, cancel) {
                (Some(paths), false) => {
                    sent!(page, "Domicile.chooseFiles", json!({"files": paths}));
                    Ok(Ok(said(
                        true,
                        format!("gave the page {} path(s)", paths.len()),
                    )))
                }
                (None, true) => {
                    sent!(page, "Domicile.chooseFiles", json!({"cancel": true}));
                    Ok(Ok(said(true, "canceled the file chooser".to_string())))
                }
                _ => Ok(Err(
                    "browser_choose_files takes paths, or cancel: true".to_string()
                )),
            }
        }
        Browser::Evaluate => {
            let expression = match string(arguments, "expression") {
                Ok(Some(expression)) => expression,
                Ok(None) => return Ok(Err("browser_eval takes an expression".to_string())),
                Err(why) => return Ok(Err(why)),
            };
            // The shell's page holds what it shows of private windows, which
            // script would read past the marks the other tools keep.
            if page.window == SHELL {
                match page.listed()? {
                    Ok(windows) if windows.iter().any(|window| window.private) => {
                        return Ok(Err(
                            "browser_eval in the shell is refused while a private window is open"
                                .to_string(),
                        ))
                    }
                    Ok(_) => {}
                    Err(why) => return Ok(Err(why)),
                }
            }
            let ran = sent!(
                page,
                "Runtime.evaluate",
                json!({"expression": expression, "returnByValue": true, "awaitPromise": true})
            );
            if let Some(thrown) = ran.get("exceptionDetails") {
                let exception = &thrown["exception"];
                let why = match (exception["description"].as_str(), exception.get("value")) {
                    (Some(description), _) => description.to_string(),
                    // A thrown string or other value that is not an Error.
                    (None, Some(value)) => value.to_string(),
                    (None, None) => thrown["text"].as_str().unwrap_or("it threw").to_string(),
                };
                return Ok(Err(format!("The script threw: {why}")));
            }
            let result = &ran["result"];
            let value = match result.get("value") {
                Some(value) => value.to_string(),
                // undefined, and what JSON can't hold, such as a function,
                // come back described rather than as a value.
                None => result["description"]
                    .as_str()
                    .or_else(|| result["type"].as_str())
                    .unwrap_or("undefined")
                    .to_string(),
            };
            Ok(Ok(said(true, cut_value(value))))
        }
        Browser::Screenshot => {
            let mut params = json!({"format": "webp", "quality": 70});
            if let Some(area) = arguments.get("area") {
                let metrics = sent!(page, "Page.getLayoutMetrics", json!({}));
                match clip_of(area, &metrics) {
                    Ok(clip) => params["clip"] = clip,
                    Err(why) => return Ok(Err(why)),
                }
            }
            let shot = sent!(page, "Page.captureScreenshot", params);
            let Some(data) = shot["data"].as_str() else {
                return Ok(Err("the page answered no image".to_string()));
            };
            Ok(Ok(json!({
                "content": [{"type": "image", "data": data, "mimeType": "image/webp"}],
                "isError": false,
            })))
        }
    }
}

/// `value` cut to [`MOST_ANSWER`] characters, saying so when it was.
fn cut_value(value: String) -> String {
    match value.char_indices().nth(MOST_ANSWER) {
        None => value,
        Some((end, _)) => format!(
            "{}\n(cut at {MOST_ANSWER} characters: answer a smaller part of it)",
            &value[..end]
        ),
    }
}

/// Argument `area` of a screenshot, `[x, y, width, height]` in the pixels of
/// the whole page's, as Page.captureScreenshot's `clip`: in CSS pixels from
/// the top left of the document, which `metrics`, Page.getLayoutMetrics's
/// answer, says how far the page is scrolled from.
fn clip_of(area: &Value, metrics: &Value) -> Result<Value, String> {
    let sides: Option<Vec<f64>> = area
        .as_array()
        .and_then(|sides| sides.iter().map(Value::as_f64).collect());
    let Some([x, y, width, height]) = sides.as_deref() else {
        return Err(format!("area is [x, y, width, height], not {area}"));
    };
    let scale = scale_of(metrics)?;
    let viewport = |side: &str| {
        metrics["cssVisualViewport"][side]
            .as_f64()
            .ok_or_else(|| format!("the page answered no viewport {side}: {metrics}"))
    };
    let (across, down) = (viewport("clientWidth")?, viewport("clientHeight")?);
    let (left, top) = (x / scale, y / scale);
    let (width, height) = (width / scale, height / scale);
    if left < 0.0
        || top < 0.0
        || width <= 0.0
        || height <= 0.0
        || left + width > across
        || top + height > down
    {
        return Err(format!(
            "area {area} is not within the page's screenshot, {} by {} pixels",
            (across * scale).round(),
            (down * scale).round()
        ));
    }
    Ok(json!({
        "x": viewport("pageX")? + left,
        "y": viewport("pageY")? + top,
        "width": width,
        "height": height,
        "scale": 1,
    }))
}

/// Goes `go`, back, forward or to the same page again, and answers once the
/// page loads. The engine refuses the shell's page.
fn gone_to<D: FnMut(&[String]) -> io::Result<Ran>>(
    page: &mut Page<'_, D>,
    go: &str,
) -> io::Result<Result<Value, String>> {
    let step = match go {
        "back" => -1,
        "forward" => 1,
        "reload" => {
            sent!(page, "Page.reload", json!({}));
            return Ok(loaded(page)?.map(|note| said(true, after("reloaded".to_string(), note))));
        }
        other => return Ok(Err(format!("go is back, forward or reload, not {other}"))),
    };
    let history = sent!(page, "Page.getNavigationHistory", json!({}));
    let (Some(current), Some(entries)) = (
        history["currentIndex"].as_i64(),
        history["entries"].as_array(),
    ) else {
        return Ok(Err(format!(
            "the page answered {history}, which is no history"
        )));
    };
    let Some(entry) = usize::try_from(current + step)
        .ok()
        .and_then(|index| entries.get(index))
    else {
        return Ok(Err(format!("there is no page to go {go} to")));
    };
    let url = entry["url"].as_str().unwrap_or("a page with no address");
    sent!(
        page,
        "Page.navigateToHistoryEntry",
        json!({"entryId": entry["id"]})
    );
    Ok(loaded(page)?.map(|note| said(true, after(format!("went {go} to {url}"), note))))
}

/// `did`, then `note` if there is one.
fn after(did: String, note: Option<String>) -> String {
    match note {
        Some(note) => format!("{did}. {note}"),
        None => did,
    }
}

/// A place on a page that a tool points at.
struct Place {
    /// In the page's CSS pixels, as Input.dispatchMouseEvent takes them.
    point: (f64, f64),
    /// How the tool's answer names it.
    named: String,
}

/// Where `tool` points: the middle of `element`, scrolled into view, or point
/// `at` of the page.
fn pointed_at<D: FnMut(&[String]) -> io::Result<Ran>>(
    page: &mut Page<'_, D>,
    tool: &str,
    arguments: &Map<String, Value>,
    element: Option<u64>,
) -> io::Result<Result<Place, String>> {
    let Some(element) = element else {
        let Some(at) = arguments.get("at") else {
            return Ok(Err(format!(
                "{tool} takes the ref of an element, or a point `at`"
            )));
        };
        let (x, y) = match pair(arguments, "at") {
            Ok(point) => point,
            Err(why) => return Ok(Err(why)),
        };
        return Ok(page.scale()?.map(|scale| Place {
            point: (x / scale, y / scale),
            named: format!("at {at}"),
        }));
    };
    let node = json!({"backendNodeId": element});
    sent!(page, "DOM.scrollIntoViewIfNeeded", node.clone());
    let quads = sent!(page, "DOM.getContentQuads", node);
    Ok(middle(&quads)
        .map(|point| Place {
            point,
            named: format!("element {element}"),
        })
        .ok_or_else(|| {
            format!("element {element} has no box on the page to point at; it may be hidden")
        }))
}

/// How many moves a drag takes between its ends.
const DRAG_STEPS: u32 = 8;

/// Argument `button`, `count` and `modifiers`: the button a click presses,
/// how many times, and the keys it holds.
fn clicked_with(arguments: &Map<String, Value>) -> Result<(&'static str, u32, u32), String> {
    let button = match string(arguments, "button")?.as_deref() {
        None | Some("left") => "left",
        Some("right") => "right",
        Some("middle") => "middle",
        Some(other) => return Err(format!("button is left, right or middle, not {other}")),
    };
    let count = match arguments.get("count") {
        None => 1,
        Some(_) => match number(arguments, "count")? {
            1.0 => 1,
            2.0 => 2,
            3.0 => 3,
            other => return Err(format!("count is 1, 2 or 3, not {other}")),
        },
    };
    Ok((button, count, modifiers_held(arguments)?))
}

/// Argument `modifiers` of a drag or a wheel, read before the page is asked
/// anything, then the page's scale.
fn held_at_scale<D: FnMut(&[String]) -> io::Result<Ran>>(
    page: &mut Page<'_, D>,
    arguments: &Map<String, Value>,
) -> io::Result<Result<(u32, f64), String>> {
    let modifiers = match modifiers_held(arguments) {
        Ok(modifiers) => modifiers,
        Err(why) => return Ok(Err(why)),
    };
    Ok(page.scale()?.map(|scale| (modifiers, scale)))
}

/// A click of `button` at `(x, y)` in the page's CSS pixels, `count` times,
/// holding `modifiers`: a move there, then a press and a release for each
/// click, each counting the clicks so far, so the page sees a double or
/// triple click. A click by ref and one at a point both press here.
fn pressed<D: FnMut(&[String]) -> io::Result<Ran>>(
    page: &mut Page<'_, D>,
    (x, y): (f64, f64),
    button: &str,
    count: u32,
    modifiers: u32,
) -> io::Result<Result<(), String>> {
    let moved = with_modifiers(json!({"type": "mouseMoved", "x": x, "y": y}), modifiers);
    sent!(page, "Input.dispatchMouseEvent", moved);
    for click in 1..=count {
        for kind in ["mousePressed", "mouseReleased"] {
            let event = with_modifiers(
                json!({"type": kind, "x": x, "y": y, "button": button, "buttons": held(button, kind), "clickCount": click}),
                modifiers,
            );
            sent!(page, "Input.dispatchMouseEvent", event);
        }
    }
    Ok(Ok(()))
}

/// The buttons held during a `kind` of `button`, as CDP's bit mask: held
/// while pressed, none once released.
fn held(button: &str, kind: &str) -> u32 {
    match (kind, button) {
        ("mouseReleased", _) => 0,
        (_, "right") => 2,
        (_, "middle") => 4,
        _ => 1,
    }
}

/// The keys a click or a key press holds, in the order `browser_key` presses
/// them: each one's name in argument `modifiers`, its bit in
/// Input.dispatchMouseEvent's and Input.dispatchKeyEvent's `modifiers`, and
/// the key, its code and its Windows virtual key code `browser_key` presses.
const MODIFIERS: [(&str, u32, &str, &str, u32); 4] = [
    ("alt", 1, "Alt", "AltLeft", 18),
    ("ctrl", 2, "Control", "ControlLeft", 17),
    ("meta", 4, "Meta", "MetaLeft", 91),
    ("shift", SHIFT, "Shift", "ShiftLeft", 16),
];

/// Shift's bit in `MODIFIERS`: the one modifier a key types with.
const SHIFT: u32 = 8;

/// The schema of argument `modifiers`, keys held during `during`.
fn held_schema(during: &str) -> Value {
    json!({"type": "array", "items": {"type": "string", "enum": MODIFIERS.iter().map(|modifier| modifier.0).collect::<Vec<_>>()}, "description": format!("Keys held during {during}. Left out, none.")})
}

/// Argument `modifiers`: the keys held during a click or a key press, as
/// CDP's bit mask. Left out, none.
fn modifiers_held(arguments: &Map<String, Value>) -> Result<u32, String> {
    match arguments.get("modifiers") {
        None => Ok(0),
        Some(Value::Array(named)) => named.iter().try_fold(0, |mask: u32, name| {
            MODIFIERS
                .iter()
                .find(|known| Some(known.0) == name.as_str())
                .map(|known| mask | known.1)
                .ok_or_else(|| format!("{name} is not alt, ctrl, meta or shift"))
        }),
        Some(other) => Err(format!("modifiers is a list of keys, not {other}")),
    }
}

/// Input.dispatchMouseEvent's or Input.dispatchKeyEvent's params `event`,
/// holding `modifiers` if any: none is the method's default, so a plain
/// click or key sends no `modifiers`.
fn with_modifiers(mut event: Value, modifiers: u32) -> Value {
    if modifiers != 0 {
        event["modifiers"] = json!(modifiers);
    }
    event
}

/// The key `browser_key` presses for argument `key` `named`, holding
/// `modifiers`: its key, its code, its Windows virtual key code, and the text
/// it types, if any. A letter is named in either case and is upper case
/// with Shift held. Alt, Ctrl or Meta held makes the press a shortcut, which
/// types nothing. None when `named` is no letter, digit or key of `KEYS`.
fn keyed(named: &str, modifiers: u32) -> Option<(String, String, u32, Option<String>)> {
    let shortcut = modifiers & !SHIFT != 0;
    let shifted = modifiers & SHIFT != 0;
    let (key, code, vk, text) =
        if let Some(&(name, code, vk, text)) = KEYS.iter().find(|known| known.0 == named) {
            (
                // Every other key's DOM name is its name here.
                if name == "Space" { " " } else { name }.to_string(),
                code.to_string(),
                vk,
                text.map(str::to_string),
            )
        } else {
            let mut chars = named.chars();
            let (Some(only), None) = (chars.next(), chars.next()) else {
                return None;
            };
            if only.is_ascii_alphabetic() {
                let upper = only.to_ascii_uppercase();
                let key = if shifted {
                    upper
                } else {
                    only.to_ascii_lowercase()
                };
                (
                    key.to_string(),
                    format!("Key{upper}"),
                    u32::from(upper),
                    Some(key.to_string()),
                )
            } else if only.is_ascii_digit() {
                (
                    only.to_string(),
                    format!("Digit{only}"),
                    u32::from(only),
                    Some(only.to_string()),
                )
            } else {
                return None;
            }
        };
    Some((key, code, vk, text.filter(|_| !shortcut)))
}

/// A chord as `browser_key` answers it: the modifiers held, then the key,
/// such as ctrl+a.
fn chord(modifiers: u32, key: &str) -> String {
    MODIFIERS
        .iter()
        .filter(|modifier| modifiers & modifier.1 != 0)
        .map(|modifier| modifier.0)
        .chain([if key == " " { "Space" } else { key }])
        .collect::<Vec<_>>()
        .join("+")
}

/// The keys `browser_key` presses: the key's name, its code, its Windows
/// virtual key code, and the text it types, if any.
const KEYS: [(&str, &str, u32, Option<&str>); 14] = [
    ("Enter", "Enter", 13, Some("\r")),
    ("Tab", "Tab", 9, None),
    ("Escape", "Escape", 27, None),
    ("Backspace", "Backspace", 8, None),
    ("Delete", "Delete", 46, None),
    ("Space", "Space", 32, Some(" ")),
    ("ArrowUp", "ArrowUp", 38, None),
    ("ArrowDown", "ArrowDown", 40, None),
    ("ArrowLeft", "ArrowLeft", 37, None),
    ("ArrowRight", "ArrowRight", 39, None),
    ("Home", "Home", 36, None),
    ("End", "End", 35, None),
    ("PageUp", "PageUp", 33, None),
    ("PageDown", "PageDown", 34, None),
];

/// The view a tool acts in and the element argument `ref` names, if given.
/// A ref from a view, `<view>:<element>`, names its view; argument `view`
/// names one for a tool given no ref.
pub(super) fn aimed(
    arguments: &Map<String, Value>,
) -> Result<(Option<String>, Option<u64>), String> {
    let view = string(arguments, "view")?;
    let not_a_ref =
        |element: &Value| format!("ref is an element's ref from browser_snapshot, not {element}");
    let (in_view, element) = match arguments.get("ref") {
        None => (None, None),
        Some(Value::Number(element)) => (
            None,
            Some(
                element
                    .as_u64()
                    .ok_or_else(|| not_a_ref(&Value::Number(element.clone())))?,
            ),
        ),
        Some(Value::String(said)) => {
            let (in_view, element) = match said.split_once(':') {
                Some((in_view, element)) => (Some(in_view.to_string()), element),
                None => (None, said.as_str()),
            };
            let element = element
                .parse()
                .map_err(|_| not_a_ref(&Value::String(said.clone())))?;
            (in_view, Some(element))
        }
        Some(other) => return Err(not_a_ref(other)),
    };
    match (in_view, view) {
        (Some(in_view), Some(view)) if in_view != view => Err(format!(
            "ref {in_view}:{} is in view {in_view}, not view {view}",
            element.expect("a ref names its view")
        )),
        (Some(in_view), _) => Ok((Some(in_view), element)),
        (None, view) => Ok((view, element)),
    }
}

/// The middle of the first quad DOM.getContentQuads answers, in the page's
/// CSS pixels, as Input.dispatchMouseEvent takes them.
fn middle(quads: &Value) -> Option<(f64, f64)> {
    let quad: Vec<f64> = quads["quads"]
        .get(0)?
        .as_array()?
        .iter()
        .map(Value::as_f64)
        .collect::<Option<_>>()?;
    let [x1, y1, x2, y2, x3, y3, x4, y4] = quad.as_slice() else {
        return None;
    };
    Some(((x1 + x2 + x3 + x4) / 4.0, (y1 + y2 + y3 + y4) / 4.0))
}

/// Roles that only group others, which a snapshot leaves out unless named.
const GROUPING: [&str; 4] = ["generic", "none", "presentation", "LineBreak"];

/// Accessibility.getFullAXTree's nodes as an outline indented from `depth`,
/// one element a line: its role, name, ref after `prefix`, value and states.
/// Ignored and unnamed grouping nodes give their place to their children, and
/// text that repeats its parent's name is left out, as are the text boxes
/// that split a text's name into lines, and what `listing` leaves out. Past
/// its limit of elements, or [`MOST_ANSWER`] bytes, a line says it was cut.
///
/// What `marks` holds is left out: one line for each element marked, and
/// [`HIDDEN`] for any name or value that says what one holds.
fn outline(
    tree: &Value,
    listing: &Listing,
    depth: usize,
    prefix: &str,
    marks: &PrivateMarks,
) -> String {
    outline_from(tree, None, listing, depth, prefix, marks)
        .expect("a whole tree starts at its root")
}

/// What an outline lists of the elements it reads.
struct Listing {
    /// How many elements it leaves out first.
    from: usize,
    /// Whether it lists only what [`takes_input`].
    interactive: bool,
    /// How many levels of elements it lists, or all of them.
    levels: Option<usize>,
    /// The most elements it lists.
    limit: usize,
}

impl Default for Listing {
    fn default() -> Self {
        Self {
            from: 0,
            interactive: false,
            levels: None,
            limit: MOST,
        }
    }
}

/// Arguments `from`, `interactive`, `depth` and `limit` of a snapshot.
fn listing_of(arguments: &Map<String, Value>) -> Result<Listing, String> {
    let count = |name: &str, least: u64, most: u64| match arguments.get(name) {
        None => Ok(None),
        Some(given) => given
            .as_u64()
            .filter(|count| (least..=most).contains(count))
            .map(|count| Some(count as usize))
            .ok_or_else(|| match most {
                u64::MAX => format!("{name} is a whole number from {least}, not {given}"),
                _ => format!("{name} is a whole number from {least} to {most}, not {given}"),
            }),
    };
    Ok(Listing {
        from: count("from", 0, u64::MAX)?.unwrap_or(0),
        interactive: match arguments.get("interactive") {
            None => false,
            Some(Value::Bool(interactive)) => *interactive,
            Some(other) => return Err(format!("interactive is true or false, not {other}")),
        },
        levels: count("depth", 1, u64::MAX)?,
        limit: count("limit", 1, MOST as u64)?.unwrap_or(MOST),
    })
}

/// Roles of the elements a click or a key works, which a snapshot of the
/// interactive ones lists even when disabled.
const INTERACTIVE: [&str; 17] = [
    "button",
    "checkbox",
    "combobox",
    "link",
    "listbox",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "option",
    "radio",
    "searchbox",
    "slider",
    "spinbutton",
    "switch",
    "tab",
    "textbox",
    "treeitem",
];

/// Whether `node` is a link, button, field or the like, by its role or because
/// it takes the focus. A page's own root takes the focus too, and is left out.
fn takes_input(node: &Value) -> bool {
    let role = node["role"]["value"].as_str().unwrap_or("");
    let focusable = || {
        node["properties"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|property| property["name"] == "focusable" && property["value"]["value"] == true)
    };
    INTERACTIVE.contains(&role) || (role != "RootWebArea" && focusable())
}

/// [`outline`] of element `start` and what it holds, or of the whole tree,
/// or nothing when the tree holds no element `start`.
fn outline_from(
    tree: &Value,
    start: Option<u64>,
    listing: &Listing,
    depth: usize,
    prefix: &str,
    marks: &PrivateMarks,
) -> Option<String> {
    let nodes: Vec<&Value> = tree["nodes"]
        .as_array()
        .map_or(Vec::new(), |nodes| nodes.iter().collect());
    let by_id: std::collections::HashMap<&str, &Value> = nodes
        .iter()
        .filter_map(|node| Some((node["nodeId"].as_str()?, *node)))
        .collect();
    let root = match start {
        None => nodes.first().copied(),
        Some(start) => Some(
            *nodes
                .iter()
                .find(|node| node["backendDOMNodeId"].as_u64() == Some(start))?,
        ),
    };
    let from = listing.from;
    let mut outline = Outline {
        lines: String::new(),
        listing,
        ends: listing.levels.map(|levels| depth + levels),
        listed: 0,
        deeper: false,
        cut: false,
    };
    if let Some(root) = root {
        write_nodes(root, &by_id, depth, prefix, marks, &mut outline);
    }
    // One that lists nothing says so, unless what it holds is hidden as
    // private.
    let empty = root.is_some() && outline.listed == 0 && outline.lines.is_empty();
    if empty && listing.interactive {
        let within = match (start, prefix.strip_suffix(':')) {
            (Some(start), _) => format!("element {prefix}{start}"),
            (None, Some(view)) => format!("view {view}"),
            (None, None) => "the page".to_string(),
        };
        outline.lines.push_str(&format!(
            "… {within} holds no link, button, field or other element that takes the focus\n"
        ));
        return Some(outline.lines);
    }
    if let Some(start) = start.filter(|_| empty) {
        outline.lines.push_str(&format!(
            "… element {prefix}{start} lists nothing: it holds no text or element a snapshot shows\n"
        ));
        return Some(outline.lines);
    }
    if outline.cut {
        let view = match prefix.strip_suffix(':') {
            Some(view) => format!(" and view {view}"),
            None => String::new(),
        };
        let others = match start.is_some()
            || listing.interactive
            || listing.levels.is_some()
            || listing.limit != MOST
        {
            true => ", its other arguments the same",
            false => "",
        };
        outline.lines.push_str(&format!(
            "… cut after {} elements: read on with browser_snapshot's from {}{view}{others}\n",
            outline.listed - from,
            outline.listed
        ));
    } else if from > 0 && outline.listed <= from {
        outline.lines.push_str(&format!(
            "… it holds {} elements, so none from {from}\n",
            outline.listed
        ));
    }
    Some(outline.lines)
}

/// An outline as it is written.
struct Outline<'a> {
    lines: String,
    listing: &'a Listing,
    /// The depth it lists no element at or below, if any.
    ends: Option<usize>,
    /// How many elements it came to, those left out first included.
    listed: usize,
    /// Whether it left out an element below the depth it ends at, since the
    /// last element there was written.
    deeper: bool,
    /// Whether it stopped at its limit of elements or [`MOST_ANSWER`] bytes
    /// with elements left.
    cut: bool,
}

/// What is left to do of an outline.
enum Line<'a> {
    /// Write this node, at this depth in one of this name.
    Write(&'a Value, usize, Rc<str>),
    /// Mark the element written last as holding more, when the outline is
    /// still this long and left out what it holds.
    EndElement(usize),
}

/// Writes `root` and what it holds to `outline`. The lines left are a list, as
/// a page can nest more elements than a stack holds calls.
fn write_nodes<'a>(
    root: &'a Value,
    by_id: &HashMap<&str, &'a Value>,
    depth: usize,
    prefix: &str,
    marks: &PrivateMarks,
    outline: &mut Outline<'_>,
) {
    let mut written = HashSet::new();
    let mut left = vec![Line::Write(root, depth, "".into())];
    while let Some(line) = left.pop() {
        match line {
            Line::EndElement(holds_from) => {
                // The last level's elements hold lines of none, only what was
                // left out.
                if outline.deeper && outline.lines.len() == holds_from {
                    outline.lines.pop();
                    outline.lines.push_str(" …\n");
                    outline.deeper = false;
                }
            }
            Line::Write(node, _, _) if outline.cut || !written.insert(std::ptr::from_ref(node)) => {
            }
            Line::Write(node, depth, parent_name) => {
                let before = outline.lines.len();
                let (depth, name) =
                    match write_node(node, by_id, depth, &parent_name, prefix, marks, outline) {
                        Below::Nothing => continue,
                        Below::Named(name) => (depth + 1, name.into()),
                        Below::InPlace => (depth, parent_name),
                    };
                if outline.lines.len() > before {
                    outline.deeper = false;
                    left.push(Line::EndElement(outline.lines.len()));
                }
                let children = node["childIds"].as_array().into_iter().flatten().rev();
                for child in children.filter_map(|id| by_id.get(id.as_str()?)) {
                    left.push(Line::Write(child, depth, Rc::clone(&name)));
                }
            }
        }
    }
}

/// Where what a node holds goes in an outline.
enum Below {
    Nothing,
    /// A step in from the node, which has this name.
    Named(String),
    /// Where the node would have been, as it is left out.
    InPlace,
}

fn write_node(
    node: &Value,
    by_id: &HashMap<&str, &Value>,
    depth: usize,
    parent_name: &str,
    prefix: &str,
    marks: &PrivateMarks,
    outline: &mut Outline<'_>,
) -> Below {
    let below = outline.ends.is_some_and(|ends| depth >= ends);
    if node["backendDOMNodeId"]
        .as_u64()
        .is_some_and(|element| marks.nodes.contains(&element))
    {
        if below {
            outline.deeper = true;
            return Below::Nothing;
        }
        outline.lines.push_str(&"  ".repeat(depth));
        outline.lines.push_str(&format!("- {HIDDEN}\n"));
        return Below::Nothing;
    }
    let role = node["role"]["value"].as_str().unwrap_or("");
    let name = marks.unless_private(node["name"]["value"].as_str().unwrap_or(""));
    let ignored = node["ignored"].as_bool().unwrap_or(false);
    let shown = !ignored
        && role != "InlineTextBox"
        && match outline.listing.interactive {
            true => takes_input(node),
            false => {
                !(name.is_empty() && GROUPING.contains(&role))
                    && !(role == "StaticText" && (name.is_empty() || name == parent_name))
            }
        };
    if shown && below {
        outline.deeper = true;
        return Below::Nothing;
    }
    if shown
        && (outline.listed >= outline.listing.from.saturating_add(outline.listing.limit)
            || outline.lines.len() >= MOST_ANSWER)
    {
        outline.cut = true;
        return Below::Nothing;
    }
    if shown {
        outline.listed += 1;
    }
    // One left out still gives its children their place below it.
    let written = shown && outline.listed > outline.listing.from;
    let listing = outline.listing;
    let lines = &mut outline.lines;
    if written {
        lines.push_str(&"  ".repeat(depth));
        lines.push_str("- ");
        lines.push_str(role);
        let value = node["value"]["value"].as_str().unwrap_or("");
        // The words it holds aren't listed, so one with no name says them.
        let said = match listing.interactive && name.is_empty() && value.is_empty() {
            true => words_in(node, by_id, marks),
            false => name.clone(),
        };
        if !said.is_empty() {
            lines.push_str(&format!(" {:?}", shortened(&said)));
        }
        if let Some(element) = node["backendDOMNodeId"].as_u64() {
            lines.push_str(&format!(" [ref={prefix}{element}]"));
        }
        if !value.is_empty() {
            let value = marks.unless_private(value);
            lines.push_str(&format!(" value={:?}", shortened(&value)));
        }
        for property in node["properties"].as_array().into_iter().flatten() {
            let state = property["name"].as_str().unwrap_or("");
            let value = &property["value"]["value"];
            match state {
                "focused" | "disabled" | "required" | "readonly" | "modal" if value == true => {
                    lines.push(' ');
                    lines.push_str(state);
                }
                // A token: "true", or what is wrong, such as "spelling".
                "invalid" if value.as_str().is_some_and(|value| value != "false") => {
                    lines.push_str(" invalid");
                }
                "checked" | "pressed" | "expanded" | "selected" => {
                    lines.push_str(&format!(" {state}={value}"));
                }
                _ => {}
            }
        }
        lines.push('\n');
    }
    if shown {
        Below::Named(name)
    } else {
        Below::InPlace
    }
}

/// The words `node` holds, on one line, less those of the elements in it that
/// [`takes_input`], which have lines of their own, and what `marks` holds.
fn words_in(
    node: &Value,
    by_id: &std::collections::HashMap<&str, &Value>,
    marks: &PrivateMarks,
) -> String {
    let mut words = String::new();
    // The nodes left to read, the next one last, each starting on a new word
    // or running on.
    let mut unread = vec![(node, false)];
    let mut read = HashSet::new();
    while let Some((next, starts)) = unread.pop() {
        if !read.insert(std::ptr::from_ref(next)) {
            continue;
        }
        if starts {
            words.push(' ');
        }
        if next["backendDOMNodeId"]
            .as_u64()
            .is_some_and(|element| marks.nodes.contains(&element))
        {
            continue;
        }
        let role = next["role"]["value"].as_str().unwrap_or("");
        if role == "StaticText" {
            words.push_str(&marks.unless_private(next["name"]["value"].as_str().unwrap_or("")));
            continue;
        }
        if !std::ptr::eq(next, node) && takes_input(next) {
            continue;
        }
        for child in next["childIds"].as_array().into_iter().flatten().rev() {
            if let Some(child) = child.as_str().and_then(|id| by_id.get(id)) {
                let role = child["role"]["value"].as_str().unwrap_or("");
                unread.push((child, !INLINE.contains(&role)));
            }
        }
    }
    let words = words.split_whitespace().collect::<Vec<_>>().join(" ");
    marks.unless_private(&words)
}

/// The attribute the shell marks what it shows of a private window with, as
/// `kPrivateAttribute` in the engine's `components/domicile/browser/
/// private_areas.h` names it.
const PRIVATE_MARK: &str = "data-domicile-private";

/// What a snapshot of the shell says in place of what it shows of a private
/// window.
const HIDDEN: &str = "(hidden: private window)";

/// What the shell's page shows of private windows.
#[derive(Debug, Default)]
struct PrivateMarks {
    /// The DOM nodes marked [`PRIVATE_MARK`], and every node within them.
    nodes: HashSet<u64>,
    /// The private windows' titles and addresses.
    texts: Vec<String>,
}

impl PrivateMarks {
    /// `said`, or [`HIDDEN`] when it holds a private window's title or
    /// address, as a tab's button names itself by the title within it.
    fn unless_private(&self, said: &str) -> String {
        if self.texts.iter().any(|text| said.contains(text.as_str())) {
            HIDDEN.to_string()
        } else {
            said.to_string()
        }
    }
}

/// The nodes marked [`PRIVATE_MARK`] in DOMSnapshot.captureSnapshot's
/// answer for the shell's page, and every node within them, or why it can't
/// be read. Its nodes come parents first, by `parentIndex`, with shadow roots
/// under their hosts.
fn private_nodes(snapshot: &Value) -> Result<HashSet<u64>, String> {
    let unreadable = |what: &str| {
        format!("the shell's page answered a DOM snapshot with {what}, so what it shows of private windows can't be hidden")
    };
    let mark = snapshot["strings"]
        .as_array()
        .ok_or_else(|| unreadable("no strings"))?
        .iter()
        .position(|string| string == PRIVATE_MARK);
    let mut hidden = HashSet::new();
    let documents = snapshot["documents"]
        .as_array()
        .ok_or_else(|| unreadable("no documents"))?;
    for document in documents {
        let nodes = &document["nodes"];
        let (Some(parents), Some(elements), Some(attributes)) = (
            nodes["parentIndex"].as_array(),
            nodes["backendNodeId"].as_array(),
            nodes["attributes"].as_array(),
        ) else {
            return Err(unreadable(&format!("nodes it can't read: {nodes}")));
        };
        let mut marked = vec![false; elements.len()];
        for (index, element) in elements.iter().enumerate() {
            let element = element
                .as_u64()
                .ok_or_else(|| unreadable("a node id that is not a number"))?;
            let within = match parents.get(index).and_then(Value::as_i64) {
                Some(-1) | None => false,
                Some(parent) => usize::try_from(parent)
                    .ok()
                    .filter(|parent| *parent < index)
                    .map(|parent| marked[parent])
                    .ok_or_else(|| unreadable("a node before its parent"))?,
            };
            // Its attributes are name and value string indexes in turn.
            let carries_mark = mark.is_some_and(|mark| {
                attributes
                    .get(index)
                    .and_then(Value::as_array)
                    .is_some_and(|pairs| {
                        pairs
                            .iter()
                            .step_by(2)
                            .any(|name| name.as_u64() == Some(mark as u64))
                    })
            });
            if within || carries_mark {
                marked[index] = true;
                hidden.insert(element);
            }
        }
    }
    Ok(hidden)
}

/// `text` cut to [`LONGEST`] characters.
fn shortened(text: &str) -> String {
    match text.char_indices().nth(LONGEST) {
        Some((cut, _)) => format!("{}…", &text[..cut]),
        None => text.to_string(),
    }
}

/// Roles that run on within a line of text rather than start one, for an
/// element whose display isn't known.
const INLINE: [&str; 12] = [
    "StaticText",
    "link",
    "emphasis",
    "strong",
    "code",
    "mark",
    "superscript",
    "subscript",
    "time",
    "insertion",
    "deletion",
    "image",
];

/// The deepest heading Markdown marks. A page can give one any level.
const DEEPEST_HEADING: u64 = 6;

/// Roles of a table's cells, which share their row's line.
const CELLS: [&str; 4] = ["cell", "gridcell", "columnheader", "rowheader"];

/// Once it loads, the page or view, or element `start` of it, as plain text
/// from character `from`, cut at a line before [`MOST_ANSWER`] characters, or
/// why it can't be read.
fn text_of<D: FnMut(&[String]) -> io::Result<Ran>>(
    page: &mut Page<'_, D>,
    start: Option<u64>,
    from: usize,
) -> io::Result<Result<String, String>> {
    let note = match loaded(page)? {
        Ok(note) => note,
        Err(why) => return Ok(Err(why)),
    };
    let tree = read_tree!(page);
    // A view's title is no window's.
    if page.view.is_none() {
        page.title = tree["nodes"][0]["name"]["value"]
            .as_str()
            .map(str::to_string);
    }
    let nodes = tree["nodes"].as_array().map_or(&[][..], Vec::as_slice);
    let root = match start {
        None => nodes.first(),
        Some(start) => {
            let element = nodes
                .iter()
                .find(|node| node["backendDOMNodeId"].as_u64() == Some(start));
            if element.is_none() {
                let prefix = page
                    .view
                    .as_ref()
                    .map_or(String::new(), |view| format!("{view}:"));
                return Ok(Err(gone(&prefix, start)));
            }
            element
        }
    };
    // Read after the tree, so every element the tree has is laid out in it.
    let snapshot = sent!(
        page,
        "DOMSnapshot.captureSnapshot",
        json!({"computedStyles": ["display"]})
    );
    Ok(displays(&snapshot).map(|displays| {
        let lines = lines_of(nodes, root, &displays);
        noted(note, paged(&lines, from, start.is_some()))
    }))
}

/// Each laid out element's CSS display in DOMSnapshot.captureSnapshot's
/// answer, by its backend node id, or why it can't be read. An element left
/// out, such as one not shown or one the engine computed no display for, has
/// none.
fn displays(snapshot: &Value) -> Result<HashMap<u64, String>, String> {
    let unreadable = |what: &str| {
        format!("the page answered a DOM snapshot with {what}, so its layout can't be read")
    };
    let strings = snapshot["strings"]
        .as_array()
        .ok_or_else(|| unreadable("no strings"))?;
    let documents = snapshot["documents"]
        .as_array()
        .ok_or_else(|| unreadable("no documents"))?;
    let mut displays = HashMap::new();
    for document in documents {
        let (Some(elements), Some(laid_out), Some(styles)) = (
            document["nodes"]["backendNodeId"].as_array(),
            document["layout"]["nodeIndex"].as_array(),
            document["layout"]["styles"].as_array(),
        ) else {
            return Err(unreadable(&format!("a document it can't read: {document}")));
        };
        for (index, style) in laid_out.iter().zip(styles) {
            let element = index
                .as_u64()
                .and_then(|index| elements.get(usize::try_from(index).ok()?))
                .and_then(Value::as_u64)
                .ok_or_else(|| {
                    unreadable(&format!("layout node {index} it holds no element for"))
                })?;
            // The engine sends no styles for a node whose element has no
            // computed style, and -1 for a display it can't compute: its
            // display isn't known, as for one not laid out.
            let cant_read = || unreadable(&format!("a style it can't read: {style}"));
            let display = match style.as_array().ok_or_else(cant_read)?.first() {
                None => continue,
                Some(index) if index.as_i64() == Some(-1) => continue,
                Some(index) => index
                    .as_u64()
                    .and_then(|index| strings.get(usize::try_from(index).ok()?))
                    .and_then(Value::as_str)
                    .ok_or_else(cant_read)?,
            };
            displays.insert(element, display.to_string());
        }
    }
    Ok(displays)
}

/// Whether CSS display `display` runs on within a line of text rather than
/// starting one: an inline box, or one that draws no box of its own.
fn runs_inline(display: &str) -> bool {
    display.starts_with("inline") || display.starts_with("ruby") || display == "contents"
}

/// `lines` from character `from`, each with its line break, up to the last
/// whole line within [`MOST_ANSWER`] characters, then a line saying where it
/// was cut, naming the other arguments when it reads `part` of a page. A first
/// line longer than that is cut within it.
fn paged(lines: &[String], from: usize, part: bool) -> String {
    let total: usize = lines.iter().map(|line| line.chars().count() + 1).sum();
    if from > 0 && from >= total {
        return format!("… it holds {total} characters, so none from {from}\n");
    }
    let mut text = String::new();
    let mut at = 0;
    let mut taken = 0;
    for line in lines {
        let length = line.chars().count() + 1;
        if at + length <= from {
            at += length;
            continue;
        }
        // Where `from` falls within the line.
        let within = from.saturating_sub(at);
        let rest: String = line.chars().skip(within).collect();
        let length = length - within;
        if taken + length > MOST_ANSWER {
            if taken == 0 {
                text.extend(rest.chars().take(MOST_ANSWER));
                text.push('\n');
                taken = MOST_ANSWER;
            }
            let end = from + taken;
            let others = if part {
                ", its other arguments the same"
            } else {
                ""
            };
            text.push_str(&format!(
                "… cut at character {end} of {total}: read on with browser_text's from {end}{others}\n"
            ));
            return text;
        }
        text.push_str(&rest);
        text.push('\n');
        taken += length;
        at += within + length;
    }
    text
}

/// Node `root` of Accessibility.getFullAXTree's `nodes`, and what it holds, as
/// lines of plain text: the text of each block, such as a paragraph or a list item, on a line of its own, its
/// spaces run together. A heading starts with a # for each level, a list item
/// with "- ", and a table's cells share their row's line, split by " | ".
/// An element whose display in `displays` is inline, such as a span, runs on
/// within its line whatever its role, except a heading, which starts its own
/// unless it is in a table's cell.
fn lines_of(nodes: &[Value], root: Option<&Value>, displays: &HashMap<u64, String>) -> Vec<String> {
    let by_id: HashMap<&str, &Value> = nodes
        .iter()
        .filter_map(|node| Some((node["nodeId"].as_str()?, node)))
        .collect();
    let mut text = Text::default();
    if let Some(root) = root {
        write_texts(root, &by_id, displays, &mut text);
    }
    text.end_line();
    text.lines
}

/// Plain text as it is written.
#[derive(Default)]
struct Text {
    lines: Vec<String>,
    /// The line being written.
    line: String,
    /// What the line starts with once it holds text, such as a heading's #.
    mark: String,
    /// How many of a table's cells the text being written is in.
    cells: usize,
}

impl Text {
    /// Adds `words` to the line.
    fn push(&mut self, words: &str) {
        if self.line.is_empty() {
            self.line.push_str(&self.mark);
        }
        self.line.push_str(words);
    }

    /// Ends the line, keeping it if it holds more than its mark.
    fn end_line(&mut self) {
        let words = self.line.split_whitespace().collect::<Vec<_>>().join(" ");
        self.line.clear();
        if words.is_empty() || words == self.mark.trim_end() {
            return;
        }
        self.lines.push(words);
        self.mark.clear();
    }
}

/// What is left to do of a page's text.
enum Step<'a> {
    Write(&'a Value),
    EndLine,
    EndCell,
    /// Ends the line, and with it what a heading or list item marks. One that
    /// wrote no text leaves its mark unused: the text after it takes the mark
    /// it replaced, as the item it is in.
    EndMarked(String),
}

/// Writes `root` and what it holds to `text`. The steps left are a list, as a
/// page can nest more elements than a stack holds calls.
fn write_texts<'a>(
    root: &'a Value,
    by_id: &HashMap<&str, &'a Value>,
    displays: &HashMap<u64, String>,
    text: &mut Text,
) {
    let mut written = HashSet::new();
    let mut steps = vec![Step::Write(root)];
    while let Some(step) = steps.pop() {
        match step {
            Step::Write(node) if !written.insert(std::ptr::from_ref(node)) => {}
            Step::Write(node) => {
                let (within, then) = write_text(node, displays, text);
                steps.extend(then);
                if within {
                    let children = node["childIds"].as_array().into_iter().flatten().rev();
                    steps.extend(
                        children
                            .filter_map(|id| by_id.get(id.as_str()?))
                            .map(|child| Step::Write(child)),
                    );
                }
            }
            Step::EndLine => text.end_line(),
            Step::EndCell => text.cells -= 1,
            Step::EndMarked(outer) => {
                text.end_line();
                if !text.mark.is_empty() {
                    text.mark = outer;
                }
            }
        }
    }
}

/// Writes what `node` itself says to `text`, answering whether what it holds
/// is written too and what to do after that.
fn write_text(
    node: &Value,
    displays: &HashMap<u64, String>,
    text: &mut Text,
) -> (bool, Option<Step<'static>>) {
    let role = node["role"]["value"].as_str().unwrap_or("");
    // A list item's marker repeats its "- "; a text's boxes repeat it.
    if role == "ListMarker" || role == "InlineTextBox" {
        return (false, None);
    }
    let display = node["backendDOMNodeId"]
        .as_u64()
        .and_then(|element| displays.get(&element));
    if node["ignored"].as_bool().unwrap_or(false) {
        // Hidden itself, but what it holds may show, on a line of its own
        // when it is laid out as a block.
        let block = role != "StaticText" && display.is_some_and(|display| !runs_inline(display));
        if block {
            text.end_line();
        }
        return (role != "StaticText", block.then_some(Step::EndLine));
    }
    if role == "StaticText" {
        text.push(node["name"]["value"].as_str().unwrap_or(""));
        return (false, None);
    }
    if CELLS.contains(&role) {
        if !text.line.trim().is_empty() {
            text.line.push_str(" | ");
        }
        text.cells += 1;
        return (true, Some(Step::EndCell));
    }
    // A line break is laid out inline, but ends its line. A heading starts
    // one of its own, marked, however it is laid out, unless it is in a
    // table's cell, which shares its row's line: Wikipedia lays out its
    // section headings inline beside their "edit" links.
    let inline = role != "LineBreak"
        && (role != "heading" || text.cells > 0)
        && match display {
            Some(display) => runs_inline(display),
            None => INLINE.contains(&role),
        };
    if inline {
        return (true, None);
    }
    text.end_line();
    let level = node["properties"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|property| property["name"] == "level")
        .and_then(|property| property["value"]["value"].as_u64())
        .map_or(1, |level| level.min(DEEPEST_HEADING));
    // The mark it replaces, unused so far: a list item's or a heading's it is
    // in, or none.
    let outer = match role {
        "heading" => Some(std::mem::replace(
            &mut text.mark,
            format!("{} ", "#".repeat(level as usize)),
        )),
        "listitem" => Some(std::mem::replace(&mut text.mark, "- ".to_string())),
        _ => None,
    };
    (true, Some(outer.map_or(Step::EndLine, Step::EndMarked)))
}
