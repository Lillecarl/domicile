#!/usr/bin/env bash
# Checks that no job that can ship, write or holds a secret restores the
# Actions cache outside a pull request. Any job on main's ref can write main's cache,
# the security gate's job that parses pull requests' code among them, so what
# such a job restores could be anyone's.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
CHECK="$(dirname "$0")/privileged-jobs-restore-no-cache.ts"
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

mkdir -p "$WORK/wf"
cat > "$WORK/wf/publish.yml" <<'YML'
on: push
permissions: {contents: read}
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: Swatinem/rust-cache@v2
      - uses: swatinem/rust-cache@v2
      - uses: oven-sh/setup-bun@v2
      - uses: oven-sh/setup-bun@v2
        with:
          no-cache: true
      - uses: oven-sh/setup-bun@v2
        with:
          no-cache: ${{ github.event_name != 'pull_request' }}
      - uses: actions/setup-node@v7
      - uses: actions/setup-node@v7
        with:
          package-manager-cache: false
      - uses: actions/setup-go@v6
      - uses: DeterminateSystems/magic-nix-cache-action@v9
      - uses: ./.github/actions/local
      - uses: actions/checkout@v7
      - uses: actions/cache@v6
        if: github.event_name == 'pull_request'
      - uses: actions/cache/restore@v6
        if: github.event_name == 'pull_request' || github.ref == 'refs/heads/main'
      - uses: actions/cache/save@v6
  check:
    if: github.event_name == 'pull_request' && github.actor != 'x'
    runs-on: ubuntu-latest
    steps:
      - uses: Swatinem/rust-cache@v2
  ship:
    needs: build
    runs-on: ubuntu-latest
    environment: publish
    steps:
      - run: true
  called:
    uses: ./.github/workflows/called.yml
  remote:
    uses: someone/else/.github/workflows/x.yml@v1
YML
cat > "$WORK/wf/called.yml" <<'YML'
on: workflow_call
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Cache
        uses: actions/cache@v6
YML
# Each of these is privileged another way, with one restore. The `${{ }}` are
# the workflow's, not the shell's.
# shellcheck disable=SC2016
for how in \
  'oidc|permissions: {id-token: write}' \
  'write|permissions: {contents: write}' \
  'write-all|permissions: write-all' \
  "index|env: {X: \"\${{ secrets['X'] }}\"}" \
  'json|env: {X: "${{ toJSON(secrets) }}"}' \
  'case|env: {X: "${{ Secrets.X }}"}'
do
  printf 'on: push\n%s\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/cache@v6\n' \
    "${how#*|}" > "$WORK/wf/${how%%|*}.yml"
done
cat > "$WORK/wf/token-only.yml" <<'YML'
on: push
permissions: {contents: read}
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/cache@v6
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
YML
touch "$WORK/wf/other.yaml"
expect "it names each step that may restore, in a workflow that ships, writes or has a secret, or one it calls" \
  "other.yaml - a .yaml workflow, which this check doesn't read
called.yml build Cache: restores the Actions cache
case.yml test actions/cache@v6: restores the Actions cache
index.yml test actions/cache@v6: restores the Actions cache
json.yml test actions/cache@v6: restores the Actions cache
oidc.yml test actions/cache@v6: restores the Actions cache
publish.yml build Swatinem/rust-cache@v2: restores the Actions cache
publish.yml build swatinem/rust-cache@v2: restores the Actions cache
publish.yml build oven-sh/setup-bun@v2: restores bun's cache
publish.yml build actions/setup-node@v7: restores a package manager's cache
publish.yml build actions/setup-go@v6: an action this check doesn't know restores nothing
publish.yml build DeterminateSystems/magic-nix-cache-action@v9: an action this check doesn't know restores nothing
publish.yml build ./.github/actions/local: a local action, which this check doesn't read
publish.yml build actions/cache/restore@v6: restores the Actions cache
publish.yml remote a reusable workflow this check doesn't read, someone/else/.github/workflows/x.yml@v1
write-all.yml test actions/cache@v6: restores the Actions cache
write.yml test actions/cache@v6: restores the Actions cache
exit 0" \
  "$(check "$WORK/wf")"

