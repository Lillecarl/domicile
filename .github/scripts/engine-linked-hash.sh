#!/usr/bin/env bash
# Prints one hash over the binaries a build links, so a later job can tell
# whether it runs the same ones.
#
#   .github/scripts/engine-linked-hash.sh <out directory>
#
# engine.yml's build job prints it before snapshotting the tree, and the
# checks job prints it again in its clone of that snapshot. A missing binary
# fails rather than hashing as something.
set -euo pipefail

OUT="${1:?usage: $(basename "$0") <out directory>}"
for binary in chrome libdomicile_engine.so; do
  [ -f "$OUT/$binary" ] || { echo "::error::no $binary in $OUT" >&2; exit 1; }
done
(cd "$OUT" && sha256sum chrome libdomicile_engine.so) | sha256sum | cut -c1-64
