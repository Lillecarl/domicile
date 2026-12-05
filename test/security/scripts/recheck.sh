#!/usr/bin/env bash
# Keeps every security gate verdict judged against main's tip
# (security-gate.yml's `recheck`, on a push to main and on a schedule).
#
# A verdict holds only against the main it was judged on. Once per tip of
# main, every open pull request is held pending, then the tip gets a
# `security-gate-recheck` mark. With the mark there, each run sweeps
# instead: a pass judged on another main (missed by the recheck, or posted
# after it) is held; a pull request the gate left pending, with no gate run
# coming for it, is held again, at most TRIES times, since a run can end
# without a verdict (canceled, or stopped because main moved under it).
#
# Each pull request held is written to GITHUB_OUTPUT's `pull-requests`, for
# `rejudge` to judge them all in one job: one run per pull request would
# fill the runners every time main moves.
#
# Reads nothing from a pull request but its number, its head and the gate's
# own statuses on it.
#
# Environment: GITHUB_REPOSITORY, GITHUB_SHA (main's tip), GITHUB_RUN_ID,
# GITHUB_SERVER_URL, GITHUB_OUTPUT, MAIN (main's name), APP_TOKEN (the gate
# app's token: statuses and the pull request list), GH_TOKEN (GITHUB_TOKEN:
# the list of gate runs).
set -u

REPO="$GITHUB_REPOSITORY"
URL="$GITHUB_SERVER_URL/$REPO/actions/runs/$GITHUB_RUN_ID"
BOT='.creator.login == "domicile-gate[bot]" and .creator.type == "Bot"'
MOVED="$MAIN moved, so this is checked against it again"
# How often a pull request left pending is judged, the first included.
TRIES=3
# Rounds of listing the open pull requests until a listing finds none new.
ROUNDS=5
# A pending this young may have its run not yet listed.
SETTLE_SECONDS=300

app() { GH_TOKEN="$APP_TOKEN" gh "$@"; }

# Each open pull request as "<number> <head>", whatever its base: one moved
# off main and back would keep its pass.
open_pulls() {
  app api --paginate -X GET "repos/$REPO/pulls" -f state=open -f per_page=100 \
    --jq '.[] | "\(.number) \(.head.sha)"'
}

valid() { [[ "$1" =~ ^[0-9]+$ && "$2" =~ ^[0-9a-f]{40}$ ]]; }

# Each head held once per run, whichever pull requests share it: a status
# belongs to the commit, and holds aren't counted with `post`'s, so many
# pull requests at one head mustn't spend its 1000 statuses.
declare -A HEADS_HELD=()
hold() {
  [ -z "${HEADS_HELD[$2]:-}" ] || return 0
  HEADS_HELD[$2]=1
  app api "repos/$REPO/statuses/$2" -f context=security-gate -f state=pending \
    -f description="$3" -f target_url="$URL" >/dev/null
}

# The pull requests held, for `rejudge`.
declare -A JUDGE=()
judge() {
  JUDGE[$1]=1
}

# Every open pull request held. The list is paged by position, so a pull
# request closed while it is read shifts the next page and one can be
# missed: list again until a listing finds none not yet held.
recheck() {
  local failed=0 round listed number head
  local -A held=()
  local -a new
  for ((round = 1; round <= ROUNDS; round++)); do
    listed="$(open_pulls)" || {
      echo "::error::couldn't list the open pull requests" >&2
      return 1
    }
    new=()
    while read -r number head; do
      [ -n "$number" ] || continue
      valid "$number" "$head" || {
        echo "::error::not a pull request: $number $head" >&2
        failed=1
        continue
      }
      [ -n "${held[$number]:-}" ] || new+=("$number $head")
    done <<<"$listed"
    [ "${#new[@]}" -gt 0 ] || break
    for entry in "${new[@]}"; do
      read -r number head <<<"$entry"
      hold "$number" "$head" "$MOVED (try 1)" || failed=1
      held[$number]=1
      judge "$number"
    done
  done
  if [ "$round" -gt "$ROUNDS" ]; then
    echo "::error::the open pull requests kept changing as they were read" >&2
    failed=1
  fi
  [ "$failed" = 0 ] || return 1
  # Only after every pull request was held: until then, each run rechecks
  # this tip.
  [ "$MARK" = true ] || return 0
  app api "repos/$REPO/statuses/$GITHUB_SHA" \
    -f context=security-gate-recheck -f state=success \
    -f description="Every open pull request was judged again against this commit" \
    -f target_url="$URL" >/dev/null
}