# Conditions that only look as if they held a step to pull requests, and
# privilege spelled other ways.
mkdir "$WORK/tricks"
cat > "$WORK/tricks/conditions.yml" <<'YML'
on: push
permissions: {contents: read}
jobs:
  ship:
    if: ${{ github.event_name == 'push' && github.ref == 'refs/heads/main' }}
    runs-on: ubuntu-latest
    environment: prod
    steps:
      - run: true
  test:
    runs-on: ubuntu-latest
    steps:
      - name: Text around expressions
        uses: actions/cache@v6
        if: ${{ github.event_name == 'pull_request' && 'x' }} ${{ true }}
      - name: A block
        uses: actions/cache@v6
        if: |
          github.event_name == 'pull_request'
      - name: Held
        uses: actions/cache@v6
        if: ${{ github.event_name == 'pull_request' && github.actor != 'x' }}
YML
cat > "$WORK/tricks/no-permissions.yml" <<'YML'
on: push
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/cache@v6
  odd:
    uses: ./.github/workflows/../workflows/called.yml
YML
expect "it holds a step to pull requests only by a test that can't be true otherwise" \
  "conditions.yml test Text around expressions: restores the Actions cache
conditions.yml test A block: restores the Actions cache
no-permissions.yml test actions/cache@v6: restores the Actions cache
no-permissions.yml odd a reusable workflow this check doesn't read, ./.github/workflows/../workflows/called.yml
exit 0" \
  "$(check "$WORK/tricks")"

# A read-only caller whose artifacts a privileged callee ships; a secret
# behind a YAML escape; a permission that isn't read; a merge key; and what
# this check can't read.
mkdir "$WORK/more"
cat > "$WORK/more/caller.yml" <<'YML'
on: push
permissions: {contents: read}
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/cache@v6
        if: true
  ship:
    uses: ./.github/workflows/callee.yml
YML
cat > "$WORK/more/callee.yml" <<'YML'
on: workflow_call
permissions: {contents: read}
jobs:
  ship:
    runs-on: ubuntu-latest
    environment: publish
    steps:
      - run: true
YML
cat > "$WORK/more/escaped.yml" <<'YML'
on: push
permissions: {contents: read}
env: {X: "${{ \x73ecrets.X }}"}
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/cache@v6
YML
cat > "$WORK/more/admin.yml" <<'YML'
on: push
permissions: {contents: admin}
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/cache@v6
YML
cat > "$WORK/more/merged.yml" <<'YML'
on: push
permissions: {contents: read}
x: &steps {runs-on: ubuntu-latest}
jobs:
  test:
    <<: *steps
YML
cat > "$WORK/more/odd.yml" <<'YML'
on: push
jobs:
  list: [1]
  steps:
    steps: 1
  step:
    steps: [1, {uses: [1]}]
YML
expect "it reads privilege both ways along a call, in any spelling, and lists what it can't read" \
  "merged.yml - a YAML anchor, alias, tag or merge key, which GitHub doesn't expand like this check
admin.yml test actions/cache@v6: restores the Actions cache
caller.yml build actions/cache@v6: restores the Actions cache
escaped.yml test actions/cache@v6: restores the Actions cache
odd.yml list a job this check can't read
odd.yml steps steps this check can't read
odd.yml step 0: a step this check can't read
odd.yml step 1: a step this check can't read
exit 0" \
  "$(check "$WORK/more")"

# A pull request's run restores its base's cache, so only an unprivileged one
# may; and the runner reads `with` keys ignoring case.
mkdir "$WORK/pr"
cat > "$WORK/pr/writes.yml" <<'YML'
on: pull_request
permissions: {contents: write}
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/cache@v6
        if: github.event_name == 'pull_request'
  held:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/cache@v6
  read:
    if: github.event_name == 'pull_request'
    permissions: {contents: read}
    runs-on: ubuntu-latest
    steps:
      - uses: actions/cache@v6
