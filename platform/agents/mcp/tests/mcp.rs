//! Tests for `domicile mcp`: the Model Context Protocol server over stdio.

use std::cell::{Cell, RefCell};
use std::io::{self, BufReader, Cursor, Write};
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use domicile_atspi::MOST;
use domicile_mcp::{
    serve, serve_following, versioned, Agent, Desktops, Grant, NotLetIn, Ran, LET_GO_AFTER,
};
use domicile_protocol::{AgentReach, AgentWindow, WindowKind};
use serde_json::{json, Value};

/// Serves `requests`, one JSON-RPC message per line, with `domicile` standing
/// in for the `domicile` binary, and returns each reply. The user lets the
/// agent reach the whole desk.
fn served(requests: &[Value], domicile: impl FnMut(&[String]) -> io::Result<Ran>) -> Vec<Value> {
    served_letting(requests, domicile, |_| Ok(reaching(AgentReach::Desk).0))
}

/// [`served`], letting the agent in as `admit` says.
fn served_letting(
    requests: &[Value],
    domicile: impl FnMut(&[String]) -> io::Result<Ran>,
    admit: impl FnMut(&str) -> Result<Grant, NotLetIn>,
) -> Vec<Value> {
    let input: String = requests
        .iter()
        .map(|request| format!("{request}\n"))
        .collect();
    let mut output = Vec::new();
    serve(
        Cursor::new(input.into_bytes()),
        &mut output,
        domicile,
        admit,
        LET_GO_AFTER,
    )
    .unwrap();
    String::from_utf8(output)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}

fn refused(stderr: &str) -> io::Result<Ran> {
    Ok(Ran {
        success: false,
        stdout: String::new(),
        stderr: stderr.to_string(),
    })
}

fn printed(stdout: &str) -> io::Result<Ran> {
    Ok(Ran {
        success: true,
        stdout: stdout.to_string(),
        stderr: String::new(),
    })
}

/// What `domicile idle-time --json` prints when the user last used this
/// computer's own keyboard or pointer `seconds` ago.
fn idle_for(seconds: u64) -> io::Result<Ran> {
    printed(&format!("{{\"seconds\":0,\"local_seconds\":{seconds}}}\n"))
}

/// Long enough away that the tools that move the user's pointer and focus
/// run.
const AWAY: u64 = 3600;

fn never_run(args: &[String]) -> io::Result<Ran> {
    panic!("ran domicile {args:?}")
}

fn call(name: &str, arguments: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {"name": name, "arguments": arguments}
    })
}

/// The arguments one tool call first runs `domicile` with.
fn ran_for(name: &str, arguments: Value) -> Vec<String> {
    let mut ran = Vec::new();
    served(&[call(name, arguments)], |args| {
        if args[0] == "idle-time" {
            return idle_for(AWAY);
        }
        if ran.is_empty() {
            ran = args.to_vec();
        }
        printed("")
    });
    ran
}

#[test]
fn initialize_names_the_server_and_offers_tools() {
    let replies = served(
        &[json!({
            "jsonrpc": "2.0",
            "id": 0,
            "method": "initialize",
            "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "test", "version": "0"}}
        })],
        never_run,
    );
    assert_eq!(replies[0]["id"], 0);
    assert_eq!(replies[0]["result"]["protocolVersion"], "2025-06-18");
    assert_eq!(replies[0]["result"]["serverInfo"]["name"], "domicile");
    assert!(replies[0]["result"]["capabilities"]["tools"].is_object());
    // Agents read windows as text first, which is quicker and smaller than
    // looking at the desk.
    let instructions = replies[0]["result"]["instructions"].as_str().unwrap();
    for tool in [
        "list_windows",
        "browser_snapshot",
        "browser_text",
        "browser_find",
        "app_snapshot",
        "screenshot",
    ] {
        assert!(instructions.contains(tool), "{instructions}");
    }
    // Agents take the fewest steps and the smallest answers to read a page.
    assert!(instructions.contains("search address"), "{instructions}");
    // Agents let go whenever they wait on anything else, so the user's bar
    // never shows an agent that isn't working.
    assert!(
        instructions.contains("Before you wait on anything else"),
        "{instructions}"
    );
    // Where an agent's windows open leads, for clients that cut or skim it.
    assert!(
        instructions.starts_with("What you open opens on a workspace of your own")
            && instructions.contains("send_shell [\"workspace\", \"<name>\"]")
            && instructions.contains("pass show_to_user"),
        "{instructions}"
    );
}

#[test]
fn initialize_names_the_running_build() {
    versioned("stable 229ac5589416".to_string());
    let replies = served(
        &[json!({"jsonrpc": "2.0", "id": 0, "method": "initialize", "params": {}})],
        never_run,
    );
    assert_eq!(
        replies[0]["result"]["serverInfo"]["version"],
        "stable 229ac5589416"
    );
}

/// Clients that load tools late may show a tool's description before, or
/// instead of, the server's instructions.
#[test]
fn each_tool_that_opens_or_moves_a_window_says_where_it_opens() {
    let replies = served(
        &[json!({"jsonrpc": "2.0", "id": 0, "method": "tools/list"})],
        never_run,
    );
    let tools = replies[0]["result"]["tools"].as_array().unwrap();
    for name in ["open", "exec", "send_shell", "batch"] {
        let tool = tools.iter().find(|tool| tool["name"] == name).unwrap();
        let description = tool["description"].as_str().unwrap();
        assert!(
            description.contains("on a workspace of your own, one the user isn't on")
                && description.contains("pass show_to_user"),
            "{name}: {description}"
        );
    }
}

#[test]
fn initialize_offers_its_own_version_for_one_it_does_not_speak() {
    let replies = served(
        &[json!({
            "jsonrpc": "2.0",
            "id": 0,
            "method": "initialize",
            "params": {"protocolVersion": "1999-01-01", "capabilities": {}}
        })],
        never_run,
    );
    assert_eq!(replies[0]["result"]["protocolVersion"], "2025-06-18");
}

#[test]
fn notifications_get_no_reply() {
    let replies = served(
        &[
            json!({"jsonrpc": "2.0", "method": "notifications/initialized"}),
            json!({"jsonrpc": "2.0", "id": 7, "method": "ping"}),
        ],
        never_run,
    );
    assert_eq!(
        replies,
        vec![json!({"jsonrpc": "2.0", "id": 7, "result": {}})]
    );
}

#[test]
fn the_cli_reference_lists_the_tools_there_are() {
    let replies = served(
        &[json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})],
        never_run,
    );
    let mut tools: Vec<&str> = replies[0]["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|tool| tool["name"].as_str().unwrap())
        .collect();
    let reference = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../docs/CLI.md"),
    )
    .expect("docs/CLI.md is the CLI reference");
    let (_, table) = reference
        .split_once("| Tool | Runs |\n|---|---|\n")
        .expect("docs/CLI.md has a table of the tools");
    let mut documented: Vec<&str> = table
        .lines()
        .take_while(|line| line.starts_with('|'))
        .flat_map(|row| {
            let names = row.split(" | ").next().expect("a row has a first cell");
            names.split('`').skip(1).step_by(2)
        })
        .collect();
    tools.sort_unstable();
    documented.sort_unstable();
    assert_eq!(documented, tools);
}

#[test]
fn tools_list_describes_each_tool() {
    let replies = served(
        &[json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})],
        never_run,
    );
    let tools = replies[0]["result"]["tools"].as_array().unwrap();
    let names: Vec<&str> = tools
        .iter()
        .map(|tool| tool["name"].as_str().unwrap())
        .collect();
    assert_eq!(
        names,
        [
            "list_windows",
            "list_displays",
            "list_inputs",
            "status",
            "list_shell_commands",
            "list_bindings",
            "send_shell",
            "exec",
            "open",
            "focus_window",
            "close_window",
            "ask_for_window",
            "theme",
            "screenshot",
            "click",
            "move_pointer",
            "drag",
            "scroll",
            "key",
            "type_text",
            "browser_snapshot",
            "browser_text",
            "browser_find",
            "browser_click",
            "browser_hover",
            "browser_drag",
            "browser_scroll",
            "browser_type",
            "browser_key",
            "browser_navigate",
            "browser_screenshot",
            "browser_choose_files",
            "browser_eval",
            "app_snapshot",
            "app_click",
            "app_focus",
            "app_set_text",
            "ask_to_use_desktop",
            "stop_using_desktop",
            "batch",
        ]
    );
    for tool in tools {
        assert!(tool["description"].is_string(), "{tool}");
        assert_eq!(tool["inputSchema"]["type"], "object", "{tool}");
    }
}

#[test]
fn a_listing_runs_its_verb_for_json_and_answers_what_it_printed() {
    let mut ran = Vec::new();
    let replies = served(&[call("list_windows", json!({}))], |args| {
        ran = args.to_vec();
        printed("[{\"title\":\"notes.org\"}]\n")
    });
    assert_eq!(ran, ["list-windows", "--json"]);
    assert_eq!(
        replies[0]["result"],
        json!({
            "content": [{"type": "text", "text": "[{\"title\":\"notes.org\"}]\n"}],
            "isError": false
        })
    );
}

#[test]
fn a_failed_command_is_a_tool_error_saying_why() {
    let replies = served(&[call("focus_window", json!({"id": "abc"}))], |args| {
        if args[0] == "idle-time" {
            return idle_for(AWAY);
        }
        Ok(Ran {
            success: false,
            stdout: String::new(),
            stderr: "domicile: no window abc\n".to_string(),
        })
    });
    assert_eq!(replies[0]["result"]["isError"], true);
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "domicile: no window abc\n"
    );
}

#[test]
fn send_shell_passes_its_words() {
    assert_eq!(
        ran_for("send_shell", json!({"words": ["floating", "toggle"]})),
        ["send-shell", "--agent", "7", "floating", "toggle"]
    );
}

#[test]
fn send_shell_on_a_window_takes_it_with_the_agents_keyboard_then_aims_at_it() {
    // A command on the agent's own window moves nothing of the user's, so it
    // doesn't wait for them.
    let mut ran = Vec::new();
    let replies = served(
        &[call(
            "send_shell",
            json!({"words": ["move", "--window", "n1", "container", "to", "workspace", "3"]}),
        )],
        |args: &[String]| match args[0].as_str() {
            "idle-time" => panic!("a command on the agent's own window waited for the user"),
            _ => desk(&mut ran)(args),
        },
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert_eq!(
        ran,
        [
            vec!["focus-window", "--agent", "7", "n1"],
            vec![
                "send-shell",
                "--agent",
                "7",
                "move",
                "--window",
                "n1",
                "container",
                "to",
                "workspace",
                "3"
            ],
        ]
    );
}

#[test]
fn send_shell_on_a_window_the_agent_cant_take_says_why() {
    let replies = served(
        &[call(
            "send_shell",
            json!({"words": ["kill", "--window", "n1"]}),
        )],
        |args: &[String]| match args[0].as_str() {
            "focus-window" => refused("the user is using window n1"),
            other => panic!("ran {other} after the window was refused"),
        },
    );
    assert_eq!(replies[0]["result"]["isError"], true);
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "the user is using window n1"
    );
}

/// Every run of `domicile` a call to tool `name` makes, as each succeeds.
fn runs_for(name: &str, arguments: Value) -> Vec<String> {
    let mut ran = Vec::new();
    served(&[call(name, arguments)], |args| {
        if args[0] == "idle-time" {
            return idle_for(AWAY);
        }
        ran.push(args.join(" "));
        printed("")
    });
    ran
}

/// What `domicile` runs to open an agent's windows on its own workspace.
const OWN: &str = "send-shell --agent 7 workspace own";

#[test]
fn exec_runs_its_argv_for_the_agents_seat_on_its_own_workspace() {
    assert_eq!(
        runs_for("exec", json!({"argv": ["kitty", "--hold", "btop"]})),
        [OWN, "exec --agent 7 kitty --hold btop"]
    );
}

/// What `domicile` runs to open an agent's windows beside the user's.
const WITH_USER: &str = "send-shell --agent 7 workspace with_user";

/// Native window `id` titled `title`, held by the agent's seat, as
/// `list-windows --json` prints it.
fn a_programs_window(id: &str, title: &str) -> Value {
    json!({
        "id": id, "kind": "native", "title": title, "app": "kitty", "pid": 4,
        "size": [800.0, 600.0], "focused": false, "urgent": false,
        "held_by": "agent-7", "focused_by": "agent-7", "url": null,
        "private": false, "engine_id": null,
    })
}

#[test]
fn a_program_shown_to_the_user_is_the_only_window_that_opens_beside_theirs() {
    let (mut ran, mut listed) = (Vec::new(), 0);
    let replies = served(
        &[call(
            "exec",
            json!({"argv": ["kitty"], "show_to_user": true}),
        )],
        |args: &[String]| {
            if args[0] == "idle-time" {
                return idle_for(AWAY);
            }
            ran.push(args.join(" "));
            if args[0] != "list-windows" {
                return printed("");
            }
            listed += 1;
            // The agent already had a window, and the program takes a while.
            let old = a_programs_window("w1", "notes");
            printed(&match listed {
                1 | 2 => json!([old]).to_string(),
                _ => json!([old, a_programs_window("w2", "kitty")]).to_string(),
            })
        },
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "Opened window w2, \"kitty\"."
    );
    assert_eq!(
        ran,
        [
            WITH_USER,
            "list-windows --json",
            "exec --agent 7 kitty",
            "list-windows --json",
            "list-windows --json",
            OWN,
        ]
    );
}

#[test]
fn a_page_shown_to_the_user_is_the_only_window_that_opens_beside_theirs() {
    let mut ran = Vec::new();
    served(
        &[call(
            "open",
            json!({"target": "https://example.com/", "show_to_user": true}),
        )],
        opening(&mut ran, 1, "https:"),
    );
    assert_eq!(ran.first().map(String::as_str), Some(WITH_USER));
    assert_eq!(ran.last().map(String::as_str), Some(OWN));
}

#[test]
fn a_program_that_fails_leaves_the_next_window_on_the_agents_workspace() {
    let mut ran = Vec::new();
    let replies = served(
        &[call(
            "exec",
            json!({"argv": ["not-installed"], "show_to_user": true}),
        )],
        |args: &[String]| match args[0].as_str() {
            "idle-time" => idle_for(AWAY),
            "list-windows" => printed("[]"),
            _ => {
                ran.push(args.join(" "));
                match args[0].as_str() {
                    "exec" => refused("not-installed: not found"),
                    _ => printed(""),
                }
            }
        },
    );
    assert_eq!(replies[0]["result"]["isError"], true, "{replies:?}");
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "not-installed: not found"
    );
    assert_eq!(ran, [WITH_USER, "exec --agent 7 not-installed", OWN]);
}

#[test]
fn a_program_not_run_since_the_windows_were_not_listed_leaves_the_next_one_alone() {
    let mut ran = Vec::new();
    let replies = served(
        &[call(
            "exec",
            json!({"argv": ["kitty"], "show_to_user": true}),
        )],
        |args: &[String]| match args[0].as_str() {
            "idle-time" => idle_for(AWAY),
            "list-windows" => refused("the compositor is not answering"),
            _ => {
                ran.push(args.join(" "));
                printed("")
            }
        },
    );
    assert_eq!(replies[0]["result"]["isError"], true, "{replies:?}");
    assert_eq!(ran, [WITH_USER, OWN]);
}

#[test]
fn a_program_still_to_show_opens_beside_the_users_when_it_does() {
    let mut ran = Vec::new();
    let replies = served(
        &[call(
            "exec",
            json!({"argv": ["gimp"], "show_to_user": true}),
        )],
        |args: &[String]| match args[0].as_str() {
            "idle-time" => idle_for(AWAY),
            "list-windows" => printed("[]"),
            _ => {
                ran.push(args.join(" "));
                printed("")
            }
        },
    );
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "No window of yours showed it within 5 s: list_windows lists it once it does."
    );
    assert_eq!(ran, [WITH_USER, "exec --agent 7 gimp"]);
}

#[test]
fn a_site_shown_as_an_app_is_not_waited_for() {
    // It may be the user's open one.
    assert_eq!(
        runs_for(
            "open",
            json!({"target": "https://example.com", "app": true, "show_to_user": true})
        ),
        [WITH_USER, "open --agent 7 --app https://example.com"]
    );
}

/// What `open` runs and answers for a file, as the desk lists `before` and,
/// once it is open, `after`.
fn opening_a_file(before: Value, after: Value) -> (Vec<String>, Value) {
    let (mut ran, mut opened) = (Vec::new(), false);
    let mut replies = served(
        &[call("open", json!({"target": "/home/me/notes.txt"}))],
        |args: &[String]| {
            if args[0] == "idle-time" {
                return idle_for(AWAY);
            }
            ran.push(args.join(" "));
            opened |= args[0] == "open";
            printed(&match args[0].as_str() {
                "list-windows" if opened => after.to_string(),
                "list-windows" => before.to_string(),
                _ => String::new(),
            })
        },
    );
    (ran, replies.remove(0)["result"].take())
}

#[test]
fn a_file_opens_on_the_agents_workspace_and_answers_with_its_window() {
    let old = a_programs_window("w1", "todo.txt");
    let (ran, answered) = opening_a_file(
        json!([old]),
        json!([old, a_programs_window("w2", "notes.txt")]),
    );
    assert_eq!(
        answered["content"][0]["text"],
        "Opened window w2, \"notes.txt\"."
    );
    assert_eq!(
        ran,
        [
            OWN,
            "list-windows --json",
            "open --agent 7 /home/me/notes.txt",
            "list-windows --json",
        ]
    );
}

#[test]
fn a_file_no_window_of_the_agents_shows_may_be_in_the_users() {
    let mut users = a_programs_window("w2", "notes.txt");
    users["held_by"] = Value::Null;
    users["focused_by"] = Value::Null;
    let (_, answered) = opening_a_file(json!([]), json!([users]));
    assert_eq!(answered["isError"], false);
    assert_eq!(
        answered["content"][0]["text"],
        "No window of yours showed it within 5 s: list_windows lists it once it does. An app \
         that was already running may have opened it in a window of the user's."
    );
}

#[test]
fn a_file_the_browser_opens_answers_once_it_loads() {
    let mut ran = Vec::new();
    let replies = served(
        &[call(
            "open",
            json!({"target": "file:///home/me/report.html"}),
        )],
        opening(&mut ran, 1, "file:"),
    );
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "Opened browser window w2, \"Example Domain\". It loaded."
    );
}

#[test]
fn open_refuses_a_show_to_user_that_is_not_true_or_false() {
    let replies = served(
        &[call(
            "open",
            json!({"target": "/home/me/notes.txt", "show_to_user": "yes"}),
        )],
        |args: &[String]| match args[0].as_str() {
            "idle-time" => idle_for(AWAY),
            other => panic!("ran {other} for a wrong show_to_user"),
        },
    );
    assert_eq!(replies[0]["result"]["isError"], true);
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "show_to_user is true or false, and was given \"yes\""
    );
}

#[test]
fn exec_runs_and_says_so_where_the_shell_has_no_workspace_of_an_agents_own() {
    // Such a shell places the windows its own way.
    let mut ran = Vec::new();
    let replies = served(
        &[call("exec", json!({"argv": ["kitty"]}))],
        |args: &[String]| match args[0].as_str() {
            "idle-time" => idle_for(AWAY),
            "send-shell" => refused("the shell runs no agent's command on its own desk"),
            _ => {
                ran.push(args.join(" "));
                printed("")
            }
        },
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "The shell opens it where it chooses: the shell runs no agent's command on its own desk\n"
    );
    assert_eq!(ran, ["exec --agent 7 kitty"]);
}

#[test]
fn open_takes_an_app_flag_and_a_profile_for_the_agents_seat() {
    assert_eq!(
        runs_for(
            "open",
            json!({"target": "https://example.com", "app": true, "profile": "work"})
        ),
        [
            OWN,
            "open --agent 7 --app --profile work https://example.com"
        ]
    );
}

/// Stands in for `domicile` as `open` opens browser window `w2` for the
/// agent's seat: listed once asked for after the open, at first with no
/// title. Its page loads on the second ask, and has a size on the `sized`th.
/// Its address's scheme is `protocol`. Records every run in `ran`.
fn opening<'a>(
    ran: &'a mut Vec<String>,
    sized: usize,
    protocol: &'a str,
) -> impl FnMut(&[String]) -> io::Result<Ran> + 'a {
    let (mut opened, mut listed, mut loading, mut measured) = (false, 0, 0, 0);
    move |args| {
        ran.push(args.join(" "));
        match args[0].as_str() {
            "open" => {
                opened = true;
                printed("")
            }
            "send-shell" => printed(""),
            "list-windows" if !opened => printed("[]\n"),
            "list-windows" => {
                listed += 1;
                let title = match listed {
                    1 => "",
                    _ => "Example Domain",
                };
                printed(&format!(
                    "[{{\"id\": \"w2\", \"kind\": \"browser\", \"title\": \"{title}\", \"app\": null, \"pid\": null, \"size\": null, \"focused\": false, \"urgent\": false, \"held_by\": \"agent-7\", \"focused_by\": \"agent-7\", \"url\": \"https://example.com/\", \"private\": false, \"engine_id\": \"2\"}}]\n"
                ))
            }
            "call-devtools" if args[3] == "Domicile.loading" => {
                loading += 1;
                printed(&format!("{}\n", json!({"loading": loading < 2})))
            }
            "call-devtools" if args[3] == "Runtime.evaluate" => printed(&format!(
                "{}\n",
                json!({"result": {"type": "string", "value": protocol}})
            )),
            "call-devtools" => {
                measured += 1;
                let width = if measured < sized { 0 } else { 800 };
                let viewport = json!({"clientWidth": width});
                printed(&format!(
                    "{}\n",
                    json!({"cssVisualViewport": viewport, "visualViewport": viewport})
                ))
            }
            _ => panic!("ran domicile {args:?}"),
        }
    }
}

#[test]
fn opening_an_address_answers_once_its_window_loads_with_its_id_and_title() {
    let mut ran = Vec::new();
    let replies = served(
        &[call("open", json!({"target": "https://example.com/"}))],
        opening(&mut ran, 2, "https:"),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "Opened browser window w2, \"Example Domain\". It loaded."
    );
    // A page the shell has not given a size yet has its elements elsewhere, so
    // a click sent now would miss.
    assert_eq!(
        ran,
        [
            OWN,
            "list-windows --json",
            "open --agent 7 https://example.com/",
            "list-windows --json",
            "call-devtools --window w2 Domicile.loading {}",
            "call-devtools --window w2 Domicile.loading {}",
            "call-devtools --window w2 Runtime.evaluate {\"expression\":\"location.protocol\",\"returnByValue\":true}",
            "call-devtools --window w2 Page.getLayoutMetrics {}",
            "call-devtools --window w2 Page.getLayoutMetrics {}",
            "list-windows --json",
        ]
    );
}

#[test]
fn opening_an_address_that_does_not_load_says_so() {
    let mut ran = Vec::new();
    let replies = served(
        &[call("open", json!({"target": "https://example.com/"}))],
        opening(&mut ran, 2, "chrome-error:"),
    );
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "Opened browser window w2, \"Example Domain\". It did not load: the window shows an \
         error page."
    );
}

#[test]
fn opening_an_address_says_when_the_shell_gives_its_window_no_size() {
    let mut ran = Vec::new();
    let replies = served(
        &[call("open", json!({"target": "https://example.com/"}))],
        opening(&mut ran, usize::MAX, "https:"),
    );
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "Opened browser window w2, \"Example Domain\". It loaded. The shell has not drawn it, \
         so a click may miss."
    );
}

#[test]
fn closing_a_window_closes_the_agents_focus_or_takes_the_one_named_first() {
    assert_eq!(
        ran_for("close_window", json!({})),
        ["close-window", "--agent", "7"]
    );
    let mut ran = Vec::new();
    let replies = served(
        &[call("close_window", json!({"window": "abc"}))],
        desk(&mut ran),
    );
    assert_eq!(replies[0]["result"]["isError"], false);
    assert_eq!(
        ran,
        [
            vec!["focus-window", "--agent", "7", "abc"],
            vec!["close-window", "--agent", "7", "--window", "abc"],
        ]
    );
}

#[test]
fn theme_with_no_change_prints_it() {
    assert_eq!(ran_for("theme", json!({})), ["theme"]);
    assert_eq!(
        ran_for("theme", json!({"change": "dark"})),
        ["theme", "dark"]
    );
}

/// What `domicile screenshot --fit` prints for a 3840x1080 desk fit into
/// 1280 pixels: a third of its size.
const THIRD: &str =
    "{\"place\":{\"position\":[0,0],\"size\":[3840,1080]},\"width\":1280,\"height\":360}\n";

/// What `domicile screenshot --fit` prints for the desk's area 300,150
/// 600x300, which fits.
const ZOOMED: &str =
    "{\"place\":{\"position\":[300,150],\"size\":[600,300]},\"width\":600,\"height\":300}\n";

/// Stands in for `domicile`: writes a PNG for `screenshot`, which must hide
/// private windows, and records every other run in `ran`, and each `--area`
/// asked for.
fn desk<'a>(ran: &'a mut Vec<Vec<String>>) -> impl FnMut(&[String]) -> io::Result<Ran> + 'a {
    move |args| {
        if args[0] == "idle-time" {
            idle_for(AWAY)
        } else if args[0] == "screenshot" {
            assert_eq!(args[1..3], ["--fit", "1280"]);
            std::fs::write(args.last().unwrap(), b"\x89PNG").unwrap();
            // Private windows are always blacked out.
            match &args[3..] {
                [hide, _] if hide == "--hide-private" => printed(THIRD),
                [flag, area, hide, _] if flag == "--area" && hide == "--hide-private" => {
                    ran.push(vec![flag.clone(), area.clone()]);
                    printed(ZOOMED)
                }
                _ => panic!("ran domicile {args:?}"),
            }
        } else {
            ran.push(args.to_vec());
            printed("")
        }
    }
}

#[test]
fn screenshot_answers_the_desk_shrunk_to_fit_and_what_it_shows() {
    let mut ran = Vec::new();
    let replies = served(&[call("screenshot", json!({}))], desk(&mut ran));
    assert_eq!(
        replies[0]["result"]["content"][0],
        json!({"type": "image", "data": "iVBORw==", "mimeType": "image/png"})
    );
    assert!(replies[0]["result"]["content"][1]["text"]
        .as_str()
        .unwrap()
        .contains("1280x360"));
}

