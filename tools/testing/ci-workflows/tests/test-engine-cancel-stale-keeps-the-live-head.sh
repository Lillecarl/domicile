#!/usr/bin/env bash
# Runs engine-cancel-stale.yml's cancel step against a fake API and a local
# origin, to check it never cancels the run for the branch's head as it is now.
#
# Two pushes seconds apart start two passes. The pass for the first push runs
# after the second push landed, so the event's head is stale: keeping it
# canceled the run for the real head (#3062, runs 47683127186 and
# 47683141223).
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
WORKFLOW="$ROOT/.github/workflows/engine-cancel-stale.yml"
command -v jq >/dev/null || { echo "  SKIP: no jq"; exit 77; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t

FAILED=0
expect() {
  if [ "$3" = "$2" ]; then
    printf '  ok    %s\n' "$1"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}

# The step's script, as GitHub runs it.
step="$(awk '
  $0 == "      - name: Cancel what this branch left waiting for crux" { on = 1; next }
  on && /^        run: \|/ { body = 1; next }
  body && /^      - / { exit }
  body { sub(/^          /, ""); print }' "$WORKFLOW")"
[ -n "$step" ] || { echo "fixture is stale: no cancel step in $WORKFLOW" >&2; exit 1; }
printf '%s\n' "$step" >"$WORK/step.sh"
grep -q 'pull_request.head.sha' "$WORKFLOW" &&
  { echo "  FAIL  the workflow still reads the event's head"; FAILED=$((FAILED + 1)); }

# A checkout whose origin holds the branch, with the repository's scripts.
git init -q --bare "$WORK/origin.git"
git init -q "$WORK/repo"
cd "$WORK/repo"
git remote add origin "$WORK/origin.git"
ln -s "$ROOT/.github" .github
commit() { git -c commit.gpgsign=false commit -q --allow-empty -m "$1"; git rev-parse HEAD; }
first="$(commit first)"
second="$(commit second)"
third="$(commit third)"
BRANCH=feature
push() { git push -q -f origin "$1:refs/heads/$BRANCH" 2>/dev/null; }

# The fake API: the listing, each run's status, and cancels, which it records.
# Reading run 3 moves the branch to run 3's commit, as a push during the pass
# would.
mkdir "$WORK/bin"
cat >"$WORK/bin/curl" <<'FAKE'
#!/usr/bin/env bash
url="${*: -1}"
case "$url" in
  (*"/actions/runs?branch="*) cat "$FAKE_DIR/listing.json" ;;
  (*/cancel) echo "${url%/cancel}" | sed 's|.*/||' >>"$FAKE_DIR/canceled"; printf 202 ;;
  (*/actions/runs/*)
    id="${url##*/}"
    [ "$id" = 3 ] && [ -n "${FAKE_MOVE_TO:-}" ] &&
      git push -q -f origin "$FAKE_MOVE_TO:refs/heads/feature" 2>/dev/null
    jq -c --argjson id "$id" '.workflow_runs[] | select(.id == $id)' "$FAKE_DIR/listing.json" ;;
  (*) echo "fake curl: no answer for $url" >&2; exit 22 ;;
esac
FAKE
chmod +x "$WORK/bin/curl"

REPO=cprussin/domicile
queued() { # id, sha
  printf '{"id":%s,"status":"queued","head_branch":"%s","path":".github/workflows/engine.yml","head_sha":"%s","event":"pull_request","head_repository":{"full_name":"%s"},"repository":{"full_name":"%s"}}' \
    "$1" "$BRANCH" "$2" "$REPO" "$REPO"
}
printf '{"workflow_runs":[%s,%s,%s]}' "$(queued 1 "$first")" "$(queued 2 "$second")" \
  "$(queued 3 "$third")" >"$WORK/listing.json"

pass() { # action, [commit the branch moves to mid-pass], [same repository]
  : >"$WORK/canceled"
  # KEEP is what the old workflow's env gave: the stale event's head.
  printf '{"action":"%s"}' "$1" >"$WORK/event.json"
  PATH="$WORK/bin:$PATH" FAKE_DIR="$WORK" FAKE_MOVE_TO="${2:-}" GH_TOKEN=t \
    GITHUB_EVENT_PATH="$WORK/event.json" KEEP="$first" \
    API="https://api.github.com/repos/$REPO" BRANCH="$BRANCH" SAME_REPO="${3:-true}" \
    bash -e "$WORK/step.sh" >"$WORK/out" 2>&1
  echo "exit=$? canceled=$(sort "$WORK/canceled" | paste -sd, -)"
}

# The pass for the push of `first` runs once `second` is already the head.
push "$second"
expect "a stale push event's pass keeps the run for the branch's head now" \
  "exit=0 canceled=1,3" "$(pass synchronize)"

push "$second"
expect "a run whose commit became the head during the pass is kept" \
  "exit=0 canceled=1" "$(pass synchronize "$third")"

push "$second"
expect "a close cancels every queued run, the head's too" \
  "exit=0 canceled=1,2,3" "$(pass closed)"

git push -q origin ":refs/heads/$BRANCH" 2>/dev/null
expect "a push to a branch since deleted cancels every queued run" \
  "exit=0 canceled=1,2,3" "$(pass synchronize)"

# A branch whose name ends in this one's ref is not this branch.
git push -q -f origin "$first:refs/heads/a/refs/heads/$BRANCH" 2>/dev/null
push "$second"
expect "a branch named like this one's ref is not mistaken for it" \
  "exit=0 canceled=1,3" "$(pass synchronize)"
git push -q origin ":refs/heads/a/refs/heads/$BRANCH" 2>/dev/null

push "$second"
expect "a fork's pull request cancels nothing" \
  "exit=0 canceled=" "$(pass synchronize "" false)"

git remote set-url origin "$WORK/nowhere.git"
expect "an origin it cannot ask fails the pass and cancels nothing" \
  "exit=1 canceled=" "$(pass synchronize)"

[ "$FAILED" -eq 0 ] || { echo "$FAILED failed"; exit 1; }
echo "all ok"
