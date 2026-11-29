//! The JSON Schema of a protocol this crate speaks, which the other side's
//! code is generated from.

use schemars::generate::{SchemaGenerator, SchemaSettings};
use schemars::Schema;

/// A protocol's schema: one of each message `written` names as this side
/// serializes it, or `read` names as it deserializes it. A definition both
/// name must be the same schema both ways, or one side would be generated
/// from the wrong one.
pub(crate) fn both_ways(
    title: &str,
    description: &str,
    written: impl FnOnce(&mut SchemaGenerator) -> Vec<Schema>,
    read: impl FnOnce(&mut SchemaGenerator) -> Vec<Schema>,
) -> Schema {
    let mut writing = SchemaSettings::draft2020_12()
        .for_serialize()
        .into_generator();
    let mut reading = SchemaSettings::draft2020_12()
        .for_deserialize()
        .into_generator();
    let mut messages = written(&mut writing);
    messages.extend(read(&mut reading));
    let mut definitions = writing.take_definitions(true);
    for (name, reading) in reading.take_definitions(true) {
        if let Some(writing) = definitions.get(&name) {
            assert!(
                *writing == reading,
                "{name} is written and read with different schemas"
            );
        }
        definitions.insert(name, reading);
    }
    schemars::json_schema!({
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "title": title,
        "description": description,
        "oneOf": messages,
        "$defs": definitions,
    })
}
