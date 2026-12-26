#!/usr/bin/env bash
# A concurrency group holds one pending run, and a newer run evicts it. Checks
# publish-packages.yml never lets a push evict a release or a dry run, and
# never lets a push's alpha and a release publish to npm at once: pushes,
# releases and each dry run have their own run group, `publish` and a
# release's `release` job share a job group, and `publish` waits on
# `release-in-flight`, skipped while release-in-flight.sh names a run. And
# distro-packages.yml, which both call, groups each call by its caller's run.
# Also tests release-in-flight.sh against a fake `gh`.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SCRIPT="$ROOT/.github/scripts/release-in-flight.sh"
WORKFLOW="$ROOT/.github/workflows/publish-packages.yml"
[ -x "$SCRIPT" ] || { echo "no $SCRIPT" >&2; exit 1; }
command -v jq >/dev/null 2>&1 || { echo "  SKIP: no jq"; exit 77; }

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

# The workflow's concurrency groups and how `publish` is gated.
shape="$(cd "$ROOT/tools/testing/ci-workflows" && bun -e '
  import { parse } from "yaml";
  const w = parse(await Bun.file(process.argv[1]).text());
  console.log(JSON.stringify({
    run: w.concurrency, runName: w["run-name"],
    publish: { needs: w.jobs.publish.needs, if: w.jobs.publish.if, concurrency: w.jobs.publish.concurrency },
    release: w.jobs.release.concurrency,
    inFlight: { if: w.jobs["release-in-flight"].if, run: w.jobs["release-in-flight"].outputs.run },
  }));
' "$WORKFLOW")"
field() { jq -r "$1" <<<"$shape"; }

expect "pushes, releases and each dry run have their own run group" \
  "\${{ !inputs.release && 'publish-packages' || inputs.dry_run && format('publish-packages-dry-run-{0}', github.run_id) || 'publish-packages-release' }}" \
  "$(field .run.group)"
expect "no run is canceled in progress" false "$(field '.run["cancel-in-progress"]')"
expect "a dry run is named apart from a release" \
  "\${{ !inputs.release && github.event.head_commit.message || inputs.dry_run && 'Release dry run' || 'Release' }}" \
  "$(field .runName)"
expect "a push's alpha shares a job group with a release's npm publish" \
  "publish-packages-npm false" "$(field '.publish.concurrency | "\(.group) \(.["cancel-in-progress"])"')"
expect "a release's npm publish shares it, a dry run's waits on nothing" \
  "\${{ inputs.dry_run && format('publish-packages-npm-dry-run-{0}', github.run_id) || 'publish-packages-npm' }} false" \
  "$(field '.release | "\(.group) \(.["cancel-in-progress"])"')"
expect "a push's alpha is skipped while a release is in flight" \
  "release-in-flight,pack \${{ !inputs.release && needs.release-in-flight.outputs.run == '' }}" \
  "$(field '"\(.publish.needs | join(",")) \(.publish.if)"')"
expect "which release-in-flight.sh decides" \
  "\${{ !inputs.release }} \${{ steps.find.outputs.run }}" "$(field '"\(.inFlight.if) \(.inFlight.run)"')"
# Job and run groups share one namespace: a job in its own run's group waits
# on itself.
expect "a dry run's npm job group is not its run's" "" \
  "$(field 'select(.release.group == .run.group) | "same"')"
# distro-packages.yml, which a release and a dry run of one commit both call.
expect "a release's or dry run's package build is evicted by nothing" \
  "distro-packages-\${{ inputs.ref && format('{0}-{1}', inputs.ref, github.run_id) || github.ref }}" \
  "$(sed -n 's/^  group: //p' "$ROOT/.github/workflows/distro-packages.yml")"
grep -qF "run=\"\$(.github/scripts/release-in-flight.sh)\"" "$WORKFLOW"
expect "release-in-flight runs the script, failing with it" 0 "$?"

# release-in-flight.sh, against a fake `gh api <path> --jq <filter>` that
# answers from FAKE_GH_ANSWER, or fails without one.
mkdir "$WORK/bin"
cat >"$WORK/bin/gh" <<'GH'
#!/usr/bin/env bash
echo "$2" >>"$FAKE_GH_CALLS"
[ -s "$FAKE_GH_ANSWER" ] || exit 1
jq -r "$4" "$FAKE_GH_ANSWER"
GH
chmod +x "$WORK/bin/gh"
export PATH="$WORK/bin:$PATH" GITHUB_REPOSITORY=o/r FAKE_GH_CALLS="$WORK/calls" FAKE_GH_ANSWER="$WORK/answer"
runs() { printf '{"workflow_runs":[%s]}' "$1" >"$WORK/answer"; }
run() { printf '{"id":%s,"status":"%s","display_title":"%s"}' "$1" "$2" "$3"; }

runs "$(run 9 queued 'Release dry run'),$(run 8 in_progress Release),$(run 7 queued Release)"
expect "names the newest release queued or running, not a dry run" 8 "$("$SCRIPT")"
expect "asking for this workflow's dispatched runs" \
  "repos/o/r/actions/workflows/publish-packages.yml/runs?event=workflow_dispatch&per_page=100" "$(tail -1 "$WORK/calls")"
for status in waiting pending requested; do
  runs "$(run 6 "$status" Release)"
  expect "counts a release $status" 6 "$("$SCRIPT")"
done
runs "$(run 5 in_progress 'Publish packages')"
expect "counts a run it can't tell apart as a release" 5 "$("$SCRIPT")"
runs "$(run 4 completed Release),$(run 3 in_progress 'Release dry run')"
expect "names nothing for a finished release or a dry run" "" "$("$SCRIPT")"
runs ""
expect "names nothing with no runs" "" "$("$SCRIPT")"
: >"$WORK/answer"
"$SCRIPT" >/dev/null 2>&1
expect "fails when GitHub doesn't answer" 1 "$?"

exit "$FAILED"
