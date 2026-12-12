# The wire

`host-messages.jsonl` is the golden file for messages the compositor sends to
a chrome. Each line is one message, byte for byte as the compositor
writes it.

Rust defines these messages. `protocol.schema.json` is their JSON Schema, from
which the e2e harness's Zod schemas (`tools/testing/harnesses/e2e/src/wire.ts`) are
generated. Both sides test against this file too, so a generator bug can't
slip through: `chrome-socket.ts` silently drops any message its schema
rejects.

## `protocol.schema.json`

What `domicile_protocol::wire_schema()` derives, a line either way.

- **`platform/core/protocol/tests/schema.rs`**: fails when it is stale.
  Write it afresh with `cargo run -q -p domicile-protocol --example schema >
  platform/core/protocol/wire/protocol.schema.json`.
- **`platform/sdk/core/tests/test-wire-schemas-match-the-protocol.sh`**:
  fails when a file generated from it is stale: the e2e harness's
  `src/wire.ts`, the SDK's `src/desktop/portal-wire-schemas.ts` and
  `portal-wire-types.ts`, which its portal functions read requests and write
  answers through, and the SDK's and the engine's copies of the wire's closed
  sets of names (cursor shapes, display rotations, themes): `src/wire-enums.ts`,
  `components/domicile/common/wire_enums.h`, `mojom/wire_enums.mojom`,
  `domicile_cursor_shape.idl` and `domicile_theme.idl`. Fix with `bun run
  generate` in `platform/sdk/core`.
- **Order**: the mojom numbers those sets by position, so the generator keeps
  the Rust enum's order. schemars lists a set's undocumented variants first,
  so document every variant of one or none; the generator refuses a mix.

## Tests

- **`platform/core/protocol/tests/wire.rs`**: checks that Rust writes each
  line byte for byte. This catches details a value comparison misses, like
  `800.0` vs `800`, or `"size":null` vs an absent key.
- **`tools/testing/harnesses/e2e/src/wire-fixture.test.ts`**: checks that the e2e
  harness's generated Zod schemas parse each line.

## Rules the tests enforce

- Every `HostMessage` variant has a line. A new variant without one fails
  `the_fixture_covers_every_host_message`, which names the missing tag.
- `protocol_version` in the `welcome` line equals `PROTOCOL_VERSION`.
- Changing a field means editing its line. Both sides fail until they match.

## `lock-screen-readouts.jsonl`

The system requests `@domicile-desktop/system-battery`, `system-backlight`,
`system-audio`, `system-bluetooth` and `system-media` make for a lock screen,
one per line, tagged by library.

- **`platform/core/host/tests/lock_screen_readouts.rs`**: checks that the
  library's own list admits each one.
- **Each library's `lock-screen.test.ts`**: checks that the library sends
  exactly its lines.

## `lock-screen-readout-lists.jsonl`

The `lockScreenReadouts` list each of those libraries exports, as
`set_lock_readouts` carries it, one library per line.

- **`platform/core/host/tests/lock_screen_readouts.rs`**: checks that each
  list passes the compositor's rules.
- **Each library's `lock-screen.test.ts`**: checks that the library exports
  exactly its line.
