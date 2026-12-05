# @domicile-desktop/test-architecture

Fails when the repository's packages stop fitting its architecture.

```sh
bun run turbo test:shell --filter=@domicile-desktop/test-architecture
```

| Check | Fails on |
|---|---|
| `test-each-package-uses-only-what-its-layer-may.sh` | A package, Bun or Cargo, in no layer; one that uses a package its layer may not; a source file importing a workspace package its `package.json` does not list. |
| `domicile-test-architecture`'s `cargo test` | A Rust struct whose fields fall into groups no method joins, unless its crate's `package.json` policy says why in `typeClusterReasons`; a type listed there that is one group now. |
| `test-each-package-is-one-cluster.sh` | A Bun package whose exports fall into groups that share no file, unless its `package.json` policy says why in `clusterReason`; a package with one that is one group now. |
| `test-each-file-is-reached-and-only-shipped-ones-are-published.sh` | A Bun package's source file that nothing reaches; a published one that only its tests reach. |

## Layers

`layers.json` says which layers each layer may use, and each package's
`package.json` policy says which layer it is in (`"layer": "sdk"`). A package
may always use its own layer. See [docs/PACKAGE-POLICY.md](/docs/PACKAGE-POLICY.md).

| Layer | Holds | May use |
|---|---|---|
| `platform` | The engine, the compositor and the programs a desk runs. | Nothing else. |
| `sdk` | What a shell or app is written against: the SDK, its React hooks, its build tools and the apps' host client. | Nothing else. |
| `system` | The system services a shell reads through the SDK. | `sdk` |
| `ui-kit` | The shared components and the Panda preset. | `sdk`, `system` |
| `manganese` | The libraries the reference desktop is composed of. | `sdk`, `system`, `ui-kit` |
| `app` | Shells and apps a user runs, and the site. | `sdk` to `manganese` |
| `distribution` | The `domicile` package, which ships the shells, apps and builder. | Every layer but `tool` |
| `tool` | Checks, harnesses, fixtures and the CI and build machinery. | Every layer |

- A use is a Bun dependency, peer or optional dependency, a Cargo dependency
  or build dependency, or an import from a shipped file.
- Tests may use any layer, since nothing ships them: a dev-dependency, and an
  import from a test, story, fixture (`*.fixture.ts`), `tests/`, `.storybook/`
  or a tool's config.
- An import is read the way TypeScript reads it, types included, so a package
  named in a string or a comment is not one.
- A use the layers refuse but that has to be goes in the using package's
  `layerExceptions`, the used package's name with why. An exception that is
  no longer needed fails, so the list only shrinks.

A new package fails until its `package.json` policy gives it a layer.

## Reach

Each source file of a Bun package must be reached from somewhere, or it is
dead and goes.

- What ships starts at the package's entry points: its manifest's `exports`,
  `main` and `bin`, what a `vite.config` or `next.config` builds, Next's
  routes, and what a shipped file other than a source names, such as a
  `BUILD.gn`.
- Tests, stories, fixtures, `tests/`, tools' configs and `package.json`'s
  scripts reach the rest, and so does a file elsewhere in the repository
  naming one by its path, such as a workflow or the flake.
- A source file reaches what it imports and what it names in a string, such
  as a child process it starts. A comment or a README naming it does not.
- A published package (not `private`) may not pack a file only its tests
  reach. Name it `*.fixture.ts` and leave it out of `files` with
  `!src/**/*.fixture.ts`.

- Its `test:shell` runs in `turbo test`, never cached: it reads every tracked
  file.

## Clusters

A package is one thing: each of its exports shares a file, directly or
through others, with the rest. Exports that fall into groups sharing
nothing are that many packages, and the check fails until the package is
split or its `package.json` policy's `clusterReason` says why it is one
package anyway.

- A file is shared when the files each export reaches, as in "Reach", have
  it in common.
- A leaf is no group: one export that is one file, reaching nothing else in
  the package, such as a Panda preset.
- A package with a `clusterReason` that is one group now fails, so the
  reasons only go away.

A Rust state type is one thing the same way: its fields are joined by the
methods that touch them through `self`, and fields no method joins are
separate subsystems that belong in types of their own. A field only its own
accessors touch is a leaf, no group. `domicile-test-architecture`'s
`cargo test` checks each workspace crate's structs against its
`package.json` policy's `typeClusterReasons`, each a type's name with why.
