#!/usr/bin/env bash
# Tests actions-are-pinned.ts, which lists every third-party Action not named
# by a commit SHA, against fixtures and this repository's workflows.
set -u

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"
CHECK="$HERE/actions-are-pinned.ts"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILED=0
expect() {
  if [ "$3" = "$2" ]; then
    printf '  ok    %s\n' "$1"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}
check() { bun "$CHECK" "$@" 2>&1; echo "exit ${PIPESTATUS[0]}"; }
fixture() { rm -rf "$WORK/wf" && mkdir "$WORK/wf" && cat >"$WORK/wf/w.yml"; }

# Every workflow, and every action of this repository's own wherever it is,
# as a workflow's `uses: ./…` runs whatever it names.
LISTED="$(git -C "$ROOT" ls-files -- ':(glob)**/action.yml' ':(glob)**/action.yaml')" ||
  { echo "  FAIL  can't list this repository's actions" >&2; exit 1; }
ACTIONS=()
[ -z "$LISTED" ] || mapfile -t ACTIONS <<<"$LISTED"
ACTIONS=("${ACTIONS[@]/#/$ROOT/}")
expect "this repository's workflows and actions pin every Action and image" "exit 0" \
  "$(check "$ROOT/.github/workflows" "${ACTIONS[@]}")"

fixture <<'YML'
on: push
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: ./.github/actions/local
      - uses: docker://alpine@sha256:0000000000000000000000000000000000000000000000000000000000000000
      - run: echo hi
  boxed:
    runs-on: ubuntu-latest
    container: debian:bookworm@sha256:1d04200c2ece1d4d75a2a6f8e11ebce7d86a2ae28b34bb2c9cbb3ee9f4953e75
    services:
      db:
        image: postgres@sha256:1111111111111111111111111111111111111111111111111111111111111111
    steps:
      - run: echo hi
  call:
    uses: ./.github/workflows/other.yml
YML
expect "a commit, a local action and digest-pinned images pass" "exit 0" \
  "$(check "$WORK/wf")"

fixture <<'YML'
on: push
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/cache/save@v6
      - uses: dtolnay/rust-toolchain@stable
      - uses: actions/checkout@3d3c42e5
      - uses: docker://alpine:3
  boxed:
    runs-on: ubuntu-latest
    container:
      image: debian:bookworm
    services:
      db: postgres:16
    steps:
      - run: echo hi
  call:
    uses: someone/repo/.github/workflows/x.yml@main
YML
expect "a tag, a branch, a short SHA, an image tag and a remote workflow are listed" \
  "w.yml build.steps[0] uses actions/checkout@v7, not a commit
w.yml build.steps[1] uses actions/cache/save@v6, not a commit
w.yml build.steps[2] uses dtolnay/rust-toolchain@stable, not a commit
w.yml build.steps[3] uses actions/checkout@3d3c42e5, not a commit
w.yml build.steps[4] uses docker://alpine:3, not a commit
w.yml boxed.container runs debian:bookworm, not a digest
w.yml boxed.services.db runs postgres:16, not a digest
w.yml call uses someone/repo/.github/workflows/x.yml@main, not a commit
exit 0" "$(check "$WORK/wf")"

mkdir -p "$WORK/a/setup" "$WORK/a/pinned" "$WORK/a/image"
cat >"$WORK/a/setup/action.yml" <<'YML'
runs:
  using: composite
  steps:
    - uses: actions/checkout@v7
    - run: echo hi
      shell: bash
YML
cat >"$WORK/a/pinned/action.yaml" <<'YML'
runs:
  using: docker
  image: Dockerfile
YML
cat >"$WORK/a/image/action.yml" <<'YML'
runs:
  using: docker
  image: docker://alpine:3
YML
expect "a composite action's steps and a docker action's image are checked" \
  "$WORK/a/setup/action.yml runs.steps[0] uses actions/checkout@v7, not a commit
$WORK/a/image/action.yml runs.image runs docker://alpine:3, not a digest
exit 0" "$(check "$WORK/a/setup/action.yml" "$WORK/a/pinned/action.yaml" "$WORK/a/image/action.yml")"

exit "$FAILED"
