#!/usr/bin/env bash
# Tests that a security gate pass never outlives the main it was judged
# against. When main moves, every open pull request is marked pending, those
# landing are judged again, and a verdict judged against an older main is not posted.
# What the jobs' scripts do is tested beside them, in tools/security-gate/tests/.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
GATE="$ROOT/.github/workflows/security-gate.yml"
[ -f "$GATE" ] || { echo "no $GATE" >&2; exit 1; }

FAILED=0
ok() { printf '  ok    %s\n' "$1"; }
fail() {
  printf '  FAIL  %s\n    %s\n' "$1" "$2"
  FAILED=$((FAILED + 1))
}
# The lines of one top-level job, comments dropped.
job() {
  awk -v name="$1" '
    /^[[:space:]]*#/ { next }
    /^  [A-Za-z0-9_-]+:/ { inside = ($0 == "  " name ":") }
    inside { print }
  ' "$GATE"
}
has() { grep -qF -- "$2" <<<"$1"; }

echo "the gate rechecks when main moves"

if awk '/^on:/ { on = 1; next } /^[^ ]/ { on = 0 } on' "$GATE" |
  tr -d ' ' | tr '\n' ' ' | grep -q 'push: branches:\[main\]'; then
  ok "a push to main runs the gate"
else
  fail "a push to main runs the gate" "no 'push: branches: [main]' under on:"
fi

RECHECK="$(job recheck)"
if [ "$(grep -E '^    if:' <<<"$RECHECK")" = "    if: github.event_name == 'push' || github.event_name == 'schedule'" ]; then
  ok "recheck runs for a push to main and the schedule, and nothing else"
else
  fail "recheck runs for a push to main and the schedule, and nothing else" "its if: is something else"
fi
# What recheck does is tools/security-gate/scripts/recheck.sh's, tested by
# tools/security-gate/tests/test-recheck.sh.
if has "$RECHECK" "run: tools/security-gate/scripts/recheck.sh" &&
  has "$RECHECK" "sparse-checkout: tools/security-gate/scripts/recheck.sh" &&
  has "$RECHECK" "persist-credentials: false"; then
  ok "recheck runs main's own script, and nothing else from the checkout"
else
  fail "recheck runs main's own script, and nothing else from the checkout" "not a sparse checkout of the script"
fi
if [ "$(grep -c 'create-github-app-token' <<<"$RECHECK")" = 1 ] &&
  has "$RECHECK" 'APP_TOKEN: ${{ steps.app.outputs.token }}' &&
  has "$RECHECK" 'GH_TOKEN: ${{ github.token }}'; then
  ok "recheck holds with the app's token and lists runs with GITHUB_TOKEN"
else
  fail "recheck holds with the app's token and lists runs with GITHUB_TOKEN" "its tokens aren't the app's and GITHUB_TOKEN"
fi
if has "$RECHECK" "group: security-gate-recheck" &&
  has "$RECHECK" "cancel-in-progress: \${{ github.event_name == 'push' }}"; then
  ok "a push to main cancels the recheck of an older main"
else
  fail "a push to main cancels the recheck of an older main" "recheck's concurrency doesn't cancel for a push"
fi

# Every pull request held is judged in one job without the key, and only its
# failures are posted from it: each pass is judged again in a run of its own.
REJUDGE="$(job rejudge)"
if has "$REJUDGE" "needs: recheck" && has "$REJUDGE" "tools/security-gate/scripts/judge.sh" &&
  ! has "$REJUDGE" "environment:" && ! has "$REJUDGE" "secrets." &&
  has "$REJUDGE" '[ "$tip" = "$GITHUB_SHA" ] || break'; then
  ok "rejudge judges every pull request held, without the key, until main moves on"
else
  fail "rejudge judges every pull request held, without the key, until main moves on" "rejudge isn't keyless, or doesn't use judge.sh, or doesn't stop"
fi
REPOST="$(job repost)"
if has "$REPOST" "needs: rejudge" && has "$REPOST" "run: tools/security-gate/scripts/post.sh --confirm-passes" &&
  has "$REPOST" "sparse-checkout: tools/security-gate/scripts/post.sh"; then
  ok "repost posts only failures, and has each pass judged again on its own"
else
  fail "repost posts only failures, and has each pass judged again on its own" "repost doesn't run post.sh --confirm-passes from a sparse checkout"
fi
if awk '/^on:/ { on = 1; next } /^[^ ]/ { on = 0 } on' "$GATE" | grep -q '^  schedule:'; then
  ok "a push to main that started no recheck is rechecked on a schedule"
else
  fail "a push to main that started no recheck is rechecked on a schedule" "no schedule"
fi
# The sweep finds a pull request's run by its title.
RUN_NAME="$(grep -A1 '^run-name:' "$GATE" | tail -1)"
if has "$RUN_NAME" "inputs.pull-request" && has "$RUN_NAME" "github.event.issue.number" &&
  has "$RUN_NAME" "github.event.workflow_run.head_sha"; then
  ok "each run is named for its pull request or head"
