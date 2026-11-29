# @domicile-desktop/test-cargo

The cargo workspace's required checks. See
[RUST.md](/docs/guidelines/RUST.md) for what they enforce.

## Test

```sh
bun run turbo test:rust --filter=@domicile-desktop/test-cargo
```

| Task | Checks | Needs | Run by |
|---|---|---|---|
| `test:rust` | `tests/rust-*.sh`: `cargo fmt`, `cargo clippy -D warnings`, `cargo test` | cargo, libxkbcommon | `bun run check`, `cargo-test.yml` |
| `test:shell` | `tests/test-*.sh`: `lib/rust-check.sh` | bun | `turbo test` |

- `test:rust` is never cached: cargo has its own.
- `lib/rust-check.sh` skips `cargo test` when the workspace cannot link.
- Each check is run by [`test-runner`](../test-runner/README.md).
