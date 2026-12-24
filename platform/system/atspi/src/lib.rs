//! `domicile accessibility` and `accessibility-act`: a native window read as
//! its AT-SPI accessibility tree, and its elements acted on, so an agent can
//! drive an app without pixels, hidden or not.
//!
//! A window is matched to the accessible application by its process, or by the
//! Flatpak sandbox both are in, then to one of that application's windows by
//! title. Elements are named by a ref, their bus name and object path joined
//! (`:1.42/org/a11y/atspi/accessible/7`), which an act checks still belongs to
//! the same process or sandbox.

use std::collections::HashSet;
use std::rc::Rc;
use std::time::Duration;

mod flatpak;
pub mod login;

use flatpak::instance_of;
use login::Place;

use serde::Serialize;

/// An accessible object: its owner on the accessibility bus and its path.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Element {
    pub bus: String,
    pub path: String,
}

impl Element {
    /// The ref an outline prints for it.
    pub fn reference(&self) -> String {
        format!("{}{}", self.bus, self.path)
    }

    /// The element a ref names, or `None` for one that is not a bus name
    /// followed by an object path.
    pub fn named(reference: &str) -> Option<Element> {
        let (bus, path) = reference.split_at(reference.find('/')?);
        (!bus.is_empty() && path.len() > 1).then(|| Element {
            bus: bus.to_string(),
            path: path.to_string(),
        })
    }
}

/// What an outline shows of an element.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Described {
    /// AT-SPI's role name, such as `push button`.
    pub role: String,
    pub name: String,
    /// The state bits, as `GetState` gives them: bit `n` of word `n / 32`.
    pub states: Vec<u32>,
    /// The text of an editable text element, if it has one to show.
    pub text: Option<String>,
}

/// AT-SPI state numbers an outline reads.
pub mod state {
    pub const CHECKED: u32 = 4;
    pub const EDITABLE: u32 = 7;
    pub const EXPANDED: u32 = 10;
    pub const FOCUSED: u32 = 12;
    pub const MULTI_LINE: u32 = 17;
    pub const PRESSED: u32 = 20;
    pub const SELECTED: u32 = 23;
    pub const SHOWING: u32 = 25;
    pub const VISIBLE: u32 = 30;
}

/// AT-SPI's number for a password field's role.
const PASSWORD_TEXT: u32 = 40;

/// The role name [`role`] gives a password field.
pub(crate) const PASSWORD_ROLE: &str = "password text";

/// The role name of an element whose app gives it `number` and `name`. Apps
/// choose the name: GTK 4 and Qt call a password field a text field, so only
/// the number says that its text is secret.
pub fn role(number: u32, name: String) -> String {
    if number == PASSWORD_TEXT {
        PASSWORD_ROLE.to_string()
    } else {
        name
    }
}

impl Described {
    fn has(&self, state: u32) -> bool {
        self.states
            .get((state / 32) as usize)
            .is_some_and(|word| word & (1 << (state % 32)) != 0)
    }
}

/// What `accessibility-act` does to an element.
#[derive(Clone, PartialEq, Eq)]
pub enum Act {
    /// Its click, press or activate action, or else its first.
    Click,
    /// Give it the keyboard focus.
    Focus,
    /// Replace its text.
    SetText(String),
}

/// Leaves out the text, which may be a password: a refused act is printed.
impl std::fmt::Debug for Act {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Act::Click => "Click",
            Act::Focus => "Focus",
            Act::SetText(_) => "SetText(..)",
        })
    }
}

/// Why an element could not be read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Unreadable {
    /// The element is gone, or its app refused to answer for it.
    Element(String),
    /// Its app or the bus stopped answering, so reading on would wait again
    /// for each element left.
    Unanswered(String),
}

impl From<Unreadable> for String {
    fn from(unreadable: Unreadable) -> String {
        match unreadable {
            Unreadable::Element(why) | Unreadable::Unanswered(why) => why,
        }
    }
}

