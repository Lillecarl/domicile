//! Random agents against random desktops: whatever an agent asks and whatever
//! the desk and its pages answer, the server goes on and answers in JSON.

use std::io::{self, Cursor};
use std::panic::AssertUnwindSafe;
use std::time::{Duration, Instant};

use domicile_mcp::{serve, Grant, Ran, LET_GO_AFTER};
use domicile_protocol::AgentReach;
use serde_json::{json, Value};
use test_noise::{each_seed, number, text, words_in, Lines, Random};

/// The longest one request may take: a page that never says it loaded is
/// waited 10 s for, and a batch reads at most a few.
const ANSWERS_WITHIN: Duration = Duration::from_secs(60);

/// Each reply to `lines`, on a desk that answers as `domicile` does.
fn served(
    lines: Vec<u8>,
    domicile: impl FnMut(&[String]) -> io::Result<Ran>,
    mut admit: impl FnMut(&str) -> Grant,
) -> Vec<Value> {
    let mut output = Vec::new();
    serve(
        Cursor::new(lines),
        &mut output,
        domicile,
        |name| Ok(admit(name)),
        LET_GO_AFTER,
    )
    .expect("it serves on");
    String::from_utf8(output)
        .expect("it answers text")
        .lines()
        .map(|line| serde_json::from_str(line).expect("it answers JSON"))
        .collect()
}

/// The tools' names and what each takes.
fn tools() -> Vec<(String, Value)> {
    let asked = json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"});
    let replies = served(
        format!("{asked}\n").into_bytes(),
        |_| unreachable!("listing the tools runs nothing"),
        |_| unreachable!("listing the tools asks nobody"),
    );
    replies[0]["result"]["tools"]
        .as_array()
        .expect("tools are listed")
        .iter()
        .map(|tool| {
            let name = tool["name"].as_str().expect("a tool has a name");
            (name.to_string(), tool["inputSchema"].clone())
        })
        .collect()
}

/// An accessibility tree, mostly one a page could have.
fn tree(random: &mut Random, words: &[String]) -> Value {
    let count = random.of(&[0usize, 1, 5, 40]);
    let nodes: Vec<Value> = (1..=count)
        .map(|id| {
            let role = random.of(&[
                "RootWebArea",
                "StaticText",
                "InlineTextBox",
                "LineBreak",
                "ListMarker",
                "heading",
                "listitem",
                "cell",
                "row",
                "button",
                "generic",
                "none",
                "textbox",
                "spinbutton",
                "Date",
            ]);
            let children: Vec<String> = (0..random.of(&[0usize, 1, 2, 5]))
                .map(|_| (id + 1 + random.below(4)).to_string())
                .collect();
            json!({
                "nodeId": id.to_string(),
                "parentId": random.below(id).to_string(),
                "ignored": random.chance(20),
                "role": {"value": role},
                "name": {"value": text(random, words)},
                "value": {"value": text(random, words)},
                "childIds": children,
                "backendDOMNodeId": id,
                "properties": [
                    {"name": "level", "value": {"value": random.whole()}},
                    {"name": "focused", "value": {"value": random.chance(20)}},
                ],
            })
        })
        .collect();
    json!({ "nodes": nodes })
}

/// A DOM snapshot of the elements a [`tree`] has.
fn snapshot(random: &mut Random) -> Value {
    let count = 40;
    json!({
        "strings": ["block", "inline", "none", "data-domicile-private", ""],
        "documents": [{
            "nodes": {
                "parentIndex": (0..count).map(|index| index - 1).collect::<Vec<i32>>(),
                "backendNodeId": (1..=count).collect::<Vec<i32>>(),
                "attributes": (0..count)
                    .map(|_| if random.chance(5) { vec![3, 4] } else { vec![] })
                    .collect::<Vec<Vec<i32>>>(),
            },
            "layout": {
                "nodeIndex": (0..count).collect::<Vec<i32>>(),
                "styles": (0..count).map(|_| [random.below(3)]).collect::<Vec<_>>(),
            },
        }],
    })
}

fn windows(random: &mut Random, words: &[String]) -> Value {
    ["w1", "n1", "w2"]
        .iter()
        .map(|id| {
            json!({
                "id": id,
                "kind": if id.starts_with('w') { "browser" } else { "native" },
                "title": text(random, words),
                "app": null,
                "pid": null,
                "size": [random.whole(), 600],
                "focused": random.chance(30),
                "focused_by": random.of(&[None, Some("agent-7"), Some("agent-8")]),
                "urgent": false,
                "url": "https://example.com/",
                "private": random.chance(20),
                "engine_id": "1",
                "views": [{"id": "v1", "url": "https://example.com/", "title": "", "size": [1, 1]}],
            })
        })
        .collect()
}

