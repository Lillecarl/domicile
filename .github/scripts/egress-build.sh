#!/usr/bin/env bash
# Builds the commit checked out with no way out, and fails when the build
# tries one.
#
#   .github/scripts/egress-build.sh
#
# What the lockfiles name is fetched first, from the hosts listed here and
# with no install script run. Everything that runs code from the tree or its
# dependencies comes after, and may reach nothing: install scripts, the
# packages' builds, cargo's build scripts and proc macros. Only the website's
# build has hosts of its own. A host added here
# is one a build may talk to, so the security gate holds this file.
#
# `cargo check` runs the build scripts and proc macros a build does, in a
# fraction of the time. The nix builds aren't covered here: nix gives them no
# network.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
IN_BOX="$ROOT/.github/scripts/egress-box.sh"
BOX="$(mktemp -d)"
# A build can leave a directory nothing can be deleted from.
trap 'chmod -R u+rwX "$BOX" 2>/dev/null || true; rm -rf "$BOX"' EXIT

# The tracked files alone, so nothing the checkout left behind goes in, and
# nothing in the box can change the scripts running here.
mkdir "$BOX/tree"
git -C "$ROOT" archive HEAD | tar -x -C "$BOX/tree"

# `RUSTUP_TOOLCHAIN` keeps the runner's cargo whatever the tree names, and the
# telemetry settings keep turbo and next from reporting each run.
SETTINGS=(CI=1 RUSTUP_TOOLCHAIN=stable TURBO_TELEMETRY_DISABLED=1 NEXT_TELEMETRY_DISABLED=1)

echo "== fetch the JavaScript dependencies"
"$IN_BOX" "$BOX" registry.npmjs.org -- \
  env "${SETTINGS[@]}" bun install --frozen-lockfile --ignore-scripts

# crates.io's index and files, and GitHub for the smithay fork.
echo "== fetch the Rust dependencies"
"$IN_BOX" "$BOX" index.crates.io static.crates.io github.com -- \
  env "${SETTINGS[@]}" cargo fetch --locked

echo "== build the JavaScript packages"
"$IN_BOX" "$BOX" -- env "${SETTINGS[@]}" bash -euc '
  # Installed afresh from what was fetched, with the install scripts.
  find . -name node_modules -prune -exec rm -rf {} +
  bun install --frozen-lockfile
  bun run turbo run build prepare build:vite --output-logs=errors-only
'

# next bundles the website's fonts from Google Fonts. Run without turbo, which
# would keep the proxy's variables from it; the step above built what it needs.
echo "== build the website"
"$IN_BOX" "$BOX" fonts.googleapis.com fonts.gstatic.com -- \
  env "${SETTINGS[@]}" bun run --bun --cwd site build:next

echo "== build the Rust crates"
"$IN_BOX" "$BOX" -- \
  env "${SETTINGS[@]}" cargo check --offline --locked --workspace --all-targets
