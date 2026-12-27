#!/usr/bin/env bash
# Tests that no job holding a key in publish-packages.yml, changesets.yml or
# electron-surface.yml installs or runs a dependency, keeps git's credentials
# in its checkout, or takes an artifact by name.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
CHECK="$(dirname "$0")/publish-jobs-run-no-dependencies.ts"

FAILED=0
ok() { printf '  ok    %s\n' "$1"; }
fail() {
  printf '  FAIL  %s\n    %s\n' "$1" "$2"
  FAILED=$((FAILED + 1))
}

SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT

# A publishing job with one step, and what the check says of it.
says() { # step's yaml, expected
  printf 'jobs:\n  a:\n    environment: publish\n    steps:\n      - %s\n' "$1" >"$SCRATCH/w.yml"
  local got
  got="$(bun "$CHECK" "$SCRATCH/w.yml" 2>&1)"
  [ "$got" = "$2" ] && ok "\"$1\" gives \"$2\"" || fail "\"$1\" gives \"$2\"" "got: $got"
}
code="a 0: runs a dependency's code"
says "run: bun install --frozen-lockfile" "$code"
says "run: npm install -g npm@latest" "$code"
says "run: bun run turbo run build:publish" "$code"
says "run: node_modules/.bin/changeset tag" "$code"
says "run: .github/scripts/publish-packages.sh pack out" "$code"
says "run: .github/scripts/electron-surface-refresh.sh make out" "$code"
says "{ uses: changesets/action@abc, with: { version-script: bun run version-packages } }" "$code"
says "{ uses: changesets/action@abc, with: { version-script: .github/scripts/version-packages.sh apply out } }" ""
says "uses: actions/checkout@abc" "a 0: a checkout that keeps git's credentials"
says "{ uses: actions/checkout@abc, with: { persist-credentials: false } }" ""
says "run: .github/scripts/publish-packages.sh publish out" ""
says "{ uses: actions/download-artifact@abc, with: { name: a } }" \
  "a 0: an artifact of this run taken by name, which any job can upload"
says "{ uses: actions/download-artifact@abc, with: { name: a, run-id: '\${{ x || github.run_id }}' } }" \
  "a 0: an artifact of this run taken by name, which any job can upload"
says "{ uses: actions/download-artifact@abc, with: { artifact-ids: 1 } }" ""
says "{ uses: actions/download-artifact@abc, with: { name: a, run-id: '\${{ needs.b.outputs.run }}' } }" ""

for name in publish-packages changesets electron-surface; do
  found="$(bun "$CHECK" "$ROOT/.github/workflows/$name.yml" 2>&1)"
  [ -z "$found" ] &&
    ok "$name.yml's jobs with a key run no dependency's code" ||
    fail "$name.yml's jobs with a key run no dependency's code" "$found"
done

[ "$FAILED" -eq 0 ]