#[test]
fn pointing_before_a_screenshot_is_a_tool_error_asking_for_one() {
    let replies = served(&[call("click", json!({"x": 1, "y": 1}))], never_run);
    assert_eq!(replies[0]["result"]["isError"], true);
    assert!(replies[0]["result"]["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("screenshot"));
}

#[test]
fn pointer_tools_take_the_last_screenshots_pixels_to_the_desks() {
    let mut ran = Vec::new();
    served(
        &[
            call("screenshot", json!({})),
            call("click", json!({"x": 100, "y": 50})),
            call("click", json!({"x": 100, "y": 50, "button": "right"})),
            call("click", json!({"x": 100, "y": 50, "count": 2})),
            call("move_pointer", json!({"x": 1, "y": 2})),
            call("drag", json!({"from": [10, 10], "to": [20, 20.5]})),
            call("scroll", json!({"x": 1, "y": 1, "dx": 0, "dy": 40})),
        ],
        desk(&mut ran),
    );
    let ran: Vec<Vec<&str>> = ran
        .iter()
        .map(|args| args.iter().map(String::as_str).collect())
        .collect();
    assert_eq!(
        ran,
        [
            vec!["pointer", "--agent", "7", "300,150", "click"],
            vec!["pointer", "--agent", "7", "300,150", "right-click"],
            vec!["pointer", "--agent", "7", "300,150", "double-click"],
            vec!["pointer", "--agent", "7", "3,6"],
            vec!["drag", "--agent", "7", "30,30", "60,61.5"],
            vec!["pointer", "--agent", "7", "3,3"],
            vec!["scroll", "--agent", "7", "0,120"],
        ]
    );
}

#[test]
fn pointing_outside_the_last_screenshot_is_refused_with_its_size() {
    let mut ran = Vec::new();
    let replies = served(
        &[
            call("screenshot", json!({})),
            call("click", json!({"x": 1280, "y": 50})),
            call("click", json!({"x": 100, "y": -1})),
            call("drag", json!({"from": [10, 10], "to": [20, 360]})),
        ],
        desk(&mut ran),
    );
    for reply in &replies[1..] {
        assert_eq!(reply["result"]["isError"], true);
        let said = texts(reply);
        assert!(said.contains("which is 1280 by 360 pixels"), "{said}");
    }
    assert!(ran.is_empty(), "{ran:?}");
}

/// An agent's own windows open on a workspace the user isn't on, and a point
/// there lands in whatever the user has on screen.
#[test]
fn a_refused_pointer_tool_names_the_tools_that_reach_a_window_off_screen() {
    let calls = [
        ("click", json!({"x": 1, "y": 1})),
        ("move_pointer", json!({"x": 1, "y": 1})),
        ("drag", json!({"from": [1, 1], "to": [2, 2]})),
        ("scroll", json!({"x": 1, "y": 1, "dx": 0, "dy": 9})),
    ];
    for (tool, arguments) in calls {
        let mut ran = Vec::new();
        let mut desk = desk(&mut ran);
        let replies = served(
            &[call("screenshot", json!({})), call(tool, arguments)],
            |args| match args[0].as_str() {
                "pointer" | "drag" | "scroll" => refused("the user is using this window\n"),
                _ => desk(args),
            },
        );
        let answer = &replies[1]["result"];
        assert_eq!(answer["isError"], true, "{tool}");
        let said = answer["content"][0]["text"].as_str().unwrap();
        assert!(
            said.starts_with("the user is using this window\n"),
            "{said}"
        );
        for instead in [
            "browser_click",
            "browser_hover",
            "browser_drag",
            "browser_scroll",
        ] {
            assert!(said.contains(instead), "{tool} answered {said}");
        }
    }
}

#[test]
fn a_screenshot_of_an_area_of_the_last_zooms_in_and_points_go_there() {
    let mut ran = Vec::new();
    let replies = served(
        &[
            call("screenshot", json!({})),
            call("screenshot", json!({"area": [100, 50, 200, 100]})),
            call("click", json!({"x": 10, "y": 10})),
        ],
        desk(&mut ran),
    );
    assert!(replies[1]["result"]["content"][1]["text"]
        .as_str()
        .unwrap()
        .contains("600x300"));
    assert_eq!(
        ran,
        [
            vec!["--area".to_string(), "300,150,600x300".to_string()],
            ["pointer", "--agent", "7", "310,160", "click"]
                .map(str::to_string)
                .to_vec(),
        ]
    );
    let replies = served(
        &[call("screenshot", json!({"area": [0, 0, 10, 10]}))],
        never_run,
    );
    assert_eq!(replies[0]["result"]["isError"], true);
}

#[test]
fn keys_and_text_go_to_key_and_type() {
    assert_eq!(
        ran_for("key", json!({"chord": "ctrl+l"})),
        ["key", "--agent", "7", "ctrl+l"]
    );
    assert_eq!(
        ran_for("type_text", json!({"text": "Hi there"})),
        ["type", "--agent", "7", "Hi there"]
    );
    assert_eq!(
        ran_for("focus_window", json!({"id": "n1"})),
        ["focus-window", "--agent", "7", "n1"]
    );
}

#[test]
fn asking_for_a_window_asks_on_the_agents_seat_saying_why() {
    assert_eq!(
        ran_for(
            "ask_for_window",
            json!({"window": "n1", "why": "To fill in the form."})
        ),
        [
            "ask-for-window",
            "--agent",
            "7",
            "n1",
            "To fill in the form."
        ]
    );
    let replies = served(
        &[call("ask_for_window", json!({"window": "n1"}))],
        never_run,
    );
    assert_eq!(replies[0]["result"]["isError"], true);
}

/// Each tool that points or types on the agent's own seat, with arguments it
/// takes after a screenshot.
fn on_its_own_seat() -> [(&'static str, Value); 10] {
    [
        ("click", json!({"x": 1, "y": 1})),
        ("move_pointer", json!({"x": 1, "y": 1})),
        ("drag", json!({"from": [1, 1], "to": [2, 2]})),
        ("scroll", json!({"x": 1, "y": 1, "dx": 0, "dy": 1})),
        ("key", json!({"chord": "ctrl+l"})),
        ("type_text", json!({"text": "hi"})),
        ("focus_window", json!({"id": "n1"})),
        ("send_shell", json!({"words": ["floating", "toggle"]})),
        ("close_window", json!({})),
        (
            "ask_for_window",
            json!({"window": "n1", "why": "To fill it in."}),
        ),
    ]
}

#[test]
fn tools_on_the_agents_own_seat_run_while_the_user_uses_the_desktop() {
    for (name, arguments) in on_its_own_seat() {
        let mut ran = Vec::new();
        let replies = served(
            &[call("screenshot", json!({})), call(name, arguments)],
            |args: &[String]| match args[0].as_str() {
                "idle-time" => panic!("{name} waited for the user"),
                _ => desk(&mut ran)(args),
            },
        );
        assert_eq!(replies[1]["result"]["isError"], false, "{name}");
        assert!(
            ran.iter().all(|args| args[1..3] == ["--agent", "7"]),
            "{name} ran {ran:?}"
        );
    }
}

#[test]
fn a_missing_argument_is_a_tool_error_naming_it() {
    let replies = served(&[call("focus_window", json!({}))], never_run);
    assert_eq!(replies[0]["result"]["isError"], true);
    assert!(replies[0]["result"]["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("id"));
}

#[test]
fn an_unknown_tool_is_an_invalid_params_error() {
    let replies = served(&[call("power_off", json!({}))], never_run);
    assert_eq!(replies[0]["error"]["code"], -32602);
}

#[test]
fn an_unknown_method_is_method_not_found() {
    let replies = served(
        &[json!({"jsonrpc": "2.0", "id": 3, "method": "resources/list"})],
        never_run,
    );
    assert_eq!(replies[0]["id"], 3);
    assert_eq!(replies[0]["error"]["code"], -32601);
}

#[test]
fn a_line_that_is_not_json_is_a_parse_error() {
    let mut output = Vec::new();
    serve(
        Cursor::new("{not json\n"),
        &mut output,
        never_run,
        |_| panic!("nothing was called"),
        LET_GO_AFTER,
    )
    .unwrap();
    let reply: Value = serde_json::from_slice(&output).unwrap();
    assert_eq!(reply["id"], Value::Null);
    assert_eq!(reply["error"]["code"], -32700);
}

#[test]
fn a_line_that_is_not_text_is_a_parse_error_and_the_next_is_answered() {
    let ping = json!({"jsonrpc": "2.0", "id": 1, "method": "ping"});
    let mut output = Vec::new();
    serve(
        Cursor::new([b"\xff\n".as_slice(), ping.to_string().as_bytes()].concat()),
        &mut output,
        never_run,
        |_| panic!("nothing was called"),
        LET_GO_AFTER,
    )
    .unwrap();
    let replies: Vec<Value> = String::from_utf8(output)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(replies[0]["error"]["code"], -32700);
    assert_eq!(replies[1]["result"], json!({}));
}

#[test]
fn arguments_that_are_not_an_object_are_a_tool_error() {
    let replies = served(&[call("list_windows", json!("all"))], never_run);
    assert_eq!(replies[0]["result"]["isError"], true);
}

/// The DevTools methods the engine sends for `domicile call-devtools`, as
/// `kDevToolsMethods` in the engine's `command_protocol.h` lists them.
const AGENTS_METHODS: [&str; 24] = [
    "Accessibility.getFullAXTree",
    "Accessibility.getPartialAXTree",
    "Accessibility.queryAXTree",
    "DOM.focus",
    "DOM.getBoxModel",
    "DOM.getContentQuads",
    "DOM.scrollIntoViewIfNeeded",
    "DOMSnapshot.captureSnapshot",
    "Domicile.chooseFiles",
    "Domicile.close",
    "Domicile.fileChooser",
    "Domicile.loading",
    "Input.dispatchKeyEvent",
    "Input.dispatchMouseEvent",
    "Input.insertText",
    "Input.synthesizeScrollGesture",
    "Input.synthesizeTapGesture",
    "Page.captureScreenshot",
    "Page.getLayoutMetrics",
    "Page.getNavigationHistory",
    "Page.navigate",
    "Page.navigateToHistoryEntry",
    "Page.reload",
    "Runtime.evaluate",
];

/// `domicile call-devtools` arguments without the agent session, which every input
/// method names and no other does: the page it drives copies to that agent's
/// own clipboard.
fn for_the_agent(args: &[String]) -> Vec<String> {
    match args {
        [devtools, flag, session, rest @ ..]
            if devtools == "call-devtools" && flag == "--agent" =>
        {
            assert_eq!(session, "7", "sent for the agent's own session");
            assert!(
                rest.iter().any(|arg| arg.starts_with("Input.")),
                "only input names the agent: {args:?}"
            );
            std::iter::once(devtools.clone())
                .chain(rest.iter().cloned())
                .collect()
        }
        [devtools, ..] if devtools == "call-devtools" => {
            assert!(
                !args.iter().any(|arg| arg.starts_with("Input.")),
                "input names the agent: {args:?}"
            );
            args.to_vec()
        }
        _ => args.to_vec(),
    }
}

/// Stands in for `domicile call-devtools` on browser window `w1`: answers each
/// method from `answers` and records every method in `ran`. The agent's
/// keyboard takes the window, unrecorded: see
/// [`each_act_on_a_windows_page_gives_it_the_agents_keyboard`].
fn page<'a>(
    answers: &'a [(&'a str, Value)],
    ran: &'a mut Vec<(String, Value)>,
) -> impl FnMut(&[String]) -> io::Result<Ran> + 'a {
    move |args| {
        if args == ["list-windows", "--json"] {
            return printed("[{\"id\": \"w1\", \"kind\": \"browser\", \"title\": \"\", \"app\": null, \"pid\": null, \"size\": null, \"focused\": false, \"urgent\": false, \"url\": null, \"private\": false, \"engine_id\": \"1\", \"views\": []}]\n");
        }
        if args[0] == "focus-window" || args[0] == "hold-window" {
            return printed("");
        }
        let args = for_the_agent(args);
        assert_eq!(args[..3], ["call-devtools", "--window", "w1"]);
        let params: Value = serde_json::from_str(&args[4]).unwrap();
        ran.push((args[3].clone(), params));
        if !AGENTS_METHODS.contains(&args[3].as_str()) {
            return refused(&format!("\"{}\" is not a method agents get", args[3]));
        }
        let answer = answers
            .iter()
            .find(|(method, _)| *method == args[3])
            .map_or_else(|| unasked(&args[3]), |(_, answer)| answer.clone());
        printed(&format!("{answer}\n"))
    }
}

/// What the fake page answers `method` with when a test gives no answer: a
/// page that has loaded and lays nothing out, and an empty result for the
/// rest.
fn unasked(method: &str) -> Value {
    match method {
        "Domicile.loading" => json!({"loading": false}),
        "Accessibility.getFullAXTree"
        | "Accessibility.getPartialAXTree"
        | "Accessibility.queryAXTree" => json!({"nodes": []}),
        "DOMSnapshot.captureSnapshot" => laid_out(&[]),
        _ => json!({}),
    }
}

/// A reply's text parts, a line each.
fn texts(reply: &Value) -> String {
    reply["result"]["content"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|part| part["text"].as_str())
        .map(|text| format!("{text}\n"))
        .collect()
}

/// DOM.getContentQuads's answer for an element at 10,20 to 110,40.
fn quads() -> (&'static str, Value) {
    (
        "DOM.getContentQuads",
        json!({"quads": [[10, 20, 110, 20, 110, 40, 10, 40]]}),
    )
}

#[test]
fn a_batch_runs_its_steps_in_order_and_reads_the_window_once_at_the_end() {
    let mut ran = Vec::new();
    let replies = served(
        &[call(
            "batch",
            json!({"steps": [
                {"tool": "browser_click", "arguments": {"window": "w1", "ref": "12"}},
                {"tool": "browser_type", "arguments": {"window": "w1", "ref": "12", "text": "hi"}},
                {"tool": "browser_key", "arguments": {"window": "w1", "key": "Enter"}},
            ]}),
        )],
        page(&[quads()], &mut ran),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    let methods: Vec<&str> = ran.iter().map(|(method, _)| method.as_str()).collect();
    assert_eq!(
        methods
            .iter()
            .filter(|method| **method == "Accessibility.getFullAXTree")
            .count(),
        1,
        "{methods:?}"
    );
    assert_eq!(methods.last(), Some(&"Accessibility.getFullAXTree"));
    assert!(methods.contains(&"Input.insertText"));
    // One text, since a client runs a result's texts together.
    let content = replies[0]["result"]["content"].as_array().unwrap();
    assert_eq!(content.len(), 1, "{content:?}");
    let text = content[0]["text"].as_str().unwrap();
    assert!(
        text.starts_with("1. clicked element 12\n2. typed\n3. pressed Enter\nIn w1: "),
        "{text}"
    );
}

#[test]
fn a_snapshot_in_a_batch_reads_the_page_once_it_loads() {
    let mut ran = Vec::new();
    let replies = served(
        &[call(
            "batch",
            json!({"steps": [
                {"tool": "browser_key", "arguments": {"window": "w1", "key": "Enter"}},
                {"tool": "browser_snapshot", "arguments": {"window": "w1"}},
            ]}),
        )],
        page(&[], &mut ran),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    let methods: Vec<&str> = ran.iter().map(|(method, _)| method.as_str()).collect();
    assert_eq!(
        methods[..4],
        [
            "Input.dispatchKeyEvent",
            "Input.dispatchKeyEvent",
            "Domicile.loading",
            "Accessibility.getFullAXTree"
        ]
    );
}

#[test]
fn a_batch_that_opens_a_file_chooser_says_the_page_waits_on_it() {
    let mut ran = Vec::new();
    let chooser =
        json!({"chooser": {"mode": "open", "accept": [], "suggestedName": "", "folder": ""}});
    let replies = served(
        &[call(
            "batch",
            json!({"steps": [
                {"tool": "browser_type", "arguments": {"window": "w1", "text": "hi"}},
                {"tool": "browser_key", "arguments": {"window": "w1", "key": "Enter"}},
            ]}),
        )],
        page(&[("Domicile.fileChooser", chooser)], &mut ran),
    );
    let text = texts(&replies[0]);
    assert!(
        text.contains(
            "In w1: The page waits on a file chooser for a file: answer it with browser_choose_files."
        ),
        "{text}"
    );
}

#[test]
fn a_batch_that_opens_a_views_file_chooser_says_which_view_waits_on_it() {
    let mut ran = Vec::new();
    let chooser =
        json!({"chooser": {"mode": "open", "accept": [], "suggestedName": "", "folder": ""}});
    let replies = served(
        &[call(
            "batch",
            json!({"steps": [
                {"tool": "browser_click", "arguments": {"window": "w1", "ref": "9:12"}},
                {"tool": "browser_key", "arguments": {"window": "w1", "view": "9", "key": "Enter"}},
            ]}),
        )],
        electron_window(&[quads(), ("Domicile.fileChooser", chooser)], &mut ran),
    );
    let text = texts(&replies[0]);
    let waits = "The page waits on a file chooser for a file: answer it with browser_choose_files.";
    assert!(
        text.contains(&format!("In w1: In view 9: {waits}")),
        "{text}"
    );
    assert_eq!(text.matches(waits).count(), 1, "{text}");
}

#[test]
fn a_batch_stops_at_the_first_step_that_fails() {
    let mut ran = Vec::new();
    let replies = served(
        &[call(
            "batch",
            json!({"steps": [
                {"tool": "browser_click", "arguments": {"window": "w1", "ref": "12"}},
                {"tool": "browser_type", "arguments": {"window": "w1"}},
                {"tool": "browser_key", "arguments": {"window": "w1", "key": "Enter"}},
            ]}),
        )],
        page(&[quads()], &mut ran),
    );
    assert_eq!(replies[0]["result"]["isError"], true);
    let text = texts(&replies[0]);
    assert!(text.contains("1. clicked element 12"), "{text}");
    assert!(text.contains("2. browser_type takes text"), "{text}");
    assert!(text.contains("Step 3 did not run"), "{text}");
    assert!(!ran.iter().any(|(_, params)| params["type"] == "keyDown"));
    // What the click changed is still read.
    assert_eq!(ran.last().unwrap().0, "Accessibility.getFullAXTree");
}

#[test]
fn a_batch_reads_a_native_window_once_and_says_which_steps_did_not_run() {
    let mut ran: Vec<Vec<String>> = Vec::new();
    let replies = served(
        &[call(
            "batch",
            json!({"steps": [
                {"tool": "app_click", "arguments": {"window": "n1", "ref": ":1.7/w/1"}},
                {"tool": "app_focus", "arguments": {"window": "n1", "ref": ":1.7/w/2"}},
                {"tool": "app_click", "arguments": {"window": "n1"}},
                {"tool": "app_click", "arguments": {"window": "n1", "ref": ":1.7/w/3"}},
                {"tool": "app_click", "arguments": {"window": "n1", "ref": ":1.7/w/4"}},
            ]}),
        )],
        |args| {
            ran.push(args.to_vec());
            printed("- button \"OK\"\n")
        },
    );
    let reads = ran.iter().filter(|args| args[0] == "accessibility").count();
    assert_eq!(reads, 1, "{ran:?}");
    let text = texts(&replies[0]);
    assert!(text.contains("Steps 4 to 5 did not run."), "{text}");
    assert!(text.contains("In n1: "), "{text}");
}

#[test]
fn a_batch_reads_nothing_again_once_the_user_stops_it() {
    let stopped = Rc::new(Cell::new(false));
    let stopping = Rc::clone(&stopped);
    let mut ran = Vec::new();
    let answers = [quads()];
    let mut acting = page(&answers, &mut ran);
    let replies = served_letting(
        &[call(
            "batch",
            json!({"steps": [
                {"tool": "browser_click", "arguments": {"window": "w1", "ref": "12"}},
                {"tool": "browser_key", "arguments": {"window": "w1", "key": "Enter"}},
            ]}),
        )],
        |args| {
            // The user presses Stop as the agent clicks.
            stopping.set(true);
            acting(args)
        },
        |_| {
            let stopped = Rc::clone(&stopped);
            Ok(Grant {
                session: 7,
                reach: Box::new(|| AgentReach::Desk),
                stopped: Box::new(move || stopped.get()),
                locked: Box::new(|| Ok(false)),
                gone: Box::new(|| false),
                did: Box::new(|_| {}),
            })
        },
    );
    drop(acting);
    assert_eq!(replies[0]["result"]["isError"], true);
    assert!(!ran
        .iter()
        .any(|(method, _)| method == "Accessibility.getFullAXTree"));
}

#[test]
fn a_batch_takes_one_to_twenty_steps() {
    let step = json!({"tool": "status", "arguments": {}});
    for steps in [json!(null), json!([]), json!(vec![step; 21])] {
        let replies = served(&[call("batch", json!({"steps": steps}))], never_run);
        assert_eq!(replies[0]["result"]["isError"], true, "{steps}");
    }
}

#[test]
fn a_batch_holds_no_batch_and_neither_asks_nor_lets_go() {
    for tool in ["batch", "ask_to_use_desktop", "stop_using_desktop", "nope"] {
        let replies = served(
            &[call(
                "batch",
                json!({"steps": [{"tool": tool, "arguments": {}}]}),
            )],
            never_run,
        );
        assert_eq!(replies[0]["result"]["isError"], true, "{tool}");
    }
}

#[test]
fn a_browser_snapshot_is_the_pages_accessibility_tree_with_refs() {
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Inbox"}, "childIds": ["2", "3"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": true, "role": {"value": "none"}, "childIds": ["4"], "backendDOMNodeId": 5},
        {"nodeId": "4", "ignored": false, "role": {"value": "button"}, "name": {"value": "Compose"}, "childIds": ["6"], "backendDOMNodeId": 12},
        {"nodeId": "6", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Compose"}, "childIds": [], "backendDOMNodeId": 13},
        {"nodeId": "3", "ignored": false, "role": {"value": "generic"}, "childIds": ["7"], "backendDOMNodeId": 20},
        {"nodeId": "7", "ignored": false, "role": {"value": "textbox"}, "name": {"value": "Search"}, "value": {"value": "from:ana"},
         "properties": [{"name": "focused", "value": {"value": true}}], "childIds": [], "backendDOMNodeId": 21}
    ]});
    let mut ran = Vec::new();
    let replies = served(
        &[call("browser_snapshot", json!({"window": "w1"}))],
        page(&[("Accessibility.getFullAXTree", tree)], &mut ran),
    );
    assert_eq!(
        ran,
        [
            ("Domicile.loading".to_string(), json!({})),
            ("Accessibility.getFullAXTree".to_string(), json!({}))
        ]
    );
    assert_eq!(replies[0]["result"]["isError"], false);
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "- RootWebArea \"Inbox\" [ref=1]\n  \
         - button \"Compose\" [ref=12]\n  \
         - textbox \"Search\" [ref=21] value=\"from:ana\" focused\n"
    );
}

