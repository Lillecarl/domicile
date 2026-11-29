//! Prints the app host's JSON Schema, which `wire/app-host.schema.json`
//! holds:
//!
//! ```sh
//! cargo run -q -p domicile-app-host --example app_host_schema > packages/domicile-app-host/wire/app-host.schema.json
//! ```

fn main() {
    println!(
        "{}",
        serde_json::to_string_pretty(&domicile_app_host::app_host_schema())
            .expect("a schema is JSON")
    );
}
