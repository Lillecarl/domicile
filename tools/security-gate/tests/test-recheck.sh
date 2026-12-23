#!/usr/bin/env bash
# Tests `scripts/recheck.sh`, which keeps every gate verdict judged against
# main's tip. `gh` is a stub: it answers from files in a state directory and
# logs each status it posts, with the token used. What the script leaves for
# `rejudge` is read from its GITHUB_OUTPUT.
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RECHECK="$ROOT/scripts/recheck.sh"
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
A=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
B=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
C=cccccccccccccccccccccccccccccccccccccccc
D=dddddddddddddddddddddddddddddddddddddddd
E=eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee
F=ffffffffffffffffffffffffffffffffffffffff
G=0000000000000000000000000000000000000000

mkdir "$WORK/bin"
# The stub. Open pull requests: state/open.<n> for the n-th listing, else
# state/open. A commit's statuses: state/statuses.<sha>. Gate runs of one
# status: state/runs.<status>. main's tip: state/tip, else TIP. `fail-runs`
# fails every listing of the gate's runs.
cat >"$WORK/bin/gh" <<'GH'
#!/usr/bin/env bash
set -u
state="$STATE"
jq_expr=""
args=()
fields=()
while [ "$#" -gt 0 ]; do
  case "$1" in
  --jq) jq_expr="$2"; shift 2 ;;
  -f) fields+=("$2"); shift 2 ;;
  --paginate) shift ;;
  -X | --repo | --ref) shift 2 ;;
  *) args+=("$1"); shift ;;
  esac
done
answer() { if [ -n "$jq_expr" ]; then jq -r "$jq_expr" "$1"; else cat "$1"; fi; }
case "${args[*]}" in
"api repos/o/r/pulls")
  n=$(($(cat "$state/listings" 2>/dev/null || echo 0) + 1))
  echo "$n" >"$state/listings"
  file="$state/open.$n"
  [ -e "$file" ] || file="$state/open"
  answer "$file"
  ;;
"api repos/o/r/branches/main")
  cat "$state/tip" 2>/dev/null || echo "$TIP"
  ;;
api\ repos/o/r/statuses/*)
  [ "${args[1]##*/}" = "$(cat "$state/fail-status" 2>/dev/null)" ] && exit 1
  echo "status $GH_TOKEN ${args[1]##*/} ${fields[*]}" >>"$state/log"
  # Read back as GitHub would give it: the newest first.
  file="$state/statuses.${args[1]##*/}"
  [ -e "$file" ] || echo '[]' >"$file"
  posted="$(jq --arg now "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '[($ARGS.positional | map(capture("^(?<key>[^=]+)=(?<value>.*)$")) | from_entries)
    + {created_at: $now, updated_at: $now, creator: {login: "domicile-gate[bot]", type: "Bot"}}] + .' "$file" --args "${fields[@]}")"
  echo "$posted" >"$file"
  ;;
