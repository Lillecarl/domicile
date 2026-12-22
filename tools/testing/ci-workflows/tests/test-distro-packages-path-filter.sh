#!/usr/bin/env bash
# Asserts which paths build the distribution packages on a pull request.
#
# The run takes about 35 runner-minutes. `distro/build.sh` takes only the
# engine and bun from the flake, so the other Nix files under `distro/` and
# the changelog cannot change a package. stable.yml builds and installs the
# packages of each commit it promotes, whatever it changed.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
WORKFLOW="$ROOT/.github/workflows/distro-packages.yml"

FAILED=0
# shellcheck source=tools/testing/ci-workflows/lib/path-filter.sh
. "$ROOT/tools/testing/ci-workflows/lib/path-filter.sh"

mapfile -t patterns < <(paths_for "$WORKFLOW" pull_request)

expect() { # starts|skips, path
  local got=skips
  [ -e "$ROOT/$2" ] || {
    printf '  FAIL  %s is not in the tree\n' "$2"
    FAILED=$((FAILED + 1))
    return
  }
  included "$2" "${patterns[@]}" && got=starts
  if [ "$got" = "$1" ]; then
    printf '  ok    %s %s\n' "$2" "$1"
  else
    printf '  FAIL  %s: wanted %s, got %s\n' "$2" "$1" "$got"
    FAILED=$((FAILED + 1))
  fi
}

for path in \
  distro/build.sh \
  distro/nfpm.yaml \
  distro/package.json \
  distro/nix/bun.nix \
  distro/nix/engine.nix \
  distro/tests/distro-packages-install.sh \
  flake.nix \
  flake.lock \
  platform/core/engine/engine-release.nix \
  .github/workflows/distro-packages.yml; do
  expect starts "$path"
done

for path in \
  distro/CHANGELOG.md \
  distro/nix/home-manager.nix \
  distro/nix/workspace.nix \
  distro/tests/nix/home-manager-module.nix \
  distro/tests/nix-home-manager-module.sh; do
  expect skips "$path"
done

exit $((FAILED > 0))
