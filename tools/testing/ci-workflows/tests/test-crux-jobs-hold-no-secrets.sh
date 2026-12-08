#!/usr/bin/env bash
# Checks that no job on our own runners reads a secret, holds a token that
# writes, or keeps git's credentials from its checkout.
#
# Crux runs every pull request's code, and what one run leaves there the next
# run meets. So a secret there is a secret every pull request can reach. See
# platform/core/engine/docs/BUILD-MACHINE.md#secrets-stay-off-crux.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
CHECK="$(dirname "$0")/crux-jobs-hold-no-secrets.ts"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILED=0
# What the check prints, then how it exited: a crash must not read as a pass.
check() { # dir
  bun "$CHECK" "$1"
  echo "exit $?"
}
expect() { # name wanted got
  if [ "$3" = "$2" ]; then
    printf '  ok    %s\n' "$1"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}

expect "no workflow here does" "exit 0" "$(check "$ROOT/.github/workflows")"

mkdir "$WORK/wf"
cat > "$WORK/wf/top-env.yml" <<'YML'
on: push
permissions: {contents: read}
env:
  LEAK: ${{ secrets.DOMICILE_BUILDS_TOKEN }}
jobs:
  build:
    runs-on: [self-hosted, crux]
    steps:
      - run: "true"
  hosted:
    runs-on: ubuntu-latest
    steps:
      - run: "true"
YML
cat > "$WORK/wf/writes.yml" <<'YML'
on: push
permissions: write-all
jobs:
  all:
    runs-on: [self-hosted, crux]
    steps:
      - run: "true"
  oidc:
    runs-on: [self-hosted, crux]
    permissions: {contents: read, id-token: write}
    steps:
      - run: "true"
  unset:
    runs-on: [self-hosted, crux]
    permissions:
    steps:
      - run: "true"
  hosted:
    runs-on: ubuntu-latest
    steps:
      - run: "true"
YML
cat > "$WORK/wf/labels.yml" <<'YML'
on: push
permissions: {contents: read}
jobs:
  list:
    runs-on:
      - self-hosted
      - crux
    env: {X: "${{ secrets.X }}"}
    steps:
      - run: "true"
  bare:
    runs-on: crux
    steps:
      - run: "${{ secrets['X'] }}"
  expression:
    runs-on: ${{ inputs.runner }}
    steps:
      - run: "${{ toJSON(SECRETS) }}"
  group:
    runs-on: {group: crux}
    steps:
      - run: "true"
YML
cat > "$WORK/wf/checkouts.yml" <<'YML'
on: push
permissions: {contents: read}
jobs:
  build:
    runs-on: [self-hosted, crux]
    steps:
      - uses: actions/checkout@v7
      - uses: actions/checkout@v7
        with:
          persist-credentials: true
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: actions/checkout@v7
        with:
          persist-credentials: "false"
      - uses: Actions/Checkout@v7
YML
cat > "$WORK/wf/fine.yml" <<'YML'
on: push
permissions: {contents: read}
jobs:
  build:
    runs-on: [self-hosted, crux]
    env: {GH_TOKEN: "${{ secrets.GITHUB_TOKEN }}"}
    steps:
      - run: "true"
  publish:
    runs-on: ubuntu-latest
    permissions: {contents: write}
    env: {X: "${{ secrets.X }}"}
    steps:
      - uses: actions/checkout@v7
YML
cat > "$WORK/wf/calls.yml" <<'YML'
on: push
permissions: {contents: read}
jobs:
  local:
    uses: ./.github/workflows/fine.yml
    secrets: inherit
  remote:
    uses: someone/else/.github/workflows/x.yml@v1
YML
cat > "$WORK/wf/defaults.yml" <<'YML'
on: push
jobs:
  build:
    runs-on: [self-hosted, crux]
    steps:
      - run: "true"
YML
cat > "$WORK/wf/benchmarks.yml" <<'YML'
on: push
permissions: {contents: read}
jobs:
  crux:
    runs-on: [self-hosted, crux]
    env:
      W: ${{ secrets.BENCH_SLACK_WORKSPACE }}
      C: ${{ secrets.BENCH_SLACK_COOKIE }}
    steps:
      - run: "true"
  hold:
    runs-on: [self-hosted, crux]
    env: {C: "${{ secrets.BENCH_SLACK_COOKIE }}"}
    steps:
      - run: "true"
YML
cat > "$WORK/wf/anchors.yml" <<'YML'
on: push
permissions: {contents: read}
x: &crux [self-hosted, crux]
jobs:
  build:
    runs-on: *crux
    steps:
      - run: "true"
YML
touch "$WORK/wf/other.yaml"
expect "it lists each secret, write, kept credential and what it can't read, on any runner of ours" \
  "other.yaml - a .yaml workflow, which this check doesn't read
anchors.yml - a YAML anchor, alias, tag or merge key, which GitHub doesn't expand like this check
benchmarks.yml hold reads a secret
calls.yml remote a reusable workflow this check doesn't read, someone/else/.github/workflows/x.yml@v1
checkouts.yml build 0: a checkout that keeps git's credentials
checkouts.yml build 1: a checkout that keeps git's credentials
checkouts.yml build 4: a checkout that keeps git's credentials
defaults.yml build names no permissions, so it gets the repository's default
labels.yml list reads a secret
labels.yml bare reads a secret
labels.yml expression reads a secret
top-env.yml build reads a secret
writes.yml all gets a token that writes *
writes.yml oidc gets a token that writes id-token
writes.yml unset gets a token that writes *
exit 0" \
  "$(check "$WORK/wf")"

exit "$FAILED"