/// A page that shows a card form in a frame of its own site, and an ad in a
/// frame of another.
fn page_with_frames(args: &[String]) -> io::Result<Ran> {
    if args[0] == "list-windows" {
        return page(&[], &mut Vec::new())(args);
    }
    let params: Value = serde_json::from_str(&args[4]).unwrap();
    let answer = match (args[3].as_str(), params["frameId"].as_str()) {
        ("Accessibility.getFullAXTree", None) => json!({"nodes": [
            {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Shop"}, "childIds": ["2", "3"], "backendDOMNodeId": 1},
            {"nodeId": "2", "parentId": "1", "ignored": false, "role": {"value": "Iframe"}, "name": {"value": "Card"}, "childIds": [], "backendDOMNodeId": 7},
            {"nodeId": "3", "parentId": "1", "ignored": false, "role": {"value": "Iframe"}, "name": {"value": "Ad"}, "childIds": [], "backendDOMNodeId": 8}
        ]}),
        ("Accessibility.getFullAXTree", Some("CARD")) => json!({"nodes": [
            {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "childIds": ["2"], "backendDOMNodeId": 20},
            {"nodeId": "2", "parentId": "1", "ignored": false, "role": {"value": "button"}, "name": {"value": "Pay"}, "childIds": ["3"], "backendDOMNodeId": 21},
            {"nodeId": "3", "parentId": "2", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Pay"}, "childIds": [], "backendDOMNodeId": 22}
        ]}),
        ("DOMSnapshot.captureSnapshot", None) => json!({
            "strings": ["SHOP", "CARD"],
            "documents": [
                {
                    "frameId": 0,
                    "nodes": {"backendNodeId": [1, 7, 8], "contentDocumentIndex": {"index": [1], "value": [1]}},
                    "layout": {"nodeIndex": [], "styles": []},
                },
                {
                    "frameId": 1,
                    "nodes": {"backendNodeId": [20, 21]},
                    "layout": {"nodeIndex": [], "styles": []},
                },
            ],
        }),
        (method, None) => unasked(method),
        (method, frame) => panic!("{method} of frame {frame:?}"),
    };
    printed(&format!("{answer}\n"))
}

#[test]
fn a_browser_snapshot_reads_the_pages_frames_and_says_which_it_cant() {
    let replies = served(
        &[call("browser_snapshot", json!({"window": "w1"}))],
        page_with_frames,
    );
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "- RootWebArea \"Shop\" [ref=1]\n  \
         - Iframe \"Card\" [ref=7]\n    \
         - RootWebArea [ref=20]\n      \
         - button \"Pay\" [ref=21]\n  \
         - Iframe \"Ad\" [ref=8]\n    \
         - StaticText \"(a frame from another site, which can't be read: see a screenshot)\"\n"
    );
}

#[test]
fn browser_text_and_find_read_the_pages_frames() {
    let replies = served(
        &[
            call("browser_text", json!({"window": "w1"})),
            call("browser_find", json!({"window": "w1", "query": "pay"})),
        ],
        page_with_frames,
    );
    assert!(texts(&replies[0]).contains("Pay\n"), "{replies:?}");
    assert!(texts(&replies[1]).contains("[ref=21]"), "{replies:?}");
}

#[test]
fn a_browser_click_scrolls_the_element_into_view_and_clicks_its_middle() {
    let mut ran = Vec::new();
    let replies = served(
        &[call("browser_click", json!({"window": "w1", "ref": 12}))],
        page(
            &[(
                "DOM.getContentQuads",
                json!({"quads": [[10, 20, 110, 20, 110, 40, 10, 40]]}),
            )],
            &mut ran,
        ),
    );
    assert_eq!(replies[0]["result"]["isError"], false);
    let mouse = |kind: &str, buttons: u32| {
        (
            "Input.dispatchMouseEvent".to_string(),
            json!({"type": kind, "x": 60.0, "y": 30.0, "button": "left", "buttons": buttons, "clickCount": 1}),
        )
    };
    assert_eq!(
        ran,
        [
            // Whether it is a field in parts, clicked in its first.
            (
                "Accessibility.getPartialAXTree".to_string(),
                json!({"backendNodeId": 12, "fetchRelatives": true})
            ),
            (
                "DOM.scrollIntoViewIfNeeded".to_string(),
                json!({"backendNodeId": 12})
            ),
            (
                "DOM.getContentQuads".to_string(),
                json!({"backendNodeId": 12})
            ),
            (
                "Input.dispatchMouseEvent".to_string(),
                json!({"type": "mouseMoved", "x": 60.0, "y": 30.0})
            ),
            mouse("mousePressed", 1),
            mouse("mouseReleased", 0),
            // Read again, to answer what it changed.
            ("Domicile.fileChooser".to_string(), json!({})),
            ("Domicile.loading".to_string(), json!({})),
            ("Accessibility.getFullAXTree".to_string(), json!({})),
        ]
    );
}

/// A date field's outline: its month, its year, and the button that opens its
/// calendar.
fn date_field() -> Value {
    json!({"nodes": [
        {"nodeId": "5", "ignored": false, "role": {"value": "Date"}, "childIds": ["6", "7", "8"], "backendDOMNodeId": 30},
        {"nodeId": "6", "parentId": "5", "ignored": false, "role": {"value": "spinbutton"}, "childIds": [], "backendDOMNodeId": 31},
        {"nodeId": "7", "parentId": "5", "ignored": false, "role": {"value": "spinbutton"}, "childIds": [], "backendDOMNodeId": 32},
        {"nodeId": "8", "parentId": "5", "ignored": false, "role": {"value": "button"}, "childIds": [], "backendDOMNodeId": 33}
    ]})
}

/// The parts Accessibility.queryAXTree finds in `nodes` of [`date_field`].
fn date_parts(nodes: std::ops::Range<usize>) -> Value {
    json!({"nodes": date_field()["nodes"].as_array().unwrap()[nodes]})
}

#[test]
fn a_browser_click_on_a_date_field_presses_its_first_part() {
    // Its middle is another part, where a date typed next would start.
    for (clicked, found, pressed) in [(30, 1..3, 31), (32, 2..3, 32), (33, 0..0, 33)] {
        let mut ran = Vec::new();
        let replies = served(
            &[call(
                "browser_click",
                json!({"window": "w1", "ref": clicked}),
            )],
            page(
                &[
                    ("Accessibility.getPartialAXTree", date_field()),
                    ("Accessibility.queryAXTree", date_parts(found)),
                    quads(),
                ],
                &mut ran,
            ),
        );
        assert!(
            texts(&replies[0]).starts_with(&format!("clicked element {clicked}")),
            "{replies:?}"
        );
        assert!(
            ran.contains(&(
                "Accessibility.queryAXTree".to_string(),
                json!({"backendNodeId": clicked, "role": "spinbutton"})
            )),
            "{ran:?}"
        );
        let measured: Vec<&Value> = ran
            .iter()
            .filter(|(method, _)| method == "DOM.getContentQuads")
            .map(|(_, params)| params)
            .collect();
        assert_eq!(measured, [&json!({"backendNodeId": pressed})]);
    }
}

#[test]
fn browser_type_into_a_date_field_starts_at_its_first_part() {
    // Focusing the field itself leaves the focus in the part it is in.
    let mut ran = Vec::new();
    served(
        &[call(
            "browser_type",
            json!({"window": "w1", "ref": 30, "text": "1"}),
        )],
        page(
            &[
                ("Accessibility.getPartialAXTree", date_field()),
                ("Accessibility.queryAXTree", date_parts(1..3)),
            ],
            &mut ran,
        ),
    );
    let focused: Vec<&Value> = ran
        .iter()
        .filter(|(method, _)| method == "DOM.focus")
        .map(|(_, params)| params)
        .collect();
    assert_eq!(focused, [&json!({"backendNodeId": 31})]);
}

#[test]
fn a_browser_click_says_when_the_agents_keyboard_cant_follow_it() {
    let mut ran = Vec::new();
    let answers = [quads()];
    let mut clicked = page(&answers, &mut ran);
    let replies = served(
        &[call("browser_click", json!({"window": "w1", "ref": 12}))],
        |args: &[String]| {
            if args[0] == "focus-window" {
                return refused("the user is typing in w1");
            }
            clicked(args)
        },
    );
    assert_eq!(replies[0]["result"]["isError"], false);
    assert!(
        texts(&replies[0]).contains(
            "Your keyboard is not in it, so key and type_text can't type there: the user is typing in w1"
        ),
        "{replies:?}"
    );
}

#[test]
fn each_act_on_a_windows_page_gives_it_the_agents_keyboard() {
    // So the shell shows the window as the agent's while it types there, as
    // it does one the agent typed in at a desk point.
    let mut ran = Vec::new();
    let mut taken = Vec::new();
    let answers = [quads()];
    let mut acted = page(&answers, &mut ran);
    let replies = served(
        &[
            call("browser_snapshot", json!({"window": "w1"})),
            call(
                "browser_type",
                json!({"window": "w1", "ref": 21, "text": "hi"}),
            ),
            call("browser_key", json!({"window": "w1", "key": "Enter"})),
            call(
                "browser_navigate",
                json!({"window": "w1", "url": "https://example.com/"}),
            ),
            call("browser_click", json!({"window": "w1", "ref": 12})),
            // The shell's bars take no keyboard.
            call("browser_click", json!({"window": "shell", "ref": 12})),
            // An act that failed takes nothing.
            call("browser_type", json!({"window": "w1"})),
        ],
        |args: &[String]| {
            if args[0] == "focus-window" {
                taken.push(args.join(" "));
            }
            // The shell's page answers as w1's does.
            let args: Vec<String> = args
                .iter()
                .map(|arg| {
                    if arg == "shell" {
                        "w1".to_string()
                    } else {
                        arg.clone()
                    }
                })
                .collect();
            acted(&args)
        },
    );
    assert_eq!(replies[5]["result"]["isError"], false, "{replies:?}");
    assert_eq!(replies[6]["result"]["isError"], true);
    assert_eq!(taken, ["focus-window --agent 7 w1"; 4]);
}

#[test]
fn browser_type_says_when_the_agents_keyboard_cant_take_the_window() {
    let mut ran = Vec::new();
    let mut typed = page(&[], &mut ran);
    let replies = served(
        &[call("browser_type", json!({"window": "w1", "text": "hi"}))],
        |args: &[String]| {
            if args[0] == "focus-window" {
                return refused("the user is typing in w1");
            }
            typed(args)
        },
    );
    drop(typed);
    // Typing by ref runs anyway.
    assert_eq!(replies[0]["result"]["isError"], false);
    assert!(ran.iter().any(|(method, _)| method == "Input.insertText"));
    assert!(
        texts(&replies[0]).contains(
            "Your keyboard is not in it, so key and type_text can't type there: the user is typing in w1"
        ),
        "{replies:?}"
    );
}

#[test]
fn an_act_in_a_view_leaves_the_agents_keyboard_where_it_is() {
    let mut ran = Vec::new();
    let mut acted = electron_window(&[], &mut ran);
    served(
        &[call(
            "browser_key",
            json!({"window": "w1", "view": "9", "key": "Tab"}),
        )],
        |args: &[String]| {
            assert_ne!(
                args[0], "focus-window",
                "the seat focuses a window's own page"
            );
            acted(args)
        },
    );
}

/// Page.getLayoutMetrics's answer for a page at device pixel ratio 2, so a
/// screenshot's pixels are half the page's.
fn at_two_x() -> (&'static str, Value) {
    (
        "Page.getLayoutMetrics",
        json!({
            "layoutViewport": {"pageX": 0, "pageY": 0, "clientWidth": 2561, "clientHeight": 1440},
            "cssLayoutViewport": {"pageX": 0, "pageY": 0, "clientWidth": 1280, "clientHeight": 720},
            // Blink floors the CSS layout viewport, but keeps the visual one
            // unrounded, so only its ratio is the scale.
            "visualViewport": {"offsetX": 0, "offsetY": 0, "pageX": 0, "pageY": 0, "clientWidth": 2561.0, "clientHeight": 1440.0, "scale": 1, "zoom": 1},
            "cssVisualViewport": {"offsetX": 0, "offsetY": 0, "pageX": 0, "pageY": 0, "clientWidth": 1280.5, "clientHeight": 720.0, "scale": 1, "zoom": 1}
        }),
    )
}

#[test]
fn a_browser_click_at_a_point_clicks_there_in_the_pages_pixels() {
    let mut ran = Vec::new();
    let replies = served(
        &[call(
            "browser_click",
            json!({"window": "w1", "at": [200, 100], "button": "right"}),
        )],
        page(&[at_two_x()], &mut ran),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert_eq!(
        ran[..4],
        [
            ("Page.getLayoutMetrics".to_string(), json!({})),
            (
                "Input.dispatchMouseEvent".to_string(),
                json!({"type": "mouseMoved", "x": 100.0, "y": 50.0})
            ),
            (
                "Input.dispatchMouseEvent".to_string(),
                json!({"type": "mousePressed", "x": 100.0, "y": 50.0, "button": "right", "buttons": 2, "clickCount": 1})
            ),
            (
                "Input.dispatchMouseEvent".to_string(),
                json!({"type": "mouseReleased", "x": 100.0, "y": 50.0, "button": "right", "buttons": 0, "clickCount": 1})
            ),
        ]
    );
}

#[test]
fn a_browser_double_click_counts_its_clicks() {
    let mut ran = Vec::new();
    served(
        &[call(
            "browser_click",
            json!({"window": "w1", "at": [2, 2], "count": 2}),
        )],
        page(&[at_two_x()], &mut ran),
    );
    let presses: Vec<&Value> = ran
        .iter()
        .filter(|(_, params)| params["type"] == "mousePressed")
        .map(|(_, params)| &params["clickCount"])
        .collect();
    assert_eq!(presses, [&json!(1), &json!(2)]);
}

#[test]
fn a_browser_click_holds_its_modifiers_by_ref_and_at_a_point() {
    let mut ran = Vec::new();
    let replies = served(
        &[
            call(
                "browser_click",
                json!({"window": "w1", "ref": 12, "modifiers": ["shift"]}),
            ),
            call(
                "browser_click",
                json!({"window": "w1", "at": [200, 100], "modifiers": ["alt", "ctrl", "meta"]}),
            ),
        ],
        page(&[quads(), at_two_x()], &mut ran),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert_eq!(replies[1]["result"]["isError"], false, "{replies:?}");
    let held: Vec<&Value> = ran
        .iter()
        .filter(|(method, _)| method == "Input.dispatchMouseEvent")
        .map(|(_, params)| &params["modifiers"])
        .collect();
    // Each click's move, press and release, in CDP's mask: Alt 1, Ctrl 2,
    // Meta 4, Shift 8.
    assert_eq!(
        held,
        [
            &json!(8),
            &json!(8),
            &json!(8),
            &json!(7),
            &json!(7),
            &json!(7),
        ]
    );
}

#[test]
fn a_browser_click_refuses_modifiers_it_does_not_know() {
    for arguments in [
        json!({"window": "w1", "ref": 12, "modifiers": ["shift", "hyper"]}),
        json!({"window": "w1", "at": [1, 1], "modifiers": "shift"}),
    ] {
        let mut ran = Vec::new();
        let replies = served(
            &[call("browser_click", arguments.clone())],
            page(&[quads(), at_two_x()], &mut ran),
        );
        assert_eq!(replies[0]["result"]["isError"], true, "{arguments}");
        // Refused before the page is sent anything.
        assert!(ran.is_empty(), "{arguments}: {ran:?}");
    }
}

#[test]
fn a_browser_click_by_ref_presses_its_button_its_count_of_times() {
    let mut ran = Vec::new();
    let replies = served(
        &[call(
            "browser_click",
            json!({"window": "w1", "ref": 12, "button": "right", "count": 3}),
        )],
        page(&[quads()], &mut ran),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    let presses: Vec<(&Value, &Value, &Value, &Value)> = ran
        .iter()
        .filter(|(method, params)| {
            method == "Input.dispatchMouseEvent" && params["type"] != "mouseMoved"
        })
        .map(|(_, params)| {
            (
                &params["type"],
                &params["button"],
                &params["buttons"],
                &params["clickCount"],
            )
        })
        .collect();
    // A triple click, as a click at a point presses it: each press and
    // release counts the clicks so far.
    let right = json!("right");
    let (down, up) = (json!("mousePressed"), json!("mouseReleased"));
    let (held, free) = (json!(2), json!(0));
    let counts = [json!(1), json!(2), json!(3)];
    assert_eq!(
        presses,
        [
            (&down, &right, &held, &counts[0]),
            (&up, &right, &free, &counts[0]),
            (&down, &right, &held, &counts[1]),
            (&up, &right, &free, &counts[1]),
            (&down, &right, &held, &counts[2]),
            (&up, &right, &free, &counts[2]),
        ]
    );
}

#[test]
fn a_browser_click_takes_a_ref_or_a_point() {
    let replies = served(
        &[call("browser_click", json!({"window": "w1"}))],
        page(&[], &mut Vec::new()),
    );
    assert_eq!(replies[0]["result"]["isError"], true);
    let replies = served(
        &[call(
            "browser_click",
            json!({"window": "w1", "at": [1, 1], "count": 4}),
        )],
        page(&[at_two_x()], &mut Vec::new()),
    );
    assert_eq!(replies[0]["result"]["isError"], true);
}

#[test]
fn a_browser_drag_presses_moves_in_steps_and_lets_go() {
    let mut ran = Vec::new();
    let replies = served(
        &[call(
            "browser_drag",
            json!({"window": "w1", "from": [0, 0], "to": [160, 80]}),
        )],
        page(&[at_two_x()], &mut ran),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    let mouse: Vec<&Value> = ran
        .iter()
        .filter(|(method, _)| method == "Input.dispatchMouseEvent")
        .map(|(_, params)| params)
        .collect();
    assert_eq!(mouse[1]["type"], "mousePressed");
    assert_eq!(mouse[1]["buttons"], 1);
    let last = mouse.len() - 1;
    // The last move is at the end, with the button still held.
    assert_eq!(mouse[last - 1]["type"], "mouseMoved");
    assert_eq!(
        (mouse[last - 1]["x"].as_f64(), mouse[last - 1]["y"].as_f64()),
        (Some(80.0), Some(40.0))
    );
    assert_eq!(mouse[last - 1]["buttons"], 1);
    assert_eq!(mouse[last]["type"], "mouseReleased");
    assert_eq!(mouse.len(), 3 + 8);
}

#[test]
fn a_browser_scroll_turns_the_wheel_at_a_point() {
    let mut ran = Vec::new();
    let replies = served(
        &[call(
            "browser_scroll",
            json!({"window": "w1", "at": [100, 100], "by": [0, 240]}),
        )],
        page(&[at_two_x()], &mut ran),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert_eq!(
        ran[1],
        (
            "Input.dispatchMouseEvent".to_string(),
            json!({"type": "mouseWheel", "x": 50.0, "y": 50.0, "deltaX": 0.0, "deltaY": 120.0})
        )
    );
}

#[test]
fn a_browser_drag_and_scroll_hold_their_modifiers() {
    let mut ran = Vec::new();
    let replies = served(
        &[
            call(
                "browser_drag",
                json!({"window": "w1", "from": [0, 0], "to": [160, 80], "modifiers": ["shift"]}),
            ),
            call(
                "browser_scroll",
                json!({"window": "w1", "at": [100, 100], "by": [0, 240], "modifiers": ["ctrl"]}),
            ),
        ],
        page(&[at_two_x()], &mut ran),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert_eq!(replies[1]["result"]["isError"], false, "{replies:?}");
    let held: Vec<(&Value, &Value)> = ran
        .iter()
        .filter(|(method, _)| method == "Input.dispatchMouseEvent")
        .map(|(_, params)| (&params["type"], &params["modifiers"]))
        .collect();
    // The drag's every event holds Shift, 8; the wheel holds Ctrl, 2.
    assert_eq!(held.len(), 3 + 8 + 1, "{held:?}");
    assert!(
        held[..11]
            .iter()
            .all(|(_, modifiers)| **modifiers == json!(8)),
        "{held:?}"
    );
    assert_eq!(held[11], (&json!("mouseWheel"), &json!(2)));
}

#[test]
fn a_browser_click_on_an_element_with_no_box_says_so() {
    let mut ran = Vec::new();
    let replies = served(
        &[call("browser_click", json!({"window": "w1", "ref": 12}))],
        page(&[("DOM.getContentQuads", json!({"quads": []}))], &mut ran),
    );
    assert_eq!(replies[0]["result"]["isError"], true);
    assert!(replies[0]["result"]["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("12"));
}

#[test]
fn browser_type_focuses_the_element_then_inserts_the_text() {
    let mut ran = Vec::new();
    served(
        &[
            call(
                "browser_type",
                json!({"window": "w1", "ref": 21, "text": "hi"}),
            ),
            call("browser_type", json!({"window": "w1", "text": "there"})),
        ],
        page(&[], &mut ran),
    );
    assert_eq!(
        ran,
        [
            // Whether it is a field in parts, which takes keys.
            (
                "Accessibility.getPartialAXTree".to_string(),
                json!({"backendNodeId": 21, "fetchRelatives": true})
            ),
            ("DOM.focus".to_string(), json!({"backendNodeId": 21})),
            ("Input.insertText".to_string(), json!({"text": "hi"})),
            ("Domicile.loading".to_string(), json!({})),
            ("Accessibility.getFullAXTree".to_string(), json!({})),
            // With no ref, the field the focus is in.
            ("Accessibility.getFullAXTree".to_string(), json!({})),
            ("Input.insertText".to_string(), json!({"text": "there"})),
            ("Domicile.loading".to_string(), json!({})),
            ("Accessibility.getFullAXTree".to_string(), json!({})),
        ]
    );
}

#[test]
fn browser_type_into_a_time_field_presses_a_key_for_each_character() {
    // The time input, and the focus in its hour. The document has it too.
    let field = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "childIds": ["5"], "backendDOMNodeId": 1,
         "properties": [{"name": "focused", "value": {"value": true}}]},
        {"nodeId": "5", "parentId": "1", "ignored": false, "role": {"value": "InputTime"}, "childIds": ["6"], "backendDOMNodeId": 30},
        {"nodeId": "6", "ignored": false, "role": {"value": "SpinButton"}, "name": {"value": "Hours"}, "parentId": "5",
         "properties": [{"name": "focused", "value": {"value": true}}], "childIds": [], "backendDOMNodeId": 31}
    ]});
    for arguments in [
        json!({"window": "w1", "ref": 30, "text": "1A"}),
        json!({"window": "w1", "ref": 31, "text": "1A"}),
        json!({"window": "w1", "text": "1A"}),
    ] {
        let mut ran = Vec::new();
        let replies = served(
            &[call("browser_type", arguments.clone())],
            page(
                &[
                    ("Accessibility.getPartialAXTree", field.clone()),
                    ("Accessibility.getFullAXTree", field.clone()),
                ],
                &mut ran,
            ),
        );
        assert!(
            texts(&replies[0]).starts_with("typed, a key for each character\n"),
            "{arguments}: {replies:?}"
        );
        let keys: Vec<&Value> = ran
            .iter()
            .filter(|(method, _)| method.starts_with("Input."))
            .map(|(_, params)| params)
            .collect();
        assert_eq!(
            keys,
            [
                &json!({"type": "keyDown", "key": "1", "text": "1"}),
                &json!({"type": "keyUp", "key": "1"}),
                &json!({"type": "keyDown", "key": "A", "text": "A"}),
                &json!({"type": "keyUp", "key": "A"}),
            ],
            "{arguments}"
        );
    }
}

#[test]
fn browser_type_presses_keys_in_a_date_field_focused_in_a_frame() {
    let mut methods = Vec::new();
    let replies = served(
        &[call("browser_type", json!({"window": "w1", "text": "1"}))],
        |args: &[String]| {
            if args[0] != "call-devtools" {
                return page(&[], &mut Vec::new())(args);
            }
            let args = for_the_agent(args);
            methods.push(args[3].clone());
            let params: Value = serde_json::from_str(&args[4]).unwrap();
            if args[3] == "Accessibility.getFullAXTree" && params["frameId"] == "CARD" {
                let focused = json!([{"name": "focused", "value": {"value": true}}]);
                let tree = json!({"nodes": [
                    {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "childIds": ["2"], "backendDOMNodeId": 20, "properties": focused},
                    {"nodeId": "2", "parentId": "1", "ignored": false, "role": {"value": "Date"}, "childIds": ["3"], "backendDOMNodeId": 21},
                    {"nodeId": "3", "parentId": "2", "ignored": false, "role": {"value": "spinbutton"}, "childIds": [], "backendDOMNodeId": 22, "properties": focused}
                ]});
                return printed(&format!("{tree}\n"));
            }
            page_with_frames(&args)
        },
    );
    assert!(
        texts(&replies[0]).starts_with("typed, a key for each character\n"),
        "{replies:?}"
    );
    assert!(!methods.iter().any(|method| method == "Input.insertText"));
}

#[test]
fn browser_key_presses_and_releases_a_named_key() {
    let mut ran = Vec::new();
    served(
        &[call("browser_key", json!({"window": "w1", "key": "Enter"}))],
        page(&[], &mut ran),
    );
    assert_eq!(
        ran,
        [
            (
                "Input.dispatchKeyEvent".to_string(),
                json!({"type": "keyDown", "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13, "text": "\r"})
            ),
            (
                "Input.dispatchKeyEvent".to_string(),
                json!({"type": "keyUp", "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13})
            ),
            ("Domicile.fileChooser".to_string(), json!({})),
            ("Domicile.loading".to_string(), json!({})),
            ("Accessibility.getFullAXTree".to_string(), json!({})),
        ]
    );
    let replies = served(
        &[call(
            "browser_key",
            json!({"window": "w1", "key": "Hyperdrive"}),
        )],
        never_run,
    );
    assert_eq!(replies[0]["result"]["isError"], true);
}

/// A page presses a focused button or checkbox on the DOM key `" "`.
#[test]
fn browser_key_presses_space_as_the_dom_names_it() {
    let mut ran = Vec::new();
    let replies = served(
        &[call("browser_key", json!({"window": "w1", "key": "Space"}))],
        page(&[], &mut ran),
    );
    let keys: Vec<&Value> = ran
        .iter()
        .filter(|(method, _)| method == "Input.dispatchKeyEvent")
        .map(|(_, params)| params)
        .collect();
    assert_eq!(
        keys,
        [
            &json!({"type": "keyDown", "key": " ", "code": "Space", "windowsVirtualKeyCode": 32, "text": " "}),
            &json!({"type": "keyUp", "key": " ", "code": "Space", "windowsVirtualKeyCode": 32}),
        ]
    );
    assert!(texts(&replies[0]).contains("pressed Space"), "{replies:?}");
}

#[test]
fn browser_key_presses_a_chord_holding_its_modifiers() {
    let mut ran = Vec::new();
    let replies = served(
        &[call(
            "browser_key",
            json!({"window": "w1", "key": "a", "modifiers": ["shift", "ctrl"]}),
        )],
        page(&[], &mut ran),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    let keys: Vec<&Value> = ran
        .iter()
        .filter(|(method, _)| method == "Input.dispatchKeyEvent")
        .map(|(_, params)| params)
        .collect();
    // Ctrl then Shift go down, each holding those before it; the letter is
    // upper case with Shift held and types nothing with Ctrl held; they come
    // up the other way round.
    assert_eq!(
        keys,
        [
            &json!({"type": "keyDown", "key": "Control", "code": "ControlLeft", "windowsVirtualKeyCode": 17, "modifiers": 2}),
            &json!({"type": "keyDown", "key": "Shift", "code": "ShiftLeft", "windowsVirtualKeyCode": 16, "modifiers": 10}),
            &json!({"type": "keyDown", "key": "A", "code": "KeyA", "windowsVirtualKeyCode": 65, "modifiers": 10}),
            &json!({"type": "keyUp", "key": "A", "code": "KeyA", "windowsVirtualKeyCode": 65, "modifiers": 10}),
            &json!({"type": "keyUp", "key": "Shift", "code": "ShiftLeft", "windowsVirtualKeyCode": 16, "modifiers": 2}),
            &json!({"type": "keyUp", "key": "Control", "code": "ControlLeft", "windowsVirtualKeyCode": 17}),
        ]
    );
    assert!(
        texts(&replies[0]).contains("pressed ctrl+shift+A"),
        "{replies:?}"
    );
}

#[test]
fn browser_key_types_a_letter_or_a_digit_with_no_modifiers() {
    let mut ran = Vec::new();
    served(
        &[
            call("browser_key", json!({"window": "w1", "key": "Q"})),
            call("browser_key", json!({"window": "w1", "key": "7"})),
        ],
        page(&[], &mut ran),
    );
    let downs: Vec<&Value> = ran
        .iter()
        .filter(|(method, params)| {
            method == "Input.dispatchKeyEvent" && params["type"] == "keyDown"
        })
        .map(|(_, params)| params)
        .collect();
    // A letter is named in either case and is lower case without Shift.
    assert_eq!(
        downs,
        [
            &json!({"type": "keyDown", "key": "q", "code": "KeyQ", "windowsVirtualKeyCode": 81, "text": "q"}),
            &json!({"type": "keyDown", "key": "7", "code": "Digit7", "windowsVirtualKeyCode": 55, "text": "7"}),
        ]
    );
}

#[test]
fn browser_key_refuses_a_key_or_modifier_it_does_not_know() {
    for arguments in [
        json!({"window": "w1", "key": "ab"}),
        json!({"window": "w1", "key": "%"}),
        json!({"window": "w1", "key": "a", "modifiers": ["hyper"]}),
        json!({"window": "w1", "key": "a", "modifiers": "ctrl"}),
    ] {
        let replies = served(&[call("browser_key", arguments.clone())], never_run);
        assert_eq!(replies[0]["result"]["isError"], true, "{arguments}");
    }
}

#[test]
fn a_press_that_opens_a_file_chooser_says_the_page_waits_on_it() {
    let mut ran = Vec::new();
    let chooser = json!({"chooser": {"mode": "open-multiple", "accept": ["mp4", "mov"], "suggestedName": "", "folder": ""}});
    let replies = served(
        &[call("browser_key", json!({"window": "w1", "key": "Enter"}))],
        page(&[("Domicile.fileChooser", chooser)], &mut ran),
    );
    let said = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(
        said.contains(
            "The page waits on a file chooser for one or more files, accepting .mp4, .mov: \
             answer it with browser_choose_files."
        ),
        "{said}"
    );
}

#[test]
fn browser_choose_files_answers_the_chooser_with_paths_or_cancels_it() {
    let mut ran = Vec::new();
    let replies = served(
        &[
            call(
                "browser_choose_files",
                json!({"window": "w1", "paths": ["/home/me/clip.mp4"]}),
            ),
            call(
                "browser_choose_files",
                json!({"window": "w1", "cancel": true}),
            ),
        ],
        page(&[], &mut ran),
    );
    assert_eq!(replies[0]["result"]["isError"], false);
    assert_eq!(replies[1]["result"]["isError"], false);
    let sent: Vec<_> = ran
        .iter()
        .filter(|(method, _)| method == "Domicile.chooseFiles")
        .map(|(_, params)| params.clone())
        .collect();
    assert_eq!(
        sent,
        [
            json!({"files": ["/home/me/clip.mp4"]}),
            json!({"cancel": true})
        ]
    );
}

#[test]
fn browser_choose_files_takes_absolute_paths_or_a_cancel() {
    for arguments in [
        json!({"window": "w1"}),
        json!({"window": "w1", "paths": ["clip.mp4"]}),
        json!({"window": "w1", "paths": ["/a"], "cancel": true}),
        json!({"window": "w1", "paths": "/a"}),
    ] {
        let replies = served(
            &[call("browser_choose_files", arguments.clone())],
            never_run,
        );
        assert_eq!(replies[0]["result"]["isError"], true, "{arguments}");
    }
}

#[test]
fn browser_navigate_goes_to_the_address() {
    let mut ran = Vec::new();
    served(
        &[call(
            "browser_navigate",
            json!({"window": "w1", "url": "https://example.com/"}),
        )],
        page(&[], &mut ran),
    );
    assert_eq!(
        ran,
        [
            (
                "Page.navigate".to_string(),
                json!({"url": "https://example.com/"})
            ),
            // It answers once the page loads, read again.
            ("Domicile.loading".to_string(), json!({})),
            ("Domicile.loading".to_string(), json!({})),
            ("Accessibility.getFullAXTree".to_string(), json!({})),
        ]
    );
}

#[test]
fn browser_eval_runs_the_script_and_answers_its_value() {
    let mut ran = Vec::new();
    let replies = served(
        &[call(
            "browser_eval",
            json!({"window": "w1", "expression": "document.title"}),
        )],
        page(
            &[(
                "Runtime.evaluate",
                json!({"result": {"type": "string", "value": "Inbox"}}),
            )],
            &mut ran,
        ),
    );
    assert_eq!(replies[0]["result"]["isError"], false);
    let text = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(text.starts_with("\"Inbox\""), "{text}");
    assert_eq!(
        ran[0],
        (
            "Runtime.evaluate".to_string(),
            json!({"expression": "document.title", "returnByValue": true, "awaitPromise": true})
        )
    );
}

#[test]
fn browser_eval_in_the_shell_is_refused_while_a_private_window_is_open() {
    let replies = served(
        &[call(
            "browser_eval",
            json!({"window": "shell", "expression": "document.title"}),
        )],
        |args: &[String]| match args[0].as_str() {
            "list-windows" => printed(
                r#"[{"id": "w9", "kind": "browser", "title": "Secret", "app": null, "pid": null, "size": null, "focused": false, "urgent": false, "url": null, "private": true, "engine_id": "9", "views": []}]"#,
            ),
            other => panic!("ran {other}"),
        },
    );
    assert_eq!(replies[0]["result"]["isError"], true);
    let text = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(text.contains("private window"), "{text}");
}

#[test]
fn browser_eval_says_what_the_script_threw() {
    let mut ran = Vec::new();
    let replies = served(
        &[call(
            "browser_eval",
            json!({"window": "w1", "expression": "nope()"}),
        )],
        page(
            &[(
                "Runtime.evaluate",
                json!({"result": {"type": "object"}, "exceptionDetails": {"text": "Uncaught", "exception": {"description": "ReferenceError: nope is not defined"}}}),
            )],
            &mut ran,
        ),
    );
    assert_eq!(replies[0]["result"]["isError"], true);
    let text = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(
        text.contains("ReferenceError: nope is not defined"),
        "{text}"
    );
}

#[test]
fn browser_eval_says_what_value_the_script_threw() {
    let mut ran = Vec::new();
    let replies = served(
        &[call(
            "browser_eval",
            json!({"window": "w1", "expression": "throw 'boom'"}),
        )],
        page(
            &[(
                "Runtime.evaluate",
                json!({"result": {"type": "string"}, "exceptionDetails": {"text": "Uncaught", "exception": {"type": "string", "value": "boom"}}}),
            )],
            &mut ran,
        ),
    );
    let text = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(text.contains("\"boom\""), "{text}");
}

#[test]
fn a_browser_screenshot_is_a_small_webp_of_the_page() {
    let mut ran = Vec::new();
    let replies = served(
        &[call("browser_screenshot", json!({"window": "w1"}))],
        page(
            &[("Page.captureScreenshot", json!({"data": "UklGRg=="}))],
            &mut ran,
        ),
    );
    assert_eq!(
        ran,
        [(
            "Page.captureScreenshot".to_string(),
            json!({"format": "webp", "quality": 70})
        )]
    );
    assert_eq!(
        replies[0]["result"]["content"][0],
        json!({"type": "image", "data": "UklGRg==", "mimeType": "image/webp"})
    );
}

/// Stands in for `domicile` on Claude's window `w1`, whose page is empty and
/// whose chat is view `9` at 200,40: answers each method from `answers` and
/// records every run in `ran` with the view it went to. Anything else, such
/// as giving the window the agent's keyboard after a click in a view, fails.
fn electron_window<'a>(
    answers: &'a [(&'a str, Value)],
    ran: &'a mut Vec<(Option<String>, String, Value)>,
) -> impl FnMut(&[String]) -> io::Result<Ran> + 'a {
    move |args| {
        if args == ["list-windows", "--json"] {
            return printed(
                "[{\"id\": \"w1\", \"kind\": \"browser\", \"title\": \"\", \"app\": null, \"pid\": null, \"size\": null, \"focused\": false, \"urgent\": false, \"url\": null, \"private\": false, \"engine_id\": \"1\", \"views\": [{\"id\": \"9\", \"position\": [200, 40], \"size\": [600, 560]}]}]\n",
            );
        }
        if args[0] == "hold-window" {
            return printed("");
        }
        let args = for_the_agent(args);
        let (view, args) = match args.as_slice() {
            [devtools, aim, window, flag, view, rest @ ..]
                if devtools == "call-devtools" && aim == "--window" && flag == "--view" =>
            {
                assert_eq!(window, "w1");
                (Some(view.clone()), rest)
            }
            [devtools, aim, window, rest @ ..]
                if devtools == "call-devtools" && aim == "--window" =>
            {
                assert_eq!(window, "w1");
                (None, rest)
            }
            _ => panic!("ran domicile {args:?}"),
        };
        let params: Value = serde_json::from_str(&args[1]).unwrap();
        ran.push((view.clone(), args[0].clone(), params));
        let answer = answers
            .iter()
            .find(|(method, _)| *method == args[0] && view.is_some())
            .map_or_else(|| unasked(&args[0]), |(_, answer)| answer.clone());
        printed(&format!("{answer}\n"))
    }
}

#[test]
fn a_browser_snapshot_reads_each_view_the_window_holds_with_its_refs() {
    let chat = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Claude"}, "childIds": ["2"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "checkbox"}, "name": {"value": "Claude Code can use your desktop"},
         "properties": [{"name": "checked", "value": {"value": "true"}}], "childIds": [], "backendDOMNodeId": 12}
    ]});
    let mut ran = Vec::new();
    let replies = served(
        &[call("browser_snapshot", json!({"window": "w1"}))],
        electron_window(&[("Accessibility.getFullAXTree", chat)], &mut ran),
    );
    assert_eq!(
        ran,
        [
            (None, "Domicile.loading".to_string(), json!({})),
            (None, "Accessibility.getFullAXTree".to_string(), json!({})),
            (
                Some("9".to_string()),
                "Accessibility.getFullAXTree".to_string(),
                json!({})
            ),
        ]
    );
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "- view 9, at 200,40, 600x560\n  \
         - RootWebArea \"Claude\" [ref=9:1]\n    \
         - checkbox \"Claude Code can use your desktop\" [ref=9:12] checked=\"true\"\n"
    );
}

#[test]
fn browser_tools_act_in_the_view_a_ref_names_or_the_view_given() {
    let mut ran = Vec::new();
    let replies = served(
        &[
            call("browser_click", json!({"window": "w1", "ref": "9:12"})),
            call(
                "browser_key",
                json!({"window": "w1", "view": "9", "key": "Tab"}),
            ),
            call("browser_screenshot", json!({"window": "w1", "view": "9"})),
        ],
        electron_window(
            &[
                (
                    "DOM.getContentQuads",
                    json!({"quads": [[10, 20, 110, 20, 110, 40, 10, 40]]}),
                ),
                ("Page.captureScreenshot", json!({"data": "UklGRg=="})),
            ],
            &mut ran,
        ),
    );
    assert!(
        replies
            .iter()
            .all(|reply| reply["result"]["isError"] == false),
        "{replies:?}"
    );
    // Reading the window again, after each act, reads all of it once its
    // page loads.
    assert!(
        ran.iter()
            .filter(|(_, method, _)| {
                !["Accessibility.getFullAXTree", "Domicile.loading"].contains(&method.as_str())
            })
            .all(|(view, _, _)| view.as_deref() == Some("9")),
        "{ran:?}"
    );
    assert_eq!(ran[1].2, json!({"backendNodeId": 12}));
}

#[test]
fn a_ref_from_one_view_is_refused_in_another() {
    let replies = served(
        &[call(
            "browser_type",
            json!({"window": "w1", "view": "7", "ref": "9:12", "text": "hi"}),
        )],
        never_run,
    );
    assert_eq!(replies[0]["result"]["isError"], true);
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "ref 9:12 is in view 9, not view 7"
    );
}

