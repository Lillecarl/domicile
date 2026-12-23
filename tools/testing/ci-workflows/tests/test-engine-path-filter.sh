#!/usr/bin/env bash
# Asserts which paths trigger `engine.yml`.
#
# `engine.yml` runs on `crux`, which has one job slot. An incremental build
# takes ~27m and a pin roll four hours, so the `paths:` filter decides what
# queues behind that slot. Both failure directions are checked:
#
#   - Too wide: a file the build never reads takes the slot.
#     `engine-release.nix` is generated and only names the published tarball;
#     the build applies `patches/` over `CHROMIUM_PIN` and ignores it.
#   - Too narrow: an engine source reaches main without the pixel guard. No
#     check goes red; the check just does not run.
#
# The exclusions are checked to be as narrow as they claim, and `nix-build.yml`
# is checked to have no filter, since it is the only check that resolves a
# repinned url and hash.
#
# GitHub filter rules: the last matching pattern wins, `!` negates, `*` stops
# at `/` and `**` does not. No assertion depends on whether `a/**/b` matches
# `a/b`, which GitHub leaves ambiguous.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
WORKFLOWS="$ROOT/.github/workflows"
ENGINE="$WORKFLOWS/engine.yml"
NIX_BUILD="$WORKFLOWS/nix-build.yml"
[ -f "$ENGINE" ] || { echo "no $ENGINE" >&2; exit 1; }
[ -f "$NIX_BUILD" ] || { echo "no $NIX_BUILD" >&2; exit 1; }

FAILED=0
ok() { printf '  ok    %s\n' "$1"; }
fail() {
  printf '  FAIL  %s\n    %s\n' "$1" "$2"
  FAILED=$((FAILED + 1))
}

# shellcheck source=tools/testing/ci-workflows/lib/path-filter.sh
. "$ROOT/tools/testing/ci-workflows/lib/path-filter.sh"

# Fails unless the path exists in the tree, so a rename that moves files out
# from under the filter fails here instead of passing against an invented path.
real() { # path
  [ -e "$ROOT/$1" ] || {
    fail "$1 is a file this repository has" \
      "it is not in the tree, so the assertion below about it proves nothing"
    return 1
  }
  return 0
}

triggers() { # label, path, pattern...
  local label="$1" path="$2"; shift 2
  if included "$path" "$@"; then
    ok "$label"
  else
    fail "$label" "$path matches no pattern, so a change to it would not be built"
  fi
}

does_not_trigger() { # label, path, pattern...
  local label="$1" path="$2"; shift 2
  if included "$path" "$@"; then
    fail "$label" "$path is included, so a change to it takes the crux slot for a build that cannot read it"
  else
    ok "$label"
  fi
}

echo "engine.yml"

push_paths="$(paths_for "$ENGINE" push)"
pr_paths="$(paths_for "$ENGINE" pull_request)"

if [ -n "$push_paths" ]; then
  ok "the push filter was read at all"
else
  fail "the push filter was read at all" \
    "on.push.paths in engine.yml is empty or unparsed; nothing below asserted anything"
  echo "$FAILED failed"
  exit 1
fi

# The push and pull_request lists must match, or whether a change is built
# depends on the event. GitHub does not resolve YAML anchors, so the list is
# written twice.
if [ "$push_paths" = "$pr_paths" ]; then
  ok "push and pull_request filter the same paths"
else
  fail "push and pull_request filter the same paths" \
    "the two lists differ, so whether a change is built depends on which event asked"
fi

# Read line by line instead of splitting on `IFS`: an unquoted expansion would
# glob the patterns against this checkout.
patterns=()
while IFS= read -r pattern; do
  patterns+=("$pattern")
done <<EOF
$push_paths
EOF

# --- too wide ---------------------------------------------------------------

does_not_trigger "a repin does not build the engine" \
  platform/core/engine/engine-release.nix "${patterns[@]}"

# The production engine's pin, committed to main after each official build.
# The build does not read it.
does_not_trigger "the official engine's repin does not build the engine" \
  platform/core/engine/engine-official.nix "${patterns[@]}"

