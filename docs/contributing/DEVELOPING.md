# Developing Domicile

How to run, test and debug Domicile from a checkout. Code rules are in
[/docs/guidelines/](/docs/guidelines/). Compositor debugging is in
[COMPOSITOR-DEBUGGING.md](COMPOSITOR-DEBUGGING.md).

## Run and test

```sh
nix develop                  # core shell: rust + bun
cargo test                   # Rust unit tests
bun run turbo test           # TypeScript: lint, types, unit tests

nix develop .#full           # adds wayland, mesa, weston, kitty
bun run check                # all checks; run before every push
bun run turbo run test:e2e   # one task: test, test:rust, test:e2e, test:nix, test:distro
```

- Each package's `tests/*.sh` runs in its turbo `test:shell`, or `test:e2e`
  for `test-harness-e2e`. A new script there runs automatically. There is no
  top-level `scripts/`: a check belongs to the package it checks.
- `tools/testing/harnesses/e2e/bin/smoke-compositor.sh` is not in `bun run check`. Run
  it by hand.
- No test needs a display.
- The flake has no app for running checks; use a checkout.
- For what a green run does not cover, see `AGENTS.md`,
  *Checking your work*.

## Without Nix

Nix is a convenience. Everything the flake does runs from a checkout without
it, and the flake runs those same scripts:

- **Tools:** Rust (stable), [bun](https://bun.sh) at the version
  `package.json`'s `engines.bun` asks for, and `jq`. `bun install` brings the
  rest, turbo and biome among them.
- **Libraries the compositor builds and tests against** (Debian names, as
  `cargo-test.yml` installs them): `libxkbcommon-dev libwayland-dev libegl1
  libegl-mesa0 libgles2 libgl1-mesa-dri libgbm1 wl-clipboard grim dbus-daemon
  libpipewire-0.3-dev pipewire libclang-dev libgstreamer1.0-dev
  gstreamer1.0-plugins-base gstreamer1.0-plugins-good`.
- **The engine:** the release at the `url` in
  `platform/core/engine/engine-official.nix` (or `engine-release.nix` when
  there is none), unpacked, with `DOMICILE_ENGINE` set to the directory
  holding `chrome`. It runs on a distribution's own libraries.

| The flake's | Without Nix |
| --- | --- |
| `nix develop` | the tools and libraries above |
| `nix build .#domicile` | `distro/binaries.sh`, `bun install`, `distro/build-workspace.sh`, then `distro/stage.sh` |
| `nix build .#relay` | `cargo build --release -p domicile-relay` |
| `nix run .#approve` | `tools/security-gate/scripts/approve.sh` |
| `nix run .#npm-claim` | `tools/npm-claim/bin/npm-claim.sh` |
| `nix run .#site-preview` | `bun run --filter @domicile-desktop/site start:dev` |

A package's `.nix` file beside it holds only what a Nix store needs on top:
store paths, wrappers and fixed-output hashes.

## Run a desktop

On a machine with a screen:

```sh
nix run 'github:cprussin/domicile#manganese'            # the reference shell
nix run 'github:cprussin/domicile' -- ./dist/shell.js   # your own shell
bun run --filter @domicile-desktop/manganese start:dev  # rebuild and reload on edit
```

`start:dev` runs [`dev-shell`](/tools/dev-shell/README.md), which sends each
finished build to its running desktop with
`domicile load-shell`. Windows stay open across reloads. If the engine rejects
a build (for example, a syntax error), it prints the error and keeps the
previous shell.

## The engine build machine

- The engine job on `crux` is the only thing that builds the Chromium fork and
  runs the pixel guards.
- It shares a checkout with other users, so it takes a lock first:
  `.github/scripts/engine-tree-lock.sh`.
- Run the same lock script before building by hand on `crux`.

## Gotchas

- **`nix develop` only sees git-tracked files.** A new untracked file fails with
  "not tracked by Git". Run `git add` on it. A dirty tree only warns.
- **`nix run github:…?ref=<branch>` caches a branch for an hour.** A run right
  after a push uses the old revision. Pass `--refresh` when the branch is
  changing.
- **Unix socket paths are limited to about 108 characters.** Use a short
  `XDG_RUNTIME_DIR`, such as `/tmp/domicile-rt`.
- **gpg signing fails in the agent container.** Commit with
  `git -c commit.gpgsign=false …`.
- **`cargo test` may fail to link outside `nix develop .#full`.**
  `domicile-compositor` links libxkbcommon. The error is
  `unable to find library -lxkbcommon`. Without the library, `test:rust` skips
  `cargo test` and says why. Use `nix develop .#full`, or install
  `libxkbcommon-dev` (as `cargo-test.yml` does).