/// Why a process's window was not found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NoWindow {
    /// The process has no window on the bus.
    NothingShown { pid: u32 },
    /// Which of its windows it is can't be told, or they can't be read.
    Unclear(String),
}

impl From<NoWindow> for String {
    fn from(why: NoWindow) -> String {
        match why {
            NoWindow::NothingShown { pid } => format!(
                "process {pid} shows nothing on the accessibility bus: the app may \
                 not support accessibility, or the bus may not be running"
            ),
            NoWindow::Unclear(why) => why,
        }
    }
}

/// The accessibility bus, injected so the outline and matching can be tested
/// without one. [`AtSpi`] in a desktop.
pub trait Accessible {
    /// Each application on the bus: its root element.
    fn applications(&mut self) -> Result<Vec<Element>, String>;
    /// The process that owns `bus`.
    fn process(&mut self, bus: &str) -> Result<u32, String>;
    /// The id of the Flatpak sandbox process `pid` is in, or `None` for one
    /// in none or that can't be read.
    fn instance(&mut self, pid: u32) -> Option<String>;
    fn children(&mut self, element: &Element) -> Result<Vec<Element>, Unreadable>;
    fn describe(&mut self, element: &Element) -> Result<Described, Unreadable>;
    /// Where `element` is in its window.
    fn place(&mut self, element: &Element) -> Result<Place, Unreadable>;
    fn act(&mut self, element: &Element, act: &Act) -> Result<(), String>;
}

/// The most elements an outline lists, so a huge tree stays readable.
pub const MOST: usize = 1500;

/// The most elements an outline reads to list those: an app can hold others
/// without end, each a call to it.
const MOST_READ: usize = 10 * MOST;

/// The most of an element's actions looked through for the one a click does.
const MOST_ACTIONS: i32 = 100;

/// Roles that only group others, which an outline leaves out unless named.
const GROUPING: [&str; 6] = [
    "filler",
    "panel",
    "section",
    "invalid",
    "unknown",
    "redundant object",
];

/// The longest name or text an outline shows, in characters.
const LONGEST: usize = 200;

/// The window of process `pid` titled `title`: the one top-level element of
/// its application, or of its Flatpak sandbox's, that has that name, or its
/// only one. A top-level element that
/// can't be read, as a tooltip that has gone, is passed over.
pub fn window(bus: &mut impl Accessible, pid: u32, title: &str) -> Result<Element, NoWindow> {
    let mut windows = Vec::new();
    for application in bus.applications().map_err(NoWindow::Unclear)? {
        let owner = bus.process(&application.bus);
        if !owner.is_ok_and(|owner| speaks_for(bus, owner, pid)) {
            continue;
        }
        let children = bus
            .children(&application)
            .map_err(|why| NoWindow::Unclear(why.into()))?;
        for window in children {
            match bus.describe(&window) {
                Ok(described) => windows.push((window, described.name)),
                Err(Unreadable::Element(_)) => {}
                Err(why) => return Err(NoWindow::Unclear(why.into())),
            }
        }
    }
    if windows.is_empty() {
        return Err(NoWindow::NothingShown { pid });
    }
    let titled: Vec<&(Element, String)> =
        windows.iter().filter(|(_, name)| name == title).collect();
    match (titled.as_slice(), windows.as_slice()) {
        ([(window, _)], _) | ([], [(window, _)]) => Ok(window.clone()),
        _ => Err(NoWindow::Unclear(format!(
            "process {pid} has {} accessible windows and {} titled {title:?}, so \
             which is this one is unclear: {}",
            windows.len(),
            titled.len(),
            windows
                .iter()
                .map(|(_, name)| format!("{name:?}"))
                .collect::<Vec<_>>()
                .join(", ")
        ))),
    }
}

