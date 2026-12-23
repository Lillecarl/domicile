#!/usr/bin/env bash
# Tests `scripts/post.sh`, which posts the gate's verdicts with its key. `gh`
# is a stub: it answers from files in a state directory and logs each status
# it posts and each run it dispatches, with the token used.
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
POST="$ROOT/scripts/post.sh"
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

TIP=1111111111111111111111111111111111111111
OLD=2222222222222222222222222222222222222222
A=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
B=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb

mkdir "$WORK/bin"
# The stub. A pull request: state/pull.<n> ("<head> <base branch>"). A
# branch's tip: state/branch.<name>.<n> for the n-th read, else
# state/branch.<name>. A head's gate statuses: state/count.<sha>. A pull
# request's comments: state/comments.<n> (a JSON array), read through --jq.
# The gate's queued runs: state/queued ("<id> <event> <title>" lines), unreadable if
# it is a directory. A run's jobs: state/jobs.<id> ("<status> <name>" lines).
cat >"$WORK/bin/gh" <<'GH'
#!/usr/bin/env bash
set -u
state="$STATE"
args=()
fields=()
filter=.
while [ "$#" -gt 0 ]; do
  case "$1" in
  -f) fields+=("$2"); shift 2 ;;
  --jq) filter="$2"; shift 2 ;;
  -X | --repo | --ref) shift 2 ;;
  --paginate) shift ;;
  *) args+=("$1"); shift ;;
  esac
done
case "${args[*]}" in
"workflow run security-gate.yml")
  echo "dispatch $GH_TOKEN ${fields[*]}" >>"$state/log"
  ;;
api\ repos/o/r/pulls/*)
  read -r head base <"$state/pull.${args[1]##*/}"
  echo "$head $base"
  ;;
api\ repos/o/r/branches/*)
  name="${args[1]##*/}"
  n=$(($(cat "$state/reads.$name" 2>/dev/null || echo 0) + 1))
  echo "$n" >"$state/reads.$name"
  file="$state/branch.$name.$n"
  [ -e "$file" ] || file="$state/branch.$name"
  cat "$file"
  ;;
api\ repos/o/r/commits/*/statuses*)
  sha="${args[1]#repos/o/r/commits/}"
  cat "$state/count.${sha%%/*}" 2>/dev/null || echo 0
  ;;
api\ repos/o/r/issues/*/comments*)
  n="${args[1]#repos/o/r/issues/}"
  jq "$filter" "$state/comments.${n%%/*}" 2>/dev/null || jq "$filter" <<<'[]'
  ;;
"api repos/o/r/actions/workflows/security-gate.yml/runs?status=queued&per_page=100")
  [ -e "$state/queued" ] || exit 0
  [ -f "$state/queued" ] || exit 1
  jq -Rn '{workflow_runs: [inputs | capture("^(?<id>[0-9]+) (?<event>[a-z_]+) (?<display_title>.*)$")]}' "$state/queued" |
    jq -r "$filter"
  ;;
api\ repos/o/r/actions/runs/*/jobs)
  id="${args[1]#repos/o/r/actions/runs/}"
  [ -f "$state/jobs.${id%%/*}" ] || exit 1
  jq -Rn '{jobs: [inputs | capture("^(?<status>[a-z]+) (?<name>.*)$")]}' "$state/jobs.${id%%/*}" |
    jq -r "$filter"
  ;;
api\ repos/o/r/statuses/*)
  echo "status $GH_TOKEN ${args[1]##*/} ${fields[*]}" >>"$state/log"
  ;;
*) echo "stub gh: unexpected: $*" >&2; exit 1 ;;
esac
GH
chmod +x "$WORK/bin/gh"

fresh() {
  STATE="$WORK/$1"
  mkdir "$STATE"
  : >"$STATE/log"
  echo "$TIP" >"$STATE/branch.main"
}
pull() { # number head base-branch
  echo "$2 $3" >"$STATE/pull.$1"
}
verdict() { # number head base target state description [newest comment read]
  jq -cn --argjson n "$1" --arg h "$2" --arg b "$3" --arg t "$4" \
    --arg v "$(jq -cn --arg s "$5" --arg d "$6" '{state: $s, description: $d}')" \
    --argjson c "${7:-0}" '{number: $n, head: $h, base: $b, target: $t, verdict: $v, comment: $c}'
}
SIGNED='Security gate approval
-----BEGIN PGP SIGNATURE-----
x
-----END PGP SIGNATURE-----'
comments() { # number, then id:body pairs
  local n="$1"
  shift
  for c in "$@"; do jq -n --argjson id "${c%%:*}" --arg body "${c#*:}" '{id: $id, body: $body}'; done |
    jq -s . >"$STATE/comments.$n"
}
run() { # [flag] < lines
  PATH="$WORK/bin:$PATH" STATE="$STATE" GITHUB_REPOSITORY=o/r GITHUB_RUN_ID=9 \
    GITHUB_SERVER_URL=https://github.test DEFAULT_BRANCH=main \
    APP_TOKEN=app GH_TOKEN=actions "$POST" "$@" >/dev/null 2>"$STATE/stderr"
  echo "$?"
}
logged() { tr '\n' ';' <"$STATE/log"; }
RUN=https://github.test/o/r/actions/runs/9

