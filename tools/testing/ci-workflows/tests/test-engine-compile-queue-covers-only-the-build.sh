#!/usr/bin/env bash
# Checks that engine.yml holds the `crux-compile` concurrency group only for
# the build.
#
# Holding it for checks, packaging and publishing made short builds wait behind
# long ones. The `build` job is in the group; the `engine` job (the required
# check name) runs the checks outside it in the same tree. The tree stays
# locked between the two jobs, and `drop-tree` releases it if the checks never
# finish.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
ENGINE="$ROOT/.github/workflows/engine.yml"
[ -f "$ENGINE" ] || { echo "no $ENGINE" >&2; exit 1; }

FAILED=0
ok() { printf '  ok    %s\n' "$1"; }
fail() {
  printf '  FAIL  %s\n    %s\n' "$1" "$2"
  FAILED=$((FAILED + 1))
}
has() { # what, pattern, text
  if printf '%s\n' "$3" | grep -qE -- "$2"; then
    ok "$1"
  else
    fail "$1" "no line matches: $2"
  fi
}
# Matches a whole literal line. GitHub's `cancelled()` is exempt from
# test-american-english.sh only when spelled literally, not escaped.
has_line() { # what, line, text
  if printf '%s\n' "$3" | grep -qxF -- "$2"; then
    ok "$1"
  else
    fail "$1" "no line is: $2"
  fi
}
lacks() { # what, pattern, text
  if printf '%s\n' "$3" | grep -qE -- "$2"; then
    fail "$1" "a line matches: $2"
  else
    ok "$1"
  fi
}

# One job's lines, comments out: from `  <job>:` to the next job.
job() { # name
  awk -v j="  $1:" '
    /^jobs:/ { in_jobs = 1; next }
    in_jobs && /^  [a-z][a-z-]*:[[:space:]]*$/ { inside = ($0 == j) }
    inside { print }' "$ENGINE" | grep -v '^[[:space:]]*#'
}

# The step of a job's lines that runs a command, from its `- name:` or `- uses:`
# to the next step.
step_running() { # job lines, pattern
  printf '%s\n' "$1" | awk -v p="$2" '
    /^      - / { if (hit) { exit } step = "" }
    { step = step $0 "\n" }
    $0 ~ p { hit = 1 }
    END { if (hit) { printf "%s", step } }'
}

# Where in a job's lines a pattern first matches, 0 if nowhere.
line_of() { # job lines, pattern
  printf '%s\n' "$1" | grep -nE -- "$2" | head -1 | cut -d: -f1 | grep . || echo 0
}

COMPILES='engine-build-in-shell\.sh|engine-build\.sh|engine-release-build\.sh|autoninja'

echo "the build job"
build="$(job build)"
has "engine.yml has a build job" '^  build:' "$build"
has "on crux, trusted or sandboxed" 'runs-on: \$\{\{ \(github\.ref == '"'"'refs/heads/main'"'"' && contains\(fromJSON\('"'"'\["push", "schedule", "workflow_dispatch"\]'"'"'\), github\.event_name\)\) && fromJSON\('"'"'\["self-hosted", "crux"\]'"'"'\) \|\| fromJSON\('"'"'\["self-hosted", "crux-pr"\]'"'"'\) \}\}' "$build"
has "that queues on the compile queue" "group: .*'crux-compile'" "$build"
has "and builds" '^      - name: Build$' "$build"
has "in a tree it takes" 'engine-tree-pool\.sh pick' "$build"
# The helper names a tree by its slot (tree-N) and answers a clone with the
# slot; the checkout is the slot's src, as the pool's trees are.
has "or, sandboxed, in the src of its pull request's clone" 'tree="\$\(domicile-sandbox clone "\$pin"\)/src"' "$build"
has "and on main lets the clones start from its tree's slot" \
  'domicile-sandbox snapshot "\$\(basename "\$\(dirname "\$CHROMIUM"\)"\)"' "$build"
has "and hands that tree on" \
  'chromium: \$\{\{ steps\.[a-z]+\.outputs\.chromium \}\}' "$build"
lacks "and runs no checks" 'test:engine|run-checks\.sh' "$build"
lacks "and publishes nothing" \
  'engine-release-(package|publish|repin)\.sh|engine-proof\.sh record' "$build"
