#!/usr/bin/env bash
# Builds what `distro/stage.sh` takes from a checkout: the packages the shell
# builder links, and the shells and apps Domicile ships.
#
#   distro/build-workspace.sh
#
# Run in a checkout after `bun install`. `distro/build.sh` and the flake's
# `.#domicile` (`distro/nix/package.nix`) both run it.
set -euo pipefail

cd "$(dirname "$0")/.."

# `CI` stops turbo's `//#build:install-modules` from installing again.
export CI=1 TURBO_TELEMETRY_DISABLED=1
bun run turbo run prepare build \
  --filter "@domicile-desktop/manganese..." --no-daemon
bun run turbo build:vite --no-daemon \
  --filter ./shells/manganese/shell \
  --filter ./shells/simple \
  --filter ./shells/splash \
  --filter ./apps/history \
  --filter ./apps/settings
