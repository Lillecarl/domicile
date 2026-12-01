# minimal-shell

The smallest working Domicile shell: every window full-screen, newest on top,
a box at the bottom that runs the command typed in it, and `kitty` on
Meta+Enter. It is the worked example from [WRITING-A-SHELL.md](/docs/WRITING-A-SHELL.md).

- `src/index.ts` exports `Shell`, which mounts an `<app>` for each window in
  the desktop's `windows`. That file is the whole shell.
- For fuller shells, see
  [`@domicile-desktop/shell-simple`](/shells/simple/README.md) (drag,
  resize, terminal shortcut) and
  [`@domicile-desktop/manganese`](/shells/manganese/shell/README.md) (the
  bundled chrome).

## Build and run

```sh
bun install
bun run build
nix run github:cprussin/domicile/efd3e703ec70efc67ed7b543a494960d89be5669 -- ./.vite/renderer/main_window/shell.js
```

- The build emits one file, `.vite/renderer/main_window/shell.js`. Domicile
  serves its directory, then starts the compositor and the engine on it.
- The SDK version, `0.0.0-alpha-efd3e703ec70`, is published from that commit,
  a `stable` release. Run the shell on the commit its SDK names. To move
  forward, change both to a newer `stable` commit.

To load a rebuilt shell, run this in a terminal inside the desktop:

```sh
domicile load-shell ./.vite/renderer/main_window/shell.js
```

## Why it is outside the workspace

This shell tests that the SDK works as a published package. Inside the bun
workspace, the SDK resolves to TypeScript source and `catalog:` /
`workspace:*` work, so a broken package would still build there. This
directory depends on the SDK by version, like a shell in another repo.

[`/platform/sdk/core/tests/test-out-of-tree-shell.sh`](/platform/sdk/core/tests/test-out-of-tree-shell.sh)
packs the SDK, copies this directory out of the repo, installs the tarball and
builds. It runs in `turbo test`. It catches:

- an `exports` entry pointing at a file `files` doesn't ship;
- a type that won't emit to `.d.ts`;
- a `catalog:` left in a published manifest.

Two more checks cover this manifest as written:

- [`/platform/sdk/core/tests/test-the-example-shell-names-one-release.sh`](/platform/sdk/core/tests/test-the-example-shell-names-one-release.sh)
  (`turbo test`): the SDK is an exact published version, and the
  commands above name its commit and the built file.
- [`/platform/sdk/core/tests/npm-the-example-shell-builds-from-npm.sh`](/platform/sdk/core/tests/npm-the-example-shell-builds-from-npm.sh)
  (`test:npm`, run by `example-shell.yml`): installs from npm, type-checks and builds a copy
  outside the repo, and checks the commit is on `stable`.