api\ repos/o/r/commits/*/statuses*)
  sha="${args[1]#repos/o/r/commits/}"
  sha="${sha%%/*}"
  file="$state/statuses.$sha"
  [ -e "$file" ] || echo '[]' >"$file"
  answer "$file"
  ;;
api\ repos/o/r/actions/workflows/security-gate.yml/runs*)
  [ -e "$state/fail-runs" ] && exit 1
  status="${args[1]#*status=}"
  status="${status%%&*}"
  file="$state/runs.$status"
  [ -e "$file" ] || echo '{"workflow_runs":[]}' >"$file"
  answer "$file"
  ;;
*) echo "stub gh: unexpected: $*" >&2; exit 1 ;;
esac
GH
chmod +x "$WORK/bin/gh"

# Each pull request as "<number> <sha> [label]": `full tests` unless another is
# given, `-` for none, `auto-merge` for auto-merge on.
pulls() {
  local out="$1"
  shift
  printf '%s\n' "$@" | jq -R 'split(" ") | (.[2:] | join(" ")) as $label | {
    number: (.[0] | tonumber), head: {sha: .[1]},
    auto_merge: (if $label == "auto-merge" then {merge_method: "squash"} else null end),
    labels: [{name: "bug"}, {name: (if $label == "" then "full tests" else $label end)}]
  }' | jq -s . >"$out"
}
bot_status() { # <sha> <state> <description> <seconds ago> [creator] [judged base]
  jq -n --arg s "$2" --arg d "$3" --arg u "$(date -u -d "@$(($(date +%s) - $4))" +%Y-%m-%dT%H:%M:%SZ)" \
    --arg c "${5:-domicile-gate[bot]}" --arg t "https://github.test/o/r/actions/runs/1?base=${6:-$TIP}" \
    '[{context: "security-gate", state: $s, description: $d, updated_at: $u, target_url: $t, creator: {login: $c, type: "Bot"}}]' \
    >"$STATE/statuses.$1"
}
mark_tip() { # [creator] [seconds ago]
  jq -n --arg c "${1:-domicile-gate[bot]}" --arg t "$(date -u -d "@$(($(date +%s) - ${2:-60}))" +%Y-%m-%dT%H:%M:%SZ)" \
    '[{context: "security-gate-recheck", state: "success", created_at: $t, creator: {login: $c, type: "Bot"}}]' >"$STATE/statuses.$TIP"
}
run() {
  PATH="$WORK/bin:$PATH" STATE="$STATE" TIP="$TIP" GITHUB_REPOSITORY=o/r GITHUB_SHA="$TIP" \
    GITHUB_RUN_ID=9 GITHUB_SERVER_URL=https://github.test MAIN=main \
    APP_TOKEN=app GH_TOKEN=actions GITHUB_OUTPUT="$STATE/output" "$RECHECK" >/dev/null 2>"$STATE/stderr"
  echo "$?"
}
fresh() {
  STATE="$WORK/$1"
  mkdir "$STATE"
  : >"$STATE/log"
}
lines() { cut -d' ' -f1-3 "$STATE/log" | tr '\n' ';'; }
judged() { sed -n 's/^pull-requests=//p' "$STATE/output"; }

echo "a tip of main not yet rechecked"
fresh moved
pulls "$STATE/open" "7 $A" "8 $B"
expect "exits 0" 0 "$(run)"
expect "holds every pull request with the app's token, then marks the tip" \
  "status app $A;status app $B;status app $TIP;" "$(lines)"
expect "and leaves each to be judged" "7 8" "$(judged)"
expect "holds with the first try" 2 "$(grep -c 'state=pending description=main moved, so this is checked against it again (try 1)' "$STATE/log")"
expect "marks the tip as rechecked" 1 "$(grep -c "status app $TIP context=security-gate-recheck state=success" "$STATE/log")"

echo "only what is landing is judged again"
fresh landing
pulls "$STATE/open" "1 $A full tests" "2 $B ready to sign" "3 $C auto-merge" "4 $D -" "5 $E ready to land" "6 $F not full tests"
expect "exits 0" 0 "$(run)"
expect "every pull request is held, landing or not" \
  "status app $A;status app $B;status app $C;status app $D;status app $E;status app $F;status app $TIP;" "$(lines)"
expect "each as pending" 6 "$(grep -c 'context=security-gate state=pending' "$STATE/log")"
expect "and one labeled for landing or signing, or with auto-merge on, is judged" "1 2 3 5" "$(judged)"
expect "the others say what has them checked" 2 \
  "$(grep -c 'description=main moved; checked again once it is labeled ready to land, full tests or ready to sign' "$STATE/log")"

echo "pull requests that share a head"
fresh shared
pulls "$STATE/open" "7 $A" "8 $A" "9 $B"
expect "exits 0" 0 "$(run)"
expect "hold the head once, and leave each to be judged" \
  "status app $A;status app $B;status app $TIP;" "$(lines)"
expect "each of them" "7 8 9" "$(judged)"

echo "a run for a main that moved on"
fresh moved-on
mark_tip
pulls "$STATE/open" "7 $A" "8 $B -"
bot_status "$A" success "Approved" 600
echo 3333333333333333333333333333333333333333 >"$STATE/tip"
expect "exits 0" 0 "$(run)"
expect "holds every pull request, as a pass judged on this run's main is stale too" \
  "status app $A;status app $B;" "$(lines)"
expect "and judges none against the old main" "" "$(judged)"

echo "a pull request missed as the list shifts"
fresh shifted
pulls "$STATE/open.1" "7 $A"
pulls "$STATE/open" "7 $A" "8 $B"
expect "exits 0" 0 "$(run)"
expect "lists again until none is new, holding the one missed" \
  "status app $A;status app $B;status app $TIP;" "$(lines)"
expect "and leaving it to be judged" "7 8" "$(judged)"

echo "a list that never settles"
fresh unsettled
for n in 1 2 3 4 5 6; do pulls "$STATE/open.$n" "$n $(printf '%040d' "$n")"; done
expect "fails" 1 "$(run)"
expect "and doesn't mark the tip" 0 "$(grep -c "status app $TIP" "$STATE/log")"
expect "but leaves what it held to be judged" "1 2 3 4 5" "$(judged)"

echo "a pending that fails"
fresh unheld
pulls "$STATE/open" "7 $A"
echo "$A" >"$STATE/fail-status"
expect "fails" 1 "$(run)"
expect "and doesn't mark the tip" 0 "$(grep -c "status app $TIP" "$STATE/log")"

fresh unheld-waiting
pulls "$STATE/open" "7 $A -"
echo "$A" >"$STATE/fail-status"
expect "fails for one that isn't landing too" 1 "$(run)"
expect "and doesn't mark the tip" 0 "$(grep -c "status app $TIP" "$STATE/log")"

echo "a pull request list that isn't numbers and heads"
fresh forged
printf '[{"number":7,"head":{"sha":"x; rm -rf /"},"labels":[],"auto_merge":null}]' >"$STATE/open"
expect "fails" 1 "$(run)"
expect "and posts nothing" "" "$(lines)"

echo "a mark on the tip that isn't the gate's"
fresh forged-mark
mark_tip someone
pulls "$STATE/open" "7 $A"
expect "exits 0" 0 "$(run)"
expect "rechecks anyway" "status app $A;status app $TIP;" "$(lines)"

echo "a tip of main already rechecked: the sweep"
fresh sweep
mark_tip
pulls "$STATE/open" "1 $A" "2 $B" "3 $C" "4 $D" "5 $E" "6 $F" "7 $G"
bot_status "$A" pending "main moved, so this is checked against it again (try 1)" 600
bot_status "$B" pending "main moved, so this is checked against it again (try 1)" 600
bot_status "$C" success "Approved" 30
bot_status "$D" pending "main moved, so this is checked against it again (try 3)" 600
bot_status "$E" pending "main moved, so this is checked against it again (try 1)" 30
bot_status "$F" pending "main moved, so this is checked against it again" 600 someone
bot_status "$G" pending "main moved, so this is checked against it again" 600
echo '{"workflow_runs":[{"id":20,"event":"workflow_dispatch","display_title":"Security gate #2"},{"id":9,"event":"schedule","display_title":"Security gate"}]}' >"$STATE/runs.queued"
echo "{\"workflow_runs\":[{\"id\":21,\"event\":\"workflow_run\",\"display_title\":\"Security gate $G\"}]}" >"$STATE/runs.in_progress"
expect "exits 0" 0 "$(run)"
expect "holds again only a pull request the gate left pending with no run coming" \
  "status app $A;" "$(lines)"
expect "and leaves only it to be judged" "1" "$(judged)"
expect "and counts the try" 1 "$(grep -c "status app $A context=security-gate state=pending description=main moved, so this is checked against it again (try 2)" "$STATE/log")"
expect "and doesn't mark the tip again" 0 "$(grep -c "status app $TIP" "$STATE/log")"

echo "the sweep and pull requests that aren't landing"
fresh sweep-waiting
mark_tip
WAITING="main moved; checked again once it is labeled ready to land, full tests or ready to sign"
pulls "$STATE/open" "1 $A -" "2 $B full tests" "3 $C -" "4 $D -"
bot_status "$D" pending "main moved, so this is checked against it again" 600
bot_status "$A" pending "$WAITING" 600
bot_status "$B" pending "$WAITING" 600
bot_status "$C" success "Approved" 600 domicile-gate[bot] 2222222222222222222222222222222222222222
expect "exits 0" 0 "$(run)"
expect "holds a stale pass, one labeled since and one main moved under, but leaves one waiting" \
  "status app $B;status app $C;status app $D;" "$(lines)"
expect "and judges the one labeled since and the one main moved under" "2 4" "$(judged)"
expect "as the first try of the one labeled since" 1 "$(grep -c "status app $B .*(try 1)" "$STATE/log")"

echo "the sweep and a head shared with one that isn't landing"
fresh sweep-shared
mark_tip
pulls "$STATE/open" "8 $A -" "7 $A full tests"
bot_status "$A" success "Approved" 600 domicile-gate[bot] 2222222222222222222222222222222222222222
expect "exits 0" 0 "$(run)"
expect "holds the head once" "status app $A;" "$(lines)"
expect "and judges the one landing" "7" "$(judged)"
fresh sweep-shared-landing-first
mark_tip
pulls "$STATE/open" "7 $A full tests" "8 $A -"
bot_status "$A" success "Approved" 600 domicile-gate[bot] 2222222222222222222222222222222222222222
expect "exits 0" 0 "$(run)"
expect "and only it, whichever is listed first" "7" "$(judged)"

echo "a pass judged on another main"
fresh missed
mark_tip
pulls "$STATE/open" "1 $A" "2 $B" "3 $C" "4 $D"
OLD=2222222222222222222222222222222222222222
bot_status "$A" success "Approved" 600 domicile-gate[bot] "$OLD"
bot_status "$B" success "Approved" 30 domicile-gate[bot] "${TIP}x"
bot_status "$C" success "Approved" 30
bot_status "$D" failure "2 findings need a signed approval" 600 domicile-gate[bot] "$OLD"
expect "exits 0" 0 "$(run)"
expect "is held and judged again, however new; a pass on this main and a failure are left" \
  "status app $A;status app $B;" "$(lines)"
expect "both left to be judged" "1 2" "$(judged)"

echo "a list of the gate's runs that fails"
fresh no-runs
mark_tip
pulls "$STATE/open" "1 $A" "2 $B"
bot_status "$A" success "Approved" 600 domicile-gate[bot] 2222222222222222222222222222222222222222
bot_status "$B" pending "main moved, so this is checked against it again (try 1)" 600
touch "$STATE/fail-runs"
expect "fails" 1 "$(run)"
expect "still holds a pass on another main, but no pending again" \
  "status app $A;" "$(lines)"
expect "and leaves only the pass to be judged" "1" "$(judged)"

echo "a pass with no base stamped"
fresh unstamped
mark_tip
pulls "$STATE/open" "1 $A"
jq '.[0].target_url = "https://github.test/o/r/actions/runs/1"' <<<'[{"context":"security-gate","state":"success","description":"Approved","updated_at":"2026-01-01T00:00:00Z","creator":{"login":"domicile-gate[bot]","type":"Bot"}}]' >"$STATE/statuses.$A"
expect "exits 0" 0 "$(run)"
expect "is held" "status app $A;" "$(lines)"
expect "and judged again" "1" "$(judged)"

echo "a pending the gate put back with no try counted"
fresh put-back
mark_tip
pulls "$STATE/open" "1 $A"
bot_status "$A" pending "main moved, so this is checked against it again" 600
expect "exits 0" 0 "$(run)"
expect "is its first try" 1 "$(grep -c '(try 2)' "$STATE/log")"

echo "a run named for #10 is not one for #1"
fresh prefix
mark_tip
pulls "$STATE/open" "1 $A"
bot_status "$A" pending "main moved, so this is checked against it again (try 1)" 600
echo '{"workflow_runs":[{"id":20,"event":"workflow_dispatch","display_title":"Security gate #10"}]}' >"$STATE/runs.queued"
expect "exits 0" 0 "$(run)"
expect "holds #1 again" "status app $A;" "$(lines)"
expect "and judges it" "1" "$(judged)"

echo "a run a pull request's own copy of the workflow named for another"
for event in pull_request pull_request_review; do
  fresh "forged-$event"
  mark_tip
  pulls "$STATE/open" "1 $A"
  bot_status "$A" pending "main moved, so this is checked against it again (try 1)" 600
  echo '{"workflow_runs":[{"id":20,"event":"'"$event"'","display_title":"Security gate #1"}]}' >"$STATE/runs.queued"
  expect "exits 0" 0 "$(run)"
  expect "on $event, doesn't stop #1 being judged" "1" "$(judged)"
done

echo "another recheck coming"
fresh batch
mark_tip
pulls "$STATE/open" "1 $A" "2 $B"
bot_status "$A" pending "main moved, so this is checked against it again (try 1)" 600
bot_status "$B" success "Approved" 600 domicile-gate[bot] 2222222222222222222222222222222222222222
echo '{"workflow_runs":[{"id":20,"event":"push","display_title":"Security gate"}]}' >"$STATE/runs.in_progress"
expect "exits 0" 0 "$(run)"
expect "leaves the pendings to it, but still holds a stale pass" "status app $B;" "$(lines)"
expect "and judges only that" "2" "$(judged)"

if [ "$FAILED" -gt 0 ]; then
  echo "$FAILED case(s) wrong"
  exit 1
fi
echo "recheck holds and judges again what main's move made stale"