# Each gate run queued, waiting or running but this one: its id, event and
# title.
active_runs() {
  local status
  for status in queued requested waiting pending in_progress; do
    gh api --paginate "repos/$REPO/actions/workflows/security-gate.yml/runs?status=$status&per_page=100" \
      --jq ".workflow_runs[] | select(.id != $GITHUB_RUN_ID) | \"\\(.id) \\(.event) \\(.display_title)\"" || return 1
  done
}

# Each stale pass held, and each pull request the gate left pending, with no
# run coming for it, held again.
sweep() {
  local failed=0 listed runs runs_failed=0 number head latest state updated description target tries
  listed="$(open_pulls)" || return 1
  # Without the runs, no pending is judged again, but every stale pass is
  # still held: GITHUB_TOKEN's rate limit is the pull requests' to spend.
  runs="$(active_runs)" || {
    echo "::error::couldn't list the gate's runs" >&2
    runs_failed=1
    failed=1
  }
  # Another recheck queued or running judges what it held, and may hold more:
  # leave the pendings to it.
  if grep -qE '^[0-9]+ (push|schedule) ' <<<"$runs"; then
    runs_failed=1
  fi
  while read -r number head; do
    [ -n "$number" ] || continue
    valid "$number" "$head" || {
      failed=1
      continue
    }
    # The gate's own latest status: GitHub lists the newest first.
    latest="$(app api "repos/$REPO/commits/$head/statuses?per_page=100" --jq \
      "[.[] | select(.context == \"security-gate\" and $BOT)][0] // {} | [.state // \"\", .updated_at // \"\", .description // \"\", .target_url // \"\"] | @tsv")" || {
      failed=1
      continue
    }
    IFS=$'\t' read -r state updated description target <<<"$latest"
    if [ "$state" = success ]; then
      # A pass judged on another main, which the recheck missed (a listing
      # shifted under it) or which landed after it: judged again. `post`
      # stamps the base it was judged on.
      if [[ ! "$target" =~ [?\&]base=([0-9a-f]{40})$ || "${BASH_REMATCH[1]}" != "$GITHUB_SHA" ]]; then
        hold "$number" "$head" "$MOVED (try 1)" || failed=1
        judge "$number"
      fi
      continue
    fi
    [ "$state" = pending ] && [ "$runs_failed" = 0 ] || continue
    [ $(($(date +%s) - $(date -d "$updated" +%s))) -ge "$SETTLE_SECONDS" ] || continue
    # The run's title names the pull request or its head (`run-name`).
    if grep -qE "^[0-9]+ [a-z_]+ Security gate #$number\$" <<<"$runs" || grep -qF "$head" <<<"$runs"; then
      continue
    fi
    tries=1
    [[ "$description" =~ \(try\ ([0-9]+)\)$ ]] && tries="${BASH_REMATCH[1]}"
    if [ "$tries" -ge "$TRIES" ]; then
      echo "::warning::#$number is still pending after $tries tries; a push or an approval runs it again" >&2
      continue
    fi
    hold "$number" "$head" "$MOVED (try $((tries + 1)))" || failed=1
    judge "$number"
  done <<<"$listed"
  [ "$failed" = 0 ]
}

# A run started for an older main, which a newer run's recheck queued after
# it can't cancel: hold every pull request, but neither mark that main nor
# judge against it. The next run, for main's tip, does both.
MARK=true
tip="$(app api "repos/$REPO/branches/$MAIN" --jq .commit.sha)" || exit 1
if [ "$tip" != "$GITHUB_SHA" ]; then
  echo "::warning::$MAIN moved on to $tip; holding every pull request for its recheck" >&2
  MARK=false
  recheck
  result=$?
  echo "pull-requests=" >>"$GITHUB_OUTPUT"
  exit "$result"
fi

# When the gate marked main's tip rechecked, if it did.
marked_at="$(app api "repos/$REPO/commits/$GITHUB_SHA/statuses?per_page=100" --jq \
  "[.[] | select(.context == \"security-gate-recheck\" and .state == \"success\" and $BOT)] | last | .created_at // \"\"")" || exit 1
if [ -n "$marked_at" ]; then
  sweep
else
  recheck
fi
result=$?
echo "pull-requests=$(printf '%s\n' "${!JUDGE[@]}" | sort -n | xargs)" >>"$GITHUB_OUTPUT"
exit "$result"
