#!/usr/bin/env bash
# Judges one pull request against this checkout of main, and prints one line
# of JSON: its number, the base and head judged, its base branch and the
# verdict (security-gate.yml's `run` for one pull request, `rejudge` for each
# a recheck held). Reads the pull request only as data: its objects are
# fetched, never checked out, and nothing from it is installed or run.
#
# Exits nonzero, printing nothing, when the pull request can't be judged
# here: it moved while it was read, or main moved since this run started
# (the run for main's new tip judges it).
#
# The line also names the newest comment read, so a post can tell a
# signature that came after it (scripts/post.sh).
#
# Environment: GITHUB_REPOSITORY, GITHUB_SHA (main's tip, this checkout),
# GITHUB_STEP_SUMMARY, GH_TOKEN (GITHUB_TOKEN), DEFAULT_BRANCH, KEY (the
# approvers' key fingerprint).
set -euo pipefail

PR="$1"
[[ "$PR" =~ ^[0-9]+$ ]] || {
  echo "not a pull request: $PR" >&2
  exit 1
}
work="$(mktemp -d)"
trap 'rm -rf "$work"; git update-ref -d refs/gate/head 2>/dev/null || :; git update-ref -d refs/gate/base 2>/dev/null || :' EXIT

gh api "repos/$GITHUB_REPOSITORY/pulls/$PR" > "$work/pr.json"
head="$(jq -r .head.sha "$work/pr.json")"
base_ref="$(jq -r .base.ref "$work/pr.json")"
# Objects only: nothing from the pull request is checked out.
git fetch -q --no-tags "https://github.com/$GITHUB_REPOSITORY" \
  "+refs/pull/$PR/head:refs/gate/head" "+refs/heads/$base_ref:refs/gate/base"
[ "$(git rev-parse refs/gate/head)" = "$head" ] || {
  echo "#$PR moved while it was read; its next run checks it" >&2
  exit 1
}
base="$(git rev-parse refs/gate/base)"
# The rules, approvers and footprint are this checkout's: judge only
# against the main they came from. If main moved, `recheck` runs it.
if [ "$base_ref" = "$DEFAULT_BRANCH" ] && [ "$base" != "$GITHUB_SHA" ]; then
  echo "$base_ref moved since this run started; the run for its new tip checks #$PR" >&2
  exit 1
fi
gh api --paginate --slurp "repos/$GITHUB_REPOSITORY/issues/$PR/comments" > "$work/comments.json"
comment="$(jq '[.[][].id] | max // 0' "$work/comments.json")"
# The run of write-backs at the head, newest first: commits Write back
# pushed (writeback.yml), by the stamp only the gate's app can post. It ends
# at the first commit without one.
for commit in $(git rev-list --first-parent --max-count=20 refs/gate/base..refs/gate/head); do
  stamped="$(gh api "repos/$GITHUB_REPOSITORY/commits/$commit/statuses?per_page=100" --jq \
    'any(.[]; .context == "domicile-writeback" and .state == "success" and .creator.login == "domicile-gate[bot]" and .creator.type == "Bot")')"
  [ "$stamped" = true ] || break
  echo "$commit"
done | jq -R . | jq -s . > "$work/writeback-stamps.json"

# A head, title or body GitHub skips CI for starts no gate run when it comes
# back or merges, so it keeps a pass judged against an older main: never
# pass one. The body too: a merge can take it as its commit message.
skips='\[(skip ci|ci skip|no ci|skip actions|actions skip)\]|^skip-checks: *true'
# Read whole before matching: under pipefail, `grep -q` stopping early would
# fail the writer with SIGPIPE, and the match with it.
messages="$(jq -r '.title, .body // ""' "$work/pr.json"; git log --format=%B "refs/gate/base..$head")"
if grep -qiE -- "$skips" <<<"$messages"; then
  verdict='{"state":"failure","description":"A commit, the title or the body skips CI, so the gate cannot follow it"}'
else
  # Anything but main fails: a status belongs to a commit, so one judged
  # against another base would pass into main too.
  verdict="$(bun tools/security-gate/src/main.ts \
    --repository "$GITHUB_REPOSITORY" --pull-request "$PR" \
    --base refs/gate/base --head "$head" \
    --target "$base_ref" --default-branch "$DEFAULT_BRANCH" \
    --comments "$work/comments.json" --writeback-stamps "$work/writeback-stamps.json" \
    --keys-url https://connor.prussin.net/pubkey.asc \
    --keys-url "https://keys.openpgp.org/vks/v1/by-fingerprint/$KEY" \
    --keys-url "https://keyserver.ubuntu.com/pks/lookup?op=get&options=mr&search=0x$KEY" \
    --keys-url "https://pgp.mit.edu/pks/lookup?op=get&options=mr&search=0x$KEY" \
    --summary "$GITHUB_STEP_SUMMARY")"
fi
jq -cn --argjson number "$PR" --arg base "$base" --arg head "$head" \
  --arg target "$base_ref" --arg verdict "$verdict" --argjson comment "$comment" \
  '{number: $number, base: $base, head: $head, target: $target, verdict: $verdict, comment: $comment}'
