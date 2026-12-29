# @domicile-desktop/test-harness-e2e

The end-to-end checks: scripts that run the real compositor or `domicile`
binary, a headless mock chrome for the chrome protocol, and a check on how the
scripts report failures.

| Module | What it does |
|---|---|
| `src/mock-chrome.ts` | Connects to the chrome socket, handshakes, and prints every message the host sends. |
| `src/chrome-socket.ts` | Shared socket client: newline-delimited JSON framing (`src/newline-frames.ts`), the handshake, and decoding with `src/protocol.ts`. |
| `src/wire.ts` | The compositor's JSON wire as Zod schemas, generated from `platform/core/protocol`'s JSON Schema by `bun run generate` in `platform/sdk/core`. Do not edit. |
| `src/protocol.ts`, `src/chrome-message.ts`, `src/newline-frames.ts`, `src/host-stream.ts` | Parsing host lines over `src/wire.ts`, and writing the chrome's. |
| `tests/*.sh` | The end-to-end checks, run by `test:e2e`. |
| `lib/harness.sh`, `lib/test-client.sh` | Sourced by the checks: the compositor-liveness bail and the Wayland test client build. |
| `lib/nix-build.sh` | Sourced by the checks: `nix_build`, which fails the check with nix's error when a build fails. |
| `lib/nix-test.sh`, `lib/nix-test.nix` | Build a package's nix check or NixOS VM test. See [Nix and VM tests](#nix-and-vm-tests). |
| `src/verdicts.ts` | Checks that shell checks report failures through `lib/harness.sh`. See [Script verdicts](docs/SCRIPT-VERDICTS.md). |

## Mock chrome

The mock chrome speaks the engine's chrome protocol without a display, so the
message plane can be tested in CI.

```sh
DOMICILE_CHROME_SOCK=/tmp/domicile-rt/domicile-chrome.sock \
  bun tools/testing/harnesses/e2e/src/mock-chrome.ts
```

- `DOMICILE_CHROME_SOCK`: chrome socket path. Required.
- `DOMICILE_CHROME_LISTEN_MS`: how long to listen. Default 6000. The process
  exits on its own after this, so it can run unattended.
- `DOMICILE_CHROME_DPR`: device pixel ratio to report. Unset sends none.

## Nix and VM tests

A nix check or NixOS VM test lives in the package it tests: the derivation in
`tests/nix/<name>.nix` or `tests/vm/<name>.nix`, and a script that builds it.
The package's `test:nix` task runs the scripts; `nix-build.yml` runs
`test:nix`.

- The `.nix` file is a function of `{ pkgs, nixpkgs, self, system,
  ttyDesktopTest }`. `self` is this checkout's flake.
- A VM test of a desktop on a tty calls `ttyDesktopTest`
  (`lib/tty-desktop-test.nix`), and its `.nix` only describes the VM: which
  desktop, its config, environment and display. The test is plain files
  beside it: the driver's script in `<name>.py`, uinput devices in
  `<name>.input.py`, configs in `<name>.domicile.json` or `.tsx`. Store paths
  the script needs reach it as `NIX`. See
  [NIX.md](/docs/guidelines/NIX.md).
- The script sources `lib/nix-test.sh` and calls `run_nix_test` (a check) or
  `run_vm_test` (a VM test) with the `.nix` file's absolute path.
- It skips without nix, and a VM test without `/dev/kvm`.
- A VM test builds its VM, then runs, and says how long each took and which
  of its steps took longest.
- The flake is read from git, so a new file must be `git add`ed.

```sh
bun run turbo run test:nix --filter @domicile-desktop/engine
```

## Test

```sh
bun run turbo test --filter @domicile-desktop/test-harness-e2e      # unit tests
nix develop .#full -c bun run turbo test:e2e \
  --filter @domicile-desktop/test-harness-e2e                        # end to end
```

- Unit tests cover the pure parts. `test:e2e` covers socket behavior against
  a live compositor. It needs cargo, the Wayland client tools and PipeWire, so
  it is not part of `test`. `e2e.yml` runs it.
- `tests/nix-*.sh` run the real desk: `.#manganese` on the pinned engine,
  headless, with its own bus, PipeWire, WirePlumber and xdg-desktop-portal.
  They need only Nix, and drive the shell through
  `domicile call-devtools --window shell`. They are the package's `test:nix`, so
  `nix-build.yml` runs them beside the desk it already built.
- `test:e2e` is never cached: it builds and runs binaries outside turbo's
  view.
- `verdicts.test.ts` reads every package's `tests/` from disk
  and runs `bash` against `lib/harness.sh`. It runs in `test:unit`. The root
  `turbo.json` lists those as inputs so it re-runs when they change.