# The version the website shows. The build reads `CHROMIUM_PIN`, not this.
real platform/core/engine/CHROMIUM_VERSION &&
  does_not_trigger "the pin's version does not build the engine" \
    platform/core/engine/CHROMIUM_VERSION "${patterns[@]}"

real platform/core/engine/upstream/setoverridechildpaintflags.md &&
  does_not_trigger "prose under the package does not build the engine" \
    platform/core/engine/upstream/setoverridechildpaintflags.md "${patterns[@]}"

# --- too narrow -------------------------------------------------------------

# `patches/` is what `apply.sh` feeds to `git am`.
patch="$(cd "$ROOT" && ls platform/core/engine/patches/*.patch 2>/dev/null | head -1)"
if [ -n "$patch" ]; then
  triggers "a patch builds the engine" "$patch" "${patterns[@]}"
else
  fail "a patch builds the engine" "no patches under platform/core/engine/patches"
fi

real platform/core/engine/CHROMIUM_PIN &&
  triggers "the Chromium pin builds the engine" \
    platform/core/engine/CHROMIUM_PIN "${patterns[@]}"

real platform/core/engine/build/apply.sh &&
  triggers "the apply script builds the engine" \
    platform/core/engine/build/apply.sh "${patterns[@]}"

source_file="$(cd "$ROOT" && find platform/core/engine/src -name '*.cc' | head -1)"
if [ -n "$source_file" ]; then
  triggers "a fork source file builds the engine" "$source_file" "${patterns[@]}"
else
  fail "a fork source file builds the engine" "no .cc under platform/core/engine/src"
fi

real .github/workflows/engine.yml &&
  triggers "the workflow builds the engine" \
    .github/workflows/engine.yml "${patterns[@]}"

# The job's steps are these scripts.
step_script="$(cd "$ROOT" && ls .github/scripts/engine-*.sh 2>/dev/null | head -1)"
if [ -n "$step_script" ]; then
  triggers "a step script builds the engine" "$step_script" "${patterns[@]}"
else
  fail "a step script builds the engine" "no .github/scripts/engine-*.sh"
fi

# The checks the job runs live in the package, and `test-runner`'s report
# runs them. Editing either changes what the job proves, so both must trigger
# it.
real platform/core/engine/scripts/run-checks.sh &&
  triggers "the engine's runner builds the engine" \
    platform/core/engine/scripts/run-checks.sh "${patterns[@]}"

real platform/core/engine/scripts/lib-engine-guard.sh &&
  triggers "the guard library builds the engine" \
    platform/core/engine/scripts/lib-engine-guard.sh "${patterns[@]}"

real tools/testing/runner/src/report.sh &&
  triggers "the report builds the engine" \
    tools/testing/runner/src/report.sh "${patterns[@]}"

# The package's own tests and every other check run on `ubuntu-latest` and
# must not take the `crux` slot.
real platform/core/engine/tests/test-annotate.sh &&
  does_not_trigger "an engine package test does not build the engine" \
    platform/core/engine/tests/test-annotate.sh "${patterns[@]}"

does_not_trigger "an unrelated check does not build the engine" \
  tools/testing/spelling/tests/test-american-english.sh "${patterns[@]}"

does_not_trigger "a nix check does not build the engine" \
  distro/tests/nix-the-shells-build.sh "${patterns[@]}"

# --- exactly as narrow as it says -------------------------------------------

# A path not in the tree: this checks the exclusion's shape. A widening to
# `!platform/core/engine/**/*.nix` would stop building any new .nix file
# under the package.
triggers "the exclusion is one generated file and not every .nix" \
  platform/core/engine/other.nix "${patterns[@]}"

# Catches a `!platform/core/engine/**` that would still pass the exclusion
# checks above.
triggers "the exclusions did not swallow the package" \
  platform/core/engine/scripts/build.sh "${patterns[@]}"

# --- the production build does not start itself ---------------------------

echo "engine-release.yml"

# The release workflow commits the official pin to main. If it ever runs on a
# branch push, that file must be excluded, or each release starts the next one.
RELEASE_FLOW="$WORKFLOWS/engine-release.yml"
release_branches="$(awk '
  /^on:/ { in_on = 1; next }
  in_on && /^[^[:space:]]/ { in_on = 0 }
  in_on && /^  push:/ { in_push = 1; next }
  in_on && /^  [^[:space:]]/ { in_push = 0 }
  in_push && /^    branches:/ { print }