/// Whether what process `owner` has on the bus may be process `pid`'s.
///
/// A Flatpak app is on the bus by its sandbox's proxy, so any process of the
/// same running sandbox is as good as `pid`. An app can't change which sandbox
/// it is in, unlike the name and id it gives itself.
fn speaks_for(bus: &mut impl Accessible, owner: u32, pid: u32) -> bool {
    owner == pid
        || bus
            .instance(pid)
            .is_some_and(|instance| bus.instance(owner) == Some(instance))
}

/// `root`'s tree as an indented outline, one element a line: its role, name,
/// ref, text and states, a long name or text cut short. One whose children
/// can't be listed says so.
pub fn outline(bus: &mut impl Accessible, root: &Element) -> Result<String, String> {
    let Tree {
        elements,
        unlisted,
        cut,
    } = tree(bus, root)?;
    let mut lines = String::new();
    let mut unlisted = unlisted.iter().peekable();
    for at in 0..=elements.len() {
        while let Some(Unlisted { depth, why, .. }) = unlisted.next_if(|gap| gap.after == at) {
            lines.push_str(&"  ".repeat(*depth));
            lines.push_str(&format!("… its children can't be listed: {why}\n"));
        }
        lines.extend(elements.get(at).map(line));
    }
    if cut {
        lines.push_str(&format!("… cut at {} elements\n", elements.len()));
    }
    Ok(lines)
}

/// `listed` as an outline shows it.
fn line(listed: &Listed) -> String {
    let mut line = format!("{}- {}", "  ".repeat(listed.depth), listed.role);
    if !listed.name.is_empty() {
        line.push_str(&format!(" {:?}", shortened(&listed.name)));
    }
    line.push_str(&format!(" [ref={}]", listed.reference));
    if let Some(text) = &listed.text {
        line.push_str(&format!(" text={:?}", shortened(text)));
    }
    for state in &listed.states {
        line.push(' ');
        line.push_str(state);
    }
    line.push('\n');
    line
}

/// A window's elements, parents before their children.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Tree {
    pub elements: Vec<Listed>,
    /// Each element whose children its app would not list.
    pub unlisted: Vec<Unlisted>,
    /// Whether it stops early, with more left out.
    pub cut: bool,
}

/// An element of a [`Tree`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Listed {
    /// What `accessibility-act` takes.
    #[serde(rename = "ref")]
    pub reference: String,
    pub role: String,
    /// Empty when it has none.
    pub name: String,
    /// An editable text's, when it has any. Never a password's.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// Of `focused`, `checked`, `pressed`, `expanded` and `selected`.
    pub states: Vec<&'static str>,
    /// How many listed elements hold it.
    pub depth: usize,
}

/// Where a [`Tree`] lacks an element's children.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Unlisted {
    /// How many elements are listed before them.
    pub after: usize,
    /// How many listed elements would hold them.
    pub depth: usize,
    pub why: String,
}

/// `root`'s tree. Unnamed grouping elements give their place to their
/// children, invisible ones are left out with theirs, labels that repeat
/// their parent's name are left out, and a password's text is never shown.
/// An element that goes while it is read is left out.
pub fn tree(bus: &mut impl Accessible, root: &Element) -> Result<Tree, String> {
    let mut tree = Tree {
        elements: Vec::new(),
        unlisted: Vec::new(),
        cut: false,
    };
    tree.list(bus, root)?;
    Ok(tree)
}

impl Tree {
    /// Lists `root` and what it holds. The elements still to list are a
    /// list, as an app can nest more than a stack holds calls.
    fn list(&mut self, bus: &mut impl Accessible, root: &Element) -> Result<(), Unreadable> {
        let mut unread = self.list_one(bus, root, 0, "")?;
        // An app whose tree loops back on itself would never end.
        let mut seen = HashSet::from([root.clone()]);
        while let Some((element, depth, parent_name)) = unread.pop() {
            if !seen.insert(element.clone()) {
                continue;
            }
            if self.elements.len() >= MOST || seen.len() > MOST_READ {
                self.cut = true;
                return Ok(());
            }
            match self.list_one(bus, &element, depth, &parent_name) {
                Ok(children) => unread.extend(children),
                // Gone since it was listed, as a closed menu or tooltip is.
                Err(Unreadable::Element(_)) => {}
                Err(why) => return Err(why),
            }
        }
        Ok(())
    }

