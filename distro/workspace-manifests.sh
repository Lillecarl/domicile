#!/usr/bin/env bash
# Prints the manifest of every workspace package under <workspace>, one path
# per line, relative to it: what its root `package.json`'s `workspaces` globs
# name, as bun reads them.
#
#   distro/workspace-manifests.sh <bun> <workspace>
set -euo pipefail

[ "$#" -eq 2 ] || {
  echo "usage: workspace-manifests.sh <bun> <workspace>" >&2
  exit 2
}

cd "$2"
"$1" -e '
const { workspaces } = JSON.parse(require("node:fs").readFileSync("package.json", "utf8"));
const manifests = new Set();
for (const glob of workspaces) {
  for (const manifest of new Bun.Glob(`${glob}/package.json`).scanSync()) {
    manifests.add(manifest);
  }
}
for (const manifest of [...manifests].sort()) {
  console.log(manifest);
}
'
