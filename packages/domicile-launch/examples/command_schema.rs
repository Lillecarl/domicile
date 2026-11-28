//! Prints the command socket's JSON Schema, which `wire/command.schema.json`
//! holds:
//!
//! ```sh
//! cargo run -q -p domicile-launch --example command_schema > packages/domicile-launch/wire/command.schema.json
//! ```

fn main() {
    println!(
        "{}",
        serde_json::to_string_pretty(&domicile_launch::command::command_schema())
            .expect("a schema is JSON")
    );
}