echo "a pass on main's tip"
fresh pass
pull 7 "$A" main
expect "exits 0" 0 "$(verdict 7 "$A" "$TIP" main success "Approved" | run)"
expect "is posted with the app's token, naming the main it was judged on" \
  "status app $A context=security-gate state=success description=Approved target_url=$RUN?base=$TIP;" "$(logged)"

echo "a failure"
fresh failure
pull 7 "$A" main
expect "exits 0" 0 "$(verdict 7 "$A" "$TIP" main failure "1 finding needs a signed approval" | run)"
expect "is posted" "status app $A context=security-gate state=failure description=1 finding needs a signed approval target_url=$RUN?base=$TIP;" "$(logged)"

echo "a failure judged together, signed after it was judged"
fresh signed-since
pull 7 "$A" main
comments 7 "5:hi" "9:$SIGNED"
expect "exits 0" 0 "$(verdict 7 "$A" "$TIP" main failure "1 finding needs a signed approval" 5 | run --confirm-passes)"
expect "posts nothing: the signature's own run posts" "" "$(logged)"

echo "a failure judged alone, signed after it was judged"
fresh signed-since-alone
pull 7 "$A" main
comments 7 "9:$SIGNED"
expect "exits 0" 0 "$(verdict 7 "$A" "$TIP" main failure "1 finding needs a signed approval" 5 | run)"
expect "is posted: it may be over a pass, not a pending" 1 "$(grep -c "state=failure" "$STATE/log")"

echo "a failure judged alone, with no newest comment named (the post job's line)"
fresh alone-no-comment
pull 7 "$A" main
expect "exits 0" 0 "$(verdict 7 "$A" "$TIP" main failure "1 finding needs a signed approval" | jq -c 'del(.comment)' | run)"
expect "is posted" 1 "$(grep -c "state=failure" "$STATE/log")"

echo "a failure whose signature it read"
fresh signed-before
pull 7 "$A" main
comments 7 "9:$SIGNED" "12:thanks"
expect "exits 0" 0 "$(verdict 7 "$A" "$TIP" main failure "1 finding needs a signed approval" 12 | run --confirm-passes)"
expect "is posted" 1 "$(grep -c "status app $A context=security-gate state=failure" "$STATE/log")"

echo "a failure with only unsigned comments since"
fresh unsigned-since
pull 7 "$A" main
comments 7 "9:BEGIN PGP SIGNATURE, quoted" "10:-----BEGIN PGP MESSAGE-----"
expect "exits 0" 0 "$(verdict 7 "$A" "$TIP" main failure "1 finding needs a signed approval" 5 | run --confirm-passes)"
expect "is posted" 1 "$(grep -c "status app $A context=security-gate state=failure" "$STATE/log")"

echo "a pass signed again after it was judged"
fresh pass-signed-since
pull 7 "$A" main
comments 7 "9:$SIGNED"
expect "exits 0" 0 "$(verdict 7 "$A" "$TIP" main success "Approved" 5 | run)"
expect "is posted" 1 "$(grep -c "state=success" "$STATE/log")"

echo "a head that moved"
fresh moved-head
pull 7 "$B" main
expect "exits 0" 0 "$(verdict 7 "$A" "$TIP" main success "Approved" | run)"
expect "posts nothing" "" "$(logged)"

echo "a verdict judged on an older main"
fresh moved-main
pull 7 "$A" main
expect "exits 0" 0 "$(verdict 7 "$A" "$OLD" main success "Approved" | run)"
expect "posts nothing" "" "$(logged)"

echo "a pass retargeted to a branch at the main it was judged on"
fresh retargeted
pull 7 "$A" release
echo "$OLD" >"$STATE/branch.release"
echo "$TIP" >"$STATE/branch.main"
expect "exits 0" 0 "$(verdict 7 "$A" "$OLD" main success "Approved" | run)"
expect "posts nothing" "" "$(logged)"

echo "a pass judged on another branch"
fresh other-branch
pull 7 "$A" release
echo "$OLD" >"$STATE/branch.release"
expect "exits 0" 0 "$(verdict 7 "$A" "$OLD" release success "Approved" | run)"
expect "posts nothing" "" "$(logged)"

echo "a failure judged on another branch"
fresh other-branch-failure
pull 7 "$A" release
echo "$OLD" >"$STATE/branch.release"
expect "exits 0" 0 "$(verdict 7 "$A" "$OLD" release failure "Only main" | run)"
expect "is posted" 1 "$(grep -c "status app $A context=security-gate state=failure" "$STATE/log")"

echo "main moving as a pass is posted"
fresh put-back
pull 7 "$A" main
echo "$TIP" >"$STATE/branch.main.1"
echo "$OLD" >"$STATE/branch.main"
expect "exits 0" 0 "$(verdict 7 "$A" "$TIP" main success "Approved" | run)"
expect "puts the pending back after the pass" \
  "status app $A context=security-gate state=success description=Approved target_url=$RUN?base=$TIP;status app $A context=security-gate state=pending description=main moved, so this is checked against it again target_url=$RUN;" \
  "$(logged)"