    /// Lists `element`, answering its children, the last first, each with
    /// its depth and the name it is in.
    fn list_one(
        &mut self,
        bus: &mut impl Accessible,
        element: &Element,
        depth: usize,
        parent_name: &str,
    ) -> Result<Vec<(Element, usize, Rc<str>)>, Unreadable> {
        let described = bus.describe(element)?;
        if !described.has(state::VISIBLE) {
            return Ok(Vec::new());
        }
        let Described {
            role, name, text, ..
        } = &described;
        let shown = !(name.is_empty() && GROUPING.contains(&role.as_str()))
            && !(role == "label" && (name.is_empty() || name == parent_name));
        let (below, name_below) = if shown {
            self.elements.push(Listed {
                reference: element.reference(),
                role: role.clone(),
                name: name.clone(),
                text: text
                    .clone()
                    .filter(|text| role != PASSWORD_ROLE && !text.is_empty()),
                states: [
                    (state::FOCUSED, "focused"),
                    (state::CHECKED, "checked"),
                    (state::PRESSED, "pressed"),
                    (state::EXPANDED, "expanded"),
                    (state::SELECTED, "selected"),
                ]
                .into_iter()
                .filter(|(state, _)| described.has(*state))
                .map(|(_, word)| word)
                .collect(),
                depth,
            });
            (depth + 1, name.as_str())
        } else {
            (depth, parent_name)
        };
        let children = match bus.children(element) {
            Ok(children) => children,
            Err(Unreadable::Element(why)) => {
                self.unlisted.push(Unlisted {
                    after: self.elements.len(),
                    depth: below,
                    why,
                });
                return Ok(Vec::new());
            }
            Err(why) => return Err(why),
        };
        let name: Rc<str> = name_below.into();
        Ok(children
            .into_iter()
            .rev()
            .map(|child| (child, below, Rc::clone(&name)))
            .collect())
    }
}

/// Whether `outline` lists the element `reference` names. A ref in an
/// element's name or text, which the app or its user writes, is none.
pub fn lists(outline: &str, reference: &str) -> bool {
    outline.lines().any(|line| listed(line) == Some(reference))
}

/// The ref of the element an outline's `line` lists.
fn listed(line: &str) -> Option<&str> {
    let (named, unnamed) = (line.find('"'), line.find(" [ref="));
    let after = match named.filter(|named| unnamed.is_none_or(|unnamed| *named < unnamed)) {
        Some(named) => &line[quoted_until(line, named)?..],
        None => &line[unnamed?..],
    };
    after
        .strip_prefix(" [ref=")?
        .split_once(']')
        .map(|(reference, _)| reference)
}

/// Where the text quoted in `line` from `start` ends, past its last quote.
fn quoted_until(line: &str, start: usize) -> Option<usize> {
    let mut escaped = false;
    line[start + 1..]
        .char_indices()
        .find(|(_, character)| {
            let ends = *character == '"' && !escaped;
            escaped = *character == '\\' && !escaped;
            ends
        })
        .map(|(at, _)| start + 1 + at + 1)
}

/// `text` cut to [`LONGEST`] characters.
fn shortened(text: &str) -> String {
    match text.char_indices().nth(LONGEST) {
        Some((cut, _)) => format!("{}…", &text[..cut]),
        None => text.to_string(),
    }
}

/// Carries out `act` on `element`, which must belong to process `pid` or its
/// Flatpak sandbox.
pub fn act_on(
    bus: &mut impl Accessible,
    pid: u32,
    element: &Element,
    act: &Act,
) -> Result<(), String> {
    let owner = bus.process(&element.bus)?;
    if !speaks_for(bus, owner, pid) {
        return Err(format!(
            "{} belongs to process {owner}, not this window's {pid}",
            element.reference()
        ));
    }
    bus.act(element, act)
}