else
  fail "each run is named for its pull request or head" "run-name doesn't name them"
fi

RUN="$(job run)"
JUDGE="$(cat "$ROOT/tools/security-gate/scripts/judge.sh")"
if has "$RUN" "tools/security-gate/scripts/judge.sh" && has "$JUDGE" "skip ci" &&
  has "$JUDGE" "skip-checks" && has "$JUDGE" ".title, .body"; then
  ok "a pull request whose commits, title or body skip CI never passes"
else
  fail "a pull request whose commits, title or body skip CI never passes" "run doesn't fail a skip directive"
fi
TRIGGER="$ROOT/.github/workflows/security-gate-trigger.yml"
if grep -qE '^ +types: \[.*edited' "$TRIGGER"; then
  ok "an edited title or base runs the gate"
else
  fail "an edited title or base runs the gate" "the trigger doesn't run on edited"
fi
if has "$JUDGE" '[ "$base" != "$(git rev-parse HEAD)" ]'; then
  ok "a run judges only against the main its rules came from"
else
  fail "a run judges only against the main its rules came from" "run doesn't compare the fetched base with its checkout"
fi
if has "$RUN" 'ref: ${{ github.event.repository.default_branch }}'; then
  ok "a run that waited for its runner judges against main as it is by then"
else
  fail "a run that waited for its runner judges against main as it is by then" "run checks out the main its event named"
fi

if has "$RUN" 'git diff --quiet "$GITHUB_SHA" HEAD -- .github/workflows/security-gate.yml tools/security-gate/scripts/post.sh ||'; then
  ok "but not once main changed the gate's own workflow or post, which the run takes from its event"
else
  fail "but not once main changed the gate's own workflow or post, which the run takes from its event" "run doesn't compare them"
fi
if has "$RUN" "!contains(github.event.comment.body, '-----BEGIN PGP SIGNATURE-----') && format('none-{0}', github.run_id) ||"; then
  ok "a comment without a signature can't cancel the pull request's run"
else
  fail "a comment without a signature can't cancel the pull request's run" "it shares the run's concurrency group"
fi

FIND="$(job find)"
if has "$FIND" "'push'" || has "$RUN" "'push'"; then
  fail "a push to main judges no pull request by itself" "find or run runs on push"
else
  ok "a push to main judges no pull request by itself"
fi

# What a post checks is tools/security-gate/scripts/post.sh's, tested by
# tools/security-gate/tests/test-post.sh.
POST="$(job post)"
NUMBER='${{ needs.find.outputs.number || github.event.issue.number || inputs.pull-request || github.event.workflow_run.pull_requests[0].number }}'
if has "$FIND" "github.event.workflow_run.pull_requests[0].base.repo.id != github.event.repository.id" &&
  has "$FIND" "|| github.event.workflow_run.pull_requests[1]" &&
  has "$FIND" "github.event.workflow_run.head_repository.id != github.event.repository.id" &&
  has "$FIND" "|| github.event.workflow_run.pull_requests[0].head.sha != github.event.workflow_run.head_sha" &&
  has "$RUN" "|| ${NUMBER#??? }" && has "$RUN" "PR: $NUMBER"; then
  ok "a push naming exactly one of this repository's pull requests is judged without looking it up"
else
  fail "a push naming exactly one of this repository's pull requests is judged without looking it up" "find or run reads another number"
fi
# `run` parses the pull request's code: one that broke it must not name another.
if has "$POST" "PR: $NUMBER" && ! has "$RUN" "number: "; then
  ok "post takes the pull request's number from the event, not from run"
else
  fail "post takes the pull request's number from the event, not from run" "run names the pull request post posts on"
fi
if has "$POST" "needs.run.result == 'success'"; then
  ok "post posts nothing when run judged nothing, and runs when find was skipped"
else
  fail "post posts nothing when run judged nothing, and runs when find was skipped" "post doesn't need run's success itself"
fi
if has "$POST" "tools/security-gate/scripts/post.sh" && ! has "$POST" "--confirm-passes" &&
  has "$POST" "sparse-checkout: tools/security-gate/scripts/post.sh" &&
  has "$POST" "needs.run.outputs.base"; then
  ok "post posts run's verdict through main's own script, which checks it is still the head's and main's"
else
  fail "post posts run's verdict through main's own script, which checks it is still the head's and main's" "post doesn't run post.sh from a sparse checkout"
fi
if has "$POST" 'group: security-gate-post-${{ needs.run.outputs.head }}' && has "$POST" "cancel-in-progress: false"; then
  ok "posts on one head run one at a time, so its count of statuses holds"
else
  fail "posts on one head run one at a time, so its count of statuses holds" "post's concurrency isn't one queue per head"
fi

if [ "$FAILED" -gt 0 ]; then
  echo "$FAILED failed"
  exit 1
fi
echo "all ok"
