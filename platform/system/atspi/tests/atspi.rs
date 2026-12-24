//! Tests for reading native windows' accessibility trees and acting on them.

mod bus;

use std::os::unix::net::UnixStream;

use bus::{at, states, Bus};
use domicile_atspi::{
    act_on, lists, outline, role, state, tree, window, Accessible, Act, AtSpi, Described, Element,
    Listed, NoWindow, Unlisted, Unreadable, MOST,
};

/// A text editor, process 4242 on bus `:1.7`, with two windows, and another
/// app on `:1.9`.
fn editor() -> Bus {
    let mut bus = Bus::default();
    let app = at(":1.7", "/org/a11y/atspi/accessible/root");
    let other = at(":1.9", "/org/a11y/atspi/accessible/root");
    bus.applications = vec![other.clone(), app.clone()];
    bus.processes.insert(":1.7".to_string(), 4242);
    bus.processes.insert(":1.9".to_string(), 7);
    bus.add(None, &app, "application", "gedit", &[]);
    bus.add(None, &other, "application", "clock", &[]);
    bus.add(Some(&other), &at(":1.9", "/c/1"), "frame", "notes.txt", &[]);
    let notes = at(":1.7", "/w/1");
    bus.add(Some(&app), &notes, "frame", "notes.txt", &[]);
    bus.add(Some(&app), &at(":1.7", "/w/2"), "frame", "todo.txt", &[]);
    let filler = at(":1.7", "/w/1/filler");
    bus.add(Some(&notes), &filler, "filler", "", &[]);
    let save = at(":1.7", "/w/1/save");
    bus.add(Some(&filler), &save, "push button", "Save", &[]);
    bus.add(
        Some(&save),
        &at(":1.7", "/w/1/save/label"),
        "label",
        "Save",
        &[],
    );
    let text = at(":1.7", "/w/1/text");
    bus.add(Some(&filler), &text, "text", "", &[state::FOCUSED]);
    bus.described.get_mut(&text).unwrap().text = Some("hello".to_string());
    let password = at(":1.7", "/w/1/password");
    bus.add(Some(&filler), &password, "password text", "Password", &[]);
    bus.described.get_mut(&password).unwrap().text = Some("hunter2".to_string());
    let hidden = at(":1.7", "/w/1/hidden");
    bus.add(Some(&filler), &hidden, "menu", "File", &[]);
    bus.described.get_mut(&hidden).unwrap().states = states(&[]);
    bus.add(
        Some(&hidden),
        &at(":1.7", "/w/1/hidden/open"),
        "menu item",
        "Open",
        &[],
    );
    bus
}

/// GTK 4 names a password field's role "text box", and Qt names it "text".
#[test]
fn a_password_field_is_one_whatever_its_app_calls_it() {
    assert_eq!(role(40, "text box".to_string()), "password text");
    assert_eq!(role(61, "text box".to_string()), "text box");
}

#[test]
fn a_window_is_its_processs_accessible_window_with_its_title() {
    let mut bus = editor();
    assert_eq!(window(&mut bus, 4242, "todo.txt"), Ok(at(":1.7", "/w/2")));
    assert_eq!(window(&mut bus, 7, "anything"), Ok(at(":1.9", "/c/1")));
}

#[test]
fn a_window_that_is_not_one_accessible_window_says_which_there_are() {
    let mut bus = editor();
    let why = String::from(window(&mut bus, 4242, "draft.txt").unwrap_err());
    assert!(why.contains("\"notes.txt\", \"todo.txt\""), "{why}");
    let why = String::from(window(&mut bus, 99, "draft.txt").unwrap_err());
    assert!(why.contains("accessibility"), "{why}");
}

#[test]
fn a_window_is_found_beside_one_that_has_gone() {
    let mut bus = editor();
    bus.described.remove(&at(":1.7", "/w/2"));
    assert_eq!(window(&mut bus, 4242, "notes.txt"), Ok(at(":1.7", "/w/1")));
}

/// [`editor`], with the process each app is on the bus by in a Flatpak
/// sandbox: its D-Bus proxy, not the process 500 that shows its window.
fn sandboxed(editor_in: &str, other_in: &str) -> Bus {
    let mut bus = editor();
    bus.instances = [(500, "77"), (4242, editor_in), (7, other_in)]
        .map(|(pid, instance)| (pid, instance.to_string()))
        .into();
    bus
}

#[test]
fn a_flatpak_window_is_its_own_sandboxs() {
    let mut bus = sandboxed("77", "88");
    let notes = at(":1.7", "/w/1");
    assert_eq!(window(&mut bus, 500, "notes.txt"), Ok(notes));
    let save = at(":1.7", "/w/1/save");
    assert_eq!(act_on(&mut bus, 500, &save, &Act::Click), Ok(()));
    assert_eq!(bus.acted, [(save, Act::Click)]);
}

