# Building on crux

`crux` is the only machine that builds the engine. CI and people share its
Chromium trees.

The engine job (`.github/workflows/engine.yml`) runs on any change to
`platform/core/engine` except Markdown, `engine-release.nix` and
`engine-official.nix`. `/tools/testing/ci-workflows/tests/test-engine-path-filter.sh` checks this.

## Sharing the checkout with CI

- CI resets the tree. `engine.yml` and `engine-release.yml` reset it to the
  pin and apply the series. Uncommitted work in the checkout is lost, so keep
  your work in this repo.
- Take the lock around your builds:

  ```sh
  .github/scripts/engine-tree-lock.sh take /build/chromium/src "<who>"
  ```

  Drop it with the same owner string:

  ```sh
  .github/scripts/engine-tree-lock.sh drop /build/chromium/src "<who>"
  ```

  `who` shows the holder. The `take` error message explains how to clear a
  stale lock. The lock is
  `/build/.domicile-tree-lock-<tree>`, named after the resolved path, so
  `/build/chromium/src` and `/build/trees/tree-0/src` share a lock.
- `/build/chromium` is a symlink for people. CI picks its own tree. Point the
  symlink with `.github/scripts/engine-tree-pool.sh use <pin>`, and still take the lock.
- Mirror every new file in `src/`. The reset removes the series' files by
  walking `src/`. Any other file survives, `apply.sh` then refuses the dirty
  tree, and someone else's pull request fails.

## Secrets stay off crux

Crux runs every pull request's code: the patch series' build, the guards and
the scripts. So no job there holds a secret or a token that writes.

- `engine.yml`'s and `engine-release.yml`'s crux jobs upload the packaged
  release as an artifact. A job on `ubuntu-latest` publishes it with
  `DOMICILE_BUILDS_TOKEN`, writes `engine-release.nix` back, and records the
  proof. In `engine-release.yml` that job takes the `publish` environment.
- Crux jobs check out with `persist-credentials: false`, and their
  `GITHUB_TOKEN` reads, except the build job's: it cancels its own run and
  posts its progress as a commit status.

This is the first step of isolating crux; the rest runs each pull request in
its own clone of a tree, as a user that can reach nothing else.

## Toolchain shell

`build.sh`, `spike.sh` and the guards must run inside Chromium's Nix shell. A
component build links against that shell's glibc.

```sh
NIX_SHELL_RUN="$PWD/scripts/guard-css-and-resize.sh /build/chromium/src" \
  nix-shell /build/chromium/src/tools/nix/shell.nix
```

`apply.sh` ends in `git am`, which needs a committer identity. A fresh checkout
has none:

```sh
git -C /build/chromium/src config user.name  "..."
git -C /build/chromium/src config user.email "..."
```

## Moving the pin

1. Edit `CHROMIUM_PIN`, and write the revision's version (its
   `chrome/VERSION`, joined with dots) to `CHROMIUM_VERSION`.
   `test-the-chromium-version-is-the-pins.sh` checks the two agree.
2. Open a PR. The engine job reports which patches reject.
3. Fix each reject in the checkout, then run `extract.sh`.
4. Copy any new file into `src/`.