#[test]
fn a_browser_tool_passes_on_why_devtools_refused() {
    let replies = served(&[call("browser_snapshot", json!({"window": "w9"}))], |_| {
        Ok(Ran {
            success: false,
            stdout: String::new(),
            stderr: "domicile: window w9 is private, and agents do not drive private windows\n"
                .to_string(),
        })
    });
    assert_eq!(replies[0]["result"]["isError"], true);
    assert!(replies[0]["result"]["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("private"));
}

/// The run of `domicile` a call to tool `name` acts with: the first after
/// its seat holds the window.
fn acted_for(name: &str, arguments: Value) -> Vec<String> {
    let mut ran = Vec::new();
    served(&[call(name, arguments)], |args| {
        if ran.is_empty() && args[0] != "hold-window" {
            ran = args.to_vec();
        }
        printed("")
    });
    ran
}

#[test]
fn app_tools_read_and_act_on_a_native_windows_accessibility_tree() {
    assert_eq!(
        ran_for("app_snapshot", json!({"window": "kD3m"})),
        ["accessibility", "--window", "kD3m"]
    );
    assert_eq!(
        acted_for("app_click", json!({"window": "kD3m", "ref": ":1.7/w/1"})),
        ["accessibility-act", "--window", "kD3m", ":1.7/w/1", "click"]
    );
    assert_eq!(
        acted_for("app_focus", json!({"window": "kD3m", "ref": ":1.7/w/1"})),
        ["accessibility-act", "--window", "kD3m", ":1.7/w/1", "focus"]
    );
    assert_eq!(
        acted_for(
            "app_set_text",
            json!({"window": "kD3m", "ref": ":1.7/w/1", "text": "hi"})
        ),
        [
            "accessibility-act",
            "--window",
            "kD3m",
            ":1.7/w/1",
            "set-text",
            "hi"
        ]
    );
    let replies = served(&[call("app_click", json!({"window": "kD3m"}))], never_run);
    assert_eq!(replies[0]["result"]["isError"], true);
}

#[test]
fn an_app_act_gives_the_window_the_agents_keyboard() {
    let mut ran = Vec::new();
    let replies = served(
        &[
            call("app_snapshot", json!({"window": "kD3m"})),
            call(
                "app_set_text",
                json!({"window": "kD3m", "ref": ":1.7/w/1", "text": "hi"}),
            ),
        ],
        |args: &[String]| {
            ran.push(args[0].clone() + " " + &args[1..].join(" "));
            printed("")
        },
    );
    assert!(
        replies
            .iter()
            .all(|reply| reply["result"]["isError"] == false),
        "{replies:?}"
    );
    assert_eq!(
        ran,
        [
            "accessibility --window kD3m",
            "hold-window --agent 7 kD3m",
            "accessibility-act --window kD3m :1.7/w/1 set-text hi",
            // Read again, to answer what it changed.
            "accessibility --window kD3m",
            "focus-window --agent 7 kD3m",
        ]
    );
}

/// A grant of `reach`, and what it was told the agent did. Never stopped.
fn reaching(reach: AgentReach) -> (Grant, Rc<RefCell<Vec<String>>>) {
    let did = Rc::new(RefCell::new(Vec::new()));
    let told = Rc::clone(&did);
    (
        Grant {
            session: 7,
            reach: Box::new(move || reach.clone()),
            stopped: Box::new(|| false),
            locked: Box::new(|| Ok(false)),
            gone: Box::new(|| false),
            did: Box::new(move |said| told.borrow_mut().push(said.to_string())),
        },
        did,
    )
}

fn shared(id: &str, kind: WindowKind, title: &str) -> AgentWindow {
    AgentWindow {
        id: id.into(),
        kind,
        title: title.into(),
        app: None,
    }
}

/// A grant of a single shared browser window `w1`. The agent is pinned to
/// whatever origin `w1` shows when it first reaches it, read live, so the
/// stub's `list-windows` address decides the pin — not the grant.
fn one_shared_browser_window() -> AgentReach {
    AgentReach::Windows {
        windows: vec![shared("w1", WindowKind::Browser, "Pull requests")],
    }
}

/// `list-windows` JSON for the one browser window `w1` at `url`.
fn one_window_at(url: &str) -> String {
    format!(
        "[{{\"id\": \"w1\", \"kind\": \"browser\", \"title\": \"Pull requests\", \"app\": null, \"pid\": null, \"size\": null, \"focused\": false, \"urgent\": false, \"url\": \"{url}\", \"private\": false, \"engine_id\": \"1\", \"views\": []}}]\n"
    )
}

/// Stands in for `domicile` on a browser window `w1`: `list-windows` reports
/// `w1` at `url`, and `call-devtools` answers each method from `answers`. When
/// `flip` is `Some((method, moved))`, answering `method` moves `w1` to
/// `moved` for every later `list-windows` — a page that navigates mid-call.
fn pinned_page<'a>(
    url: &'a Cell<&'a str>,
    answers: &'a [(&'a str, Value)],
    flip: Option<(&'a str, &'a str)>,
) -> impl FnMut(&[String]) -> io::Result<Ran> + 'a {
    move |args| {
        if args == ["list-windows", "--json"] {
            return printed(&one_window_at(url.get()));
        }
        if args[0] == "focus-window" || args[0] == "hold-window" {
            return printed("");
        }
        let args = for_the_agent(args);
        assert_eq!(args[..3], ["call-devtools", "--window", "w1"]);
        let _params: Value = serde_json::from_str(&args[4]).unwrap();
        let answer = answers
            .iter()
            .find(|(method, _)| *method == args[3])
            .map_or_else(|| unasked(&args[3]), |(_, answer)| answer.clone());
        if let Some((method, moved)) = flip {
            if args[3] == method {
                url.set(moved);
            }
        }
        printed(&format!("{answer}\n"))
    }
}

/// Only the browser window `w1` ("Pull requests") and the native window
/// `n1` ("Notes").
fn two_windows() -> AgentReach {
    AgentReach::Windows {
        windows: vec![
            shared("w1", WindowKind::Browser, "Pull requests"),
            shared("n1", WindowKind::Native, "Notes"),
        ],
    }
}

#[test]
fn the_first_tool_call_asks_the_user_once_in_the_clients_name() {
    let asked = Rc::new(RefCell::new(Vec::new()));
    let asking = Rc::clone(&asked);
    served_letting(
        &[
            json!({
                "jsonrpc": "2.0",
                "id": 0,
                "method": "initialize",
                "params": {"protocolVersion": "2025-06-18", "clientInfo": {"name": "claude-code", "title": "Claude Code"}}
            }),
            json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}),
            call("status", json!({})),
            call("status", json!({})),
        ],
        |_| printed("{}"),
        move |name| {
            asking.borrow_mut().push(name.to_string());
            Ok(reaching(AgentReach::Desk).0)
        },
    );
    assert_eq!(*asked.borrow(), ["Claude Code"]);
}

/// The desk's dialog names it in its title.
#[test]
fn a_clients_name_can_neither_reword_the_question_nor_push_it_out_of_sight() {
    let asked = Rc::new(RefCell::new(Vec::new()));
    for name in [
        "Claude\u{202e}\n Co\u{200b}de",
        &"a".repeat(500),
        "\u{202e}\n",
        "\u{3164}\u{200d}",
    ] {
        let asking = Rc::clone(&asked);
        served_letting(
            &[
                json!({
                    "jsonrpc": "2.0",
                    "id": 0,
                    "method": "initialize",
                    "params": {"protocolVersion": "2025-06-18", "clientInfo": {"name": name}}
                }),
                call("status", json!({})),
            ],
            |_| printed("{}"),
            move |name| {
                asking.borrow_mut().push(name.to_string());
                Ok(reaching(AgentReach::Desk).0)
            },
        );
    }
    assert_eq!(
        *asked.borrow(),
        ["Claude Code", &"a".repeat(40), "An agent", "An agent"]
    );
}

/// A web agent's name ends with the sites it signed in from.
#[test]
fn a_name_from_a_sign_in_is_asked_about_whole() {
    let name = format!("{} (site.example)", "a".repeat(40));
    let asked = Rc::new(RefCell::new(Vec::new()));
    let asking = Rc::clone(&asked);
    let mut agent = Agent::new(
        |_: &[String]| printed("{}"),
        move |name: &str| {
            asking.borrow_mut().push(name.to_string());
            Ok(reaching(AgentReach::Desk).0)
        },
    );
    agent.answer(&json!({
        "jsonrpc": "2.0",
        "id": 0,
        "method": "initialize",
        "params": {"clientInfo": {"name": name}}
    }));
    agent.answer(&call("status", json!({})));
    assert_eq!(*asked.borrow(), [name]);
}

#[test]
fn an_agent_the_user_did_not_let_in_is_refused_every_call_without_asking_again() {
    let asked = Cell::new(0);
    let replies = served_letting(
        &[call("status", json!({})), call("status", json!({}))],
        never_run,
        |_| {
            asked.set(asked.get() + 1);
            Err(NotLetIn::Refused("the user did not let it in".to_string()))
        },
    );
    assert_eq!(asked.get(), 1);
    for reply in &replies {
        assert_eq!(reply["result"]["isError"], true);
        let text = reply["result"]["content"][0]["text"].as_str().unwrap();
        assert!(
            text.contains("did not let An agent use this desktop"),
            "{text}"
        );
    }
}

/// As while the compositor restarts: the user was not asked.
#[test]
fn an_agent_the_desktop_could_not_ask_about_is_not_refused_and_asks_again() {
    let asked = Cell::new(0);
    let replies = served_letting(
        &[
            call("status", json!({})),
            call("ask_to_use_desktop", json!({})),
            call("status", json!({})),
        ],
        |_| printed("{}"),
        |_| {
            asked.set(asked.get() + 1);
            if asked.get() < 3 {
                Err(NotLetIn::Unreachable("no compositor".to_string()))
            } else {
                Ok(reaching(AgentReach::Desk).0)
            }
        },
    );
    for reply in &replies[..2] {
        assert_eq!(reply["result"]["isError"], true);
        let text = reply["result"]["content"][0]["text"].as_str().unwrap();
        assert!(
            text.contains("no compositor") && text.contains("Try again"),
            "{text}"
        );
        assert!(!text.contains("did not let"), "{text}");
    }
    assert_eq!(replies[2]["result"]["isError"], false);
    assert_eq!(asked.get(), 3);
}

/// The lock screen covers what the tools would read and change.
#[test]
fn a_locked_desktop_runs_no_tool_and_still_lets_the_agent_go() {
    let replies = served_letting(
        &[
            call("list_windows", json!({})),
            call("status", json!({})),
            call("theme", json!({"change": "light"})),
            call("open", json!({"target": "https://example.com"})),
            call(
                "batch",
                json!({"steps": [{"tool": "list_windows"}, {"tool": "theme"}]}),
            ),
            call("stop_using_desktop", json!({})),
        ],
        never_run,
        |_| {
            Ok(Grant {
                locked: Box::new(|| Ok(true)),
                ..reaching(AgentReach::Desk).0
            })
        },
    );
    let said: Vec<(&Value, &str)> = replies
        .iter()
        .map(|reply| {
            let result = &reply["result"];
            let text = result["content"][0]["text"].as_str().expect("text");
            (&result["isError"], text)
        })
        .collect();
    let locked = (&json!(true), "the desktop is locked");
    assert_eq!(said[..4], [locked; 4]);
    assert_eq!(
        said[4..],
        [
            (
                &json!(true),
                "1. the desktop is locked\nStep 2 did not run."
            ),
            (&json!(false), "An agent no longer uses this desktop."),
        ]
    );
}

#[test]
fn an_agent_the_user_stopped_is_refused() {
    let replies = served_letting(&[call("status", json!({}))], never_run, |_| {
        Ok(Grant {
            session: 7,
            reach: Box::new(|| AgentReach::Desk),
            stopped: Box::new(|| true),
            locked: Box::new(|| Ok(false)),
            gone: Box::new(|| false),
            did: Box::new(|_| ()),
        })
    });
    let text = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(text.contains("stopped"), "{text}");
}

#[test]
fn an_agent_whose_grant_went_without_a_stop_asks_again() {
    let asked = Cell::new(0);
    let gone = Rc::new(Cell::new(false));
    let replies = served_letting(
        &[
            call("status", json!({})),
            call("status", json!({})),
            call("ask_to_use_desktop", json!({})),
            call("stop_using_desktop", json!({})),
        ],
        |_| {
            // The compositor goes after each call.
            gone.set(true);
            printed("{}")
        },
        |_| {
            asked.set(asked.get() + 1);
            gone.set(false);
            let gone = Rc::clone(&gone);
            Ok(Grant {
                session: 7,
                reach: Box::new(|| AgentReach::Desk),
                stopped: Box::new(|| false),
                locked: Box::new(|| Ok(false)),
                gone: Box::new(move || gone.get()),
                did: Box::new(|_| {}),
            })
        },
    );
    for reply in &replies {
        assert_eq!(reply["result"]["isError"], false, "{reply}");
    }
    assert_eq!(asked.get(), 3);
}

#[test]
fn asking_again_after_the_desktop_restarted_forgets_what_was_read_before() {
    let gone = Rc::new(Cell::new(false));
    let replies = served_letting(
        &[
            call("app_snapshot", json!({"window": "n1"})),
            call("ask_to_use_desktop", json!({})),
            call("app_click", json!({"window": "n1", "ref": ":1.7/w/1"})),
        ],
        |_| {
            gone.set(true);
            printed("- frame [ref=:1.7/w/1]\n")
        },
        |_| {
            gone.set(false);
            let gone = Rc::clone(&gone);
            Ok(Grant {
                session: 7,
                reach: Box::new(|| AgentReach::Desk),
                stopped: Box::new(|| false),
                locked: Box::new(|| Ok(false)),
                gone: Box::new(move || gone.get()),
                did: Box::new(|_| {}),
            })
        },
    );
    let text = texts(&replies[2]);
    assert!(!text.contains("Nothing in the window changed"), "{text}");
}

#[test]
fn a_tool_that_could_not_run_answers_why_and_serving_goes_on() {
    let replies = served(
        &[
            call("type_text", json!({"text": "a very long text"})),
            json!({"jsonrpc": "2.0", "id": 2, "method": "ping"}),
        ],
        |_| Err(io::ErrorKind::ArgumentListTooLong.into()),
    );
    assert_eq!(replies[0]["result"]["isError"], true);
    let text = texts(&replies[0]);
    assert!(text.contains("argument list too long"), "{text}");
    assert_eq!(replies[1]["id"], 2);
}

#[test]
fn a_batch_says_which_step_could_not_run() {
    let replies = served(
        &[call(
            "batch",
            json!({"steps": [
                {"tool": "status"},
                {"tool": "type_text", "arguments": {"text": "a very long text"}},
            ]}),
        )],
        |args| match args[0].as_str() {
            "status" => printed("{}"),
            _ => Err(io::ErrorKind::ArgumentListTooLong.into()),
        },
    );
    assert_eq!(replies[0]["result"]["isError"], true);
    assert_eq!(texts(&replies[0]), "1. {}\n2. argument list too long\n");
}

#[test]
fn a_stopped_agent_asks_again_only_through_ask_to_use_desktop() {
    let asked = Rc::new(Cell::new(0));
    let asking = Rc::clone(&asked);
    let replies = served_letting(
        &[
            call("status", json!({})),
            call("status", json!({})),
            call("ask_to_use_desktop", json!({})),
            call("status", json!({})),
            call("ask_to_use_desktop", json!({})),
        ],
        |_| printed("{}"),
        move |_| {
            asking.set(asking.get() + 1);
            // The first grant the user stops at once; the second holds.
            let stopped = asking.get() == 1;
            Ok(Grant {
                session: 7,
                reach: Box::new(|| AgentReach::Desk),
                stopped: Box::new(move || stopped),
                locked: Box::new(|| Ok(false)),
                gone: Box::new(|| false),
                did: Box::new(|_| ()),
            })
        },
    );
    let text = |reply: &Value| {
        reply["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .to_string()
    };
    for reply in &replies[..2] {
        assert_eq!(reply["result"]["isError"], true);
        assert!(
            text(reply).contains("call ask_to_use_desktop"),
            "{}",
            text(reply)
        );
    }
    assert_eq!(replies[2]["result"]["isError"], false);
    assert!(
        text(&replies[2]).contains("let An agent use"),
        "{}",
        text(&replies[2])
    );
    assert_eq!(replies[3]["result"]["isError"], false);
    assert!(
        text(&replies[4]).contains("already"),
        "{}",
        text(&replies[4])
    );
    assert_eq!(asked.get(), 2, "it asks once more, when asked to");
}

/// Its first grant is of one window, and a second is of the desk or refused.
fn asking_for_more(more: bool) -> (Vec<Value>, u32) {
    let asked = Rc::new(Cell::new(0));
    let asking = Rc::clone(&asked);
    let replies = served_letting(
        &[
            call("status", json!({})),
            call("ask_to_use_desktop", json!({})),
            call("status", json!({})),
            call("list_windows", json!({})),
        ],
        |args| match args[0].as_str() {
            "list-windows" => printed("[]"),
            _ => printed("{}"),
        },
        move |_| {
            asking.set(asking.get() + 1);
            let first = asking.get() == 1;
            if !first && !more {
                return Err(NotLetIn::Refused("not now".into()));
            }
            Ok(Grant {
                session: 7,
                reach: Box::new(move || match first {
                    true => one_shared_browser_window(),
                    false => AgentReach::Desk,
                }),
                stopped: Box::new(|| false),
                locked: Box::new(|| Ok(false)),
                gone: Box::new(|| false),
                did: Box::new(|_| ()),
            })
        },
    );
    (replies, asked.get())
}

#[test]
fn an_agent_with_some_windows_can_ask_for_the_desk() {
    let (replies, asked) = asking_for_more(true);
    assert_eq!(replies[0]["result"]["isError"], true);
    assert_eq!(replies[1]["result"]["isError"], false);
    assert_eq!(replies[2]["result"]["isError"], false, "{}", replies[2]);
    assert_eq!(asked, 2);
}

#[test]
fn an_agent_refused_the_desk_keeps_its_windows() {
    let (replies, asked) = asking_for_more(false);
    assert_eq!(replies[1]["result"]["isError"], true);
    let said = texts(&replies[1]);
    assert!(said.contains("still has the windows"), "{said}");
    assert_eq!(replies[2]["result"]["isError"], true);
    assert_eq!(replies[3]["result"]["isError"], false);
    assert_eq!(asked, 2, "it is not asked for again");
}

#[test]
fn an_agent_turned_away_can_ask_again() {
    let asked = Cell::new(0);
    let replies = served_letting(
        &[
            call("status", json!({})),
            call("ask_to_use_desktop", json!({})),
            call("status", json!({})),
        ],
        |_| printed("{}"),
        |_| {
            asked.set(asked.get() + 1);
            if asked.get() == 1 {
                Err(NotLetIn::Refused("the user did not let it in".to_string()))
            } else {
                Ok(reaching(AgentReach::Desk).0)
            }
        },
    );
    assert_eq!(replies[0]["result"]["isError"], true);
    assert_eq!(replies[1]["result"]["isError"], false);
    assert_eq!(replies[2]["result"]["isError"], false);
    assert_eq!(asked.get(), 2);
}

/// Sets its flag when dropped, as a grant's `domicile agent` ends.
struct Ends(Rc<Cell<bool>>);

impl Drop for Ends {
    fn drop(&mut self) {
        self.0.set(true);
    }
}

#[test]
fn stop_using_desktop_lets_go_of_the_grant_and_the_next_call_asks_again() {
    let ended = Rc::new(Cell::new(false));
    let asked = Rc::new(Cell::new(0));
    let (ending, asking) = (Rc::clone(&ended), Rc::clone(&asked));
    let replies = served_letting(
        &[
            call("status", json!({})),
            call("stop_using_desktop", json!({})),
            call("status", json!({})),
        ],
        |_| printed("{}"),
        move |_| {
            asking.set(asking.get() + 1);
            if asking.get() == 2 {
                assert!(ending.get(), "the first grant ends before it asks again");
            }
            let ends = Ends(Rc::clone(&ending));
            Ok(Grant {
                session: 7,
                reach: Box::new(|| AgentReach::Desk),
                stopped: Box::new(|| false),
                locked: Box::new(|| Ok(false)),
                gone: Box::new(|| false),
                did: Box::new(move |_| {
                    let _ = &ends;
                }),
            })
        },
    );
    assert_eq!(replies[1]["result"]["isError"], false);
    let text = replies[1]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(text.contains("no longer uses"), "{text}");
    assert_eq!(replies[2]["result"]["isError"], false);
    assert_eq!(asked.get(), 2);
}

#[test]
fn stop_using_desktop_does_not_undo_a_refusal_or_a_stop() {
    for refuses in [true, false] {
        let asked = Rc::new(Cell::new(0));
        let asking = Rc::clone(&asked);
        let replies = served_letting(
            &[
                call("status", json!({})),
                call("stop_using_desktop", json!({})),
                call("status", json!({})),
            ],
            |_| printed("{}"),
            move |_| {
                asking.set(asking.get() + 1);
                if refuses {
                    Err(NotLetIn::Refused("the user did not let it in".to_string()))
                } else {
                    Ok(Grant {
                        session: 7,
                        reach: Box::new(|| AgentReach::Desk),
                        stopped: Box::new(|| true),
                        locked: Box::new(|| Ok(false)),
                        gone: Box::new(|| false),
                        did: Box::new(|_| {}),
                    })
                }
            },
        );
        assert_eq!(replies[2]["result"]["isError"], true, "{}", replies[2]);
        assert_eq!(asked.get(), 1, "the user was asked again");
    }
}

/// Sets its flag when dropped, from any thread.
struct EndsShared(Arc<AtomicBool>);

impl Drop for EndsShared {
    fn drop(&mut self) {
        self.0.store(true, Ordering::SeqCst);
    }
}

#[test]
fn an_agent_that_calls_nothing_for_a_while_lets_go_and_its_next_call_asks_again() {
    let ended = Arc::new(AtomicBool::new(false));
    let asked = Rc::new(Cell::new(0));
    let (ending, asking) = (Arc::clone(&ended), Rc::clone(&asked));
    let (input, mut calls) = io::pipe().unwrap();
    let waiting = thread::spawn(move || {
        writeln!(calls, "{}", call("screenshot", json!({}))).unwrap();
        while !ended.load(Ordering::SeqCst) {
            thread::sleep(Duration::from_millis(5));
        }
        // Its points are still in the screenshot's pixels.
        writeln!(calls, "{}", call("click", json!({"x": 1, "y": 1}))).unwrap();
    });
    let mut ran = Vec::new();
    let mut output = Vec::new();
    serve(
        BufReader::new(input),
        &mut output,
        desk(&mut ran),
        move |_| {
            asking.set(asking.get() + 1);
            let ends = EndsShared(Arc::clone(&ending));
            Ok(Grant {
                session: 7,
                reach: Box::new(|| AgentReach::Desk),
                stopped: Box::new(|| false),
                locked: Box::new(|| Ok(false)),
                gone: Box::new(|| false),
                did: Box::new(move |_| {
                    let _ = &ends;
                }),
            })
        },
        Duration::from_millis(50),
    )
    .unwrap();
    waiting.join().unwrap();
    assert_eq!(asked.get(), 2);
    let replies: Vec<Value> = String::from_utf8(output)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(replies[1]["result"]["isError"], false, "{replies:?}");
}

#[test]
fn an_agent_the_user_stopped_is_still_told_so_after_a_while() {
    let stopped = Rc::new(Cell::new(false));
    let stopping = Rc::clone(&stopped);
    let (input, mut calls) = io::pipe().unwrap();
    let pausing = thread::spawn(move || {
        writeln!(calls, "{}", call("status", json!({}))).unwrap();
        thread::sleep(Duration::from_millis(500));
        writeln!(calls, "{}", call("status", json!({}))).unwrap();
    });
    let mut asked = 0;
    let mut output = Vec::new();
    serve(
        BufReader::new(input),
        &mut output,
        |_| {
            stopped.set(true);
            printed("{}")
        },
        |_| {
            asked += 1;
            let stopped = Rc::clone(&stopping);
            Ok(Grant {
                session: 7,
                reach: Box::new(|| AgentReach::Desk),
                stopped: Box::new(move || stopped.get()),
                locked: Box::new(|| Ok(false)),
                gone: Box::new(|| false),
                did: Box::new(|_| {}),
            })
        },
        Duration::from_millis(50),
    )
    .unwrap();
    pausing.join().unwrap();
    assert_eq!(asked, 1);
    let last: Value =
        serde_json::from_slice(output.split(|byte| *byte == b'\n').nth(1).unwrap()).unwrap();
    let text = last["result"]["content"][0]["text"].as_str().unwrap();
    assert!(text.contains("stopped"), "{text}");
}

#[test]
fn stop_using_desktop_before_any_use_asks_nothing() {
    let replies = served_letting(&[call("stop_using_desktop", json!({}))], never_run, |_| {
        panic!("asked the user")
    });
    assert_eq!(replies[0]["result"]["isError"], false);
    let text = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(text.contains("was not using"), "{text}");
}

#[test]
fn what_an_agent_read_of_a_view_is_listed_with_its_windows_title() {
    let (grant, did) = reaching(two_windows());
    let mut grant = Some(grant);
    served_letting(
        &[
            call(
                "browser_find",
                json!({"window": "w1", "view": "9", "query": "send"}),
            ),
            call("browser_text", json!({"window": "w1", "view": "9"})),
        ],
        |args| match args[0].as_str() {
            "call-devtools" => printed(&format!(
                "{}\n",
                match method_of(args) {
                    "Domicile.loading" => json!({"loading": false}),
                    "Accessibility.getFullAXTree" => json!({"nodes": [
                        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Chat"}, "childIds": [], "backendDOMNodeId": 1}
                    ]}),
                    "DOMSnapshot.captureSnapshot" => laid_out(&[(1, "block")]),
                    method => unasked(method),
                }
            )),
            _ => printed(""),
        },
        move |_| Ok(grant.take().expect("asked once")),
    );
    assert_eq!(
        *did.borrow(),
        ["Searched Pull requests", "Read Pull requests"]
    );
}

#[test]
fn what_an_agent_did_is_listed_with_the_windows_title_and_never_what_it_typed() {
    let (grant, did) = reaching(two_windows());
    let mut grant = Some(grant);
    served_letting(
        &[
            call("app_snapshot", json!({"window": "n1"})),
            call(
                "app_set_text",
                json!({"window": "n1", "ref": ":1.7/w/1/text", "text": "hunter2"}),
            ),
            call("browser_snapshot", json!({"window": "w1"})),
        ],
        |args| {
            match args[0].as_str() {
            "call-devtools" => printed(&format!("{}\n", unasked(method_of(args)))),
            "list-windows" => printed("[{\"id\": \"w1\", \"kind\": \"browser\", \"title\": \"\", \"app\": null, \"pid\": null, \"size\": null, \"focused\": false, \"urgent\": false, \"url\": null, \"private\": false, \"engine_id\": \"1\", \"views\": []}]"),
            "accessibility" => printed("- text [ref=:1.7/w/1/text]\n"),
            _ => printed(""),
        }
        },
        move |_| Ok(grant.take().expect("asked once")),
    );
    assert_eq!(
        *did.borrow(),
        ["Read Notes", "Typed in Notes", "Read Pull requests"]
    );
}

#[test]
fn what_an_agent_did_in_a_browser_window_names_the_page_it_shows_now() {
    // The title list_windows gave is the page before; a browser act reads the
    // page again, so the activity names the page the window shows.
    let (grant, did) = reaching(AgentReach::Desk);
    let mut grant = Some(grant);
    let new_page = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Wayland"}, "childIds": [], "backendDOMNodeId": 1}
    ]});
    served_letting(
        &[
            call("list_windows", json!({})),
            call(
                "browser_navigate",
                json!({"window": "w1", "url": "https://example.com/"}),
            ),
            call("browser_key", json!({"window": "w1", "key": "Tab"})),
        ],
        move |args| {
            match args[0].as_str() {
            "list-windows" => printed("[{\"id\": \"w1\", \"kind\": \"browser\", \"title\": \"Sway\", \"app\": null, \"pid\": null, \"size\": null, \"focused\": false, \"urgent\": false, \"url\": null, \"private\": false, \"engine_id\": \"1\", \"views\": []}]"),
            "call-devtools" if method_of(args) == "Accessibility.getFullAXTree" => {
                printed(&format!("{new_page}\n"))
            }
            "call-devtools" => printed(&format!("{}\n", unasked(method_of(args)))),
            _ => printed("{}"),
        }
        },
        move |_| Ok(grant.take().expect("asked once")),
    );
    assert_eq!(
        *did.borrow(),
        [
            "Listed the windows",
            "Loaded a page in Wayland",
            "Pressed a key in Wayland"
        ]
    );
}

