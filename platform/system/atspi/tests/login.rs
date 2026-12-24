//! Tests for finding a native window's login form and filling it in.

mod bus;

use bus::{at, Bus};
use domicile_atspi::login::{fill, login_form, LoginForm, Place};
use domicile_atspi::{state, Act, Element, Unreadable};

const FIELD: [u32; 2] = [state::EDITABLE, state::SHOWING];

/// A field's path, role, place and states beyond [`FIELD`]'s.
type Shown = (&'static str, &'static str, (i32, i32), &'static [u32]);

/// Process 4242's window on bus `:1.7`, showing `fields` in the tree's order.
fn form(fields: &[Shown]) -> (Bus, Element) {
    let mut bus = Bus::default();
    bus.processes.insert(":1.7".to_string(), 4242);
    let window = at(":1.7", "/w");
    bus.add(None, &window, "frame", "Sign in", &[]);
    for (path, role, (x, y), more) in fields {
        let field = at(":1.7", path);
        bus.add(Some(&window), &field, role, "", &[&FIELD, *more].concat());
        bus.places.insert(field, Place { x: *x, y: *y });
    }
    (bus, window)
}

fn found(fields: &[Shown]) -> Option<LoginForm> {
    let (mut bus, window) = form(fields);
    login_form(&mut bus, &window).unwrap()
}

fn both(username: &str, password: &str) -> Option<LoginForm> {
    Some(LoginForm::Both {
        username: at(":1.7", username),
        password: at(":1.7", password),
    })
}

#[test]
fn a_form_is_a_password_and_the_field_above_it() {
    assert_eq!(
        found(&[
            ("/user", "text", (10, 40), &[]),
            ("/pass", "password text", (10, 80), &[]),
        ]),
        both("/user", "/pass")
    );
}

/// Remmina lists its fields bottom to top, with two passwords.
#[test]
fn fields_are_paired_by_place_whatever_the_trees_order() {
    assert_eq!(
        found(&[
            ("/pin", "password text", (311, 545), &[]),
            ("/domain", "text", (311, 357), &[]),
            ("/pass", "password text", (311, 315), &[]),
            ("/user", "text", (311, 273), &[]),
            ("/server", "text", (311, 231), &[]),
        ]),
        both("/user", "/pass")
    );
}

#[test]
fn a_username_beside_its_password_is_the_one_to_its_left() {
    assert_eq!(
        found(&[
            ("/pass", "password text", (200, 40), &[]),
            ("/user", "text", (10, 40), &[]),
        ]),
        both("/user", "/pass")
    );
}

#[test]
fn the_focused_password_is_the_one_filled() {
    assert_eq!(
        found(&[
            ("/user1", "text", (10, 10), &[]),
            ("/pass1", "password text", (10, 40), &[]),
            ("/user2", "text", (10, 70), &[]),
            ("/pass2", "password text", (10, 100), &[state::FOCUSED]),
        ]),
        both("/user2", "/pass2")
    );
}

#[test]
fn a_password_asked_for_on_its_own_has_no_username() {
    assert_eq!(
        found(&[
            ("/pass", "password text", (10, 40), &[]),
            ("/below", "text", (10, 80), &[]),
        ]),
        Some(LoginForm::Password(at(":1.7", "/pass")))
    );
}

#[test]
fn a_username_asked_for_on_its_own_is_the_focused_field() {
    assert_eq!(
        found(&[
            ("/search", "text", (10, 10), &[]),
            ("/user", "text", (10, 40), &[state::FOCUSED]),
        ]),
        Some(LoginForm::Username(at(":1.7", "/user")))
    );
}

#[test]
fn a_window_with_no_field_in_use_has_no_form() {
    assert_eq!(found(&[("/search", "text", (10, 10), &[])]), None);
}

#[test]
fn a_document_being_written_is_no_form() {
    assert_eq!(
        found(&[(
            "/page",
            "text",
            (0, 0),
            &[state::FOCUSED, state::MULTI_LINE]
        )]),
        None
    );
}

/// GTK keeps a tab's fields in the tree while another tab shows.
#[test]
fn a_field_that_isnt_showing_is_left_out() {
    let (mut bus, window) = form(&[]);
    let hidden = at(":1.7", "/hidden");
    bus.add(
        Some(&window),
        &hidden,
        "password text",
        "",
        &[state::EDITABLE],
    );
    assert_eq!(login_form(&mut bus, &window), Ok(None));
}

/// A sign-in form with another field, `/odd`, listed first.
fn form_beside_an_odd_element() -> (Bus, Element) {
    form(&[
        ("/odd", "text", (10, 10), &[]),
        ("/user", "text", (10, 40), &[]),
        ("/pass", "password text", (10, 80), &[]),
    ])
}

#[test]
fn an_element_its_app_cant_answer_for_doesnt_hide_the_form() {
    let odd = at(":1.7", "/odd");
    let refused = || Unreadable::Element("no such object".to_string());

    let (mut gone, window) = form_beside_an_odd_element();
    gone.described.remove(&odd);
    assert_eq!(login_form(&mut gone, &window), Ok(both("/user", "/pass")));

    let (mut unlisted, window) = form_beside_an_odd_element();
    unlisted.unlisted.insert(odd.clone(), refused());
    assert_eq!(
        login_form(&mut unlisted, &window),
        Ok(both("/user", "/pass"))
    );

    let (mut unplaced, window) = form_beside_an_odd_element();
    unplaced.unplaced.insert(odd, refused());
    assert_eq!(
        login_form(&mut unplaced, &window),
        Ok(both("/user", "/pass"))
    );
}

#[test]
fn a_form_whose_app_stops_answering_is_read_no_further() {
    let (mut bus, window) = form_beside_an_odd_element();
    bus.unlisted.insert(
        at(":1.7", "/odd"),
        Unreadable::Unanswered("the app is not answering".to_string()),
    );
    assert_eq!(
        login_form(&mut bus, &window),
        Err("the app is not answering".to_string())
    );
}

#[test]
fn a_login_goes_in_its_fields() {
    let (mut bus, _) = form(&[
        ("/user", "text", (10, 40), &[]),
        ("/pass", "password text", (10, 80), &[]),
    ]);
    let (user, pass) = (at(":1.7", "/user"), at(":1.7", "/pass"));
    fill(
        &mut bus,
        4242,
        Some((&user, "alex")),
        Some((&pass, "s3cret")),
    )
    .unwrap();
    assert_eq!(
        bus.acted,
        [
            (user, Act::SetText("alex".to_string())),
            (pass, Act::SetText("s3cret".to_string())),
        ]
    );
}

#[test]
fn a_password_never_goes_in_a_field_that_shows_it() {
    let (mut bus, _) = form(&[
        ("/user", "text", (10, 40), &[]),
        ("/shown", "text", (10, 80), &[]),
    ]);
    let (user, shown) = (at(":1.7", "/user"), at(":1.7", "/shown"));
    let refused = fill(
        &mut bus,
        4242,
        Some((&user, "alex")),
        Some((&shown, "s3cret")),
    );
    assert_eq!(
        refused,
        Err(":1.7/shown is a text, not a password field".to_string())
    );
    assert_eq!(bus.acted, []);
}

#[test]
fn a_login_never_goes_to_another_process() {
    let (mut bus, _) = form(&[("/pass", "password text", (10, 80), &[])]);
    let pass = at(":1.7", "/pass");
    let refused = fill(&mut bus, 7, None, Some((&pass, "s3cret")));
    assert_eq!(
        refused,
        Err(":1.7/pass belongs to process 4242, not this window's 7".to_string())
    );
    assert_eq!(bus.acted, []);
}

/// Two windows of one Flatpak app are in a sandbox each, 77 and 88.
#[test]
fn a_login_never_goes_to_another_flatpak_sandbox() {
    let (mut bus, _) = form(&[("/pass", "password text", (10, 80), &[])]);
    bus.instances = [(4242, "77"), (500, "77"), (600, "88")]
        .map(|(pid, instance)| (pid, instance.to_string()))
        .into();
    let pass = at(":1.7", "/pass");
    let refused = fill(&mut bus, 600, None, Some((&pass, "s3cret")));
    assert_eq!(
        refused,
        Err(":1.7/pass belongs to process 4242, not this window's 600".to_string())
    );
    assert_eq!(bus.acted, []);
    fill(&mut bus, 500, None, Some((&pass, "s3cret"))).unwrap();
    assert_eq!(bus.acted, [(pass, Act::SetText("s3cret".to_string()))]);
}