Past roll conflicts and what to check:
[BUILDING-CHROMIUM.md](BUILDING-CHROMIUM.md#rolling-the-pin).

### What CI does

Every engine workflow runs three scripts, under the tree lock:

| Script | Role |
|---|---|
| `.github/scripts/engine-reset.sh` | fetches the revision if the checkout lacks it, then resets onto it |
| `.github/scripts/engine-sync.sh` | runs `gclient sync` so everything in `DEPS` matches the pin |
| `.github/scripts/engine-apply.sh` | applies the series |

- The reset and apply rewrite every file the series touches. Ninja rebuilds
  by mtime, so `engine-keep-mtimes.sh` gives each file that comes back with
  the same bytes its old mtime. A one-patch change rebuilds only what that
  patch touches.

- The last synced pin is stored next to the checkout, in
  `/build/chromium/.domicile-synced-pin`. A run whose pin matches it skips
  `gclient`.
- `engine-reset.sh` deletes the stamp when it finds `DEPS` out of step with the
  pin.
- devtools-frontend's generated sources are not rebuilt when the pin moves,
  and its `generated_checked` step fails on another pin's. The first run at a
  pin deletes `out/*/gen/third_party/devtools-frontend`, and records the pin in
  `.domicile-gen-pin` beside the checkout. It does this even when the DEPS are
  already synced, because a tree synced back to a pin can still hold the other
  pin's outputs.

## Tree pool

Changing the pin, forward or back, rebuilds all of `out/` (about four hours).
Several trees let a repin branch build without forcing other branches to
rebuild.

- `/build/trees` holds the trees.
  `.github/scripts/engine-tree-pool.sh pick <pin> <who>` picks and locks one in
  a single call.
- Pick order:
  1. a tree whose stamp (`engine-series-stamp.sh`) says it carries the pin.
     After the pick, the stamp check decides whether to skip reset, sync,
     apply and compile;
  2. otherwise an unused tree, then the least recently used one.
- A tree another run holds is skipped. `crux` has two heavy runners, so two
  engine jobs can run at once. Each job's nested compositor
  (`under-wayland.sh`) runs in its own runtime directory,
  `UNDER_WAYLAND_RUNTIME_DIR` under the job's temp directory.
- If every tree is held, one run waits up to 45 minutes
  (`DOMICILE_TREE_WAIT`). Any other run is refused.
- A tree held by a run that GitHub reports finished is cleared before the
  pick and while waiting (`crux-run-finished.sh`). A runner shut down
  mid-build never drops its tree. A lock that names no run, such as a
  person's, is never cleared.
- **After a pin roll:** the other tree is still at the old pin, and the next
  run that lands on it rebuilds Chromium (4h50m on 2026-11-23). So once
  `engine-release.yml` on main has published, it copies its built tree over
  the least recently used tree at another pin
  (`engine-tree-pool.sh refresh <chromium/src> <who>`). The copy shares blocks
  (`cp --reflink=always`, which needs `zfs_bclone_enabled=1`), so it takes
  minutes and almost no space. Without cloning it copies nothing, since a third
  full tree does not fit. It skips held trees. `gn gen` rewrites the old
  tree's absolute paths at the next build, and `engine-release-build.sh`
  refuses a build whose files still name another tree. siso's saved file
  state (`.siso_fs_state`) is keyed by absolute path too, so the copy rewrites
  it with `siso fs export`/`import`. Without that, the copy's first build
  re-runs every step from ccache (45m); with it, about 7m.
- **Quota:** the dataset quota charges a cloned copy at full size, so it is
  500G, above the pool's size (cprussin/dotfiles#322).
- **Memory:** 62 GB, no swap. A cold link uses most of it, so
  `.github/scripts/engine-compile-slot.sh` allows one cold build at a time.
  Runs on a tree that already carries the series skip the slot.
- **Setup:** `setup-chromium-trees.service` creates the trees
  (`cprussin/dotfiles`: `config/machines/crux/chromium-build.nix`). The pool
  creates nothing. Without that unit, a run uses the single tree.

## Build progress

CI reports how far a build has got every five minutes: the job's steps done,
counted across restarts, and the time left at that rate.

- **Log:** a `build progress:` line in the Build step.
- **Commit status:** `Engine / build progress` or `Engine release / build
  progress` on the pull request or commit, readable while the job runs.

To ask on `crux` yourself:

```sh
.github/scripts/engine-build-progress.sh /tmp/domicile-shell.log
```

## Build cost

From scratch on `crux` (16 cores, no remote execution, no cache):

| | |
|---|---|
| wall clock | 4h 16m, 56,376 steps |
| CPU | ~13.5× parallel |
| disk | 97 GB for `depot_tools`, the checkout and `out/Domicile` |

On a tree already built at the pin:

| | |
|---|---|
| null build | 6–7s |
| apply the whole series, `autoninja chrome` | 65s |
| edit one series file, rebuild `chrome` | 13–14s |
