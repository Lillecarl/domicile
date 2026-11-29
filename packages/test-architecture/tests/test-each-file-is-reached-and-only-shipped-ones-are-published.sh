#!/usr/bin/env bash
# Fails when a package has a source file that nothing reaches, or publishes
# one that only its tests reach. See the README's "Reach".
#
# Reads tracked files only, so untracked files cannot fail the run.
set -u

HERE="$(cd "$(dirname "$0")/.." && pwd)"
exec bun "$HERE/src/check-reach.ts"