YML
cat > "$WORK/pr/secret.yml" <<'YML'
on: pull_request
permissions: {contents: read}
jobs:
  test:
    runs-on: ubuntu-latest
    environment: prod
    steps:
      - uses: actions/cache@v6
        if: github.event_name == 'pull_request'
        env: {X: "${{ secrets.X }}"}
YML
cat > "$WORK/pr/crux.yml" <<'YML'
on: pull_request
permissions: {contents: read}
jobs:
  test:
    if: github.event_name == 'pull_request'
    runs-on: [self-hosted, crux]
    environment: publish
    steps:
      - uses: actions/cache@v6
YML
cat > "$WORK/pr/null.yml" <<'YML'
on: pull_request
permissions: {contents: read}
jobs:
  test:
    if: github.event_name == 'pull_request'
    permissions:
    runs-on: ubuntu-latest
    environment: publish
    steps:
      - uses: actions/cache@v6
YML
cat > "$WORK/pr/bun.yml" <<'YML'
on: pull_request
permissions: {contents: write}
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: oven-sh/setup-bun@v2
        with:
          no-cache: ${{ github.event_name != 'pull_request' }}
YML
cat > "$WORK/pr/case.yml" <<'YML'
on: push
permissions: {contents: write}
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/setup-node@v7
        with:
          package-manager-cache: false
          Cache: npm
      - uses: actions/setup-node@v7
        with:
          Package-Manager-Cache: false
      - uses: oven-sh/setup-bun@v2
        with:
          No-Cache: true
YML
expect "it holds a step to a pull request's run only where that run is unprivileged, and reads inputs ignoring case" \
  "bun.yml test oven-sh/setup-bun@v2: restores bun's cache
case.yml test actions/setup-node@v7: restores a package manager's cache
crux.yml test actions/cache@v6: restores the Actions cache
null.yml test actions/cache@v6: restores the Actions cache
secret.yml test actions/cache@v6: restores the Actions cache
writes.yml test actions/cache@v6: restores the Actions cache
writes.yml held actions/cache@v6: restores the Actions cache
writes.yml read actions/cache@v6: restores the Actions cache
exit 0" \
  "$(check "$WORK/pr")"

# A pull request's run takes in what it calls, either way along a call; and
# our own runners keep what they ran.
mkdir "$WORK/calls"
cat > "$WORK/calls/caller.yml" <<'YML'
on: pull_request
permissions: {contents: read}
jobs:
  build:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/cache@v6
  ship:
    uses: ./.github/workflows/on-crux.yml
  remote:
    if: github.event_name == 'pull_request'
    uses: someone/else/.github/workflows/x.yml@v1
YML
cat > "$WORK/calls/on-crux.yml" <<'YML'
on: workflow_call
permissions: {contents: read}
jobs:
  ship:
    runs-on: [self-hosted, crux]
    steps:
      - run: true
YML
cat > "$WORK/calls/writer.yml" <<'YML'
on: pull_request
permissions: {contents: write}
jobs:
  push:
    runs-on: ubuntu-latest
    steps:
      - run: true
  build:
    uses: ./.github/workflows/callee.yml
YML
cat > "$WORK/calls/callee.yml" <<'YML'
on: workflow_call
permissions: {contents: read}
jobs:
  test:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/cache@v6
YML
cat > "$WORK/calls/full-name.yml" <<'YML'
on: pull_request
permissions: {contents: read}
jobs:
  test:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/cache@v6
  call:
    uses: cprussin/domicile/.github/workflows/callee.yml@0000000000000000000000000000000000000000
YML
cat > "$WORK/calls/remote-on-push.yml" <<'YML'
on: push
permissions: {contents: read}
jobs:
  call:
    uses: someone/else/.github/workflows/x.yml@v1