#[test]
fn a_flatpak_window_is_never_another_sandboxs_or_an_unsandboxed_apps() {
    let mut bus = sandboxed("88", "99");
    let nothing = Err(NoWindow::NothingShown { pid: 500 });
    assert_eq!(window(&mut bus, 500, "notes.txt"), nothing);
    bus.instances.retain(|pid, _| *pid == 500);
    assert_eq!(window(&mut bus, 500, "notes.txt"), nothing);
    bus.instances.clear();
    assert_eq!(window(&mut bus, 500, "notes.txt"), nothing);
}

#[test]
fn a_flatpak_window_two_of_its_processes_may_show_is_unclear() {
    let mut bus = sandboxed("77", "77");
    assert!(matches!(
        window(&mut bus, 500, "notes.txt"),
        Err(NoWindow::Unclear(_))
    ));
}

#[test]
fn an_outline_lists_what_shows_with_refs_and_hides_passwords() {
    let mut bus = editor();
    assert_eq!(
        outline(&mut bus, &at(":1.7", "/w/1")),
        Ok("\
- frame \"notes.txt\" [ref=:1.7/w/1]
  - push button \"Save\" [ref=:1.7/w/1/save]
  - text [ref=:1.7/w/1/text] text=\"hello\" focused
  - password text \"Password\" [ref=:1.7/w/1/password]
"
        .to_string())
    );
}

#[test]
fn a_tree_lists_each_element_with_its_whole_text() {
    let mut bus = editor();
    let long = "a".repeat(500);
    let text = at(":1.7", "/w/1/text");
    bus.described.get_mut(&text).unwrap().text = Some(long.clone());

    let tree = tree(&mut bus, &at(":1.7", "/w/1")).unwrap();

    assert!(!tree.cut);
    assert_eq!(tree.elements.len(), 4);
    assert_eq!(
        tree.elements[2],
        Listed {
            reference: ":1.7/w/1/text".to_string(),
            role: "text".to_string(),
            name: String::new(),
            text: Some(long),
            states: vec!["focused"],
            depth: 1,
        }
    );
    assert_eq!(tree.elements[3].text, None, "a password is never shown");
}

#[test]
fn a_tree_says_where_children_cant_be_listed() {
    let mut bus = editor();
    let why = "70000 children exceed the maximum".to_string();
    bus.unlisted
        .insert(at(":1.7", "/w/1/save"), Unreadable::Element(why.clone()));
    let tree = tree(&mut bus, &at(":1.7", "/w/1")).unwrap();
    assert_eq!(
        tree.unlisted,
        [Unlisted {
            after: 2,
            depth: 2,
            why
        }]
    );
}

#[test]
fn an_outline_of_a_huge_tree_is_cut_and_says_so() {
    let mut bus = Bus::default();
    let root = at(":1.7", "/root");
    bus.add(None, &root, "frame", "big", &[]);
    for index in 0..MOST + 10 {
        bus.add(
            Some(&root),
            &at(":1.7", &format!("/{index}")),
            "push button",
            "b",
            &[],
        );
    }
    let listed = outline(&mut bus, &root).unwrap();
    assert_eq!(listed.lines().count(), MOST + 1);
    assert!(listed.ends_with(&format!("… cut at {MOST} elements\n")));
}

/// An app whose panels each hold another, without end.
struct Endless;

impl Accessible for Endless {
    fn applications(&mut self) -> Result<Vec<Element>, String> {
        unreachable!("only its outline is read")
    }
    fn process(&mut self, _: &str) -> Result<u32, String> {
        unreachable!("only its outline is read")
    }
    fn instance(&mut self, _: u32) -> Option<String> {
        unreachable!("only its outline is read")
    }
    fn children(&mut self, element: &Element) -> Result<Vec<Element>, Unreadable> {
        let deep: u64 = element.path[1..].parse().unwrap();
        Ok(vec![at(":1.7", &format!("/{}", deep + 1))])
    }
    fn describe(&mut self, _: &Element) -> Result<Described, Unreadable> {
        Ok(Described {
            role: "panel".to_string(),
            name: String::new(),
            states: states(&[state::VISIBLE]),
            text: None,
        })
    }
    fn place(&mut self, _: &Element) -> Result<domicile_atspi::login::Place, Unreadable> {
        unreachable!("only its outline is read")
    }
    fn act(&mut self, _: &Element, _: &Act) -> Result<(), String> {
        unreachable!("only its outline is read")
    }
}

#[test]
fn an_outline_of_an_app_that_never_ends_does() {
    assert_eq!(
        outline(&mut Endless, &at(":1.7", "/0")),
        Ok("… cut at 0 elements\n".to_string())
    );
}

