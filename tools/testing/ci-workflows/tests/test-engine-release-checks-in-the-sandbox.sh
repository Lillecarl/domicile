#!/usr/bin/env bash
# Asserts engine-release.yml checks its packaged release on the sandbox, and
# publishes only the tarball its trusted release job built.
#
# The trusted runners run as the person, so the guard and the compositor it
# builds, code no signature covers, run on `crux-pr`. That job runs after the
# release job uploads the release and could overwrite the artifact, so the
# publish job fetches it by the release job's artifact id and checks it
# against the release job's hash.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
WORKFLOW="$ROOT/.github/workflows/engine-release.yml"
[ -f "$WORKFLOW" ] || { echo "no $WORKFLOW" >&2; exit 1; }

FAILED=0
ok() { printf '  ok    %s\n' "$1"; }
fail() {
  printf '  FAIL  %s\n    %s\n' "$1" "$2"
  FAILED=$((FAILED + 1))
}
has() { # name, pattern, text
  if printf '%s\n' "$3" | grep -qE -- "$2"; then ok "$1"; else fail "$1" "no line matches: $2"; fi
}
lacks() { # name, pattern, text
  if printf '%s\n' "$3" | grep -qE -- "$2"; then fail "$1" "a line matches: $2"; else ok "$1"; fi
}
line_of() { # text, pattern
  printf '%s\n' "$1" | grep -nE -- "$2" | head -1 | cut -d: -f1 | grep . || echo 0
}

# A job's lines, comments removed.
job() { # name
  awk -v j="  $1:" '
    /^jobs:/ { in_jobs = 1; next }
    in_jobs && /^  [a-z][a-z-]*:[[:space:]]*$/ { inside = ($0 == j) }
    inside { print }' "$WORKFLOW" | grep -v '^[[:space:]]*#'
}

echo "the release job"
release="$(job release)"
has "builds on a trusted runner" '^    runs-on: \[self-hosted, crux\]$' "$release"
lacks "and runs no guard" 'run-checks\.sh|check-the-packaged-release\.sh|cargo build' "$release"
has "hashes the release itself" 'sha256: \$\{\{ steps\.hash\.outputs\.sha256 \}\}' "$release"
has "and names its artifact" 'artifact: \$\{\{ steps\.upload\.outputs\.artifact-id \}\}' "$release"

echo "the checks job"
checks="$(job checks)"
has "engine-release.yml has a checks job" '^  checks:' "$checks"
has "after the release job" '^    needs: release$' "$checks"
has "on the sandbox" '^    runs-on: \[self-hosted, crux-pr\]$' "$checks"
has "as the sandbox" 'CRUX_SANDBOX: "true"' "$checks"
has "fetches the release by id" 'artifact-ids: \$\{\{ needs\.release\.outputs\.artifact \}\}' "$checks"
has "and checks the packaged release" 'check-the-packaged-release\.sh' "$checks"
lacks "holding no secret" 'secrets\.' "$checks"

echo "the publish job"
publish="$(job publish)"
has "after the checks" '^    needs: \[release, checks\]$' "$publish"
has "on GitHub's machines" '^    runs-on: ubuntu-latest$' "$publish"
has "fetches the release by the release job's artifact id" \
  'artifact-ids: \$\{\{ needs\.release\.outputs\.artifact \}\}' "$publish"
lacks "never by name" '^          name: engine-release$' "$publish"
has "and checks its hash against the release job's" \
  'SHA256: \$\{\{ needs\.release\.outputs\.sha256 \}\}' "$publish"
hashed="$(line_of "$publish" 'needs\.release\.outputs\.sha256')"
published="$(line_of "$publish" 'engine-release-publish\.sh')"
if [ "$hashed" -gt 0 ] && [ "$hashed" -lt "$published" ]; then
  ok "before it publishes"
else
  fail "before it publishes" "hash at line $hashed, publish at line $published"
fi

if [ "$FAILED" -gt 0 ]; then
  echo "$FAILED failed"
  exit 1
fi
