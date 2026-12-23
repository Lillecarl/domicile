#!/usr/bin/env bash
# Posts verdicts `judge.sh` printed, one JSON line each on stdin, as the
# gate's status on each head (security-gate.yml's `post` and `repost`).
# Trusts nothing in a line but its narrow form, since the job that judged it
# parsed pull requests' code: the head must still be the pull request's, the
# base still its branch's tip, and the verdict only a state and a short
# plain description.
#
# With --confirm-passes (the verdicts of `rejudge`, which judged each landing
# pull request in one job), it posts only failures: one pull request that
# broke that job could have written any other's verdict, so each pass is
# judged again in a run of its own, dispatched here, and only that run
# posts it. One already queued for it judges it when it starts, on main as it
# is then, so none is dispatched: that would cancel it and lose its place in
# line. If it ends without a verdict (canceled, or the gate itself changed
# since it was queued), `recheck`'s sweep judges it again.
#
# With --confirm-passes, a failure isn't posted either once a signature
# came after the comments it was judged on (the newest comment it read,
# `comment`): that signature's own run judges it again and posts, and a
# slow runner queue must not let this older verdict land over that run's.
# Only there: `recheck` held those pull requests pending, so a skip leaves
# them pending, never on an older pass.
#
# Exits nonzero if any verdict wasn't posted or dispatched.
#
# Environment: GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_SERVER_URL,
# DEFAULT_BRANCH, GH_TOKEN (GITHUB_TOKEN: reads, and dispatches), APP_TOKEN
# (the gate app's token: statuses).
set -u

REPO="$GITHUB_REPOSITORY"
RUN="$GITHUB_SERVER_URL/$REPO/actions/runs/$GITHUB_RUN_ID"
confirm=false
[ "${1:-}" = --confirm-passes ] && confirm=true

app() { GH_TOKEN="$APP_TOKEN" gh "$@"; }

status() { # head state description [target]
  app api "repos/$REPO/statuses/$1" -f context=security-gate -f state="$2" \
    -f description="$3" -f target_url="${4:-$RUN}" >/dev/null
}

# Whether a run for a pull request has yet to judge it. Its title names the
# pull request or its head (security-gate.yml's `run-name`). GitHub calls a
# run queued while any job of it waits, so its judging job must be the one
# waiting: one waiting to post was judged on an older main, and one that
# skips the job judges nothing. Only the
# events that run main's copy of the workflow: a pull request's own copy, on
# others, could name its run for another's. If any of this can't be read, none has.
queued() { # number head
  local runs id waits
  runs="$(gh api --paginate "repos/$REPO/actions/workflows/security-gate.yml/runs?status=queued&per_page=100" \
    --jq '.workflow_runs[] | select(.event | IN("workflow_dispatch", "workflow_run", "issue_comment")) | "\(.id) \(.display_title)"')" || return 1
  for id in $(grep -xE "[0-9]+ Security gate (#$1|$2)" <<<"$runs" | cut -d' ' -f1); do
    waits="$(gh api "repos/$REPO/actions/runs/$id/jobs" \
      --jq 'any(.jobs[]; .name == "Run the security gate" and .status == "queued")')" || continue
    [ "$waits" != true ] || return 0
  done
  return 1
}