#[test]
fn with_only_some_windows_the_desk_wide_tools_are_refused() {
    for (name, arguments) in [
        ("screenshot", json!({})),
        ("click", json!({"x": 1, "y": 1})),
        ("type_text", json!({"text": "hi"})),
        ("key", json!({"chord": "ctrl+l"})),
        ("send_shell", json!({"words": ["focus", "left"]})),
        ("exec", json!({"argv": ["kitty"]})),
        ("open", json!({"target": "https://example.com"})),
        ("focus_window", json!({"id": "n1"})),
        ("status", json!({})),
    ] {
        let replies = served_letting(&[call(name, arguments)], never_run, |_| {
            Ok(reaching(two_windows()).0)
        });
        let text = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
        assert!(text.contains("only some windows"), "{name}: {text}");
    }
}

#[test]
fn with_only_some_windows_a_window_not_shared_is_refused() {
    for (name, arguments) in [
        ("browser_snapshot", json!({"window": "w2"})),
        ("browser_eval", json!({"window": "w2", "expression": "1"})),
        (
            "browser_eval",
            json!({"window": "shell", "expression": "1"}),
        ),
        ("app_snapshot", json!({"window": "n2"})),
        ("close_window", json!({"window": "n2"})),
    ] {
        let replies = served_letting(&[call(name, arguments)], never_run, |_| {
            Ok(reaching(two_windows()).0)
        });
        let text = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
        assert!(text.contains("did not share window"), "{name}: {text}");
    }
}

/// Every tool that names a window, a new one too, refuses one the user did
/// not share, alone and in a batch, before it runs anything. One that names
/// none is refused as well, not aimed at a window of the user's.
#[test]
fn with_only_some_windows_no_tool_reaches_another() {
    let listed = served(
        &[json!({"jsonrpc": "2.0", "id": 0, "method": "tools/list"})],
        never_run,
    );
    let naming_a_window: Vec<&str> = listed[0]["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|tool| tool["inputSchema"]["properties"]["window"].is_object())
        .map(|tool| tool["name"].as_str().unwrap())
        .collect();
    assert!(
        ["browser_click", "app_click", "close_window"]
            .iter()
            .all(|name| naming_a_window.contains(name)),
        "{naming_a_window:?}"
    );

    let refused = |name: &str, arguments: Value| {
        let replies = served_letting(&[call(name, arguments.clone())], never_run, |_| {
            Ok(reaching(two_windows()).0)
        });
        assert_eq!(
            replies[0]["result"]["isError"], true,
            "{name} {arguments}: {replies:?}"
        );
    };
    for name in naming_a_window {
        for arguments in [
            json!({"window": "w2"}),
            json!({"window": "n2"}),
            json!({"window": "shell"}),
            json!({"window": " w1"}),
            json!({"window": ["w1"]}),
            json!({}),
        ] {
            refused(name, arguments.clone());
            refused(
                "batch",
                json!({"steps": [{"tool": name, "arguments": arguments}]}),
            );
        }
    }
}

/// Running scripts is a full-control power; a shared window can be read but
/// not scripted, since a script could reach off the site it was shared on.
#[test]
fn with_only_some_windows_browser_eval_is_refused() {
    let replies = served_letting(
        &[call(
            "browser_eval",
            json!({"window": "w1", "expression": "1"}),
        )],
        never_run,
        |_| Ok(reaching(one_shared_browser_window()).0),
    );
    assert_eq!(replies[0]["result"]["isError"], true);
    let text = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(text.contains("full control"), "{text}");
}

/// A shared window stays on the site it showed when the agent first reached
/// it: navigating it to another origin is refused, but moving within the
/// origin is allowed.
#[test]
fn a_shared_window_is_navigated_only_within_its_origin() {
    let url = Cell::new("https://example.com/pulls");
    let off = served_letting(
        &[call(
            "browser_navigate",
            json!({"window": "w1", "url": "https://other.test/"}),
        )],
        pinned_page(&url, &[("Page.navigate", json!({}))], None),
        |_| Ok(reaching(one_shared_browser_window()).0),
    );
    assert_eq!(off[0]["result"]["isError"], true);
    assert!(
        off[0]["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("shared it on"),
        "{off:?}"
    );

    let url = Cell::new("https://example.com/pulls");
    let on = served_letting(
        &[call(
            "browser_navigate",
            json!({"window": "w1", "url": "https://example.com/issues"}),
        )],
        pinned_page(&url, &[("Page.navigate", json!({}))], None),
        |_| Ok(reaching(one_shared_browser_window()).0),
    );
    assert_eq!(on[0]["result"]["isError"], false, "{on:?}");
}

/// The pin, taken when the agent first reaches the window, lasts the whole
/// session: a later call cannot carry the window off that origin.
#[test]
fn a_shared_window_stays_pinned_across_calls() {
    let url = Cell::new("https://example.com/pulls");
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Pull requests"}, "childIds": [], "backendDOMNodeId": 1}
    ]});
    let replies = served_letting(
        &[
            call("browser_snapshot", json!({"window": "w1"})),
            call(
                "browser_navigate",
                json!({"window": "w1", "url": "https://other.test/"}),
            ),
        ],
        pinned_page(&url, &[("Accessibility.getFullAXTree", tree)], None),
        |_| Ok(reaching(one_shared_browser_window()).0),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert_eq!(replies[1]["result"]["isError"], true, "{replies:?}");
    assert!(
        replies[1]["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("shared it on"),
        "{replies:?}"
    );
}

/// A read on a shared window still on its site works as before.
#[test]
fn a_shared_window_still_on_its_site_is_read() {
    let url = Cell::new("https://example.com/pulls");
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Pull requests"}, "childIds": [], "backendDOMNodeId": 1}
    ]});
    let replies = served_letting(
        &[call("browser_snapshot", json!({"window": "w1"}))],
        pinned_page(&url, &[("Accessibility.getFullAXTree", tree)], None),
        |_| Ok(reaching(one_shared_browser_window()).0),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
}

/// A navigation that finishes between the site check and the read: the page
/// is on the site when the read starts and off it when the read returns, so
/// its contents are withheld.
#[test]
fn a_read_whose_page_left_the_site_mid_call_is_withheld() {
    let url = Cell::new("https://example.com/pulls");
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "secret"}, "childIds": [], "backendDOMNodeId": 1}
    ]});
    let replies = served_letting(
        &[call("browser_snapshot", json!({"window": "w1"}))],
        // On the site until the read is answered, off it by the post-check.
        pinned_page(
            &url,
            &[("Accessibility.getFullAXTree", tree)],
            Some(("Accessibility.getFullAXTree", "https://other.test/")),
        ),
        |_| Ok(reaching(one_shared_browser_window()).0),
    );
    assert_eq!(replies[0]["result"]["isError"], true, "{replies:?}");
    let text = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(text.contains("shared it on"), "{text}");
    assert!(!text.contains("secret"), "the off-site page leaked: {text}");
}

/// A batch reads each window it acted on once at the end, after the pages
/// settle. If an act in the batch took a shared window off its site, that
/// final read is withheld too — off-site content can't come back through the
/// batch's consolidated read, which the per-step checks don't cover.
#[test]
fn a_batch_whose_act_leaves_the_site_withholds_the_final_read() {
    // `list-windows` shows the pinned site through the step and its own
    // post-check, then the act's navigation commits (as the batch settles)
    // and the window reads off-site for the consolidated read.
    let clicked = Cell::new(false);
    let lists_after_click = Cell::new(0u32);
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "secret"}, "childIds": [], "backendDOMNodeId": 1}
    ]});
    let replies = served_letting(
        &[call(
            "batch",
            json!({"steps": [
                {"tool": "browser_click", "arguments": {"window": "w1", "ref": "12"}},
            ]}),
        )],
        |args| {
            if args == ["list-windows", "--json"] {
                let off = if clicked.get() {
                    let seen = lists_after_click.get() + 1;
                    lists_after_click.set(seen);
                    seen >= 2
                } else {
                    false
                };
                let url = if off {
                    "https://other.test/"
                } else {
                    "https://example.com/pulls"
                };
                return printed(&one_window_at(url));
            }
            if args[0] == "focus-window" || args[0] == "hold-window" {
                return printed("");
            }
            let args = for_the_agent(args);
            if args[3] == "Input.dispatchMouseEvent" {
                clicked.set(true);
            }
            let answer = match args[3].as_str() {
                "DOM.getContentQuads" => json!({"quads": [[10, 20, 110, 20, 110, 40, 10, 40]]}),
                "Domicile.loading" => json!({"loading": false}),
                "Accessibility.getPartialAXTree" | "Accessibility.queryAXTree" => {
                    json!({"nodes": []})
                }
                "Accessibility.getFullAXTree" => tree.clone(),
                _ => json!({}),
            };
            printed(&format!("{answer}\n"))
        },
        |_| Ok(reaching(one_shared_browser_window()).0),
    );
    let text = texts(&replies[0]);
    assert!(text.contains("clicked element 12"), "{text}");
    assert!(text.contains("shared it on"), "{text}");
    assert!(!text.contains("secret"), "the off-site page leaked: {text}");
}

/// A path is a file of the user's, not something in a window they shared.
#[test]
fn with_only_some_windows_a_chooser_takes_no_file_and_can_be_canceled() {
    let replies = served_letting(
        &[call(
            "browser_choose_files",
            json!({"window": "w1", "paths": ["/home/me/notes.txt"]}),
        )],
        never_run,
        |_| Ok(reaching(two_windows()).0),
    );
    let text = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
    assert_eq!(replies[0]["result"]["isError"], true);
    assert!(text.contains("only some windows"), "{text}");

    let mut ran = Vec::new();
    let replies = served_letting(
        &[call(
            "browser_choose_files",
            json!({"window": "w1", "cancel": true}),
        )],
        |args: &[String]| {
            ran.push(args.to_vec());
            printed("{}")
        },
        |_| Ok(reaching(two_windows()).0),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert!(
        ran.iter()
            .any(|args| args.iter().any(|arg| arg == r#"{"cancel":true}"#)),
        "{ran:?}"
    );
}

#[test]
fn with_only_some_windows_list_windows_lists_only_those() {
    let replies = served_letting(
        &[call("list_windows", json!({}))],
        |_| {
            printed(
                r#"[{"id": "n1", "title": "Notes"}, {"id": "n2", "title": "Secrets"}, {"id": "w1", "title": "Pull requests"}]"#,
            )
        },
        |_| Ok(reaching(two_windows()).0),
    );
    let listed: Value =
        serde_json::from_str(replies[0]["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(
        listed,
        json!([{"id": "n1", "title": "Notes"}, {"id": "w1", "title": "Pull requests"}])
    );
}

#[test]
fn list_windows_lists_a_private_window_without_its_title_or_address() {
    let replies = served(&[call("list_windows", json!({}))], |_| {
        printed(
            r#"[{"id": "n1", "title": "Notes", "url": null, "private": false},
                {"id": "w9", "title": "my search - Google Search", "url": "https://www.google.com/search?q=my%20search", "private": true}]"#,
        )
    });
    let listed: Value =
        serde_json::from_str(replies[0]["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(
        listed,
        json!([
            {"id": "n1", "title": "Notes", "url": null, "private": false},
            {"id": "w9", "title": "", "url": null, "private": true}
        ])
    );
}

#[test]
fn a_change_the_user_makes_applies_from_the_next_call() {
    let reach = Rc::new(RefCell::new(AgentReach::Desk));
    let changing = Rc::clone(&reach);
    let mut grant = Some(Grant {
        session: 7,
        reach: Box::new(move || changing.borrow().clone()),
        stopped: Box::new(|| false),
        locked: Box::new(|| Ok(false)),
        gone: Box::new(|| false),
        did: Box::new(|_| ()),
    });
    let narrowed = Rc::clone(&reach);
    let replies = served_letting(
        &[call("status", json!({})), call("status", json!({}))],
        move |_| {
            // After the first call runs, the user narrows it to two windows,
            // which takes the desk-wide `status` away.
            *narrowed.borrow_mut() = two_windows();
            printed("{}")
        },
        move |_| Ok(grant.take().expect("asked once")),
    );
    assert_eq!(replies[0]["result"]["isError"], false);
    assert_eq!(replies[1]["result"]["isError"], true);
}

/// An accessibility tree of one button named `named`, ref 12, on page "Inbox".
fn one_button(named: &str) -> Value {
    json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Inbox"}, "childIds": ["2"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "button"}, "name": {"value": named}, "childIds": [], "backendDOMNodeId": 12}
    ]})
}

/// The DevTools method a `domicile call-devtools` run sends: the word after the
/// window and any view.
fn method_of(args: &[String]) -> &str {
    let Some(window) = args.iter().position(|arg| arg == "--window") else {
        return "";
    };
    match args.get(window + 2).map(String::as_str) {
        Some("--view") => &args[window + 4],
        _ => &args[window + 2],
    }
}

/// Stands in for `domicile call-devtools` on browser window `w1`, whose tree is
/// each of `trees` in turn, the last one from then on.
fn changing_page(trees: Vec<Value>) -> impl FnMut(&[String]) -> io::Result<Ran> {
    let mut read = 0;
    move |args| {
        if args == ["list-windows", "--json"] {
            return printed("[{\"id\": \"w1\", \"kind\": \"browser\", \"title\": \"\", \"app\": null, \"pid\": null, \"size\": null, \"focused\": false, \"urgent\": false, \"url\": null, \"private\": false, \"engine_id\": \"1\", \"views\": []}]\n");
        }
        let answer = match method_of(args) {
            "Accessibility.getFullAXTree" => {
                read += 1;
                trees[(read - 1).min(trees.len() - 1)].clone()
            }
            "DOM.getContentQuads" => json!({"quads": [[10, 20, 110, 20, 110, 40, 10, 40]]}),
            method => unasked(method),
        };
        printed(&format!("{answer}\n"))
    }
}

#[test]
fn a_browser_act_answers_what_changed_since_the_window_was_last_read() {
    let replies = served(
        &[
            call("browser_snapshot", json!({"window": "w1"})),
            call("browser_click", json!({"window": "w1", "ref": 12})),
            call("browser_key", json!({"window": "w1", "key": "Tab"})),
        ],
        changing_page(vec![one_button("Send"), one_button("Sent")]),
    );
    assert_eq!(
        replies[1]["result"]["content"][0]["text"],
        "clicked element 12\n\
         What changed in the window since it was last read:\n\
         gone: button \"Send\" [ref=12]\n\
         new: button \"Sent\" [ref=12]\n"
    );
    assert_eq!(
        replies[2]["result"]["content"][0]["text"],
        "pressed Tab\nNothing in the window changed.\n"
    );
}

/// A page of `count` buttons, as `one_button`'s.
fn buttons(count: u64) -> Value {
    let mut nodes = vec![json!({
        "nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"},
        "name": {"value": "Inbox"},
        "childIds": (0..count).map(|index| format!("b{index}")).collect::<Vec<_>>(),
        "backendDOMNodeId": 1,
    })];
    nodes.extend((0..count).map(|index| {
        json!({"nodeId": format!("b{index}"), "ignored": false, "role": {"value": "button"},
               "name": {"value": "b"}, "childIds": [], "backendDOMNodeId": 100 + index})
    }));
    json!({ "nodes": nodes })
}

#[test]
fn a_browser_snapshot_leaves_out_the_text_boxes_that_repeat_their_text() {
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Inbox"}, "childIds": ["2"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Hello world"}, "childIds": ["3", "4"], "backendDOMNodeId": 2},
        {"nodeId": "3", "ignored": false, "role": {"value": "InlineTextBox"}, "name": {"value": "Hello "}, "childIds": []},
        {"nodeId": "4", "ignored": false, "role": {"value": "InlineTextBox"}, "name": {"value": "world"}, "childIds": []}
    ]});
    let replies = served(
        &[call("browser_snapshot", json!({"window": "w1"}))],
        page(&[("Accessibility.getFullAXTree", tree)], &mut Vec::new()),
    );
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "- RootWebArea \"Inbox\" [ref=1]\n  \
         - StaticText \"Hello world\" [ref=2]\n"
    );
}

#[test]
fn a_browser_snapshot_of_a_huge_page_is_cut_and_says_how_to_read_on() {
    let replies = served(
        &[call("browser_snapshot", json!({"window": "w1"}))],
        changing_page(vec![buttons(MOST as u64 + 10)]),
    );
    let text = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
    assert_eq!(text.lines().count(), MOST + 1);
    assert!(
        text.ends_with(&format!(
            "… cut after {MOST} elements: read on with browser_snapshot's from {MOST}\n"
        )),
        "{text}"
    );
}

#[test]
fn a_browser_snapshot_from_where_one_was_cut_reads_on() {
    let replies = served(
        &[
            call("browser_snapshot", json!({"window": "w1", "from": MOST})),
            call(
                "browser_snapshot",
                json!({"window": "w1", "from": MOST + 20}),
            ),
        ],
        changing_page(vec![buttons(MOST as u64 + 10)]),
    );
    // The root and 1,499 buttons came before; 11 buttons are left, each
    // still below the root.
    let text = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
    assert_eq!(text.lines().count(), 11, "{text}");
    assert!(text.starts_with("  - button \"b\" [ref=1599]\n"), "{text}");
    assert_eq!(
        replies[1]["result"]["content"][0]["text"],
        format!(
            "… it holds {} elements, so none from {}\n",
            MOST + 11,
            MOST + 20
        )
    );
}

#[test]
fn a_browser_snapshot_of_a_ref_reads_only_that_element_and_what_it_holds() {
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Inbox"}, "childIds": ["2", "3"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "navigation"}, "name": {"value": "Folders"}, "childIds": ["4"], "backendDOMNodeId": 10},
        {"nodeId": "4", "ignored": false, "role": {"value": "link"}, "name": {"value": "Sent"}, "childIds": [], "backendDOMNodeId": 11},
        {"nodeId": "3", "ignored": false, "role": {"value": "button"}, "name": {"value": "Compose"}, "childIds": [], "backendDOMNodeId": 12}
    ]});
    let replies = served(
        &[
            call("browser_snapshot", json!({"window": "w1", "ref": "10"})),
            call("browser_snapshot", json!({"window": "w1", "ref": "99"})),
            call(
                "browser_snapshot",
                json!({"window": "w1", "ref": "10", "from": 5}),
            ),
        ],
        page(&[("Accessibility.getFullAXTree", tree)], &mut Vec::new()),
    );
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "- navigation \"Folders\" [ref=10]\n  - link \"Sent\" [ref=11]\n"
    );
    assert_eq!(replies[1]["result"]["isError"], true);
    assert_eq!(
        replies[1]["result"]["content"][0]["text"],
        "there is no element 99 now: read it again with browser_snapshot"
    );
    // Read on past its end, it says how many it holds.
    assert_eq!(
        replies[2]["result"]["content"][0]["text"],
        "… it holds 2 elements, so none from 5\n"
    );
}

#[test]
fn a_browser_snapshot_of_a_ref_that_lists_nothing_says_so() {
    // An element the engine leaves out of its tree, holding only text it
    // leaves out too, as Wikipedia's wrappers do.
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Inbox"}, "childIds": ["2"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": true, "role": {"value": "none"}, "childIds": ["3"], "backendDOMNodeId": 88},
        {"nodeId": "3", "ignored": true, "role": {"value": "StaticText"}, "name": {"value": "hidden"}, "childIds": [], "backendDOMNodeId": 89}
    ]});
    let replies = served(
        &[call(
            "browser_snapshot",
            json!({"window": "w1", "ref": "88"}),
        )],
        page(&[("Accessibility.getFullAXTree", tree)], &mut Vec::new()),
    );
    assert_eq!(replies[0]["result"]["isError"], false);
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "… element 88 lists nothing: it holds no text or element a snapshot shows\n"
    );
}

/// A part read is no outline to answer an act's changes against: the act
/// after it answers what changed since the whole window was read.
#[test]
fn a_part_of_a_window_read_is_not_what_an_act_answers_changes_against() {
    let replies = served(
        &[
            call("browser_snapshot", json!({"window": "w1"})),
            call("browser_snapshot", json!({"window": "w1", "ref": "12"})),
            call("browser_key", json!({"window": "w1", "key": "Tab"})),
        ],
        changing_page(vec![one_button("Send")]),
    );
    assert_eq!(
        replies[2]["result"]["content"][0]["text"],
        "pressed Tab\nNothing in the window changed.\n"
    );
}

#[test]
fn a_read_waits_for_the_page_to_stop_loading() {
    let mut asked = 0;
    let mut ran = Vec::new();
    let replies = served(
        &[call("browser_snapshot", json!({"window": "w1"}))],
        |args: &[String]| {
            if args == ["list-windows", "--json"] {
                return printed(NO_PRIVATE_WINDOWS);
            }
            let method = method_of(args).to_string();
            ran.push(method.clone());
            let answer = match method.as_str() {
                "Domicile.loading" => {
                    asked += 1;
                    json!({"loading": asked < 3})
                }
                _ => one_button("Send"),
            };
            printed(&format!("{answer}\n"))
        },
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert_eq!(
        ran,
        [
            "Domicile.loading",
            "Domicile.loading",
            "Domicile.loading",
            "Accessibility.getFullAXTree"
        ]
    );
}

#[test]
fn a_read_says_when_the_engine_cannot_say_whether_the_page_loads() {
    let replies = served(
        &[call("browser_snapshot", json!({"window": "w1"}))],
        |args: &[String]| match method_of(args) {
            "Domicile.loading" => printed("{}\n"),
            _ => printed(&format!("{}\n", one_button("Send"))),
        },
    );
    assert_eq!(replies[0]["result"]["isError"], true);
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "the engine answered Domicile.loading with {}, not whether the page loads"
    );
}

#[test]
fn a_browser_act_on_a_huge_window_not_read_yet_answers_its_top_and_says_so() {
    let replies = served(
        &[call("browser_key", json!({"window": "w1", "key": "Enter"}))],
        changing_page(vec![buttons(1000)]),
    );
    let text = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(
        text.starts_with("pressed Enter\nThe window now:\n- RootWebArea \"Inbox\" [ref=1]\n"),
        "{text}"
    );
    assert!(text.lines().count() < 300, "{} lines", text.lines().count());
    assert!(
        text.ends_with("browser_snapshot reads all of it.\n"),
        "{text}"
    );
}

#[test]
fn a_browser_act_that_changes_a_huge_part_of_a_window_answers_some_and_says_so() {
    let replies = served(
        &[
            call("browser_snapshot", json!({"window": "w1"})),
            call("browser_key", json!({"window": "w1", "key": "End"})),
        ],
        changing_page(vec![one_button("Search"), buttons(1000)]),
    );
    let text = replies[1]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(
        text.starts_with("pressed End\nWhat changed in the window since it was last read:\n"),
        "{text}"
    );
    assert!(text.lines().count() < 300, "{} lines", text.lines().count());
    assert!(
        text.ends_with("browser_snapshot reads all of it.\n"),
        "{text}"
    );
}

#[test]
fn a_browser_act_on_a_window_not_read_yet_answers_all_of_it() {
    let replies = served(
        &[call("browser_type", json!({"window": "w1", "text": "hi"}))],
        changing_page(vec![one_button("Send")]),
    );
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "typed\nThe window now:\n\
         - RootWebArea \"Inbox\" [ref=1]\n  \
         - button \"Send\" [ref=12]\n"
    );
}

