# Workspace

Tools, layout, dependencies, and the required-checks workflow for this repo.

Domicile is a mixed-language repo: a Rust cargo workspace for the compositor
and host, and a TypeScript bun workspace for the chrome. This doc covers the
TypeScript side; the Rust side is in
[/docs/guidelines/RUST.md](/docs/guidelines/RUST.md). Nix pins both toolchains
— nothing needs to be installed globally.

## Tools

- `bun` is our package manager & runtime when needed
- `turbo` is our monorepo task orchestrator
- `biome` is our linter / formatter

## Layout

Packages live by what they are for. The root `package.json`'s `workspaces`
and `Cargo.toml`'s `members` list them:

| Directory | Holds |
|---|---|
| `platform/core/` | The compositor, the engine, the protocol, the config, the host and `domicile` itself |
| `platform/sdk/` | What shells and apps are written against: `core` (`@domicile-desktop/sdk`), `react`, `vite`, `component-library` |
| `platform/app-runtimes/` | What runs an app module or an Electron app |
| `platform/portals/`, `platform/system/`, `platform/media/`, `platform/agents/` | The portal crates, system services, recording and casting, agents |
| `shells/` | The shells: `manganese/` (`shell` and the packages it composes), `simple`, `showcase/` (three desktops and their kit), `splash` |
| `apps/` | Domicile's own apps |
| `examples/` | Examples for shell, app and extension authors |
| `tools/`, `site/`, `distro/` | Dev tools (the checks and harnesses in `tools/testing/`, the security gate in `tools/security-gate/`), the website, the distribution packages |

A directory drops the prefix its parent implies (`shells/manganese/lock` is
`@domicile-desktop/manganese-lock`); the package keeps its name. A shell is a
chrome package, named `shell-*` (`shell-simple`). A shell is not a program: it
is a built web page, and Domicile is what runs it.

Two more prefixes group packages by purpose:

- **`test-*`:** a package that only tests or checks the repo, in either
  language (`test-runner`, `test-harness-e2e`, `test-client`).
- **`example-*`:** a package that shows shell authors how to use a feature
  (`example-shell-effects`).

The `shell-` prefix is a naming convention, not part of a shell's identity.
A shell's own name is what the flake calls its app
— `simple`, `manganese` — which is what a user types after `nix run`. A shell
has no `bin/` entry and nothing to install: it is a built module, and
`nix run github:cprussin/domicile#simple` is the whole of running one. Out of a
checkout, `bun run --filter @domicile-desktop/shell-simple start:dev` builds
the page and runs the engine and the compositor against it. The end-to-end scripts drive the
compositor directly with a stand-in chrome of their own, which is why they name
a `--chrome-socket` and a `--session` and start no shell at all.
See `platform/core/launch`, which is `domicile` itself — every decision it
makes on the way to a running desktop, and the compositor's own command line
and session besides.

Neither in-tree shell is privileged. Both are served and loaded through exactly
the machinery an out-of-tree shell uses, and
[/docs/WRITING-A-SHELL.md](/docs/WRITING-A-SHELL.md) is the contract they
observe. `examples/shells/minimal` is that document's worked example: it sits
outside the bun workspace on purpose, and
`platform/sdk/core/tests/test-out-of-tree-shell.sh` builds it against the *published* SDK
tarball somewhere outside the repo — the only check that can catch an
`exports` entry pointing at a file `files` does not ship, or a `catalog:` that
survived into a published manifest.

Every package that is not `private` (the SDK, its Vite, React and component
libraries, manganese and its parts, and the `system-*` libraries) is published
to npm. Each merge to main publishes `0.0.0-alpha-<sha>` under the `next`
dist-tag (`publish-packages.yml`) with npm trusted publishing, so there is no
token and each version has provenance. One job builds the packages and holds
no key; another publishes them and runs no dependency's code. A release, `publish-packages.yml`
dispatched with `release`, publishes each package's own version under
`latest`. The published
copies serve editors and third-party shells; a shell `domicile` builds always
uses the running Domicile's copies.

Each package has its own version, bumped by changesets. A change adds a
changeset naming the packages it changes: `bun changeset`. See
[/.changeset/README.md](/.changeset/README.md).