# Posts one verdict, or dispatches its pull request's own run.
post() { # line
  local number head base target verdict comment current now state description branch tip pages posted signed
  number="$(jq -r '.number | select(type == "number")' <<<"$1")" || return 1
  comment=0
  if [ "$confirm" = true ]; then
    comment="$(jq -r '.comment | select(type == "number")' <<<"$1")" || return 1
  fi
  head="$(jq -r .head <<<"$1")"
  base="$(jq -r .base <<<"$1")"
  target="$(jq -r .target <<<"$1")"
  verdict="$(jq -r .verdict <<<"$1")"
  [[ "$number" =~ ^[0-9]+$ && "$comment" =~ ^[0-9]+$ && "$head" =~ ^[0-9a-f]{40}$ && "$base" =~ ^[0-9a-f]{40}$ ]] || {
    echo "::error::not a verdict: $1" >&2
    return 1
  }
  read -r current now < <(gh api "repos/$REPO/pulls/$number" --jq '"\(.head.sha) \(.base.ref)"') || return 1
  [ "$current" = "$head" ] || {
    echo "#$number moved since it was checked; its next run checks it" >&2
    return 0
  }
  state="$(jq -er '.state | select(. == "success" or . == "failure")' <<<"$verdict")" || {
    echo "::error::#$number's verdict has no state" >&2
    return 1
  }
  description="$(jq -er '.description | select(type == "string" and test("^[A-Za-z0-9 :,.]{1,140}$"))' <<<"$verdict")" || {
    echo "::error::#$number's verdict has no plain description" >&2
    return 1
  }
  # A pass holds only for main, judged at main's tip: a pull request
  # retargeted since it was judged to a branch still at an old main's tip
  # must not carry that pass back to main.
  branch="$now"
  if [ "$state" = success ]; then
    [ "$now" = "$target" ] && [ "$now" = "$DEFAULT_BRANCH" ] || {
      echo "#$number's base changed since it was checked; its next run checks it" >&2
      return 0
    }
    branch="$DEFAULT_BRANCH"
  fi
  # A verdict holds only against the base it was judged on: once main
  # moves, `recheck` holds the pull request, and judges it again if it is landing.
  tip="$(gh api "repos/$REPO/branches/$branch" --jq .commit.sha)" || return 1
  [ "$tip" = "$base" ] || {
    echo "$branch moved since #$number was checked; its next run checks it" >&2
    return 0
  }
  # The same test as security-gate.yml's `run`: a comment that starts a run.
  if [ "$state" = failure ] && [ "$confirm" = true ]; then
    pages="$(gh api --paginate "repos/$REPO/issues/$number/comments?per_page=100" \
      --jq "[.[] | select(.id > $comment and (.body | contains(\"-----BEGIN PGP SIGNATURE-----\")))] | length")" || return 1
    signed="$(awk '{ n += $1 } END { print n + 0 }' <<<"$pages")"
    [ "$signed" = 0 ] || {
      echo "#$number was signed since it was checked; that signature's run checks it" >&2
      return 0
    }
  fi
  if [ "$state" = success ] && [ "$confirm" = true ]; then
    if queued "$number" "$head"; then
      echo "#$number has a run queued, which checks it" >&2
      return 0
    fi
    gh workflow run security-gate.yml --repo "$REPO" --ref "$DEFAULT_BRANCH" -f pull-request="$number"
    return
  fi
  # GitHub takes 1000 statuses per commit and context, then refuses more: a
  # pass posted near that would leave no room for the pending that voids it
  # once main moves. Past 950, the head fails: room for the holds `recheck`
  # posts between this count and the post, one per head per run.
  pages="$(gh api --paginate "repos/$REPO/commits/$head/statuses?per_page=100" \
    --jq '[.[] | select(.context == "security-gate")] | length')" || return 1
  posted="$(awk '{ n += $1 } END { print n + 0 }' <<<"$pages")"
  if [ "$posted" -ge 950 ]; then
    state=failure
    description="The gate ran too often on this commit to judge it again. Push a new commit"
  fi
  # The base it was judged on, which `recheck` reads back: a pass judged on
  # any other main is judged again.
  local result=0
  status "$head" "$state" "$description" "$RUN?base=$base" || result=1
  [ "$state" = success ] || return "$result"
  # Main may have moved after the check above, with `recheck`'s pending
  # landing before this: put the pending back. Whatever the post answered,
  # since a post can land and still fail; and if main's tip can't be read,
  # as if it moved.
  tip="$(gh api "repos/$REPO/branches/$DEFAULT_BRANCH" --jq .commit.sha)" || tip=""
  if [ "$tip" != "$base" ]; then
    status "$head" pending "$DEFAULT_BRANCH moved, so this is checked against it again" || result=1
  fi
  return "$result"
}

failed=0
while IFS= read -r line; do
  [ -n "$line" ] || continue
  post "$line" || failed=1
done
[ "$failed" = 0 ]
