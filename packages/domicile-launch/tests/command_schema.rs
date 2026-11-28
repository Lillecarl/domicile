//! Checks that `wire/command.schema.json` is the schema this crate derives.
//!
//! The engine's side of the command socket is generated from that file, so a
//! stale one would let it drift from these types. Write it afresh with
//! `cargo run -q -p domicile-launch --example command_schema >
//! packages/domicile-launch/wire/command.schema.json`.

/// The checked-in schema's path, from the crate.
const SCHEMA: &str = "wire/command.schema.json";

#[test]
fn the_checked_in_schema_is_what_this_crate_derives() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(SCHEMA);
    let written = std::fs::read_to_string(&path)
        .unwrap_or_else(|why| panic!("{} cannot be read: {why}", path.display()));
    let derived = format!(
        "{}\n",
        serde_json::to_string_pretty(&domicile_launch::command::command_schema())
            .expect("a schema is JSON")
    );
    assert!(
        written == derived,
        "{SCHEMA} is stale: write it afresh with `cargo run -q -p domicile-launch \
         --example command_schema > packages/domicile-launch/{SCHEMA}`"
    );
}