echo "a tip that can't be read after a pass is posted"
fresh unread-tip
pull 7 "$A" main
echo "$TIP" >"$STATE/branch.main.1"
: >"$STATE/branch.main"
expect "exits 0" 0 "$(verdict 7 "$A" "$TIP" main success "Approved" | run)"
expect "puts the pending back" 1 "$(grep -c "state=pending" "$STATE/log")"

echo "a head near GitHub's 1000 statuses"
fresh full
pull 7 "$A" main
echo 950 >"$STATE/count.$A"
expect "exits 0" 0 "$(verdict 7 "$A" "$TIP" main success "Approved" | run)"
expect "fails" 1 "$(grep -c "state=failure description=The gate ran too often on this commit" "$STATE/log")"

echo "verdicts judged together"
fresh together
pull 7 "$A" main
pull 8 "$B" main
expect "exits 0" 0 "$({
  verdict 7 "$A" "$TIP" main success "Approved"
  verdict 8 "$B" "$TIP" main failure "1 finding needs a signed approval"
} | run --confirm-passes)"
expect "post only the failure, and have the pass judged in a run of its own" \
  "dispatch actions pull-request=7;status app $B context=security-gate state=failure description=1 finding needs a signed approval target_url=$RUN?base=$TIP;" \
  "$(logged)"

JUDGES="Run the security gate"
echo "a pass judged together, with a run of its own yet to judge it"
for title in "#7" "$A"; do
  fresh "queued-${title#\#}"
  pull 7 "$A" main
  echo "5 workflow_run Security gate $title" >"$STATE/queued"
  printf 'completed find\nqueued %s\n' "$JUDGES" >"$STATE/jobs.5"
  expect "exits 0" 0 "$(verdict 7 "$A" "$TIP" main success "Approved" | run --confirm-passes)"
  expect "leaves it to that run, named by $title" "" "$(logged)"
done

# Each case: what is queued, then run 5's jobs.
confirmed() { # name jobs runs...
  local name="$1" jobs="$2"
  shift 2
  echo "a pass judged together, with $name"
  fresh "confirmed-${name// /-}"
  pull 7 "$A" main
  printf '%s\n' "$@" >"$STATE/queued"
  [ -z "$jobs" ] || echo "$jobs" >"$STATE/jobs.5"
  expect "exits 0" 0 "$(verdict 7 "$A" "$TIP" main success "Approved" | run --confirm-passes)"
  expect "is judged in a run of its own" "dispatch actions pull-request=7;" "$(logged)"
}
confirmed "a run that judged it and waits to post" "completed $JUDGES"$'\n'"queued post" "5 workflow_run Security gate #7"
confirmed "a run that skips judging" "completed $JUDGES" "5 workflow_run Security gate #7"
confirmed "a run whose jobs can't be read" "" "5 workflow_run Security gate #7"
confirmed "a pull request's own copy of the gate queued" "queued $JUDGES" "5 pull_request Security gate #7"
confirmed "only others' runs queued" "queued $JUDGES" "5 workflow_run Security gate" "5 workflow_run Security gate #77" "5 workflow_run Security gate $B"

echo "a pass judged together, with the queued runs unreadable"
fresh unlisted
pull 7 "$A" main
mkdir "$STATE/queued"
expect "exits 0" 0 "$(verdict 7 "$A" "$TIP" main success "Approved" | run --confirm-passes)"
expect "is judged in a run of its own" "dispatch actions pull-request=7;" "$(logged)"

echo "a verdict that isn't one"
fresh forged
pull 7 "$A" main
expect "fails" 1 "$({
  echo '{"number":"7; rm -rf /","head":"'"$A"'","base":"'"$TIP"'","target":"main","verdict":"{}"}'
  verdict 7 "x$A" "$TIP" main success "Approved"
  verdict 7 "$A" "$TIP" main pending "Approved"
  verdict 7 "$A" "$TIP" main success "Approved; see https://e"
  echo 'not json'
} | run)"
expect "posts nothing" "" "$(logged)"

echo "a verdict judged together without a plain newest comment"
fresh forged-comment
pull 7 "$A" main
expect "fails" 1 "$({
  verdict 7 "$A" "$TIP" main failure "Fails" | jq -c 'del(.comment)'
  verdict 7 "$A" "$TIP" main failure "Fails" | jq -c '.comment = "0) or true or (0"'
  verdict 7 "$A" "$TIP" main failure "Fails" -1
} | run --confirm-passes)"
expect "posts nothing" "" "$(logged)"

echo "a bad verdict among good ones"
fresh mixed
pull 7 "$A" main
pull 8 "$B" main
expect "fails" 1 "$({
  verdict 7 "$A" "$TIP" main maybe "Approved"
  verdict 8 "$B" "$TIP" main failure "1 finding needs a signed approval"
} | run)"
expect "still posts the good one" 1 "$(grep -c "status app $B" "$STATE/log")"

if [ "$FAILED" -gt 0 ]; then
  echo "$FAILED case(s) wrong"
  exit 1
fi
echo "post posts only a verdict still the head's and main's"