/// The accessibility bus over D-Bus: AT-SPI 2.
pub struct AtSpi {
    connection: zbus::Connection,
}

/// How long an app may take to answer a call. One whose main loop is stuck
/// answers none.
const ANSWER_WITHIN: Duration = Duration::from_secs(5);

const ACCESSIBLE: &str = "org.a11y.atspi.Accessible";

/// AT-SPI's `ATSPI_COORD_TYPE_WINDOW`.
const COORDS_IN_WINDOW: u32 = 1;

impl AtSpi {
    /// Connects to the session's accessibility bus, which `org.a11y.Bus` on
    /// the session bus names.
    pub fn connected() -> Result<AtSpi, String> {
        let session = zbus::block_on(
            zbus::connection::Builder::session()
                .method_timeout(ANSWER_WITHIN)
                .build(),
        )
        .map_err(|why| format!("no session bus: {why}"))?;
        let address: String = zbus::block_on(session.call_method(
            Some("org.a11y.Bus"),
            "/org/a11y/bus",
            Some("org.a11y.Bus"),
            "GetAddress",
            &(),
        ))
        .and_then(|reply| reply.body().deserialize())
        .map_err(|why| {
            format!(
                "no accessibility bus: {why}. at-spi2-core provides it; on NixOS, \
                     services.gnome.at-spi2-core.enable"
            )
        })?;
        // Only ever a socket on this machine: no `tcp:` or `unixexec:` address.
        let socket = address
            .strip_prefix("unix:")
            .ok_or_else(|| format!("the accessibility bus is not a unix socket: {address}"))?;
        AtSpi::over(zbus::connection::Builder::address(
            std::format!("unix:{socket}").as_str(),
        ))
        .map_err(|why| format!("could not reach the accessibility bus at {address}: {why}"))
    }

    /// The accessibility bus `builder` connects to. A call on it that gets
    /// no answer fails after a few seconds.
    pub fn over(builder: zbus::connection::Builder<'_>) -> zbus::Result<AtSpi> {
        zbus::block_on(builder.method_timeout(ANSWER_WITHIN).build())
            .map(|connection| AtSpi { connection })
    }

    fn call<R>(
        &self,
        element: &Element,
        interface: &str,
        method: &str,
        body: &(impl serde::Serialize + zbus::DynamicType),
    ) -> Result<R, Unreadable>
    where
        R: for<'d> zbus::wire::DynamicDeserialize<'d>,
    {
        zbus::block_on(self.connection.call_method(
            Some(element.bus.as_str()),
            element.path.as_str(),
            Some(interface),
            method,
            body,
        ))
        .and_then(|reply| reply.body().deserialize())
        .map_err(|why| match why {
            // No answer in time, or no bus.
            zbus::Error::InputOutput(why) => Unreadable::Unanswered(format!(
                "the app at {} is not answering: {interface}.{method}: {why}",
                element.bus
            )),
            why => Unreadable::Element(format!(
                "{interface}.{method} on {}: {why}",
                element.reference()
            )),
        })
    }

    fn property<R>(&self, element: &Element, interface: &str, name: &str) -> Result<R, Unreadable>
    where
        R: TryFrom<zbus::OwnedVariant>,
    {
        let value: zbus::OwnedVariant = self.call(
            element,
            "org.freedesktop.DBus.Properties",
            "Get",
            &(interface, name),
        )?;
        R::try_from(value).map_err(|_| {
            Unreadable::Element(format!(
                "{interface}.{name} on {} is not the type AT-SPI gives it",
                element.reference()
            ))
        })
    }

    fn interfaces(&self, element: &Element) -> Result<Vec<String>, Unreadable> {
        self.call(element, ACCESSIBLE, "GetInterfaces", &())
    }
}

/// An `(so)` reference as AT-SPI sends it.
type Reference = (String, zbus::OwnedObjectPath);

fn element_of((bus, path): Reference) -> Element {
    Element {
        bus,
        path: path.to_string(),
    }
}