# The build job keeps the tree locked on success, so no other run can reset it
# before the checks.
drop="$(step_running "$build" 'engine-tree-lock\.sh drop')"
has_line "drops the tree only if it failed or was canceled" \
  "        if: \${{ (failure() || cancelled()) && env.CHROMIUM != '' && env.CRUX_SANDBOX != 'true' }}" "$drop"
last="$(printf '%s\n' "$build" | awk '/^      - / { step = "" } { step = step $0 "\n" } END { printf "%s", step }')"
has "and drops the compile slot last" 'engine-compile-slot\.sh drop "\$LOCK_OWNER"' "$last"
has "from a step that runs whatever happened" 'if: \$\{\{ always\(\) \}\}' "$last"

echo "the engine job"
engine="$(job engine)"
has "is still called engine, the check name everything else knows" '^  engine:' "$engine"
has "needs the build" 'needs: \[gate, build\]' "$engine"
has "on crux, trusted or sandboxed" 'runs-on: \$\{\{ \(github\.ref == '"'"'refs/heads/main'"'"' && contains\(fromJSON\('"'"'\["push", "schedule", "workflow_dispatch"\]'"'"'\), github\.event_name\)\) && fromJSON\('"'"'\["self-hosted", "crux"\]'"'"'\) \|\| fromJSON\('"'"'\["self-hosted", "crux-pr"\]'"'"'\) \}\}' "$engine"
lacks "outside the compile queue" '^    concurrency:|crux-compile' "$engine"
lacks "without taking a tree of its own" \
  'engine-tree-pool\.sh pick|engine-tree-lock\.sh take' "$engine"
lacks "and compiles no Chromium" "$COMPILES" "$engine"
has "in the tree the build took" \
  'CHROMIUM: \$\{\{ needs\.build\.outputs\.chromium \}\}' "$engine"
# A skipped required check reads as passing, so a failed build must fail it.
has_line "runs whenever the build ran, so a red build is a red engine" \
  "    if: \${{ !cancelled() && needs.build.result != 'skipped' }}" "$engine"
has "and fails when the build did" "needs\\.build\\.result != 'success'" \
  "$(printf '%s\n' "$engine" | sed -n '/^    steps:/,/^      - uses:/p')"
holds="$(line_of "$engine" 'engine-tree-lock\.sh holds "\$CHROMIUM" "\$LOCK_OWNER"')"
checks="$(line_of "$engine" 'test:engine')"
if [ "$holds" -gt 0 ] && [ "$holds" -lt "$checks" ]; then
  ok "and makes sure it still holds the tree before checking it"
else
  fail "and makes sure it still holds the tree before checking it" \
    "holds at line $holds, the checks at line $checks"
fi
for what in 'test:engine' 'engine-release-package\.sh' 'check-the-packaged-release\.sh'; do
  has "runs $what" "$what" "$engine"
done
# Crux runs pull requests' code, so what needs a secret or writes is the
# release job's, off crux (BUILD-MACHINE.md#secrets-stay-off-crux).
for what in 'engine-release-publish\.sh' 'engine-release-repin\.sh' 'engine-proof\.sh record' 'secrets\.'; do
  lacks "and leaves $what to the release job" "$what" "$engine"
done
has "and hands the release on" 'name: engine-release$' "$engine"

echo "the release job"
release="$(job release)"
has "engine.yml has a release job" '^  release:' "$release"
has "after the checks" 'needs: \[gate, build, engine, checks\]' "$release"
has "only when they passed" "needs\\.engine\\.result == 'success' && (needs\\.checks\\.result == 'success' || needs\\.checks\\.result == 'skipped')" "$release"

echo "main's checks"
# A trusted runner runs as the person beside the trees main releases from, so
# main's guards, which no signature covers, run on the sandbox, in a clone of
# the snapshot the build took.
checks_job="$(job checks)"
has "engine.yml has a checks job" '^  checks:' "$checks_job"
has "for main's own runs, once the engine job packaged it" "if: .*needs\\.build\\.result == 'success' && needs\\.engine\\.result == 'success' && github\\.ref == 'refs/heads/main'" "$checks_job"
has "after the engine job" '^    needs: \[gate, build, engine\]$' "$checks_job"
has "on the sandbox" '^    runs-on: \[self-hosted, crux-pr\]$' "$checks_job"
has "in a clone of the build's snapshot" 'domicile-sandbox clone "\$pin" "\$SNAPSHOT"' "$checks_job"
has "runs test:engine" 'test:engine' "$checks_job"
has "and checks the packaged release" 'check-the-packaged-release\.sh' "$checks_job"
has "the trusted engine job checks the package only for a pull request" \
  "env\\.CRUX_SANDBOX == 'true'" "$(step_running "$engine" 'check-the-packaged-release\.sh')"
