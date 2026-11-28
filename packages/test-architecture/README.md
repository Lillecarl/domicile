# @domicile-desktop/test-architecture

Fails when the repository's packages stop fitting its architecture.

```sh
bun run turbo test:shell --filter=@domicile-desktop/test-architecture
```

| Check | Fails on |
|---|---|
| `test-each-package-uses-only-what-its-layer-may.sh` | A package, Bun or Cargo, in no layer; one that uses a package its layer may not; a source file importing a workspace package its `package.json` does not list. |

## Layers

`layers.json` puts every package in a layer and says which layers each one
may use. A package may always use its own layer.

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
- A use the layers refuse but that has to be goes in `exceptions` with why.
  An exception that is no longer needed fails, so the list only shrinks.

A new package fails until `layers.json` lists it.

- Its `test:shell` runs in `turbo test`, never cached: it reads every tracked
  file.
