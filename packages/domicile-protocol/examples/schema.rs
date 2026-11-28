//! Prints the wire's JSON Schema, which `wire/protocol.schema.json` holds:
//!
//! ```sh
//! cargo run -q -p domicile-protocol --example schema > packages/domicile-protocol/wire/protocol.schema.json
//! ```

fn main() {
    println!(
        "{}",
        serde_json::to_string_pretty(&domicile_protocol::wire_schema()).expect("a schema is JSON")
    );
}
