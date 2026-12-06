#!/usr/bin/env bash
# Tests that each push to main adds its build to Domicile's Nix cache, so a
# pull request that leaves the Rust alone substitutes the compositor's release
# build instead of repeating it, and that no pull request's run can write the
# cache.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
NIX_BUILD="$ROOT/.github/workflows/nix-build.yml"
[ -f "$NIX_BUILD" ] || { echo "no $NIX_BUILD" >&2; exit 1; }

FAILED=0
ok() { printf '  ok    %s\n' "$1"; }
fail() {
  printf '  FAIL  %s\n    %s\n' "$1" "$2"
  FAILED=$((FAILED + 1))
}

# Prints each `jobs:` entry that calls nix-cache.yml, without comments, each
# followed by a line holding only `--`. Jobs are indented two spaces, their
# keys four.
cache_jobs() {
  awk '
    function flush() { if (calls) printf "%s--\n", job; job = ""; calls = 0 }
    /^jobs:/ { in_jobs = 1; next }
    in_jobs && /^[^[:space:]]/ { in_jobs = 0 }
    !in_jobs || /^[[:space:]]*#/ { next }
    /^  [^[:space:]]/ { flush() }
    { job = job $0 "\n" }
    /^    uses: \.\/\.github\/workflows\/nix-cache\.yml[[:space:]]*$/ { calls = 1 }
    END { flush() }
  ' "$NIX_BUILD"
}

echo "main fills the Nix cache"

JOBS="$(cache_jobs)"
count="$(grep -cx -- '--' <<<"$JOBS")"
JOB="${JOBS%--*}"
if [ "$count" -eq 1 ]; then
  ok "nix-build.yml calls nix-cache.yml"
else
  fail "nix-build.yml calls nix-cache.yml" \
    "$count jobs in it use ./.github/workflows/nix-cache.yml, not one, so the checks below would miss the rest"
fi

if grep -qx "    if: github.event_name == 'push'" <<<"$JOB"; then
  ok "only for a push, which nix-build.yml takes only on main"
else
  fail "only for a push, which nix-build.yml takes only on main" \
    "the job's if: is not github.event_name == 'push': $(grep '^    if:' <<<"$JOB")"
fi

if grep -qx '      ref: ${{ github.sha }}' <<<"$JOB"; then
  ok "for the commit pushed"
else
  fail "for the commit pushed" "its ref: is not \${{ github.sha }}"
fi

# The `if:` is only as good as the push trigger it relies on: main, and no
# tags or other branches.
push="$(awk '/^on:/ { on = 1; next } /^[^[:space:]]/ { on = 0; push = 0 }
  on && /^  push:/ { push = 1; next } on && /^  [^[:space:]]/ { push = 0 }
  push && !/^[[:space:]]*(#|$)/ { print }' "$NIX_BUILD")"
if [ "$push" = "    branches: [main]" ]; then
  ok "nix-build.yml takes pushes to main alone"
else
  fail "nix-build.yml takes pushes to main alone" "its push: takes: ${push:-everything}"
fi

exit $((FAILED > 0))
