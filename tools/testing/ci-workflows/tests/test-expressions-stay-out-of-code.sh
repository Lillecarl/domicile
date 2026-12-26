#!/usr/bin/env bash
# Tests expressions-stay-out-of-code.ts, which lists every workflow
# expression outside the places it can't become code, against fixtures and
# this repository's workflows.
set -u

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"
CHECK="$HERE/expressions-stay-out-of-code.ts"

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
check() { bun "$CHECK" "$1" 2>&1 | LC_ALL=C sort; echo "exit ${PIPESTATUS[0]}"; }
fixture() { rm -rf "$WORK/wf" && mkdir "$WORK/wf" && cat >"$WORK/wf/w.yml"; }

expect "this repository's workflows keep expressions out of code" "exit 0" \
  "$(check "$ROOT/.github/workflows")"

# The `${{ }}` are the workflow's, not the shell's.
# shellcheck disable=SC2016
{
  fixture <<'YML'
on:
  workflow_call:
    inputs:
      a:
        default: ${{ github.ref }}
    outputs:
      b:
        description: ${{ github.ref }}
        value: ${{ jobs.c.outputs.d }}
jobs: {}
YML
  expect "it allows an expression in a called workflow's output value, and nowhere else in its triggers" \
    "w.yml on.workflow_call.inputs.a.default
w.yml on.workflow_call.outputs.b.description
exit 0" "$(check "$WORK/wf")"

  fixture <<'YML'
on: workflow_dispatch
run-name: ${{ inputs.x }}
concurrency:
  group: ${{ github.ref }}
env:
  RUNS: ${{ inputs.x }}
jobs:
  test:
    name: ${{ inputs.x }}
    if: ${{ inputs.x }}
    runs-on: ubuntu-latest
    timeout-minutes: ${{ inputs.x }}
    outputs:
      out: ${{ steps.a.outputs.b }}
    strategy:
      matrix:
        desktop: ${{ fromJSON(inputs.x) }}
        include:
          - os: ${{ inputs.x }}
    env:
      RUNS: ${{ inputs.x }}
    steps:
      - name: ${{ inputs.x }}
        if: ${{ inputs.x }}
        run: echo "$RUNS"
        env:
          RUNS: ${{ inputs.x }}
      - uses: Actions/Cache@v6
        with:
          KEY: ${{ inputs.x }}
      - uses: oven-sh/setup-bun@v2
        with:
          no-cache: ${{ inputs.x }}
  call:
    uses: ./.github/workflows/w.yml
    with:
      ref: ${{ inputs.x }}
YML
  expect "it allows expressions in names, conditions, matrices, known env names and data inputs" \
    "exit 0" "$(check "$WORK/wf")"

  fixture <<'YML'
on: workflow_dispatch
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: echo ${{ inputs.x }}
      - run: echo ${{ format('}}{0}', inputs.x) }}
      - run: echo hi
        shell: ${{ inputs.x }} {0}
      - run: echo hi
        working-directory: ${{ inputs.x }}
YML
  expect "it lists an expression in a script, shell or directory" \
    "w.yml test.steps.0.run
w.yml test.steps.1.run
w.yml test.steps.2.shell
w.yml test.steps.3.working-directory
exit 0" "$(check "$WORK/wf")"

  fixture <<'YML'
on: workflow_dispatch
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/github-script@v8
        with:
          script: console.log("${{ inputs.x }}")
      - uses: Actions/GitHub-Script/.@v8
        with:
          SCRIPT: ${{ inputs.x }}
      - uses: actions/github-script@v8
        with: ${{ fromJSON(inputs.x) }}
      - uses: actions/cache@v6
        with: ${{ fromJSON(inputs.x) }}
      - uses: actions/cache@v6
        with:
          ${{ 'key' }}: a
      - uses: docker://alpine
        with:
          entrypoint: ${{ inputs.x }}
YML
  expect "it lists github-script's inputs in any case and path, whole-mapping with, keys and docker" \
    "w.yml test.steps.0.with.script
w.yml test.steps.1.uses
w.yml test.steps.1.with.SCRIPT
w.yml test.steps.2.with
w.yml test.steps.3.with
w.yml test.steps.4.with.\${{ 'key' }}
w.yml test.steps.5.with.entrypoint
exit 0" "$(check "$WORK/wf")"

  fixture <<'YML'
on: workflow_dispatch
defaults:
  run:
    shell: ${{ inputs.x }}
env: ${{ fromJSON(inputs.x) }}
jobs:
  test:
    runs-on: ubuntu-latest
    defaults:
      run: ${{ fromJSON(inputs.x) }}
    env:
      BASH_ENV: ${{ inputs.x }}
      LD_PRELOAD: ${{ inputs.x }}
      ${{ insert }}: ${{ fromJSON(inputs.x) }}
    steps:
      - run: echo hi
        env: ${{ fromJSON(inputs.x) }}
      - run: echo hi
        env:
          NODE_OPTIONS: ${{ inputs.x }}
          path: ${{ inputs.x }}
          NIX_CONFIG: ${{ inputs.x }}
  other:
    runs-on: ubuntu-latest
    defaults:
      run:
        ${{ 'shell' }}: ${{ inputs.x }}
    steps:
      - run: echo hi
YML
  expect "it lists defaults, whole-mapping env, keys and env a shell or loader reads" \
    "w.yml defaults.run.shell
w.yml env
w.yml other.defaults.run.\${{ 'shell' }}
w.yml other.defaults.run.\${{ 'shell' }}
w.yml test.defaults.run
w.yml test.env.\${{ insert }}
w.yml test.env.\${{ insert }}
w.yml test.env.BASH_ENV
w.yml test.env.LD_PRELOAD
w.yml test.steps.0.env
w.yml test.steps.1.env.NIX_CONFIG
w.yml test.steps.1.env.NODE_OPTIONS
w.yml test.steps.1.env.path
exit 0" "$(check "$WORK/wf")"

  fixture <<'YML'
on: workflow_dispatch
jobs:
  test:
    runs-on: ${{ inputs.x }}
    container: ${{ inputs.x }}
    services:
      db:
        image: postgres
        options: ${{ inputs.x }}
    strategy:
      matrix: ${{ fromJSON(inputs.x) }}
    steps:
      - run: echo hi
  ${{ 'name' }}:
    runs-on: ubuntu-latest
    steps: ${{ fromJSON(inputs.x) }}
YML
  expect "it lists runners, containers, services, a whole matrix and expression jobs and steps" \
    "w.yml \${{ 'name' }}.steps
w.yml jobs.\${{ 'name' }}
w.yml test.container
w.yml test.runs-on
w.yml test.services.db.options
w.yml test.strategy.matrix
exit 0" "$(check "$WORK/wf")"

  fixture <<'YML'
on: workflow_dispatch
env:
  ACTIONS_ALLOW_UNSECURE_COMMANDS: ${{ inputs.x }}
jobs:
  test:
    runs-on: ubuntu-latest
    env:
      CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_RUNNER: ${{ inputs.x }}
      runs: ${{ inputs.x }}
    steps:
      - uses: changesets/action@v1
        with:
          version-script: ${{ inputs.x }}
      - uses: cachix/install-nix-action@v31
        with:
          extra_nix_config: ${{ inputs.x }}
      - uses: oven-sh/setup-bun@v2
        with:
          bun-download-url: ${{ inputs.x }}
      - uses: actions/setup-node@v6
        with:
          mirror: ${{ inputs.x }}
      - uses: someone/docker-action@v1
        with:
          entrypoint: ${{ inputs.x }}
          args: ${{ inputs.x }}
      - uses: ./actions/checkout
        with:
          ref: ${{ inputs.x }}
      - uses: actions/checkout/.@v6
        with:
          ref: ${{ inputs.x }}
      - uses: $/actions/checkout
      - uses: actions/checkout
      - uses: .github/actions/x@v1
      - uses: docker://alpine
      - uses: actions/checkout/../../../../domicile/domicile/x@v6
      - uses: actions/checkout\..\..\x@v6
      - uses: actions/checkout/./x@v6
      - uses: actions/checkout@../x
  remote:
    uses: someone/repo/.github/workflows/w.yml@main
    with:
      ref: ${{ inputs.x }}
YML
  expect "it lists env names and action inputs it doesn't know are data, remote workflows' inputs and local actions" \
    "w.yml env.ACTIONS_ALLOW_UNSECURE_COMMANDS
w.yml remote.with.ref
w.yml test.env.CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_RUNNER
w.yml test.env.runs
w.yml test.steps.0.with.version-script
w.yml test.steps.1.with.extra_nix_config
w.yml test.steps.11.uses
w.yml test.steps.12.uses
w.yml test.steps.13.uses
w.yml test.steps.14.uses
w.yml test.steps.2.with.bun-download-url
w.yml test.steps.3.with.mirror
w.yml test.steps.4.with.args
w.yml test.steps.4.with.entrypoint
w.yml test.steps.5.uses
w.yml test.steps.5.with.ref
w.yml test.steps.6.uses
w.yml test.steps.6.with.ref
w.yml test.steps.7.uses
w.yml test.steps.8.uses
w.yml test.steps.9.uses
exit 0" "$(check "$WORK/wf")"

  # A runner chosen by expression could put a pull request on a runner that
  # runs as the person, so only the exact routes in RUNS_ON pass.
  fixture <<'YML'
on: pull_request
jobs:
  trusted-or-sandbox:
    runs-on: ${{ (github.ref == 'refs/heads/main' && contains(fromJSON('["push", "schedule", "workflow_dispatch"]'), github.event_name)) && fromJSON('["self-hosted", "crux"]') || fromJSON('["self-hosted", "crux-pr"]') }}
    steps:
      - run: echo hi
  swapped:
    runs-on: ${{ (github.ref == 'refs/heads/main' && contains(fromJSON('["push", "schedule", "workflow_dispatch"]'), github.event_name)) && fromJSON('["self-hosted", "crux-pr"]') || fromJSON('["self-hosted", "crux"]') }}
    steps:
      - run: echo hi
  by-branch:
    runs-on: ${{ (github.head_ref == 'main') && fromJSON('["self-hosted", "crux"]') || fromJSON('["self-hosted", "crux-pr"]') }}
    steps:
      - run: echo hi
YML
  expect "runs-on takes only the routes it lists" \
    "w.yml by-branch.runs-on
w.yml swapped.runs-on
exit 0" "$(check "$WORK/wf")"

  # A plain self-hosted runner is fine only where every event is main's own:
  # anything but the sandbox's label may be a runner that runs as the person.
  fixture <<'YML'
on:
  pull_request:
  push:
    branches: [main]
jobs:
  plain:
    runs-on: [self-hosted, crux]
    steps:
      - run: echo hi
  light:
    runs-on: [self-hosted, crux-light]
    steps:
      - run: echo hi
  gpu:
    runs-on: [self-hosted, gpu]
    steps:
      - run: echo hi
  bare:
    runs-on: self-hosted
    steps:
      - run: echo hi
  labels:
    runs-on:
      labels: [self-hosted, crux]
    steps:
      - run: echo hi
  group:
    runs-on:
      group: anything
    steps:
      - run: echo hi
  sandbox:
    runs-on: [self-hosted, crux-pr]
    steps:
      - run: echo hi
  sandbox-labels:
    runs-on:
      labels: [self-hosted, crux-pr]
    steps:
      - run: echo hi
  hosted:
    runs-on: ubuntu-latest
    steps:
      - run: echo hi
  called:
    uses: ./.github/workflows/other.yml
YML
  expect "a pull request's workflow takes no runner that may run as the person" \
    "w.yml bare.runs-on may take a trusted runner
w.yml gpu.runs-on may take a trusted runner
w.yml group.runs-on may take a trusted runner
w.yml labels.runs-on may take a trusted runner
w.yml light.runs-on may take a trusted runner
w.yml plain.runs-on may take a trusted runner
exit 0" "$(check "$WORK/wf")"

  fixture <<'YML'
on:
  push:
    branches: [main]
    paths: [x]
  schedule:
    - cron: "0 0 * * *"
  workflow_dispatch:
jobs:
  plain:
    runs-on: [self-hosted, crux]
    steps:
      - run: echo hi
YML
  expect "main's pushes, schedules and dispatches may" "exit 0" "$(check "$WORK/wf")"

  fixture <<'YML'
on: push
jobs:
  plain:
    runs-on: [self-hosted, crux]
    steps:
      - run: echo hi
YML
  expect "a push to any branch may not" \
    "w.yml plain.runs-on may take a trusted runner
exit 0" "$(check "$WORK/wf")"

  fixture <<'YML'
on:
  push:
    paths: [docs/**]
jobs:
  plain:
    runs-on: [self-hosted, crux]
    steps:
      - run: echo hi
YML
  expect "a push filtered only by paths may not" \
    "w.yml plain.runs-on may take a trusted runner
exit 0" "$(check "$WORK/wf")"

  fixture <<'YML'
on:
  push: {}
jobs:
  plain:
    runs-on: [self-hosted, crux]
    steps:
      - run: echo hi
YML
  expect "an unfiltered push may not" \
    "w.yml plain.runs-on may take a trusted runner
exit 0" "$(check "$WORK/wf")"

  fixture <<'YML'
on:
  push:
    tags: [engine-v*]
jobs:
  plain:
    runs-on: [self-hosted, crux]
    steps:
      - run: echo hi
YML
  expect "a pushed tag, which can name any commit, may not" \
    "w.yml plain.runs-on may take a trusted runner
exit 0" "$(check "$WORK/wf")"
}

exit "$FAILED"
