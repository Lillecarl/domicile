#!/usr/bin/env bash
# Approves a pull request for the security gate: signs its current head with
# your GPG key and posts the signature as a comment, which reruns the gate.
#
#   nix run github:cprussin/domicile#approve -- <pull request>
#
# Before asking, shows the pull request's description, what the gate found and
# what to check for each finding, then the diff being signed, with a link to
# it on GitHub. A push after this voids the approval. DOMICILE_GATE_REPOSITORY overrides the
# repository, DOMICILE_GATE_KEY the key gpg signs with.
set -euo pipefail

[ "$#" -eq 1 ] || {
  echo "usage: approve <pull request>" >&2
  exit 2
}
pr="$1"
repo="${DOMICILE_GATE_REPOSITORY:-cprussin/domicile}"

pr_json="$(gh pr view "$pr" --repo "$repo" --json headRefOid,baseRefName,title,body,author)"
head="$(jq -r .headRefOid <<< "$pr_json")"
base_ref="$(jq -r .baseRefName <<< "$pr_json")"
# The diff the gate reads: from the merge base with the base branch to exactly
# the head being signed, so a push while you read can't swap it.
compare="repos/$repo/compare/$base_ref...$head"
diff="$(gh api -H "Accept: application/vnd.github.diff" "$compare")"
files="$(gh api --paginate "$compare" --jq '.files[].filename')"

# What the gate found at this head, and what to check for each, from the log
# of the run behind its status. Only the domicile-gate app posts that status.
# A missing or stale report leaves the diff to judge alone.
report() {
  local run job
  run="$(gh api "repos/$repo/commits/$head/statuses" \
    --jq '[.[] | select(.context == "security-gate" and .creator.login == "domicile-gate[bot]")][0].target_url // empty')"
  run="${run##*/runs/}"
  [ -n "$run" ] || return 1
  job="$(gh api "repos/$repo/actions/runs/$run/jobs" \
    --jq '.jobs[] | select(.name == "Run the security gate") | .id')"
  [ -n "$job" ] || return 1
  gh api "repos/$repo/actions/jobs/$job/logs" \
    | grep -o 'domicile-gate-report [A-Za-z0-9+/=]*$' | tail -n 1 | cut -d' ' -f2 | base64 -d \
    | jq -e --arg head "$head" 'select(.head == $head)'
}

esc=$'\e'
bold() { printf '%s[1m%s%s[0m\n' "$esc" "$1" "$esc"; }
# Text from the pull request, with its own escape characters and carriage
# returns shown as ^[ and ^M, so it can't color, move or hide what is around it.
plain() { sed -e "s/$esc/^[/g" -e 's/\r/^M/g'; }

echo "Pull request: https://github.com/$repo/pull/$pr"
echo "This diff on GitHub: https://github.com/$repo/compare/$base_ref...$head"
{
  bold "#$pr $(jq -r .title <<< "$pr_json" | plain)"
  echo "by $(jq -r .author.login <<< "$pr_json" | plain), at $head"
  echo
  bold "What it says it does"
  jq -r '.body // ""' <<< "$pr_json" | plain | sed 's/^/  /'
  echo
  if found="$(report 2>/dev/null)" && [ -n "$found" ]; then
    bold "Why it needs your approval ($(jq '.findings | length' <<< "$found") findings)"
    jq -r '.findings | group_by(.rule)[] |
      "\n\(.[0].rule)\n  Check: \(.[0].verify)",
      (.[] | "  - \(.path): \(.why)")' <<< "$found" | plain
  else
    bold "Why it needs your approval"
    echo "  The gate's report for $head isn't available: see its check on the pull request."
  fi
  echo
  echo "Approving says you checked each of these in the diff below, and that the"
  echo "change does what its description says and nothing else."
  echo
  bold "Files changed"
  plain <<< "$files" | sed 's/^/  /'
  echo
  bold "The diff"
  # In color for less -R.
  printf '%s\n' "$diff" \
    | plain \
    | sed -e "s/^\(diff --git \|index \|--- \|+++ \).*/${esc}[1m&${esc}[0m/" \
      -e "s/^@@.*/${esc}[36m&${esc}[0m/" \
      -e "s/^+.*/${esc}[32m&${esc}[0m/" \
      -e "s/^-.*/${esc}[31m&${esc}[0m/"
} | LESS="-R ${LESS:-}" "${PAGER:-less}"
read -r -p "Sign an approval of $head? [y/N] " answer
[ "$answer" = y ] || {
  echo "not approved"
  exit 1
}

signature="$(
  printf 'domicile-gate approve\nrepository %s\npull-request %s\nhead %s\n' "$repo" "$pr" "$head" \
    | gpg --armor --detach-sign ${DOMICILE_GATE_KEY:+--local-user "$DOMICILE_GATE_KEY"}
)"
gh pr comment "$pr" --repo "$repo" --body "Security gate approval of \`$head\`.

\`\`\`
$signature
\`\`\`"
