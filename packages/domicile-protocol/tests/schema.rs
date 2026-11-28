//! Checks that `wire/protocol.schema.json` is the schema this crate derives.
//!
//! The TypeScript and C++ sides of the wire are generated from that file, so a
//! stale one would let them drift from these types. Write it afresh with
//! `cargo run -q -p domicile-protocol --example schema >
//! packages/domicile-protocol/wire/protocol.schema.json`.

/// The checked-in schema's path, from the crate.
const SCHEMA: &str = "wire/protocol.schema.json";

#[test]
fn the_checked_in_schema_is_what_this_crate_derives() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(SCHEMA);
    let written = std::fs::read_to_string(&path)
        .unwrap_or_else(|why| panic!("{} cannot be read: {why}", path.display()));
    let derived = format!(
        "{}\n",
        serde_json::to_string_pretty(&domicile_protocol::wire_schema()).expect("a schema is JSON")
    );
    assert!(
        written == derived,
        "{SCHEMA} is stale: write it afresh with `cargo run -q -p domicile-protocol \
         --example schema > packages/domicile-protocol/{SCHEMA}`"
    );
}