impl Accessible for AtSpi {
    fn applications(&mut self) -> Result<Vec<Element>, String> {
        let registry = Element {
            bus: "org.a11y.atspi.Registry".to_string(),
            path: "/org/a11y/atspi/accessible/root".to_string(),
        };
        Ok(self.children(&registry)?)
    }

    fn process(&mut self, bus: &str) -> Result<u32, String> {
        zbus::block_on(self.connection.call_method(
            Some("org.freedesktop.DBus"),
            "/org/freedesktop/DBus",
            Some("org.freedesktop.DBus"),
            "GetConnectionUnixProcessID",
            &(bus,),
        ))
        .and_then(|reply| reply.body().deserialize())
        .map_err(|why| format!("which process owns {bus}: {why}"))
    }

    fn instance(&mut self, pid: u32) -> Option<String> {
        instance_of(pid)
    }

    fn children(&mut self, element: &Element) -> Result<Vec<Element>, Unreadable> {
        let children: Vec<Reference> = self.call(element, ACCESSIBLE, "GetChildren", &())?;
        Ok(children
            .into_iter()
            .map(element_of)
            // AT-SPI's null reference, which some apps list for a child
            // that is gone.
            .filter(|child| child.path != "/org/a11y/atspi/null")
            .collect())
    }

    fn describe(&mut self, element: &Element) -> Result<Described, Unreadable> {
        let role = role(
            self.call(element, ACCESSIBLE, "GetRole", &())?,
            self.call(element, ACCESSIBLE, "GetRoleName", &())?,
        );
        let name: String = self.property(element, ACCESSIBLE, "Name")?;
        let states: Vec<u32> = self.call(element, ACCESSIBLE, "GetState", &())?;
        let mut described = Described {
            role,
            name,
            states,
            text: None,
        };
        if described.has(state::EDITABLE)
            && self
                .interfaces(element)?
                .iter()
                .any(|name| name == "org.a11y.atspi.Text")
        {
            let count: i32 = self.property(element, "org.a11y.atspi.Text", "CharacterCount")?;
            // One character past what is shown, so a longer text says it is cut.
            let read = count.clamp(0, LONGEST as i32 + 1);
            described.text =
                Some(self.call(element, "org.a11y.atspi.Text", "GetText", &(0i32, read))?);
        }
        Ok(described)
    }

    fn place(&mut self, element: &Element) -> Result<Place, Unreadable> {
        let (x, y, _, _): (i32, i32, i32, i32) = self.call(
            element,
            "org.a11y.atspi.Component",
            "GetExtents",
            &(COORDS_IN_WINDOW,),
        )?;
        Ok(Place { x, y })
    }

    fn act(&mut self, element: &Element, act: &Act) -> Result<(), String> {
        let done: bool = match act {
            Act::Click => {
                let count: i32 = self.property(element, "org.a11y.atspi.Action", "NActions")?;
                if count == 0 {
                    return Err(format!("{} has no action to click", element.reference()));
                }
                let names: Vec<String> = (0..count.min(MOST_ACTIONS))
                    .map(|index| self.call(element, "org.a11y.atspi.Action", "GetName", &(index,)))
                    .collect::<Result<_, _>>()?;
                let index = names
                    .iter()
                    .position(|name| {
                        ["click", "press", "activate", "toggle", "jump"].contains(&name.as_str())
                    })
                    .unwrap_or(0);
                self.call(
                    element,
                    "org.a11y.atspi.Action",
                    "DoAction",
                    &(index as i32,),
                )?
            }
            Act::Focus => self.call(element, "org.a11y.atspi.Component", "GrabFocus", &())?,
            Act::SetText(text) => self.call(
                element,
                "org.a11y.atspi.EditableText",
                "SetTextContents",
                &(text.as_str(),),
            )?,
        };
        if done {
            Ok(())
        } else {
            Err(format!("{} refused to {act:?}", element.reference()))
        }
    }
}
