#!/usr/bin/env bash
# Fails when a package's exports fall into groups that share no file, unless
# its package.json policy's `clusterReason` says why it is one package anyway,
# and when a package with a reason is one group now. See the README's "Clusters".
#
# Reads tracked files only, so untracked files cannot fail the run.
set -u

HERE="$(cd "$(dirname "$0")/.." && pwd)"
exec bun "$HERE/src/check-clusters.ts"