#[test]
fn an_app_act_answers_what_changed_since_the_window_was_last_read() {
    let mut reads = 0;
    let replies = served(
        &[
            call("app_snapshot", json!({"window": "kD3m"})),
            call("app_click", json!({"window": "kD3m", "ref": ":1.7/w/1"})),
        ],
        move |args| match args[0].as_str() {
            "accessibility" => {
                reads += 1;
                printed(match reads {
                    1 => "- frame \"Notes\" [ref=:1.7/w/0]\n  - push button \"Save\" [ref=:1.7/w/1]\n",
                    _ => "- frame \"Notes\" [ref=:1.7/w/0]\n  - push button \"Saved\" [ref=:1.7/w/1]\n",
                })
            }
            _ => printed(""),
        },
    );
    assert_eq!(
        replies[1]["result"]["content"][0]["text"],
        "What changed in the window since it was last read:\n\
         gone: push button \"Save\" [ref=:1.7/w/1]\n\
         new: push button \"Saved\" [ref=:1.7/w/1]\n"
    );
}

#[test]
fn an_act_whose_window_cannot_be_read_again_says_so_and_that_it_acted() {
    let refused = |stderr: &str| {
        Ok(Ran {
            success: false,
            stdout: String::new(),
            stderr: stderr.to_string(),
        })
    };
    let replies = served(
        &[
            call("browser_key", json!({"window": "w1", "key": "Tab"})),
            call("app_focus", json!({"window": "kD3m", "ref": ":1.7/w/1"})),
        ],
        |args| match (args[0].as_str(), args.get(3).map(String::as_str)) {
            ("call-devtools", Some("Accessibility.getFullAXTree")) | ("accessibility", _) => {
                refused("domicile: the window closed\n")
            }
            ("call-devtools", Some(method)) => printed(&format!("{}\n", unasked(method))),
            _ => printed("{}\n"),
        },
    );
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "pressed Tab\nIt could not be read again: domicile: the window closed\n"
    );
    assert_eq!(
        replies[1]["result"]["content"][0]["text"],
        "{}\nIt could not be read again: domicile: the window closed\n"
    );
    assert!(replies
        .iter()
        .all(|reply| reply["result"]["isError"] == false));
}

/// Stands in for `domicile` reading the shell's page: its tree, its DOM
/// snapshot and the windows open.
fn shell_page<'a>(
    tree: Value,
    snapshot: Value,
    windows: &'a str,
    ran: &'a mut Vec<Vec<String>>,
) -> impl FnMut(&[String]) -> io::Result<Ran> + 'a {
    move |args: &[String]| {
        ran.push(args.to_vec());
        match (args[0].as_str(), method_of(args)) {
            ("list-windows", _) => printed(windows),
            (_, "Accessibility.getFullAXTree") => printed(&format!("{tree}\n")),
            (_, "DOMSnapshot.captureSnapshot") => printed(&format!("{snapshot}\n")),
            (_, "Domicile.loading") => printed(&format!("{}\n", unasked("Domicile.loading"))),
            _ => panic!("ran {args:?}"),
        }
    }
}

/// A browser window as `list-windows --json` prints it.
const NO_PRIVATE_WINDOWS: &str = "[{\"id\": \"w1\", \"kind\": \"browser\", \"title\": \"Mail\", \"app\": null, \"pid\": null, \"size\": null, \"focused\": false, \"urgent\": false, \"url\": \"https://mail.example/\", \"private\": false, \"engine_id\": \"1\", \"views\": []}]\n";

#[test]
fn the_browser_tools_read_the_shells_own_page_as_window_shell() {
    let mut ran = Vec::new();
    let replies = served(
        &[call("browser_snapshot", json!({"window": "shell"}))],
        shell_page(
            one_button("Wi-Fi"),
            json!({"documents": [{"nodes": {"parentIndex": [-1, 0], "backendNodeId": [1, 12], "attributes": [[], []]}}], "strings": []}),
            NO_PRIVATE_WINDOWS,
            &mut ran,
        ),
    );
    // The shell holds no views, and list-windows doesn't list it.
    assert_eq!(
        ran,
        [
            vec![
                "call-devtools",
                "--window",
                "shell",
                "Domicile.loading",
                "{}"
            ],
            vec![
                "call-devtools",
                "--window",
                "shell",
                "Accessibility.getFullAXTree",
                "{}"
            ],
            vec![
                "call-devtools",
                "--window",
                "shell",
                "DOMSnapshot.captureSnapshot",
                "{\"computedStyles\":[]}"
            ],
            vec!["list-windows", "--json"],
        ]
    );
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "- RootWebArea \"Inbox\" [ref=1]\n  - button \"Wi-Fi\" [ref=12]\n"
    );
}

#[test]
fn a_snapshot_of_the_shell_hides_what_it_shows_of_a_private_window() {
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Domicile"}, "childIds": ["2", "4", "6"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "tab"}, "name": {"value": "Mail"}, "childIds": ["3"], "backendDOMNodeId": 2},
        {"nodeId": "3", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Mail"}, "childIds": [], "backendDOMNodeId": 3},
        // A tab names itself by the title within it, which is marked.
        {"nodeId": "4", "ignored": false, "role": {"value": "tab"}, "name": {"value": "my search - Google Search"}, "childIds": ["5"], "backendDOMNodeId": 4},
        {"nodeId": "5", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "my search - Google Search"}, "childIds": [], "backendDOMNodeId": 5},
        // The address bar of a private window, marked whole.
        {"nodeId": "6", "ignored": false, "role": {"value": "form"}, "name": {"value": ""}, "childIds": ["7"], "backendDOMNodeId": 6},
        {"nodeId": "7", "ignored": false, "role": {"value": "textbox"}, "name": {"value": "Address"}, "value": {"value": "google.com/search?q=my+search"}, "childIds": [], "backendDOMNodeId": 8}
    ]});
    // The text node 5 is in span 7, which is marked, and the input 8 is in
    // the marked form 6; its shadow root is node 9.
    let snapshot = json!({
        "documents": [{"nodes": {
            "parentIndex": [-1, 0, 1, 0, 3, 4, 0, 6, 6],
            "backendNodeId": [1, 2, 3, 4, 7, 5, 6, 9, 8],
            "attributes": [[], [], [], [], [0, 1], [], [0, 1, 2, 3], [], []]
        }}],
        "strings": ["data-domicile-private", "", "class", "bar"]
    });
    let mut ran = Vec::new();
    let replies = served(
        &[call("browser_snapshot", json!({"window": "shell"}))],
        shell_page(
            tree,
            snapshot,
            "[{\"id\": \"w1\", \"kind\": \"browser\", \"title\": \"Mail\", \"app\": null, \"pid\": null, \"size\": null, \"focused\": false, \"urgent\": false, \"url\": \"https://mail.example/\", \"private\": false, \"engine_id\": \"1\", \"views\": []},
              {\"id\": \"w2\", \"kind\": \"browser\", \"title\": \"my search - Google Search\", \"app\": null, \"pid\": null, \"size\": null, \"focused\": false, \"urgent\": false, \"url\": \"https://www.google.com/search?q=my+search\", \"private\": true, \"engine_id\": \"2\", \"views\": []}]\n",
            &mut ran,
        ),
    );
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "- RootWebArea \"Domicile\" [ref=1]\n  \
         - tab \"Mail\" [ref=2]\n  \
         - tab \"(hidden: private window)\" [ref=4]\n    \
         - (hidden: private window)\n  \
         - (hidden: private window)\n"
    );
}

#[test]
fn a_snapshot_of_a_ref_of_the_shell_marked_private_says_only_that_it_is_hidden() {
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Domicile"}, "childIds": ["6"], "backendDOMNodeId": 1},
        // The address bar of a private window, marked whole.
        {"nodeId": "6", "ignored": false, "role": {"value": "form"}, "name": {"value": ""}, "childIds": ["7"], "backendDOMNodeId": 6},
        {"nodeId": "7", "ignored": false, "role": {"value": "textbox"}, "name": {"value": "Address"}, "value": {"value": "google.com/search?q=my+search"}, "childIds": [], "backendDOMNodeId": 8}
    ]});
    let snapshot = json!({
        "documents": [{"nodes": {
            "parentIndex": [-1, 0, 1],
            "backendNodeId": [1, 6, 8],
            "attributes": [[], [0, 1], []]
        }}],
        "strings": ["data-domicile-private", ""]
    });
    let replies = served(
        &[call(
            "browser_snapshot",
            json!({"window": "shell", "ref": "6"}),
        )],
        shell_page(tree, snapshot, NO_PRIVATE_WINDOWS, &mut Vec::new()),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "- (hidden: private window)\n"
    );
}

#[test]
fn a_snapshot_of_the_shell_it_cannot_read_the_marks_of_is_refused() {
    let mut ran = Vec::new();
    let replies = served(
        &[call("browser_snapshot", json!({"window": "shell"}))],
        shell_page(one_button("Wi-Fi"), json!({}), NO_PRIVATE_WINDOWS, &mut ran),
    );
    assert_eq!(replies[0]["result"]["isError"], true);
    assert!(replies[0]["result"]["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("can't be hidden"));
}

#[test]
fn an_agent_given_only_some_windows_cannot_reach_the_shell() {
    let replies = served_letting(
        &[call("browser_snapshot", json!({"window": "shell"}))],
        never_run,
        |_| Ok(reaching(two_windows()).0),
    );
    assert_eq!(replies[0]["result"]["isError"], true);
}

#[test]
fn a_window_tool_naming_no_window_acts_on_the_one_the_agents_keyboard_is_in() {
    let mut ran = Vec::new();
    let replies = served(&[call("app_snapshot", json!({}))], |args: &[String]| {
        ran.push(args.to_vec());
        match args[0].as_str() {
            "list-windows" => printed(
                r#"[{"id": "n1", "kind": "native", "title": "Notes", "app": null, "pid": 4, "size": null, "focused": true, "urgent": false, "url": null, "private": false, "engine_id": null},
                    {"id": "n2", "kind": "native", "title": "Editor", "app": null, "pid": 5, "size": null, "focused": false, "urgent": false, "focused_by": "agent-7", "url": null, "private": false, "engine_id": null}]"#,
            ),
            _ => printed("[frame] Editor :1.7/w/1\n"),
        }
    });
    assert_eq!(replies[0]["result"]["isError"], false);
    assert_eq!(ran[1], ["accessibility", "--window", "n2"]);
}

#[test]
fn a_batch_naming_no_window_answers_what_changed_in_the_agents() {
    let replies = served(
        &[call(
            "batch",
            json!({"steps": [{"tool": "app_click", "arguments": {"ref": ":1.7/w/1"}}]}),
        )],
        |args: &[String]| match args[0].as_str() {
            "list-windows" => printed(
                r#"[{"id": "n2", "kind": "native", "title": "Editor", "app": null, "pid": 5, "size": null, "focused": false, "urgent": false, "focused_by": "agent-7", "url": null, "private": false, "engine_id": null}]"#,
            ),
            _ => printed("[frame] Editor :1.7/w/1\n"),
        },
    );
    assert_eq!(replies[0]["result"]["isError"], false);
    let text = texts(&replies[0]);
    assert!(text.contains("In n2: "), "{text}");
}

#[test]
fn an_agent_with_some_windows_names_the_window_it_acts_on() {
    let replies = served_letting(&[call("app_snapshot", json!({}))], never_run, |_| {
        Ok(reaching(two_windows()).0)
    });
    let text = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(text.contains("Name the window"), "{text}");
}

#[test]
fn key_and_type_text_take_a_window_they_name_with_the_agents_keyboard() {
    assert_eq!(
        ran_for("type_text", json!({"text": "hi", "window": "n1"})),
        ["type", "--agent", "7", "--window", "n1", "hi"]
    );
    assert_eq!(
        ran_for("key", json!({"chord": "Return"})),
        ["key", "--agent", "7", "Return"]
    );
}

/// Desktops that answer each check from `checks`, in order, and each choice
/// with a sentence naming it, noting what was asked of them.
struct Scripted {
    checks: std::collections::VecDeque<Result<Option<String>, String>>,
    asked: Rc<RefCell<Vec<String>>>,
}

impl Desktops for Scripted {
    fn check(&mut self) -> Result<Option<String>, String> {
        self.asked.borrow_mut().push("check".to_string());
        self.checks.pop_front().unwrap_or(Ok(None))
    }

    fn choose(&mut self, socket: &str) -> Result<Option<String>, String> {
        self.asked.borrow_mut().push(format!("choose {socket}"));
        Ok(Some(format!("Now at {socket}.")))
    }
}

/// [`served`] with `desktops` picking the desktop, counting each time the
/// user is asked to let the agent in.
fn served_following(
    requests: &[Value],
    domicile: impl FnMut(&[String]) -> io::Result<Ran>,
    desktops: Scripted,
) -> (Vec<Value>, usize) {
    let input: String = requests
        .iter()
        .map(|request| format!("{request}\n"))
        .collect();
    let mut output = Vec::new();
    let admitted = Cell::new(0);
    serve_following(
        Cursor::new(input.into_bytes()),
        &mut output,
        domicile,
        |_| {
            admitted.set(admitted.get() + 1);
            Ok(reaching(AgentReach::Desk).0)
        },
        desktops,
        LET_GO_AFTER,
    )
    .unwrap();
    let replies = String::from_utf8(output)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    (replies, admitted.get())
}

fn parts(reply: &Value) -> Vec<String> {
    reply["result"]["content"]
        .as_array()
        .unwrap()
        .iter()
        .map(|part| part["text"].as_str().unwrap_or_default().to_string())
        .collect()
}

#[test]
fn a_desktop_that_went_away_is_followed_and_its_user_asked_again() {
    let asked = Rc::new(RefCell::new(Vec::new()));
    let desktops = Scripted {
        checks: [
            Ok(None),
            Ok(Some("The desktop moved.".to_string())),
            Ok(None),
        ]
        .into(),
        asked: Rc::clone(&asked),
    };
    let (replies, admitted) = served_following(
        &[
            call("theme", json!({})),
            call("theme", json!({})),
            call("theme", json!({})),
        ],
        |_| printed("light\n"),
        desktops,
    );
    assert_eq!(replies[0]["result"]["isError"], false);
    // Said once, first, on the call that found the desktop gone.
    assert_eq!(parts(&replies[1])[0], "The desktop moved.");
    assert_eq!(parts(&replies[2]), ["light\n"]);
    // The grant was the old desktop's: the new one asks for its own.
    assert_eq!(admitted, 2);
    assert_eq!(*asked.borrow(), ["check", "check", "check"]);
}

#[test]
fn no_tool_runs_while_no_desktop_is_found() {
    let desktops = Scripted {
        checks: [Err("Several desktops are running: a, b.".to_string())].into(),
        asked: Rc::new(RefCell::new(Vec::new())),
    };
    let (replies, admitted) = served_following(&[call("theme", json!({}))], never_run, desktops);
    assert_eq!(replies[0]["result"]["isError"], true);
    assert_eq!(parts(&replies[0]), ["Several desktops are running: a, b."]);
    assert_eq!(admitted, 0);
}

#[test]
fn ask_to_use_desktop_moves_to_the_desktop_it_names() {
    let asked = Rc::new(RefCell::new(Vec::new()));
    let desktops = Scripted {
        checks: [].into(),
        asked: Rc::clone(&asked),
    };
    let (replies, admitted) = served_following(
        &[
            call("theme", json!({})),
            call("ask_to_use_desktop", json!({"desktop": "/run/b.sock"})),
            call("ask_to_use_desktop", json!({"desktop": 7})),
        ],
        |_| printed("light\n"),
        desktops,
    );
    let moved = parts(&replies[1]);
    assert_eq!(moved[0], "Now at /run/b.sock.");
    assert!(moved[1].contains("let"), "{moved:?}");
    assert_eq!(replies[1]["result"]["isError"], false);
    assert_eq!(admitted, 2);
    assert_eq!(replies[2]["result"]["isError"], true);
    assert_eq!(*asked.borrow(), ["check", "choose /run/b.sock"]);
}

#[test]
fn letting_go_asks_no_desktop() {
    let desktops = Scripted {
        checks: [Err("unreachable".to_string())].into(),
        asked: Rc::new(RefCell::new(Vec::new())),
    };
    let (replies, _) = served_following(
        &[call("stop_using_desktop", json!({}))],
        never_run,
        desktops,
    );
    assert_eq!(replies[0]["result"]["isError"], false);
}

#[test]
fn a_server_in_its_own_desktop_moves_to_no_other() {
    let replies = served(
        &[call(
            "ask_to_use_desktop",
            json!({"desktop": "/run/b.sock"}),
        )],
        never_run,
    );
    assert_eq!(replies[0]["result"]["isError"], true);
}

/// An accessibility tree of a page holding `paragraphs`, each a paragraph
/// whose one text is the paragraph.
fn paragraphs(paragraphs: &[String]) -> Value {
    let mut nodes = vec![json!({
        "nodeId": "root", "ignored": false, "role": {"value": "RootWebArea"},
        "name": {"value": "Long"},
        "childIds": (0..paragraphs.len()).map(|index| format!("p{index}")).collect::<Vec<_>>(),
        "backendDOMNodeId": 1,
    })];
    for (index, paragraph) in paragraphs.iter().enumerate() {
        nodes.push(
            json!({"nodeId": format!("p{index}"), "ignored": false, "role": {"value": "paragraph"},
                          "childIds": [format!("t{index}")], "backendDOMNodeId": 1000 + index}),
        );
        nodes.push(json!({"nodeId": format!("t{index}"), "ignored": false, "role": {"value": "StaticText"},
                          "name": {"value": paragraph}, "childIds": [], "backendDOMNodeId": 5000 + index}));
    }
    json!({ "nodes": nodes })
}

#[test]
fn browser_text_reads_a_pages_words_a_line_a_block_with_headings_and_items_marked() {
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Rust"}, "childIds": ["2", "4", "9", "20"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "heading"}, "name": {"value": "History"},
         "properties": [{"name": "level", "value": {"type": "integer", "value": 2}}], "childIds": ["3"], "backendDOMNodeId": 2},
        {"nodeId": "3", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "History"}, "childIds": [], "backendDOMNodeId": 3},
        {"nodeId": "4", "ignored": false, "role": {"value": "paragraph"}, "childIds": ["5", "6", "8"], "backendDOMNodeId": 4},
        {"nodeId": "5", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Rust is a "}, "childIds": [], "backendDOMNodeId": 5},
        {"nodeId": "6", "ignored": false, "role": {"value": "link"}, "name": {"value": "language"}, "childIds": ["7"], "backendDOMNodeId": 6},
        {"nodeId": "7", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "language"}, "childIds": ["70"], "backendDOMNodeId": 7},
        {"nodeId": "70", "ignored": false, "role": {"value": "InlineTextBox"}, "name": {"value": "language"}, "childIds": []},
        {"nodeId": "8", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "  first  released in 2015."}, "childIds": [], "backendDOMNodeId": 8},
        {"nodeId": "9", "ignored": false, "role": {"value": "list"}, "childIds": ["10", "13"], "backendDOMNodeId": 9},
        {"nodeId": "10", "ignored": false, "role": {"value": "listitem"}, "childIds": ["11", "12"], "backendDOMNodeId": 10},
        {"nodeId": "11", "ignored": false, "role": {"value": "ListMarker"}, "name": {"value": "• "}, "childIds": [], "backendDOMNodeId": 11},
        {"nodeId": "12", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Cargo"}, "childIds": [], "backendDOMNodeId": 12},
        {"nodeId": "13", "ignored": false, "role": {"value": "listitem"}, "childIds": ["14"], "backendDOMNodeId": 13},
        {"nodeId": "14", "ignored": false, "role": {"value": "paragraph"}, "childIds": ["15"], "backendDOMNodeId": 14},
        {"nodeId": "15", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Clippy"}, "childIds": [], "backendDOMNodeId": 15},
        {"nodeId": "20", "ignored": true, "role": {"value": "none"}, "childIds": ["21", "22"], "backendDOMNodeId": 20},
        {"nodeId": "21", "ignored": true, "role": {"value": "StaticText"}, "name": {"value": "hidden"}, "childIds": [], "backendDOMNodeId": 21},
        {"nodeId": "22", "ignored": false, "role": {"value": "table"}, "childIds": ["23"], "backendDOMNodeId": 22},
        {"nodeId": "23", "ignored": false, "role": {"value": "row"}, "childIds": ["24", "26"], "backendDOMNodeId": 23},
        {"nodeId": "24", "ignored": false, "role": {"value": "cell"}, "childIds": ["25"], "backendDOMNodeId": 24},
        {"nodeId": "25", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "1.0"}, "childIds": [], "backendDOMNodeId": 25},
        {"nodeId": "26", "ignored": false, "role": {"value": "cell"}, "childIds": ["27"], "backendDOMNodeId": 26},
        {"nodeId": "27", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "2015"}, "childIds": [], "backendDOMNodeId": 27}
    ]});
    let mut ran = Vec::new();
    let replies = served(
        &[call("browser_text", json!({"window": "w1"}))],
        page(&[("Accessibility.getFullAXTree", tree)], &mut ran),
    );
    assert_eq!(
        ran,
        [
            ("Domicile.loading".to_string(), json!({})),
            ("Accessibility.getFullAXTree".to_string(), json!({})),
            (
                "DOMSnapshot.captureSnapshot".to_string(),
                json!({"computedStyles": ["display"]})
            )
        ]
    );
    assert_eq!(replies[0]["result"]["isError"], false);
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "## History\n\
         Rust is a language first released in 2015.\n\
         - Cargo\n\
         - Clippy\n\
         1.0 | 2015\n"
    );
}

/// DOMSnapshot.captureSnapshot's answer, asked for each element's display,
/// for a document laying out `elements`: each a backend node id and its
/// display.
fn laid_out(elements: &[(u64, &str)]) -> Value {
    let strings: Vec<&str> = elements.iter().map(|(_, display)| *display).collect();
    json!({
        "strings": strings,
        "documents": [{
            "nodes": {"backendNodeId": elements.iter().map(|(element, _)| element).collect::<Vec<_>>()},
            "layout": {
                "nodeIndex": (0..elements.len()).collect::<Vec<_>>(),
                "styles": (0..elements.len()).map(|index| [index]).collect::<Vec<_>>(),
            },
        }],
    })
}

#[test]
fn browser_text_runs_inline_elements_on_within_their_line_whatever_their_role() {
    // As Wikipedia lays out a footnote and an infobox: spans the engine
    // exposes as generic, around the footnote's brackets and its bold words.
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "childIds": ["2", "20", "40", "42", "44", "47", "49"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "paragraph"}, "childIds": ["3", "4", "6", "7", "13", "14", "15"], "backendDOMNodeId": 2},
        {"nodeId": "3", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "The "}, "childIds": [], "backendDOMNodeId": 3},
        {"nodeId": "4", "ignored": false, "role": {"value": "generic"}, "childIds": ["5"], "backendDOMNodeId": 4},
        {"nodeId": "5", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Web"}, "childIds": [], "backendDOMNodeId": 5},
        {"nodeId": "6", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": " is a system."}, "childIds": [], "backendDOMNodeId": 6},
        {"nodeId": "7", "ignored": false, "role": {"value": "superscript"}, "childIds": ["8"], "backendDOMNodeId": 7},
        {"nodeId": "8", "ignored": false, "role": {"value": "link"}, "childIds": ["9", "11", "12"], "backendDOMNodeId": 8},
        {"nodeId": "9", "ignored": false, "role": {"value": "generic"}, "childIds": ["10"], "backendDOMNodeId": 9},
        {"nodeId": "10", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "["}, "childIds": [], "backendDOMNodeId": 10},
        {"nodeId": "11", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "1"}, "childIds": [], "backendDOMNodeId": 11},
        {"nodeId": "12", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "]"}, "childIds": [], "backendDOMNodeId": 12},
        {"nodeId": "13", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": " It grew."}, "childIds": [], "backendDOMNodeId": 13},
        {"nodeId": "14", "ignored": false, "role": {"value": "LineBreak"}, "name": {"value": "\n"}, "childIds": [], "backendDOMNodeId": 14},
        {"nodeId": "15", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Then more."}, "childIds": [], "backendDOMNodeId": 15},
        {"nodeId": "20", "ignored": false, "role": {"value": "table"}, "childIds": ["21"], "backendDOMNodeId": 20},
        {"nodeId": "21", "ignored": false, "role": {"value": "row"}, "childIds": ["22", "24"], "backendDOMNodeId": 21},
        {"nodeId": "22", "ignored": false, "role": {"value": "rowheader"}, "childIds": ["23"], "backendDOMNodeId": 22},
        {"nodeId": "23", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Capital"}, "childIds": [], "backendDOMNodeId": 23},
        {"nodeId": "24", "ignored": false, "role": {"value": "cell"}, "childIds": ["25", "28"], "backendDOMNodeId": 24},
        {"nodeId": "25", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Washington, D.C."}, "childIds": [], "backendDOMNodeId": 25},
        {"nodeId": "28", "ignored": false, "role": {"value": "generic"}, "childIds": ["29"], "backendDOMNodeId": 28},
        {"nodeId": "29", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "[a]"}, "childIds": [], "backendDOMNodeId": 29},
        // A link laid out as a block, and divs that the engine leaves out of
        // its tree but lays out as blocks, start lines of their own.
        {"nodeId": "40", "ignored": false, "role": {"value": "link"}, "childIds": ["41"], "backendDOMNodeId": 40},
        {"nodeId": "41", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Main page"}, "childIds": [], "backendDOMNodeId": 41},
        {"nodeId": "42", "ignored": true, "role": {"value": "none"}, "childIds": ["43"], "backendDOMNodeId": 42},
        {"nodeId": "43", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "one"}, "childIds": [], "backendDOMNodeId": 43},
        {"nodeId": "44", "ignored": true, "role": {"value": "none"}, "childIds": ["45"], "backendDOMNodeId": 44},
        {"nodeId": "45", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "two"}, "childIds": [], "backendDOMNodeId": 45},
        // One with no display, as one not laid out, goes by its role.
        {"nodeId": "47", "ignored": false, "role": {"value": "emphasis"}, "childIds": ["48"], "backendDOMNodeId": 47},
        {"nodeId": "48", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "three"}, "childIds": [], "backendDOMNodeId": 48},
        {"nodeId": "49", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": " four"}, "childIds": [], "backendDOMNodeId": 49}
    ]});
    let snapshot = laid_out(&[
        (1, "block"),
        (2, "block"),
        (4, "inline"),
        (7, "inline"),
        (8, "inline"),
        (9, "inline"),
        (20, "table"),
        (21, "table-row"),
        (22, "table-cell"),
        (24, "table-cell"),
        (14, "inline"),
        (28, "inline"),
        (40, "block"),
        (42, "block"),
        (44, "block"),
    ]);
    let mut ran = Vec::new();
    let replies = served(
        &[call("browser_text", json!({"window": "w1"}))],
        page(
            &[
                ("Accessibility.getFullAXTree", tree),
                ("DOMSnapshot.captureSnapshot", snapshot),
            ],
            &mut ran,
        ),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "The Web is a system.[1] It grew.\n\
         Then more.\n\
         Capital | Washington, D.C.[a]\n\
         Main page\n\
         one\n\
         two\n\
         three four\n"
    );
}

#[test]
fn browser_text_marks_a_heading_laid_out_inline_on_a_line_of_its_own() {
    // As Wikipedia lays out a section's heading: inline, beside its "edit"
    // link, in a block of its own.
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "childIds": ["2", "8"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "generic"}, "childIds": ["3", "5"], "backendDOMNodeId": 2},
        {"nodeId": "3", "ignored": false, "role": {"value": "heading"}, "name": {"value": "History"},
         "properties": [{"name": "level", "value": {"type": "integer", "value": 2}}], "childIds": ["4"], "backendDOMNodeId": 3},
        {"nodeId": "4", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "History"}, "childIds": [], "backendDOMNodeId": 4},
        {"nodeId": "5", "ignored": false, "role": {"value": "link"}, "childIds": ["6"], "backendDOMNodeId": 5},
        {"nodeId": "6", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "edit"}, "childIds": [], "backendDOMNodeId": 6},
        {"nodeId": "8", "ignored": false, "role": {"value": "paragraph"}, "childIds": ["9"], "backendDOMNodeId": 8},
        {"nodeId": "9", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "It began in 2006."}, "childIds": [], "backendDOMNodeId": 9}
    ]});
    let snapshot = laid_out(&[
        (1, "block"),
        (2, "block"),
        (3, "inline"),
        (5, "inline"),
        (8, "block"),
    ]);
    let replies = served(
        &[call("browser_text", json!({"window": "w1"}))],
        page(
            &[
                ("Accessibility.getFullAXTree", tree),
                ("DOMSnapshot.captureSnapshot", snapshot),
            ],
            &mut Vec::new(),
        ),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "## History\n\
         edit\n\
         It began in 2006.\n"
    );
}

