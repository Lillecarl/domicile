# domicile-test-architecture

Fails when a Rust struct's fields are two subsystems: groups of fields that
no method joins.

```sh
cargo test -p domicile-test-architecture
```

It reads every workspace crate's `src/`. A type that is split but listed in
its crate's `package.json` policy `typeClusterReasons`, with why, passes; one
listed that is one group now fails, so the list only shrinks. See
`tools/testing/architecture`'s README, "Clusters".
