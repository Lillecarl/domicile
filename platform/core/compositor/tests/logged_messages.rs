//! What a log at trace says of the messages the chrome socket takes.

mod running;

use domicile_protocol::ChromeMessage;

use crate::running::Compositor;

/// A log gets shared, so it says that a key went down and not which one.
#[test]
fn a_trace_log_leaves_out_which_keys_were_pressed() {
    let compositor = Compositor::started_with_env(
        "{}",
        None,
        &[("RUST_LOG", "info,domicile_compositor=trace")],
    );
    let mut chrome = compositor.chrome();
    for message in [
        ChromeMessage::Hello {
            protocol_version: domicile_protocol::PROTOCOL_VERSION,
            checked: false,
        },
        ChromeMessage::Key {
            app_id: "app-3".to_string(),
            keycode: 30,
            pressed: true,
            modifiers: None,
        },
        ChromeMessage::KeyForInputMethod {
            keycode: 31,
            pressed: true,
        },
    ] {
        chrome
            .say(&message)
            .expect("the chrome socket takes a message");
    }

    compositor.wait_for_log("chrome -> host key_for_input_method");
    let said = compositor.complaint();
    let keys: Vec<&str> = said
        .lines()
        .filter_map(|line| {
            line.split_once("chrome -> host ")
                .map(|(_, message)| message)
        })
        .filter(|message| message.starts_with("key"))
        .collect();
    assert_eq!(keys, [r#"key app_id="app-3""#, "key_for_input_method"]);
}