Every package, Bun or Cargo, is in a layer, which says what it may use: its
`package.json` policy's `layer`, one of `tools/testing/architecture/layers.json`'s. A
new package fails the check until it has one. The same file holds what its
code may use and the network addresses it names; see
[PACKAGE-POLICY.md](/docs/PACKAGE-POLICY.md) and
[tools/testing/architecture](/tools/testing/architecture/README.md#layers).

A new public package goes in `.github/scripts/published-packages`, after what
it depends on. npm gives a trusted publisher only to a package it has, so
before the merge that first publishes it, an owner of the scope publishes a
placeholder version and names `publish-packages.yml`, in the `publish`
environment, its trusted publisher:
[`nix run .#npm-claim -- @domicile-desktop/<name>...`](/tools/npm-claim/README.md). Once the merge has
published an alpha, `nix run .#npm-claim-cleanup -- @domicile-desktop/<name>...`
points `latest` at it and unpublishes the placeholder. Both take any number of
packages, run `npm login` if needed, ask for an npm one-time code, keep it
while npm takes it, and ask for a fresh one when npm turns it down.

`biome.json`'s `overrides` turn `useSortedKeys` off for the published
manifests whose `exports` use conditions, for the whole manifest, since the
rule cannot be scoped to one key. It is the `exports` map that needs it: export conditions are matched top to bottom, so `"types"` must come
before `"default"`, and sorting them alphabetically would make a lint rule
enforce a semantic bug in an artifact that leaves this repo. It works today even
sorted wrongly — TypeScript falls back to the sibling `.d.ts` — which is exactly
why it would not have been noticed until the emit layout changed. It emits
JavaScript and `.d.ts` into `dist/` via a `build` task, and its `exports` map
points there rather than at `src/` — a consumer outside this repo has no
TypeScript toolchain of ours to transpile our source with. Everything that
depends on it therefore depends on `^build` in `turbo.json`.

The tree is shared with the Rust side: the `domicile-*` crates and the
`test-chrome` and `test-client` crates sit beside the TypeScript packages, as
members of the cargo workspace declared in the root `Cargo.toml`. One tree,
two build systems — a package is a crate when it carries a `Cargo.toml` and a bun
workspace when it carries a `package.json`. Nothing in
this doc applies to the crates; see
[/docs/guidelines/RUST.md](/docs/guidelines/RUST.md).

See [ARCHITECTURE.md](/docs/architecture/ARCHITECTURE.md#crate-layout) for
the crates and what each one owns.

## Package READMEs

Every bun workspace should have a `README.md`. (The crates
document themselves in rustdoc.)
It should orient a new contributor: what the package does, why it exists, its
dependencies, how to use it, and how to test it. Be comprehensive but
succinct — enough to get someone productive without re-reading the source.

Keep the README current as the package evolves. If a change affects the
public API, dependencies, usage, or what the package delivers, update the
README in the same change.

## Dependencies

### `catalog:` for all non-workspace deps

Every non-workspace dependency in any `package.json` MUST use `"catalog:"` as
its version, and every workspace dependency MUST use `"workspace:*"`. The
concrete version belongs in the root `package.json`'s `catalog` block, which
is the single source of truth for third-party versions across the monorepo.

```jsonc
// in a package
"dependencies": {
  "zod": "catalog:",
  "@domicile-desktop/sdk": "workspace:*"
}
```

To add a new third-party dependency:

1. Add the package and version to the root `package.json` `catalog` block,
   alphabetically sorted.
2. Reference it as `"catalog:"` in the consuming package's `package.json`.
3. Run `bun install` to refresh `bun.lock`.

Writing a concrete version (e.g. `"zod": "4.4.3"`) directly in a package is
wrong — any non-`workspace:` value other than `"catalog:"` is a defect. If
you find a direct version spec already in the repo, fix it.

### Minimum release age

`bunfig.toml` sets `minimumReleaseAge` so npm versions published in the last
seven days are refused. This is supply-chain hardening: it gives the community
time to flag a malicious release before it reaches an install. If you need a
version that is newer than that, say so explicitly in the PR rather than
lowering the floor.

### Latest versions

Use the latest stable version of any new dependency unless there is a
specific compatibility reason to pin older.

### Approval

Do not introduce a new third-party runtime dependency — npm package or cargo
crate — without confirming with the developer that this is the intent.

## Required code checks

`bun run check` runs everything — both languages, the shell checks and the
e2e suites. It is what AGENTS.md points at
and what to run before a PR. The rest of this section is the TypeScript half on
its own, for when that is all you have changed.

All TypeScript code should pass all checks run via
`bun run turbo test -- --ui stream`. This runs linting, formatting,
typechecking, unit tests and each package's shell checks (`test:shell`, run by
[`test-runner`](/tools/testing/runner/README.md)), and builds the shells' Vite bundles so a green
run means they actually build. If code is failing, first try
`bun run turbo fix -- --ui stream` to apply auto-fixes.

**Run it from the repo root.** The root `package.json`'s `turbo` script
installs if it has to and then shells `node_modules/.bin/turbo`, which is what
`bun run check` runs; from inside a package directory the same words select
that package alone. Either way, verify the output shows the root-level tasks
(`//#test:lint` and `//#test:dependencies`) and not only the per-package ones.
The root-level `biome check` (run by `//#test:lint`) enforces formatting,
import ordering, and lint rules across the entire monorepo — always verify it
passes before considering tests complete.

Checks that need more than bun are tasks outside `test`, never cached:
`test:engine` (a built Chromium tree, on `crux`), `test:rust` (cargo),
`test:e2e` (cargo and the Wayland tools), `test:npm` (the npm registry),
`test:nix` and `test:distro`. `bun run check` runs all but `test:engine` and
`test:npm`. Every check lives in the package it
checks; see [Where a test lives](/docs/guidelines/TESTING.md#where-a-test-lives).

A package's own tasks are reached the same way:
`bun run turbo test --filter @domicile-desktop/sdk`. Note that
`bun run --filter <pkg> test` is *not* the same thing and does not work — no
package here declares a `test` script, only `test:types`, `test:unit` and
`test:shell`, and bun answers "No packages matched the filter".

The Rust side has its own required checks; see
[/docs/guidelines/RUST.md](/docs/guidelines/RUST.md). A change that touches
both languages must pass both.