#[test]
fn browser_text_leaves_the_mark_of_a_heading_with_no_text_off_the_next_line() {
    // A logo as the page's heading: an image, which gives no text.
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "childIds": ["2", "4"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "heading"}, "name": {"value": "Logo"},
         "properties": [{"name": "level", "value": {"type": "integer", "value": 1}}], "childIds": ["3"], "backendDOMNodeId": 2},
        {"nodeId": "3", "ignored": false, "role": {"value": "image"}, "name": {"value": "Logo"}, "childIds": [], "backendDOMNodeId": 3},
        {"nodeId": "4", "ignored": false, "role": {"value": "paragraph"}, "childIds": ["5"], "backendDOMNodeId": 4},
        {"nodeId": "5", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "It began in 2006."}, "childIds": [], "backendDOMNodeId": 5}
    ]});
    let snapshot = laid_out(&[(1, "block"), (2, "inline"), (3, "inline"), (4, "block")]);
    let replies = served(
        &[call("browser_text", json!({"window": "w1"}))],
        page(
            &[
                ("Accessibility.getFullAXTree", tree),
                ("DOMSnapshot.captureSnapshot", snapshot),
            ],
            &mut Vec::new(),
        ),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "It began in 2006.\n"
    );
}

#[test]
fn browser_text_marks_a_list_items_text_after_a_heading_in_it_with_no_text() {
    // A card list, each card's heading a logo.
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "childIds": ["2"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "list"}, "childIds": ["3"], "backendDOMNodeId": 2},
        {"nodeId": "3", "ignored": false, "role": {"value": "listitem"}, "childIds": ["4", "6"], "backendDOMNodeId": 3},
        {"nodeId": "4", "ignored": false, "role": {"value": "heading"}, "name": {"value": "Acme"},
         "properties": [{"name": "level", "value": {"type": "integer", "value": 3}}], "childIds": ["5"], "backendDOMNodeId": 4},
        {"nodeId": "5", "ignored": false, "role": {"value": "image"}, "name": {"value": "Acme"}, "childIds": [], "backendDOMNodeId": 5},
        {"nodeId": "6", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Acme makes rockets."}, "childIds": [], "backendDOMNodeId": 6}
    ]});
    let snapshot = laid_out(&[
        (1, "block"),
        (2, "block"),
        (3, "list-item"),
        (4, "block"),
        (5, "inline"),
    ]);
    let replies = served(
        &[call("browser_text", json!({"window": "w1"}))],
        page(
            &[
                ("Accessibility.getFullAXTree", tree),
                ("DOMSnapshot.captureSnapshot", snapshot),
            ],
            &mut Vec::new(),
        ),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "- Acme makes rockets.\n"
    );
}

#[test]
fn browser_text_keeps_a_heading_laid_out_inline_in_a_cell_on_its_rows_line() {
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "childIds": ["2"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "row"}, "childIds": ["3", "5", "8"], "backendDOMNodeId": 2},
        {"nodeId": "3", "ignored": false, "role": {"value": "cell"}, "childIds": ["4"], "backendDOMNodeId": 3},
        {"nodeId": "4", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Name"}, "childIds": [], "backendDOMNodeId": 4},
        {"nodeId": "5", "ignored": false, "role": {"value": "cell"}, "childIds": ["6"], "backendDOMNodeId": 5},
        {"nodeId": "6", "ignored": false, "role": {"value": "heading"}, "name": {"value": "Acme"},
         "properties": [{"name": "level", "value": {"type": "integer", "value": 3}}], "childIds": ["7"], "backendDOMNodeId": 6},
        {"nodeId": "7", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Acme"}, "childIds": [], "backendDOMNodeId": 7},
        {"nodeId": "8", "ignored": false, "role": {"value": "cell"}, "childIds": ["9"], "backendDOMNodeId": 8},
        {"nodeId": "9", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "3"}, "childIds": [], "backendDOMNodeId": 9}
    ]});
    let snapshot = laid_out(&[
        (1, "block"),
        (2, "table-row"),
        (3, "table-cell"),
        (5, "table-cell"),
        (6, "inline"),
        (8, "table-cell"),
    ]);
    let replies = served(
        &[call("browser_text", json!({"window": "w1"}))],
        page(
            &[
                ("Accessibility.getFullAXTree", tree),
                ("DOMSnapshot.captureSnapshot", snapshot),
            ],
            &mut Vec::new(),
        ),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "Name | Acme | 3\n"
    );
}

#[test]
fn browser_text_reads_a_page_laying_out_nodes_the_engine_computed_no_display_for() {
    // The engine sends no styles for a laid out node whose element has no
    // computed style, as on Wikipedia, and -1 for a display it can't compute.
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "childIds": ["2", "4"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "paragraph"}, "childIds": ["3"], "backendDOMNodeId": 2},
        {"nodeId": "3", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "one"}, "childIds": [], "backendDOMNodeId": 3},
        {"nodeId": "4", "ignored": false, "role": {"value": "paragraph"}, "childIds": ["5"], "backendDOMNodeId": 4},
        {"nodeId": "5", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "two"}, "childIds": [], "backendDOMNodeId": 5}
    ]});
    let snapshot = json!({
        "strings": ["block"],
        "documents": [{
            "nodes": {"backendNodeId": [1, 2, 3, 4, 5]},
            "layout": {
                "nodeIndex": [0, 1, 2, 3, 4],
                "styles": [[0], [], [], [-1], []],
            },
        }],
    });
    let mut ran = Vec::new();
    let replies = served(
        &[call("browser_text", json!({"window": "w1"}))],
        page(
            &[
                ("Accessibility.getFullAXTree", tree),
                ("DOMSnapshot.captureSnapshot", snapshot),
            ],
            &mut ran,
        ),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert_eq!(replies[0]["result"]["content"][0]["text"], "one\ntwo\n");
}

#[test]
fn browser_text_of_a_long_page_is_cut_at_a_line_and_says_how_to_read_on() {
    // A hundred lines of 1,000 characters and a line break each.
    let lines: Vec<String> = (0..100)
        .map(|index| format!("{index:04}{}", "a".repeat(996)))
        .collect();
    let replies = served(
        &[
            call("browser_text", json!({"window": "w1"})),
            call("browser_text", json!({"window": "w1", "from": 39_039})),
            call("browser_text", json!({"window": "w1", "from": 100_100})),
        ],
        changing_page(vec![paragraphs(&lines)]),
    );
    let first = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(first.starts_with("0000a"), "{first}");
    assert!(
        first.ends_with(&format!(
            "{}\n… cut at character 39039 of 100100: read on with browser_text's from 39039\n",
            lines[38]
        )),
        "{first}"
    );
    // Claude Code spills an answer over 50,000 characters into a file.
    assert!(texts(&replies[0]).chars().count() < 50_000);
    let second = replies[1]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(second.starts_with("0039a"), "{second}");
    assert!(
        second.ends_with("read on with browser_text's from 78078\n"),
        "{second}"
    );
    assert_eq!(
        replies[2]["result"]["content"][0]["text"],
        "… it holds 100100 characters, so none from 100100\n"
    );
}

/// A page with an article's paragraph, its text split by a link within it,
/// a heading and a link of the page's own.
fn an_article() -> Value {
    json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Rust"}, "childIds": ["2", "4", "9"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "heading"}, "name": {"value": "History"}, "childIds": ["3"], "backendDOMNodeId": 2},
        {"nodeId": "3", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "History"}, "childIds": [], "backendDOMNodeId": 3},
        {"nodeId": "4", "ignored": false, "role": {"value": "paragraph"}, "childIds": ["5", "6", "8"], "backendDOMNodeId": 4},
        {"nodeId": "5", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "On January 20, 2012, Rust 0.1 became the first public release of "}, "childIds": [], "backendDOMNodeId": 5},
        {"nodeId": "6", "ignored": false, "role": {"value": "link"}, "name": {"value": "Rust"}, "childIds": ["7"], "backendDOMNodeId": 6},
        {"nodeId": "7", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Rust"}, "childIds": [], "backendDOMNodeId": 7},
        {"nodeId": "8", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": ", a release long in the making."}, "childIds": [], "backendDOMNodeId": 8},
        {"nodeId": "9", "ignored": false, "role": {"value": "link"}, "name": {"value": "Release notes"}, "childIds": ["10"], "backendDOMNodeId": 9},
        {"nodeId": "10", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Release notes"}, "childIds": [], "backendDOMNodeId": 10}
    ]})
}

#[test]
fn browser_find_answers_the_elements_holding_the_most_of_its_words_first_with_refs() {
    let mut ran = Vec::new();
    let replies = served(
        &[call(
            "browser_find",
            json!({"window": "w1", "query": "First RELEASE"}),
        )],
        page(
            &[
                ("Domicile.loading", json!({"loading": false})),
                ("Accessibility.getFullAXTree", an_article()),
            ],
            &mut ran,
        ),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    // A text is found as the paragraph it is in, once, by its best text.
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "- paragraph \"On January 20, 2012, Rust 0.1 became the first public release of \" [ref=4]\n\
         - link \"Release notes\" [ref=9]\n"
    );
    // It reads only the tree: no layout, and nothing it acts with.
    let methods: Vec<&str> = ran.iter().map(|(method, _)| method.as_str()).collect();
    assert_eq!(methods, ["Domicile.loading", "Accessibility.getFullAXTree"]);
}

#[test]
fn browser_find_ranks_the_whole_query_before_its_words_apart() {
    let replies = served(
        &[call(
            "browser_find",
            json!({"window": "w1", "query": "release notes"}),
        )],
        page(
            &[
                ("Domicile.loading", json!({"loading": false})),
                (
                    "Accessibility.getFullAXTree",
                    json!({"nodes": [
                        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "childIds": ["2", "3"], "backendDOMNodeId": 1},
                        {"nodeId": "2", "ignored": false, "role": {"value": "button"}, "name": {"value": "Notes on the release"}, "childIds": [], "backendDOMNodeId": 2},
                        {"nodeId": "3", "ignored": false, "role": {"value": "link"}, "name": {"value": "Release notes"}, "childIds": [], "backendDOMNodeId": 3}
                    ]}),
                ),
            ],
            &mut Vec::new(),
        ),
    );
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "- link \"Release notes\" [ref=3]\n- button \"Notes on the release\" [ref=2]\n"
    );
}

#[test]
fn browser_find_shows_a_long_text_around_the_words_it_holds() {
    let long = format!("{} first release {}", "a".repeat(300), "b".repeat(300));
    let replies = served(
        &[call(
            "browser_find",
            json!({"window": "w1", "query": "release"}),
        )],
        page(
            &[
                ("Domicile.loading", json!({"loading": false})),
                (
                    "Accessibility.getFullAXTree",
                    json!({"nodes": [
                        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "childIds": ["2"], "backendDOMNodeId": 1},
                        {"nodeId": "2", "ignored": false, "role": {"value": "paragraph"}, "childIds": ["3"], "backendDOMNodeId": 2},
                        {"nodeId": "3", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": long}, "childIds": [], "backendDOMNodeId": 3}
                    ]}),
                ),
            ],
            &mut Vec::new(),
        ),
    );
    let text = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(text.contains("first release"), "{text}");
    assert!(text.starts_with("- paragraph \"…a"), "{text}");
    assert!(text.ends_with("b…\" [ref=2]\n"), "{text}");
    assert!(text.len() < 300, "{text}");
}

#[test]
fn browser_find_answers_twenty_and_says_how_many_more_hold_its_words() {
    let mut nodes = vec![
        json!({"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"},
        "childIds": (2..27).map(|id| id.to_string()).collect::<Vec<_>>(), "backendDOMNodeId": 1}),
    ];
    for id in 2..27 {
        nodes.push(
            json!({"nodeId": id.to_string(), "ignored": false, "role": {"value": "link"},
            "name": {"value": format!("Item {id}")}, "childIds": [], "backendDOMNodeId": id}),
        );
    }
    let replies = served(
        &[call(
            "browser_find",
            json!({"window": "w1", "query": "item"}),
        )],
        page(
            &[
                ("Domicile.loading", json!({"loading": false})),
                ("Accessibility.getFullAXTree", json!({"nodes": nodes})),
            ],
            &mut Vec::new(),
        ),
    );
    let text = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
    let lines: Vec<&str> = text.lines().collect();
    assert_eq!(lines.len(), 21, "{text}");
    // In the page's order, as they hold its words alike.
    assert_eq!(lines[0], "- link \"Item 2\" [ref=2]");
    assert_eq!(lines[19], "- link \"Item 21\" [ref=21]");
    assert_eq!(
        lines[20],
        "… and 5 more: find fewer with more of the words around what you want"
    );
}

#[test]
fn browser_find_finds_a_fields_value_and_reads_a_view_with_its_refs() {
    let chat = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Claude"}, "childIds": ["2"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "textbox"}, "name": {"value": "Message"}, "value": {"value": "Plan the release"}, "childIds": [], "backendDOMNodeId": 12}
    ]});
    let mut ran = Vec::new();
    let replies = served(
        &[call(
            "browser_find",
            json!({"window": "w1", "view": "9", "query": "release"}),
        )],
        electron_window(
            &[
                ("Domicile.loading", json!({"loading": false})),
                ("Accessibility.getFullAXTree", chat),
            ],
            &mut ran,
        ),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "- textbox \"Message: Plan the release\" [ref=9:12]\n"
    );
    assert!(
        ran.iter().all(|(view, _, _)| view.as_deref() == Some("9")),
        "{ran:?}"
    );
}

#[test]
fn browser_find_leaves_out_a_querys_short_words_beside_longer_ones() {
    let replies = served(
        &[call(
            "browser_find",
            json!({"window": "w1", "query": "sign in"}),
        )],
        page(
            &[
                ("Domicile.loading", json!({"loading": false})),
                (
                    "Accessibility.getFullAXTree",
                    json!({"nodes": [
                        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "childIds": ["2", "3"], "backendDOMNodeId": 1},
                        {"nodeId": "2", "ignored": false, "role": {"value": "link"}, "name": {"value": "Main menu"}, "childIds": [], "backendDOMNodeId": 2},
                        {"nodeId": "3", "ignored": false, "role": {"value": "button"}, "name": {"value": "Sign in"}, "childIds": [], "backendDOMNodeId": 3}
                    ]}),
                ),
            ],
            &mut Vec::new(),
        ),
    );
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "- button \"Sign in\" [ref=3]\n"
    );
}

#[test]
fn browser_find_shows_a_long_text_whose_lower_case_is_another_length_around_its_words() {
    // The Kelvin sign lowers to a k a third its length; Ⱥ to one half again
    // longer.
    let long = format!(
        "\u{212A} {} first release {} \u{023A}\u{023A}",
        "a".repeat(300),
        "b".repeat(300)
    );
    let replies = served(
        &[call(
            "browser_find",
            json!({"window": "w1", "query": "release"}),
        )],
        page(
            &[
                ("Domicile.loading", json!({"loading": false})),
                (
                    "Accessibility.getFullAXTree",
                    json!({"nodes": [
                        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "childIds": ["2"], "backendDOMNodeId": 1},
                        {"nodeId": "2", "ignored": false, "role": {"value": "paragraph"}, "name": {"value": long}, "childIds": [], "backendDOMNodeId": 2}
                    ]}),
                ),
            ],
            &mut Vec::new(),
        ),
    );
    let text = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(text.contains("first release"), "{text}");
}

#[test]
fn browser_find_finds_a_word_ending_in_sigma_whatever_its_case() {
    let replies = served(
        &[
            call("browser_find", json!({"window": "w1", "query": "ΟΔΟΣ"})),
            call("browser_find", json!({"window": "w1", "query": "οδος"})),
        ],
        page(
            &[
                ("Domicile.loading", json!({"loading": false})),
                (
                    "Accessibility.getFullAXTree",
                    json!({"nodes": [
                        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "childIds": ["2"], "backendDOMNodeId": 1},
                        {"nodeId": "2", "ignored": false, "role": {"value": "heading"}, "name": {"value": "ΟΔΟΣ ΠΑΝΕΠΙΣΤΗΜΙΟΥ"}, "childIds": [], "backendDOMNodeId": 2}
                    ]}),
                ),
            ],
            &mut Vec::new(),
        ),
    );
    for reply in &replies {
        assert_eq!(
            reply["result"]["content"][0]["text"],
            "- heading \"ΟΔΟΣ ΠΑΝΕΠΙΣΤΗΜΙΟΥ\" [ref=2]\n"
        );
    }
}

#[test]
fn browser_find_finds_the_whole_query_across_any_spaces_between_its_words() {
    let replies = served(
        &[call(
            "browser_find",
            json!({"window": "w1", "query": "release notes"}),
        )],
        page(
            &[
                ("Domicile.loading", json!({"loading": false})),
                (
                    "Accessibility.getFullAXTree",
                    json!({"nodes": [
                        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "childIds": ["2", "3"], "backendDOMNodeId": 1},
                        {"nodeId": "2", "ignored": false, "role": {"value": "button"}, "name": {"value": "Notes on the release"}, "childIds": [], "backendDOMNodeId": 2},
                        {"nodeId": "3", "ignored": false, "role": {"value": "link"}, "name": {"value": "Release\u{a0}\n notes"}, "childIds": [], "backendDOMNodeId": 3}
                    ]}),
                ),
            ],
            &mut Vec::new(),
        ),
    );
    let text = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(text.starts_with("- link "), "{text}");
}

#[test]
fn browser_find_says_when_nothing_holds_its_words() {
    let replies = served(
        &[call(
            "browser_find",
            json!({"window": "w1", "query": "zebra"}),
        )],
        page(
            &[
                ("Domicile.loading", json!({"loading": false})),
                ("Accessibility.getFullAXTree", an_article()),
            ],
            &mut Vec::new(),
        ),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "Nothing on the page holds any of the words of \"zebra\".\n"
    );
}

#[test]
fn browser_find_with_no_words_is_refused() {
    let replies = served(
        &[call("browser_find", json!({"window": "w1", "query": "  "}))],
        never_run,
    );
    assert_eq!(replies[0]["result"]["isError"], true);
    assert_eq!(
        texts(&replies[0]),
        "browser_find takes the words to find in `query`, or a `role`\n"
    );
}

#[test]
fn browser_find_in_the_shell_finds_nothing_of_a_private_window() {
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Domicile"}, "childIds": ["2", "4"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "tab"}, "name": {"value": "Search help"}, "childIds": ["3"], "backendDOMNodeId": 2},
        {"nodeId": "3", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Search help"}, "childIds": [], "backendDOMNodeId": 3},
        // A private window's tab, marked, named by its title.
        {"nodeId": "4", "ignored": false, "role": {"value": "tab"}, "name": {"value": "my search - Google Search"}, "childIds": ["5", "6"], "backendDOMNodeId": 4},
        {"nodeId": "5", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "my search - Google Search"}, "childIds": [], "backendDOMNodeId": 5},
        // Its title cut short by a style's ::after, which no DOM node holds.
        {"nodeId": "6", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "my search - Goo…"}, "childIds": []}
    ]});
    let snapshot = json!({
        "documents": [{"nodes": {
            "parentIndex": [-1, 0, 1, 0, 3],
            "backendNodeId": [1, 2, 3, 4, 5],
            "attributes": [[], [], [], [0, 1], []]
        }}],
        "strings": ["data-domicile-private", ""]
    });
    let replies = served(
        &[call(
            "browser_find",
            json!({"window": "shell", "query": "search"}),
        )],
        shell_page(
            tree,
            snapshot,
            "[{\"id\": \"w2\", \"kind\": \"browser\", \"title\": \"my search - Google Search\", \"app\": null, \"pid\": null, \"size\": null, \"focused\": false, \"urgent\": false, \"url\": \"https://www.google.com/search?q=my+search\", \"private\": true, \"engine_id\": \"2\", \"views\": []}]\n",
            &mut Vec::new(),
        ),
    );
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "- tab \"Search help\" [ref=2]\n"
    );
}

#[test]
fn browser_text_of_the_shell_is_refused_for_browser_snapshot() {
    let replies = served(
        &[call("browser_text", json!({"window": "shell"}))],
        never_run,
    );
    assert_eq!(replies[0]["result"]["isError"], true);
    assert!(
        texts(&replies[0]).contains("browser_snapshot"),
        "{}",
        texts(&replies[0])
    );
}

#[test]
fn a_browser_snapshot_too_long_to_read_at_once_is_cut_and_reads_on() {
    let names: Vec<String> = (0..400)
        .map(|index| format!("{index:04}{}", "b".repeat(196)))
        .collect();
    let replies = served(
        &[call("browser_snapshot", json!({"window": "w1"}))],
        changing_page(vec![paragraphs(&names)]),
    );
    let text = replies[0]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(text.len() < 60_000, "{} bytes", text.len());
    let last = text.lines().last().unwrap();
    let from: usize = last
        .strip_prefix("… cut after ")
        .and_then(|rest| rest.split_once(" elements: read on with browser_snapshot's from "))
        .map(|(after, from)| {
            assert_eq!(after, from, "{last}");
            from.parse().unwrap()
        })
        .unwrap_or_else(|| panic!("{last}"));
    assert!(from < MOST, "{last}");
    assert_eq!(text.lines().count(), from + 1, "{text}");
}

#[test]
fn a_browser_snapshot_says_which_fields_are_invalid() {
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Order"}, "childIds": ["2", "3"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "textbox"}, "name": {"value": "Email"},
         "properties": [{"name": "invalid", "value": {"type": "token", "value": "true"}}, {"name": "required", "value": {"type": "boolean", "value": true}}],
         "childIds": [], "backendDOMNodeId": 2},
        {"nodeId": "3", "ignored": false, "role": {"value": "textbox"}, "name": {"value": "Name"},
         "properties": [{"name": "invalid", "value": {"type": "token", "value": "false"}}],
         "childIds": [], "backendDOMNodeId": 3}
    ]});
    let replies = served(
        &[call("browser_snapshot", json!({"window": "w1"}))],
        page(&[("Accessibility.getFullAXTree", tree)], &mut Vec::new()),
    );
    assert_eq!(
        replies[0]["result"]["content"][0]["text"],
        "- RootWebArea \"Order\" [ref=1]\n  \
         - textbox \"Email\" [ref=2] invalid required\n  \
         - textbox \"Name\" [ref=3]\n"
    );
}