has "the trusted engine job runs them only for a pull request" \
  "if: \\$\\{\\{ env\\.CRUX_SANDBOX == 'true' \\}\\}" "$(step_running "$engine" 'test:engine')"
has "on GitHub's machines, not crux" 'runs-on: ubuntu-latest' "$release"
# Main's checks job runs code no signature covers after the engine job uploads
# the release, so what is published is pinned to what the engine job built.
has "fetches the release by the engine job's artifact id" \
  'artifact-ids: \$\{\{ needs\.engine\.outputs\.artifact \}\}' "$release"
lacks "never by name" '^          name: engine-release$' "$release"
has "and checks its hash against the engine job's" \
  'SHA256: \$\{\{ needs\.engine\.outputs\.sha256 \}\}' "$release"
hashed="$(line_of "$release" 'needs\.engine\.outputs\.sha256')"
published="$(line_of "$release" 'engine-release-publish\.sh')"
if [ "$hashed" -gt 0 ] && [ "$hashed" -lt "$published" ]; then
  ok "before it publishes"
else
  fail "before it publishes" "hash at line $hashed, publish at line $published"
fi
has "the engine job hashes the release itself" 'sha256: \$\{\{ steps\.hash\.outputs\.sha256 \}\}' "$engine"
for what in 'engine-release-publish\.sh' 'engine-release-repin\.sh' 'engine-proof\.sh record'; do
  has "runs $what" "$what" "$release"
done
has "drops the tree whatever happened" \
  'if: \$\{\{ always\(\)' "$(step_running "$engine" 'engine-tree-lock\.sh drop')"

echo "the job that drops a tree the checks never reached"
drop_tree="$(job drop-tree)"
has "engine.yml has a drop-tree job" '^  drop-tree:' "$drop_tree"
has "after both" 'needs: \[build, engine\]' "$drop_tree"
has "whenever the build took a tree and the checks did not finish" \
  "if: \\$\\{\\{ always\\(\\) && needs\\.build\\.outputs\\.chromium != '' && needs\\.engine\\.result != 'success' && github\\.ref == 'refs/heads/main' && contains\\(fromJSON\\('\\[\"push\", \"schedule\", \"workflow_dispatch\"\\]'\\), github\\.event_name\\) \\}\\}" \
  "$drop_tree"
has "on crux, trusted or sandboxed" 'runs-on: \$\{\{ \(github\.ref == '"'"'refs/heads/main'"'"' && contains\(fromJSON\('"'"'\["push", "schedule", "workflow_dispatch"\]'"'"'\), github\.event_name\)\) && fromJSON\('"'"'\["self-hosted", "crux"\]'"'"'\) \|\| fromJSON\('"'"'\["self-hosted", "crux-pr"\]'"'"'\) \}\}' "$drop_tree"
has "the build's tree" 'CHROMIUM: \$\{\{ needs\.build\.outputs\.chromium \}\}' "$drop_tree"
has "and drops it" 'engine-tree-lock\.sh drop "\$CHROMIUM" "\$LOCK_OWNER"' "$drop_tree"

echo "one owner across the jobs"
# The drop compares owners, so the three jobs must write the same one.
owners="$(grep -v '^[[:space:]]*#' "$ENGINE" | grep -c 'LOCK_OWNER:')"
if [ "$owners" = 1 ]; then
  ok "LOCK_OWNER is written once"
else
  fail "LOCK_OWNER is written once" "it is written $owners times"
fi
has "for the whole workflow" '^  LOCK_OWNER: engine\.yml run \$\{\{ github\.run_id \}\} attempt \$\{\{ github\.run_attempt \}\}$' \
  "$(awk '/^env:/ { inside = 1; next } inside && /^[^[:space:]]/ { inside = 0 } inside' "$ENGINE")"

if [ "$FAILED" -gt 0 ]; then
  echo "$FAILED failed"
  exit 1
fi
echo "all ok"
