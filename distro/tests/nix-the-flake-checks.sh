#!/usr/bin/env bash
# Runs `nix flake check`, which evaluates every output the flake declares.
#
# The flake holds no checks of its own: each lives in the package it tests.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
. "$ROOT/distro/lib/nix-check.sh"
require_nix
cd "$ROOT"

nix flake check --print-build-logs