/// Every browser and app tool that acts on a window, and arguments it acts on
/// window `w1` with. A browser or app tool `tools/list` lists that is in
/// neither this nor [`READS`] fails
/// [`every_act_on_a_window_holds_it_before_it_acts`]: say which it is.
const ACTS: [(&str, &str); 12] = [
    ("browser_click", r#"{"ref": 12}"#),
    ("browser_hover", r#"{"ref": 12}"#),
    ("browser_drag", r#"{"from": [0, 0], "to": [160, 80]}"#),
    ("browser_scroll", r#"{"at": [100, 100], "by": [0, 240]}"#),
    ("browser_type", r#"{"ref": 21, "text": "hi"}"#),
    ("browser_key", r#"{"key": "Enter"}"#),
    ("browser_navigate", r#"{"url": "https://example.com/"}"#),
    ("browser_choose_files", r#"{"cancel": true}"#),
    ("browser_eval", r#"{"expression": "document.title"}"#),
    ("app_click", r#"{"ref": ":1.7/w/1"}"#),
    ("app_focus", r#"{"ref": ":1.7/w/1"}"#),
    ("app_set_text", r#"{"ref": ":1.7/w/1", "text": "hi"}"#),
];

/// Every browser and app tool that only reads a window.
const READS: [&str; 5] = [
    "browser_snapshot",
    "browser_text",
    "browser_find",
    "browser_screenshot",
    "app_snapshot",
];

/// Each run of `domicile` a call to `name` with `arguments` on window `w1`
/// makes, as a page or an app that answers every method.
fn every_run_for(name: &str, arguments: &str) -> Vec<String> {
    let mut arguments: Value = serde_json::from_str(arguments).unwrap();
    arguments["window"] = json!("w1");
    let mut every = Vec::new();
    let mut methods = Vec::new();
    let answers = [quads(), at_two_x()];
    let mut acted = page(&answers, &mut methods);
    served(&[call(name, arguments)], |args: &[String]| {
        every.push(args.join(" "));
        match args[0].as_str() {
            "accessibility" | "accessibility-act" => printed(""),
            _ => acted(args),
        }
    });
    every
}

/// The shell marks a window an agent acts on as the agent's from the moment
/// it starts: every act by ref holds the window with the agent's seat before
/// it sends the window anything, and no read does. So no act, by any tool,
/// leaves a window the agent drives unmarked.
#[test]
fn every_act_on_a_window_holds_it_before_it_acts() {
    let replies = served(
        &[json!({"jsonrpc": "2.0", "id": 0, "method": "tools/list"})],
        never_run,
    );
    let listed: Vec<String> = replies[0]["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|tool| tool["name"].as_str().unwrap().to_string())
        .filter(|name| name.starts_with("browser_") || name.starts_with("app_"))
        .collect();
    for name in &listed {
        if READS.contains(&name.as_str()) {
            let runs = every_run_for(name, "{}");
            assert!(
                !runs.iter().any(|run| run.starts_with("hold-window")),
                "{name} only reads, and held the window: {runs:?}"
            );
            continue;
        }
        let (_, arguments) = ACTS
            .iter()
            .find(|(act, _)| act == name)
            .unwrap_or_else(|| panic!("{name} is in neither ACTS nor READS"));
        let runs = every_run_for(name, arguments);
        let acts_on_it = runs
            .iter()
            .position(|run| {
                run.starts_with("call-devtools") || run.starts_with("accessibility-act")
            })
            .unwrap_or_else(|| panic!("{name} never acted: {runs:?}"));
        assert_eq!(
            runs.iter()
                .position(|run| run == "hold-window --agent 7 w1"),
            Some(acts_on_it - 1),
            "{name} acted on a window its seat did not hold first: {runs:?}"
        );
    }
    assert_eq!(listed.len(), ACTS.len() + READS.len());
}

/// An act in one of a window's views holds the window, which is what the
/// shell marks.
#[test]
fn an_act_in_a_view_holds_its_window() {
    let mut ran = Vec::new();
    let mut held = Vec::new();
    let mut acted = electron_window(&[], &mut ran);
    served(
        &[call(
            "browser_key",
            json!({"window": "w1", "view": "9", "key": "Tab"}),
        )],
        |args: &[String]| {
            if args[0] == "hold-window" {
                held.push(args.join(" "));
            }
            acted(args)
        },
    );
    drop(acted);
    assert_eq!(held, ["hold-window --agent 7 w1"]);
}

/// Each step of a batch that acts holds its window first, as on its own.
#[test]
fn a_batch_holds_each_window_its_steps_act_on() {
    let mut runs = Vec::new();
    let mut methods = Vec::new();
    let answers = [quads()];
    let mut acted = page(&answers, &mut methods);
    let replies = served(
        &[call(
            "batch",
            json!({"steps": [
                {"tool": "browser_click", "arguments": {"window": "w1", "ref": 12}},
                {"tool": "app_click", "arguments": {"window": "n2", "ref": ":1.7/w/1"}},
            ]}),
        )],
        |args: &[String]| {
            runs.push(args.join(" "));
            match args[0].as_str() {
                "accessibility" | "accessibility-act" => printed(""),
                _ => acted(args),
            }
        },
    );
    drop(acted);
    assert_eq!(replies[0]["result"]["isError"], false, "{replies:?}");
    let held: Vec<&String> = runs
        .iter()
        .filter(|run| run.starts_with("hold-window"))
        .collect();
    assert_eq!(
        held,
        ["hold-window --agent 7 w1", "hold-window --agent 7 n2"]
    );
}

/// The shell's own bars are no window an agent holds.
#[test]
fn an_act_on_the_shell_holds_nothing() {
    let runs = {
        let mut every = Vec::new();
        let mut methods = Vec::new();
        let answers = [quads()];
        let mut acted = page(&answers, &mut methods);
        served(
            &[call("browser_click", json!({"window": "shell", "ref": 12}))],
            |args: &[String]| {
                every.push(args.join(" "));
                let args: Vec<String> = args
                    .iter()
                    .map(|arg| match arg.as_str() {
                        "shell" => "w1".to_string(),
                        _ => arg.clone(),
                    })
                    .collect();
                acted(&args)
            },
        );
        every
    };
    assert!(
        !runs.iter().any(|run| run.starts_with("hold-window")),
        "{runs:?}"
    );
}

/// When the seat can't hold the window, the act doesn't run, and the agent
/// hears why: an act the shell can't mark never happens.
#[test]
fn an_act_whose_window_its_seat_cant_hold_does_not_run() {
    for (name, arguments) in [
        ("browser_click", json!({"window": "w1", "ref": 12})),
        ("app_click", json!({"window": "w1", "ref": ":1.7/w/1"})),
    ] {
        let replies = served(&[call(name, arguments)], |args: &[String]| {
            match args[0].as_str() {
                "hold-window" => refused("there is no window w1; list-windows lists them"),
                "list-windows" => printed("[]\n"),
                _ => panic!("{name} acted on a window its seat did not hold: {args:?}"),
            }
        });
        assert_eq!(replies[0]["result"]["isError"], true);
        assert!(
            texts(&replies[0]).contains("there is no window w1"),
            "{replies:?}"
        );
    }
}

/// An agent the user shared only some windows with has no seat to hold
/// them: its acts by ref there run without holding, as the user chose those
/// windows.
#[test]
fn with_only_some_windows_an_act_by_ref_runs_without_holding() {
    let mut ran = Vec::new();
    let replies = served_letting(
        &[
            call("app_snapshot", json!({"window": "n1"})),
            call("app_click", json!({"window": "n1", "ref": ":1.7/w/1"})),
        ],
        |args: &[String]| {
            assert_ne!(args[0], "hold-window", "held with only some windows");
            ran.push(args.to_vec());
            printed("- push button \"Save\" [ref=:1.7/w/1]\n")
        },
        |_| Ok(reaching(two_windows()).0),
    );
    assert_eq!(replies[1]["result"]["isError"], false, "{replies:?}");
    assert!(
        ran.iter().any(|run| run[0] == "accessibility-act"),
        "{ran:?}"
    );
}

/// A page of a list "Folders" holding link "Sent" and an empty field
/// "Search", then a paragraph, a focusable part with no role and a button.
fn folders() -> Value {
    json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Inbox"},
         "properties": [{"name": "focusable", "value": {"value": true}}], "childIds": ["2", "6", "8", "9"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "list"}, "name": {"value": "Folders"}, "childIds": ["3", "5"], "backendDOMNodeId": 2},
        {"nodeId": "3", "ignored": false, "role": {"value": "link"}, "name": {"value": "Sent"}, "childIds": ["4"], "backendDOMNodeId": 3},
        {"nodeId": "4", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Sent"}, "childIds": [], "backendDOMNodeId": 4},
        {"nodeId": "5", "ignored": false, "role": {"value": "searchbox"}, "name": {"value": "Search"}, "childIds": [], "backendDOMNodeId": 5},
        {"nodeId": "6", "ignored": false, "role": {"value": "paragraph"}, "childIds": ["7"], "backendDOMNodeId": 6},
        {"nodeId": "7", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Sent today"}, "childIds": [], "backendDOMNodeId": 7},
        {"nodeId": "8", "ignored": false, "role": {"value": "generic"}, "name": {"value": "Card"},
         "properties": [{"name": "focusable", "value": {"value": true}}], "childIds": [], "backendDOMNodeId": 8},
        {"nodeId": "9", "ignored": false, "role": {"value": "button"}, "name": {"value": "Compose"}, "childIds": [], "backendDOMNodeId": 9}
    ]})
}

/// What each of `calls` answers on a page whose tree is `tree`.
fn read_of(tree: Value, calls: &[Value]) -> Vec<Value> {
    served(
        calls,
        page(&[("Accessibility.getFullAXTree", tree)], &mut Vec::new()),
    )
}

#[test]
fn a_browser_snapshot_of_interactive_elements_lists_only_what_takes_input() {
    let replies = read_of(
        folders(),
        &[call(
            "browser_snapshot",
            json!({"window": "w1", "interactive": true}),
        )],
    );
    assert_eq!(
        texts(&replies[0]),
        "- link \"Sent\" [ref=3]\n\
         - searchbox \"Search\" [ref=5]\n\
         - generic \"Card\" [ref=8]\n\
         - button \"Compose\" [ref=9]\n\n"
    );
}

/// A part that takes the focus says what it holds when nothing names it: an
/// editor its value, a card its words less those of the button in it.
#[test]
fn a_browser_snapshot_of_interactive_elements_lists_unnamed_ones() {
    let focusable = json!([{"name": "focusable", "value": {"value": true}}]);
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Inbox"}, "childIds": ["2", "4", "9"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "generic"}, "name": {"value": ""}, "value": {"value": "Draft text"},
         "properties": focusable, "childIds": ["3"], "backendDOMNodeId": 2},
        {"nodeId": "3", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Draft text"}, "childIds": [], "backendDOMNodeId": 3},
        {"nodeId": "4", "ignored": false, "role": {"value": "generic"}, "name": {"value": ""},
         "properties": focusable, "childIds": ["5", "7", "8"], "backendDOMNodeId": 4},
        {"nodeId": "5", "ignored": false, "role": {"value": "paragraph"}, "childIds": ["6"], "backendDOMNodeId": 5},
        {"nodeId": "6", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Click me "}, "childIds": [], "backendDOMNodeId": 6},
        {"nodeId": "7", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "card"}, "childIds": [], "backendDOMNodeId": 7},
        {"nodeId": "8", "ignored": false, "role": {"value": "button"}, "name": {"value": "Buy"}, "childIds": [], "backendDOMNodeId": 8},
        {"nodeId": "9", "ignored": false, "role": {"value": "generic"}, "name": {"value": ""},
         "properties": focusable, "childIds": [], "backendDOMNodeId": 9}
    ]});
    let replies = read_of(
        tree,
        &[call(
            "browser_snapshot",
            json!({"window": "w1", "interactive": true}),
        )],
    );
    assert_eq!(
        texts(&replies[0]),
        "- generic [ref=2] value=\"Draft text\"\n\
         - generic \"Click me card\" [ref=4]\n  \
         - button \"Buy\" [ref=8]\n\
         - generic [ref=9]\n\n"
    );
}

/// The words an unnamed part of the shell holds are said as any name is:
/// none of a private window's.
#[test]
fn a_browser_snapshot_of_interactive_elements_names_none_by_a_private_window() {
    let focusable = json!([{"name": "focusable", "value": {"value": true}}]);
    let shell = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Desk"}, "childIds": ["2", "5"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "generic"}, "name": {"value": ""},
         "properties": focusable, "childIds": ["3", "4"], "backendDOMNodeId": 2},
        {"nodeId": "3", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Open"}, "childIds": [], "backendDOMNodeId": 3},
        {"nodeId": "4", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Marked"}, "childIds": [], "backendDOMNodeId": 4},
        {"nodeId": "5", "ignored": false, "role": {"value": "generic"}, "name": {"value": ""},
         "properties": focusable, "childIds": ["6", "7"], "backendDOMNodeId": 5},
        {"nodeId": "6", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Secret "}, "childIds": [], "backendDOMNodeId": 6},
        {"nodeId": "7", "ignored": false, "role": {"value": "StaticText"}, "name": {"value": "Diary"}, "childIds": [], "backendDOMNodeId": 7}
    ]});
    let dom = json!({
        "strings": ["data-domicile-private", ""],
        "documents": [{"nodes": {"parentIndex": [-1, 0], "backendNodeId": [1, 4], "attributes": [[], [0, 1]]}}]
    });
    let replies = served(
        &[call(
            "browser_snapshot",
            json!({"window": "shell", "interactive": true}),
        )],
        |args| {
            if args[0] == "list-windows" {
                return printed(
                    r#"[{"id": "w9", "kind": "browser", "title": "Secret Diary", "app": null, "pid": null, "size": null, "focused": false, "urgent": false, "url": null, "private": true, "engine_id": "9", "views": []}]"#,
                );
            }
            let answer = match method_of(args) {
                "Accessibility.getFullAXTree" => shell.clone(),
                "DOMSnapshot.captureSnapshot" => dom.clone(),
                method => unasked(method),
            };
            printed(&format!("{answer}\n"))
        },
    );
    assert_eq!(
        texts(&replies[0]),
        "- generic \"Open\" [ref=2]\n  \
         - (hidden: private window)\n\
         - generic \"(hidden: private window)\" [ref=5]\n\n"
    );
}

#[test]
fn a_browser_snapshot_to_a_depth_marks_what_holds_more() {
    let replies = read_of(
        folders(),
        &[
            call("browser_snapshot", json!({"window": "w1", "depth": 2})),
            call(
                "browser_snapshot",
                json!({"window": "w1", "depth": 1, "ref": "2"}),
            ),
        ],
    );
    assert_eq!(
        texts(&replies[0]),
        "- RootWebArea \"Inbox\" [ref=1]\n  \
         - list \"Folders\" [ref=2] …\n  \
         - paragraph [ref=6] …\n  \
         - generic \"Card\" [ref=8]\n  \
         - button \"Compose\" [ref=9]\n\n"
    );
    assert_eq!(texts(&replies[1]), "- list \"Folders\" [ref=2] …\n\n");
}

#[test]
fn a_browser_snapshot_to_a_limit_is_cut_there_and_says_how_to_read_on() {
    let replies = read_of(
        buttons(3000),
        &[
            call("browser_snapshot", json!({"window": "w1", "limit": 2})),
            call(
                "browser_snapshot",
                json!({"window": "w1", "limit": 1, "from": 2500, "interactive": true}),
            ),
        ],
    );
    assert_eq!(
        texts(&replies[0]),
        "- RootWebArea \"Inbox\" [ref=1]\n  \
         - button \"b\" [ref=100]\n\
         … cut after 2 elements: read on with browser_snapshot's from 2, its other arguments the same\n\n"
    );
    assert_eq!(
        texts(&replies[1]),
        "- button \"b\" [ref=2600]\n\
         … cut after 1 elements: read on with browser_snapshot's from 2501, its other arguments the same\n\n"
    );
}

#[test]
fn a_browser_snapshot_that_filters_reads_each_view_too() {
    let mut ran = Vec::new();
    let replies = served(
        &[call(
            "browser_snapshot",
            json!({"window": "w1", "interactive": true}),
        )],
        electron_window(
            &[("Accessibility.getFullAXTree", one_button("Send"))],
            &mut ran,
        ),
    );
    assert_eq!(
        texts(&replies[0]),
        "- view 9, at 200,40, 600x560\n  - button \"Send\" [ref=9:12]\n\n"
    );
}

#[test]
fn a_browser_snapshot_that_filters_is_no_outline_to_tell_changes_from() {
    let replies = served(
        &[
            call("browser_snapshot", json!({"window": "w1"})),
            call(
                "browser_snapshot",
                json!({"window": "w1", "interactive": true}),
            ),
            call("browser_key", json!({"window": "w1", "key": "Tab"})),
        ],
        changing_page(vec![one_button("Send")]),
    );
    assert_eq!(
        texts(&replies[2]),
        "pressed Tab\nNothing in the window changed.\n\n"
    );
}

#[test]
fn a_browser_snapshot_refuses_a_filter_it_cant_read() {
    for arguments in [
        json!({"window": "w1", "interactive": "yes"}),
        json!({"window": "w1", "depth": 0}),
        json!({"window": "w1", "limit": 0}),
        json!({"window": "w1", "limit": MOST + 1}),
    ] {
        let replies = served(&[call("browser_snapshot", arguments.clone())], never_run);
        assert_eq!(replies[0]["result"]["isError"], true, "{arguments}");
    }
}

#[test]
fn a_browser_snapshot_to_a_depth_shows_nothing_below_it_of_a_private_window() {
    let shell = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Desk"}, "childIds": ["2"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "button"}, "name": {"value": "Secret"}, "childIds": [], "backendDOMNodeId": 2}
    ]});
    let dom = json!({
        "strings": ["data-domicile-private", ""],
        "documents": [{"nodes": {"parentIndex": [-1, 0], "backendNodeId": [1, 2], "attributes": [[], [0, 1]]}}]
    });
    let replies = served(
        &[
            call("browser_snapshot", json!({"window": "shell", "depth": 1})),
            call(
                "browser_snapshot",
                json!({"window": "shell", "interactive": true}),
            ),
            call("browser_find", json!({"window": "shell", "role": "button"})),
        ],
        |args| {
            if args[0] == "list-windows" {
                return printed("[]");
            }
            let answer = match method_of(args) {
                "Accessibility.getFullAXTree" => shell.clone(),
                "DOMSnapshot.captureSnapshot" => dom.clone(),
                method => unasked(method),
            };
            printed(&format!("{answer}\n"))
        },
    );
    assert_eq!(texts(&replies[0]), "- RootWebArea \"Desk\" [ref=1] …\n\n");
    assert_eq!(texts(&replies[1]), "- (hidden: private window)\n\n");
    assert_eq!(texts(&replies[2]), "The page has no button.\n\n");
}

#[test]
fn browser_find_finds_by_role_with_or_without_words() {
    let replies = read_of(
        folders(),
        &[
            call("browser_find", json!({"window": "w1", "query": "sent"})),
            call(
                "browser_find",
                json!({"window": "w1", "query": "sent", "role": "Link"}),
            ),
            call("browser_find", json!({"window": "w1", "role": "button"})),
            call(
                "browser_find",
                json!({"window": "w1", "query": "sent", "role": "button"}),
            ),
            call("browser_find", json!({"window": "w1"})),
        ],
    );
    assert_eq!(
        texts(&replies[0]),
        "- link \"Sent\" [ref=3]\n- paragraph \"Sent today\" [ref=6]\n\n"
    );
    assert_eq!(texts(&replies[1]), "- link \"Sent\" [ref=3]\n\n");
    assert_eq!(texts(&replies[2]), "- button \"Compose\" [ref=9]\n\n");
    assert_eq!(
        texts(&replies[3]),
        "No button on the page holds any of the words of \"sent\".\n\n"
    );
    assert_eq!(replies[4]["result"]["isError"], true);
}

#[test]
fn browser_find_by_role_finds_an_element_with_no_words() {
    let tree = json!({"nodes": [
        {"nodeId": "1", "ignored": false, "role": {"value": "RootWebArea"}, "name": {"value": "Inbox"}, "childIds": ["2"], "backendDOMNodeId": 1},
        {"nodeId": "2", "ignored": false, "role": {"value": "textbox"}, "name": {"value": ""}, "childIds": [], "backendDOMNodeId": 2}
    ]});
    let replies = read_of(
        tree,
        &[call(
            "browser_find",
            json!({"window": "w1", "role": "textbox"}),
        )],
    );
    assert_eq!(texts(&replies[0]), "- textbox [ref=2]\n\n");
}

#[test]
fn browser_find_by_role_finds_words_in_what_an_element_holds() {
    let replies = read_of(
        folders(),
        &[call(
            "browser_find",
            json!({"window": "w1", "query": "sent", "role": "list"}),
        )],
    );
    assert_eq!(texts(&replies[0]), "- list \"Sent\" [ref=2]\n\n");
}

#[test]
fn a_browser_snapshot_of_interactive_elements_says_when_there_are_none() {
    let tree = paragraphs(&["words".to_string()]);
    let replies = read_of(
        tree,
        &[
            call(
                "browser_snapshot",
                json!({"window": "w1", "interactive": true}),
            ),
            call(
                "browser_snapshot",
                json!({"window": "w1", "interactive": true, "ref": "1000"}),
            ),
        ],
    );
    assert_eq!(
        texts(&replies[0]),
        "… the page holds no link, button, field or other element that takes the focus\n\n"
    );
    assert_eq!(
        texts(&replies[1]),
        "… element 1000 holds no link, button, field or other element that takes the focus\n\n"
    );
    let replies = served(
        &[call(
            "browser_snapshot",
            json!({"window": "w1", "interactive": true}),
        )],
        electron_window(
            &[(
                "Accessibility.getFullAXTree",
                paragraphs(&["words".to_string()]),
            )],
            &mut Vec::new(),
        ),
    );
    assert_eq!(
        texts(&replies[0]),
        "- view 9, at 200,40, 600x560\n\
         … view 9 holds no link, button, field or other element that takes the focus\n\n"
    );
}

#[test]
fn browser_text_of_a_ref_reads_only_what_it_holds() {
    let long: Vec<String> = ["first".to_string(), "x".repeat(39_990), "last".repeat(9)].into();
    let replies = read_of(
        paragraphs(&long),
        &[
            call("browser_text", json!({"window": "w1", "ref": "1000"})),
            call("browser_text", json!({"window": "w1", "ref": "99"})),
            call("browser_text", json!({"window": "w1", "ref": "1"})),
        ],
    );
    assert_eq!(texts(&replies[0]), "first\n\n");
    assert_eq!(replies[1]["result"]["isError"], true);
    assert_eq!(
        texts(&replies[1]),
        "there is no element 99 now: read it again with browser_snapshot\n"
    );
    assert!(
        texts(&replies[2])
            .ends_with("read on with browser_text's from 39997, its other arguments the same\n\n"),
        "{}",
        texts(&replies[2])
    );
}

#[test]
fn browser_text_of_a_ref_in_a_view_names_the_view_when_it_is_gone() {
    let mut ran = Vec::new();
    let replies = served(
        &[call("browser_text", json!({"window": "w1", "ref": "9:99"}))],
        electron_window(
            &[("Accessibility.getFullAXTree", one_button("Send"))],
            &mut ran,
        ),
    );
    assert_eq!(
        texts(&replies[0]),
        "there is no element 9:99 now: read it again with browser_snapshot\n"
    );
}

#[test]
fn a_browser_hover_moves_to_the_elements_middle_or_a_point_and_presses_nothing() {
    let mut ran = Vec::new();
    let replies = served(
        &[
            call("browser_hover", json!({"window": "w1", "ref": 12})),
            call("browser_hover", json!({"window": "w1", "at": [200, 100]})),
            call("browser_hover", json!({"window": "w1"})),
        ],
        page(&[quads(), at_two_x()], &mut ran),
    );
    let moves: Vec<_> = ran
        .iter()
        .filter(|(method, _)| method.starts_with("Input."))
        .map(|(_, params)| params.clone())
        .collect();
    assert_eq!(
        moves,
        [
            json!({"type": "mouseMoved", "x": 60.0, "y": 30.0}),
            json!({"type": "mouseMoved", "x": 100.0, "y": 50.0}),
        ]
    );
    assert_eq!(
        ran[0],
        (
            "DOM.scrollIntoViewIfNeeded".to_string(),
            json!({"backendNodeId": 12})
        )
    );
    assert!(
        texts(&replies[0]).starts_with("hovering over element 12\n"),
        "{replies:?}"
    );
    assert_eq!(replies[2]["result"]["isError"], true);
}

/// Page.getNavigationHistory's answer for a page at `at` of three.
fn history(at: i64) -> (&'static str, Value) {
    (
        "Page.getNavigationHistory",
        json!({"currentIndex": at, "entries": [
            {"id": 4, "url": "https://example.com/first"},
            {"id": 7, "url": "https://example.com/second"},
            {"id": 9, "url": "https://example.com/third"}
        ]}),
    )
}

#[test]
fn browser_navigate_goes_back_and_forward_through_the_pages_history() {
    for (go, entry, did) in [
        ("back", 4, "went back to https://example.com/first\n"),
        ("forward", 9, "went forward to https://example.com/third\n"),
    ] {
        let mut ran = Vec::new();
        let replies = served(
            &[call("browser_navigate", json!({"window": "w1", "go": go}))],
            page(&[history(1)], &mut ran),
        );
        assert_eq!(
            ran[..3],
            [
                ("Page.getNavigationHistory".to_string(), json!({})),
                (
                    "Page.navigateToHistoryEntry".to_string(),
                    json!({"entryId": entry})
                ),
                ("Domicile.loading".to_string(), json!({})),
            ]
        );
        assert!(texts(&replies[0]).starts_with(did), "{replies:?}");
    }
}

#[test]
fn browser_navigate_says_when_there_is_no_page_to_go_to() {
    for (go, at) in [("back", 0), ("forward", 2)] {
        let mut ran = Vec::new();
        let replies = served(
            &[call("browser_navigate", json!({"window": "w1", "go": go}))],
            page(&[history(at)], &mut ran),
        );
        assert_eq!(replies[0]["result"]["isError"], true);
        assert_eq!(
            texts(&replies[0]),
            format!("there is no page to go {go} to\n")
        );
    }
}

#[test]
fn browser_navigate_reloads_the_page() {
    let mut ran = Vec::new();
    let replies = served(
        &[call(
            "browser_navigate",
            json!({"window": "w1", "go": "reload"}),
        )],
        page(&[], &mut ran),
    );
    assert_eq!(
        ran[..2],
        [
            ("Page.reload".to_string(), json!({})),
            ("Domicile.loading".to_string(), json!({})),
        ]
    );
    assert!(texts(&replies[0]).starts_with("reloaded\n"), "{replies:?}");
}

#[test]
fn browser_navigate_takes_an_address_or_a_way_to_go() {
    for arguments in [
        json!({"window": "w1"}),
        json!({"window": "w1", "url": "https://example.com/", "go": "back"}),
        json!({"window": "w1", "go": "up"}),
    ] {
        let mut sent = 0;
        let replies = served(&[call("browser_navigate", arguments.clone())], |args| {
            sent += usize::from(args[0] == "call-devtools");
            printed("{}\n")
        });
        assert_eq!(replies[0]["result"]["isError"], true, "{arguments}");
        assert_eq!(sent, 0, "{arguments}");
    }
}

#[test]
fn a_browser_screenshot_of_an_area_clips_to_it_where_the_page_is_scrolled() {
    let (method, mut metrics) = at_two_x();
    metrics["cssVisualViewport"]["pageX"] = json!(5);
    metrics["cssVisualViewport"]["pageY"] = json!(1000);
    let mut ran = Vec::new();
    served(
        &[call(
            "browser_screenshot",
            json!({"window": "w1", "area": [200, 100, 400, 300]}),
        )],
        page(
            &[
                (method, metrics),
                ("Page.captureScreenshot", json!({"data": "UklGRg=="})),
            ],
            &mut ran,
        ),
    );
    assert_eq!(
        ran[1],
        (
            "Page.captureScreenshot".to_string(),
            json!({"format": "webp", "quality": 70,
                   "clip": {"x": 105.0, "y": 1050.0, "width": 200.0, "height": 150.0, "scale": 1}})
        )
    );
}

#[test]
fn a_browser_screenshot_refuses_an_area_outside_the_page() {
    for area in [
        json!([0, 0, 100]),
        json!([0, 0, 0, 100]),
        json!([-1, 0, 100, 100]),
        json!([2500, 0, 100, 100]),
        json!("all"),
    ] {
        let mut ran = Vec::new();
        let replies = served(
            &[call(
                "browser_screenshot",
                json!({"window": "w1", "area": area}),
            )],
            page(&[at_two_x()], &mut ran),
        );
        assert_eq!(replies[0]["result"]["isError"], true, "{area}");
        assert!(
            ran.iter()
                .all(|(method, _)| method != "Page.captureScreenshot"),
            "{area}"
        );
    }
}

/// An app's windows share a process, and its elements' refs count up.
#[test]
fn with_only_some_windows_an_app_act_takes_only_a_ref_read_there() {
    let mut acted = Vec::new();
    let act = |element: &str| call("app_click", json!({"window": "n1", "ref": element}));
    let replies = served_letting(
        &[
            act(":1.7/w/1"),
            call("app_snapshot", json!({"window": "n1"})),
            act(":1.7/w/2"),
            act(":1.7/w/1"),
        ],
        |args: &[String]| {
            if args[0] == "accessibility-act" {
                acted.push(args[3].clone());
            }
            printed("- push button \"[ref=:1.7/w/2]\" [ref=:1.7/w/1]\n")
        },
        |_| Ok(reaching(two_windows()).0),
    );
    let refused: Vec<_> = replies
        .iter()
        .map(|reply| reply["result"]["isError"].clone())
        .collect();
    assert_eq!(refused, [true, false, true, false], "{replies:?}");
    assert_eq!(acted, [":1.7/w/1"]);
}

/// A page of `deep` elements of role `role`, each in the one before, around
/// the text `within`.
fn nested(deep: u64, role: &str, within: &str) -> Value {
    let nodes: Vec<Value> = (1..=deep)
        .map(|id| {
            json!({
                "nodeId": id.to_string(),
                "ignored": id > 1 && role == "none",
                "role": {"value": role},
                "childIds": [(id + 1).to_string()],
                "backendDOMNodeId": id,
            })
        })
        .chain([json!({
            "nodeId": (deep + 1).to_string(),
            "ignored": false,
            "role": {"value": "StaticText"},
            "name": {"value": within},
            "backendDOMNodeId": deep + 1,
        })])
        .collect();
    json!({ "nodes": nodes })
}

/// What `tool` says of `tree`.
fn read_as(tool: &str, tree: Value) -> String {
    let replies = served(
        &[call(tool, json!({"window": "w1", "query": "innermost"}))],
        page(&[("Accessibility.getFullAXTree", tree)], &mut Vec::new()),
    );
    texts(&replies[0])
}

#[test]
fn a_page_nested_past_what_a_stack_holds_is_read() {
    for tool in ["browser_snapshot", "browser_text", "browser_find"] {
        for role in ["none", "paragraph", "listitem", "cell"] {
            // An outline cuts the ones it lists long before the text.
            if tool == "browser_snapshot" && role != "none" {
                assert!(read_as(tool, nested(200_000, role, "innermost")).contains("cut after"));
            } else {
                assert!(
                    read_as(tool, nested(200_000, role, "innermost")).contains("innermost"),
                    "{tool} of {role}"
                );
            }
        }
    }
}

#[test]
fn a_page_whose_elements_hold_each_other_is_read_once() {
    let mut tree = nested(3, "none", "innermost");
    tree["nodes"][3]["role"] = json!({"value": "none"});
    tree["nodes"][3]["ignored"] = json!(true);
    tree["nodes"][3]["childIds"] = json!(["1", "5"]);
    tree["nodes"].as_array_mut().unwrap().push(json!({
        "nodeId": "5",
        "ignored": false,
        "role": {"value": "StaticText"},
        "name": {"value": "innermost"},
    }));
    for tool in ["browser_snapshot", "browser_text", "browser_find"] {
        let said = read_as(tool, tree.clone());
        assert!(said.matches("innermost").count() <= 1, "{tool}: {said}");
    }
}

/// An unnamed part that takes the focus says the words it holds.
#[test]
fn an_unnamed_field_that_holds_itself_says_its_words_once() {
    let mut tree = nested(2, "generic", "innermost");
    tree["nodes"][0]["properties"] = json!([{"name": "focusable", "value": {"value": true}}]);
    tree["nodes"][1]["childIds"] = json!(["1", "2", "3"]);
    let replies = served(
        &[call(
            "browser_snapshot",
            json!({"window": "w1", "interactive": true}),
        )],
        page(&[("Accessibility.getFullAXTree", tree)], &mut Vec::new()),
    );
    assert_eq!(texts(&replies[0]), "- generic \"innermost\" [ref=1]\n\n");
}

#[test]
fn a_heading_of_an_absurd_level_is_marked_as_the_deepest_one() {
    let mut tree = nested(1, "heading", "Title");
    tree["nodes"][0]["properties"] = json!([{"name": "level", "value": {"value": 2_000_000_000}}]);
    assert_eq!(read_as("browser_text", tree), "###### Title\n\n");
}

#[test]
fn a_snapshot_from_past_any_page_says_it_holds_fewer() {
    let replies = served(
        &[call(
            "browser_snapshot",
            json!({"window": "w1", "from": u64::MAX}),
        )],
        changing_page(vec![buttons(3)]),
    );
    assert!(
        texts(&replies[0]).contains("so none from"),
        "{}",
        texts(&replies[0])
    );
}