/// What the desk prints when `args` is run.
fn answered(random: &mut Random, words: &[String], args: &[String]) -> Value {
    let method = args.iter().find(|arg| {
        [
            "Accessibility.",
            "DOM",
            "Domicile.",
            "Input.",
            "Page.",
            "Runtime.",
        ]
        .iter()
        .any(|domain| arg.starts_with(domain))
    });
    match (args.first().map(String::as_str), method.map(String::as_str)) {
        (Some("list-windows"), _) => windows(random, words),
        (Some("idle-time"), _) => {
            json!({"seconds": random.whole(), "local_seconds": random.whole()})
        }
        (
            _,
            Some(
                "Accessibility.getFullAXTree"
                | "Accessibility.getPartialAXTree"
                | "Accessibility.queryAXTree",
            ),
        ) => tree(random, words),
        (_, Some("DOMSnapshot.captureSnapshot")) => snapshot(random),
        (_, Some("DOM.getContentQuads")) => {
            let quad: Vec<f64> = (0..8).map(|_| random.number()).collect();
            json!({"quads": [quad]})
        }
        (_, Some("Domicile.loading")) => json!({"loading": false}),
        (_, Some("Domicile.fileChooser")) => match random.chance(20) {
            true => json!({"chooser": {
                "mode": random.of(&["open", "openMultiple", "save", "uploadFolder"]),
                "accept": ["image/*", text(random, words)],
                "suggestedName": text(random, words),
            }}),
            false => json!({"chooser": null}),
        },
        (_, Some("Page.getLayoutMetrics")) => json!({
            "visualViewport": {"clientWidth": random.number()},
            "cssVisualViewport": {"clientWidth": random.number()},
        }),
        (_, Some("Page.captureScreenshot")) => json!({"data": "AAAA"}),
        (_, Some("Page.navigate")) => json!({"errorText": text(random, words)}),
        (_, Some("Runtime.evaluate")) => match random.chance(50) {
            true => json!({"result": {"type": "string", "value": text(random, words)}}),
            false => json!({"exceptionDetails": {
                "text": "Uncaught",
                "exception": {"description": text(random, words)},
            }}),
        },
        _ => json!({}),
    }
}

/// One line an agent says.
fn said(random: &mut Random, tools: &[(String, Value)], lines: &Lines) -> Vec<u8> {
    let (name, takes) = &tools[random.below(tools.len())];
    let mut arguments = lines.value_of(random, takes);
    if let Some(window) = arguments.get_mut("window").filter(|_| random.chance(80)) {
        *window = json!(random.of(&["w1", "w1", "n1", "shell"]));
    }
    if let Some(element) = arguments.get_mut("ref").filter(|_| random.chance(80)) {
        *element = json!(random.of(&["1", "5", "v1:3", "40"]));
    }
    // Waits as long as the agent asks.
    if name == "wait" {
        arguments = json!({});
    }
    let message = json!({
        "jsonrpc": "2.0",
        "id": random.whole(),
        "method": random.of(&["tools/call", "tools/call", "tools/call", "initialize", "ping"]),
        "params": {
            "name": name,
            "arguments": arguments,
            "clientInfo": {"name": text(random, lines.words())},
            "protocolVersion": "2025-06-18",
        },
    });
    let mut line = lines.upset(random, &message).to_string().into_bytes();
    if random.chance(2) {
        line.truncate(random.below(line.len() + 1));
    }
    if random.chance(1) {
        line = "[".repeat(100_000).into_bytes();
    }
    line.push(b'\n');
    line
}

fn a_run(seed: u64, messages: usize) {
    let mut random = Random::seeded(seed);
    let tools = tools();
    let schemas: Value = tools.iter().cloned().collect();
    let sources = [
        include_str!("../src/browser.rs"),
        include_str!("../src/lib.rs"),
    ];
    let lines = Lines::of(
        &schemas.to_string(),
        sources.iter().flat_map(|source| words_in(source)),
        20,
    );
    for message in 0..messages {
        let line = said(&mut random, &tools, &lines);
        let shown = String::from_utf8_lossy(&line[..line.len().min(400)]).into_owned();
        let before = random.bits();
        let mut desk = Random::seeded(before);
        let lines = &lines;
        let started = Instant::now();
        let served = std::panic::catch_unwind(AssertUnwindSafe(|| {
            served(
                line,
                move |args| {
                    let answer = answered(&mut desk, lines.words(), args);
                    let answer = lines.upset(&mut desk, &answer).to_string();
                    let cut = desk.chance(2).then(|| desk.below(answer.len() + 1));
                    Ok(Ran {
                        success: desk.chance(96),
                        stdout: match cut.filter(|cut| answer.is_char_boundary(*cut)) {
                            Some(cut) => answer[..cut].to_string(),
                            None => format!("{answer}\n"),
                        },
                        stderr: text(&mut desk, lines.words()),
                    })
                },
                |_| Grant {
                    session: 7,
                    reach: Box::new(|| AgentReach::Desk),
                    stopped: Box::new(|| false),
                    locked: Box::new(|| Ok(false)),
                    gone: Box::new(|| false),
                    did: Box::new(|_| ()),
                },
            )
        }));
        assert!(served.is_ok(), "seed {seed}, message {message}: {shown}");
        assert!(
            started.elapsed() < ANSWERS_WITHIN,
            "seed {seed}, message {message} took {:?}: {shown}",
            started.elapsed()
        );
    }
}

#[test]
fn random_agents_and_desks_end_nothing() {
    a_run(number("SEED", 1), number("MESSAGES", 100) as usize);
}

/// Hours of it, by hand: `RUNS=1000 cargo test … -- --ignored`.
#[test]
#[ignore = "long; run by hand"]
fn random_agents_and_desks_end_nothing_for_hours() {
    each_seed(|seed| a_run(seed, number("MESSAGES", 1000) as usize));
}
