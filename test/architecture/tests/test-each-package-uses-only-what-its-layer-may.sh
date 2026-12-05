#!/usr/bin/env bash
# Fails when a package is in no layer, uses a package its layer may not, or
# imports a workspace package its package.json does not list. The layers are
# in `layers.json` and each package's is in its package.json policy; see the
# README's "Layers".
#
# Reads tracked files only, so untracked files cannot fail the run.
set -u

HERE="$(cd "$(dirname "$0")/.." && pwd)"
exec bun "$HERE/src/check-layers.ts"
