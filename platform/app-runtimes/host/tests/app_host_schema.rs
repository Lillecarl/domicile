//! Checks that `wire/app-host.schema.json` is the schema this crate derives.
//!
//! The apps' side of the app host is generated from that file, so a
//! stale one would let it drift from these types. Write it afresh with
//! `cargo run -q -p domicile-app-host --example app_host_schema >
//! platform/app-runtimes/host/wire/app-host.schema.json`.

/// The checked-in schema's path, from the crate.
const SCHEMA: &str = "wire/app-host.schema.json";

#[test]
fn the_checked_in_schema_is_what_this_crate_derives() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(SCHEMA);
    let written = std::fs::read_to_string(&path)
        .unwrap_or_else(|why| panic!("{} cannot be read: {why}", path.display()));
    let derived = format!(
        "{}\n",
        serde_json::to_string_pretty(&domicile_app_host::app_host_schema())
            .expect("a schema is JSON")
    );
    assert!(
        written == derived,
        "{SCHEMA} is stale: write it afresh with `cargo run -q -p domicile-app-host \
         --example app_host_schema > platform/app-runtimes/host/{SCHEMA}`"
    );
}