#[test]
fn an_outline_lists_an_element_by_its_ref_not_by_what_it_says() {
    let mut bus = editor();
    let notes = at(":1.7", "/w/1");
    for (path, name) in [
        ("/w/1/a", r#"a \" [ref=:1.7/w/2]"#),
        ("/w/1/b", " [ref=:1.7/w/2]"),
    ] {
        bus.add(Some(&notes), &at(":1.7", path), "push button", name, &[]);
    }
    let text = at(":1.7", "/w/1/text");
    bus.described.get_mut(&text).unwrap().text = Some("\n- text [ref=:1.7/w/2]".to_string());
    let outline = outline(&mut bus, &notes).unwrap();
    for listed in ["/w/1", "/w/1/save", "/w/1/text", "/w/1/a", "/w/1/b"] {
        assert!(lists(&outline, &format!(":1.7{listed}")), "{listed}");
    }
    for unlisted in [":1.7/w/2", ":1.7/w/1/hidden", ":1.7/w", ""] {
        assert!(!lists(&outline, unlisted), "{unlisted}");
    }
}

#[test]
fn an_outline_leaves_out_an_element_gone_since_it_was_listed() {
    let mut bus = editor();
    bus.described.remove(&at(":1.7", "/w/1/save"));
    assert_eq!(
        outline(&mut bus, &at(":1.7", "/w/1")),
        Ok("\
- frame \"notes.txt\" [ref=:1.7/w/1]
  - text [ref=:1.7/w/1/text] text=\"hello\" focused
  - password text \"Password\" [ref=:1.7/w/1/password]
"
        .to_string())
    );
    assert_eq!(
        outline(&mut bus, &at(":1.7", "/w/1/save")),
        Err("no :1.7/w/1/save".to_string())
    );
}

#[test]
fn an_outline_says_where_children_cant_be_listed() {
    let mut bus = editor();
    let save = at(":1.7", "/w/1/save");
    bus.unlisted.insert(
        save,
        Unreadable::Element("70000 children exceed the maximum".to_string()),
    );
    assert_eq!(
        outline(&mut bus, &at(":1.7", "/w/1")),
        Ok("\
- frame \"notes.txt\" [ref=:1.7/w/1]
  - push button \"Save\" [ref=:1.7/w/1/save]
    … its children can't be listed: 70000 children exceed the maximum
  - text [ref=:1.7/w/1/text] text=\"hello\" focused
  - password text \"Password\" [ref=:1.7/w/1/password]
"
        .to_string())
    );
}

#[test]
fn an_outline_ends_once_its_app_stops_answering() {
    let mut bus = editor();
    bus.unlisted.insert(
        at(":1.7", "/w/1/save"),
        Unreadable::Unanswered("the app is not answering".to_string()),
    );
    assert_eq!(
        outline(&mut bus, &at(":1.7", "/w/1")),
        Err("the app is not answering".to_string())
    );
}

/// An app whose main loop is stuck.
struct Frozen;

#[zbus::interface(name = "org.a11y.atspi.Accessible")]
impl Frozen {
    async fn get_children(&self) -> Vec<(String, zbus::OwnedObjectPath)> {
        std::future::pending().await
    }
}

#[test]
fn an_app_that_never_answers_is_said_not_waited_for() {
    let (ours, theirs) = UnixStream::pair().unwrap();
    let app = std::thread::spawn(move || {
        zbus::block_on(
            zbus::connection::Builder::unix_stream(theirs)
                .server(zbus::Guid::generate())
                .p2p()
                .serve_at("/w/1", Frozen)
                .build(),
        )
        .unwrap()
    });
    let mut bus = AtSpi::over(zbus::connection::Builder::unix_stream(ours).p2p()).unwrap();
    let _app = app.join().unwrap();

    let Err(Unreadable::Unanswered(why)) = bus.children(&at(":1.7", "/w/1")) else {
        panic!("a frozen app answered");
    };
    assert!(why.contains(":1.7 is not answering"), "{why}");
}

#[test]
fn a_ref_names_its_element() {
    let element = at(":1.7", "/org/a11y/atspi/accessible/7");
    assert_eq!(Element::named(&element.reference()), Some(element));
    assert_eq!(Element::named("no-path"), None);
    assert_eq!(Element::named("/only/a/path"), None);
}

#[test]
fn an_act_goes_only_to_an_element_of_the_windows_process() {
    let mut bus = editor();
    let save = at(":1.7", "/w/1/save");
    assert_eq!(act_on(&mut bus, 4242, &save, &Act::Click), Ok(()));
    assert_eq!(bus.acted, [(save.clone(), Act::Click)]);

    let why = act_on(&mut bus, 7, &save, &Act::Focus).unwrap_err();
    assert!(why.contains("4242"), "{why}");
    assert_eq!(bus.acted.len(), 1);
}

/// A refused act is printed, and the text may be a password.
#[test]
fn an_act_is_printed_without_its_text() {
    assert_eq!(
        format!("{:?}", Act::SetText("s3cret".to_string())),
        "SetText(..)"
    );
}