' "$RELEASE_FLOW")"
release_patterns=()
while IFS= read -r pattern; do
  [ -n "$pattern" ] && release_patterns+=("$pattern")
done <<EOF
$(paths_for "$RELEASE_FLOW" push)
EOF
if [ -z "$release_branches" ]; then
  ok "landing the official pin does not start another release (no branch push)"
elif [ "${#release_patterns[@]}" -gt 0 ]; then
  does_not_trigger "landing the official pin does not start another release" \
    platform/core/engine/engine-official.nix "${release_patterns[@]}"
else
  fail "landing the official pin does not start another release" \
    "engine-release.yml runs on a branch push with no paths filter"
fi

# --- what makes excluding the pin safe --------------------------------------

# `nix build .#manganese .#simple` fetches the url and hash in
# `engine-release.nix`. It is the only check that resolves a repin, and main
# requires it, so no path may keep it from running.
echo "nix-build.yml"
for event in push pull_request; do
  if grep -qE "^  $event:\$" "$NIX_BUILD" && [ -z "$(paths_for "$NIX_BUILD" "$event")" ]; then
    ok "every $event runs nix-build.yml, unfiltered"
  else
    fail "every $event runs nix-build.yml, unfiltered" "its $event is filtered or gone"
  fi
done

# Neither does e2e.yml build the series, so it skips a series-only head, and
# runs on every pin file.
for flow in e2e; do
  echo "$flow.yml"
  file="$WORKFLOWS/$flow.yml"
  [ -f "$file" ] || { fail "$flow.yml is in the tree" "no $file"; continue; }

  if [ -z "$(paths_for "$file" push)" ] && grep -qE '^  push:$' "$file"; then
    ok "every push to main runs $flow.yml, unfiltered"
  else
    fail "every push to main runs $flow.yml, unfiltered" \
      "main's push is filtered or gone; it is the backstop for a pull request over GitHub's 300-file filter limit"
  fi

  flow_patterns=()
  while IFS= read -r pattern; do
    [ -n "$pattern" ] && flow_patterns+=("$pattern")
  done <<EOF
$(paths_for "$file" pull_request)
EOF
  if [ "${#flow_patterns[@]}" -eq 0 ]; then
    fail "$flow.yml's pull_request filter was read" \
      "it is empty or unparsed; nothing below asserted anything"
    continue
  fi

  for path in \
    platform/core/engine/engine-release.nix \
    platform/core/engine/engine-official.nix \
    platform/core/engine/engine-pin.nix \
    platform/core/engine/CHROMIUM_PIN \
    platform/core/engine/src/components/domicile/engine/domicile_engine.h \
    platform/core/engine/src/components/domicile/engine/domicile_engine_spike.h \
    platform/core/engine/tests/vm/touchscreen-on-a-tty.nix \
    platform/core/engine/build/apply.sh \
    platform/core/engine/package.json \
    distro/nix/package.nix \
    shells/manganese/shell/package.json \
    ".github/workflows/$flow.yml"; do
    real "$path" && triggers "$path starts $flow.yml" "$path" "${flow_patterns[@]}"
  done
  # A path not in the tree: the exclusions must not swallow new files beside
  # the series, such as another pin file.
  triggers "a new file beside the series starts $flow.yml" \
    platform/core/engine/other.nix "${flow_patterns[@]}"

  # The series itself, which only engine.yml builds. A fixed fork source
  # outside the re-included ABI directory, so the pick never depends on the
  # order `find` lists a directory in.
  for path in "$patch" platform/core/engine/src/components/domicile/renderer/context_bridge_unittest.cc; do
    [ -n "$path" ] || continue
    real "$path" || continue
    if included "$path" "${flow_patterns[@]}"; then
      fail "$path does not start $flow.yml" \
        "it is in the engine's series, so a series-only head would test the old engine again"
    else
      ok "$path does not start $flow.yml"
    fi
  done
done

if [ "$FAILED" -gt 0 ]; then
  echo "$FAILED failed"
  exit 1
fi
echo "all ok"