YML
cat > "$WORK/calls/crux.yml" <<'YML'
on: push
permissions: {contents: read}
jobs:
  test:
    runs-on: [self-hosted, crux]
    steps:
      - uses: actions/cache@v6
YML
expect "it reads a pull request's run across its calls, and counts our own runners as privileged" \
  "callee.yml test actions/cache@v6: restores the Actions cache
caller.yml build actions/cache@v6: restores the Actions cache
caller.yml remote a reusable workflow this check doesn't read, someone/else/.github/workflows/x.yml@v1
crux.yml test actions/cache@v6: restores the Actions cache
full-name.yml test actions/cache@v6: restores the Actions cache
full-name.yml call a reusable workflow this check doesn't read, cprussin/domicile/.github/workflows/callee.yml@0000000000000000000000000000000000000000
remote-on-push.yml call a reusable workflow this check doesn't read, someone/else/.github/workflows/x.yml@v1
exit 0" \
  "$(check "$WORK/calls")"

# Every spelling of a merge key Bun expands, and anchors and aliases alone.
mkdir "$WORK/anchors"
cat > "$WORK/anchors/flow.yml" <<'YML'
on: push
permissions: {contents: read}
x: &pr {if: "github.event_name == 'pull_request'"}
jobs:
  test: {runs-on: ubuntu-latest, environment: publish, steps: [{<<: *pr, uses: actions/cache@v6}]}
YML
cat > "$WORK/anchors/quoted.yml" <<'YML'
on: push
x: &pr {runs-on: ubuntu-latest}
jobs:
  test:
    "<<": *pr
YML
cat > "$WORK/anchors/tagged.yml" <<'YML'
on: push
x: &pr {runs-on: ubuntu-latest}
jobs:
  test:
    !!merge <<: *pr
YML
cat > "$WORK/anchors/complex.yml" <<'YML'
on: push
x: &pr {runs-on: ubuntu-latest}
jobs:
  test:
    ? <<
    : *pr
YML
cat > "$WORK/anchors/spaced.yml" <<'YML'
on: push
x: &pr {runs-on: ubuntu-latest}
jobs:
  test:
    steps:
      -   <<: *pr
YML
cat > "$WORK/anchors/alias.yml" <<'YML'
on: push
x: &pr ubuntu-latest
jobs:
  test:
    runs-on: *pr
    steps: [{run: "true"}]
YML
cat > "$WORK/anchors/anchor.yml" <<'YML'
on: push
jobs:
  test: &pr
    runs-on: ubuntu-latest
    steps: [{run: "true"}]
YML
cat > "$WORK/anchors/inline.yml" <<'YML'
on: push
permissions: {contents: read}
jobs:
  test:
    runs-on: ubuntu-latest
    environment: publish
    steps:
      - !!merge <<: {if: "github.event_name == 'pull_request'"}
        uses: actions/cache@v6
YML
cat > "$WORK/anchors/verbatim.yml" <<'YML'
on: push
permissions: {contents: read}
jobs:
  test:
    runs-on: ubuntu-latest
    environment: publish
    steps:
      - !<tag:yaml.org,2002:merge> <<: {if: "github.event_name == 'pull_request'"}
        uses: actions/cache@v6
YML
cat > "$WORK/anchors/plain.yml" <<'YML'
on: push
permissions: {contents: read}
jobs:
  test:
    runs-on: ubuntu-latest
    steps: [{run: "a <<: b"}]
YML
expect "it lists every anchor, alias and merge key, however spelled" \
  "$(for f in flow quoted tagged complex spaced alias anchor inline verbatim; do
    echo "$f.yml - a YAML anchor, alias, tag or merge key, which GitHub doesn't expand like this check"
  done | sort)
exit 0" \
  "$(check "$WORK/anchors" | grep -v 'restores the Actions cache' | sort | sed '/^exit/d'; echo "exit 0")"

exit "$FAILED"
