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
# Prints the report, or why there is none, and fails without one: a missing or
# stale report leaves the diff to judge alone.
report() {
  local run job logs line
  run="$(gh api "repos/$repo/commits/$head/statuses" \
    --jq '[.[] | select(.context == "security-gate" and .creator.login == "domicile-gate[bot]")][0].target_url // empty' 2>&1)" || {
    echo "GitHub didn't list this head's statuses: $run"
    return 1
  }
  run="${run##*/runs/}"
  [ -n "$run" ] || {
    echo "The gate hasn't posted a status for this head yet."
    return 1
  }
  job="$(gh api "repos/$repo/actions/runs/$run/jobs" \
    --jq '.jobs[] | select(.name == "Run the security gate") | .id' 2>&1)" || {
    echo "GitHub didn't list the jobs of gate run $run: $job"
    return 1
  }
  [ -n "$job" ] || {
    echo "Gate run $run has no job named \"Run the security gate\"."
    return 1
  }
  # The log holds the job's colors, which gh refuses to print without
  # --allow-escape-sequences; it is only searched here, never shown.
  logs="$(gh api --allow-escape-sequences "repos/$repo/actions/jobs/$job/logs" 2>&1)" || {
    echo "GitHub didn't send the log of gate job $job: $(sed -n 1p <<< "$logs")"
    return 1
  }
  [ -n "$logs" ] || {
    echo "GitHub sent an empty log for gate job $job."
    return 1
  }
  line="$(grep -o 'domicile-gate-report [A-Za-z0-9+/=]*$' <<< "$logs" | tail -n 1)" || {
    echo "The log of gate job $job holds no report; the run may still be going."
    return 1
  }
  base64 -d <<< "${line#* }" | jq -e --arg head "$head" 'select(.head == $head)' 2>/dev/null || {
    echo "Gate job $job reported on another head, not this one."
    return 1
  }
}

esc=$'\e'
bold() { printf '%s[1m%s%s[0m\n' "$esc" "$1" "$esc"; }
# A section's heading: a colored rule across the screen with its name in it.
section() {
  local rule
  rule="$(printf '%*s' $((72 - ${#1})) '' | sed 's/ /─/g')"
  printf '\n%s[1;36m── %s %s%s[0m\n\n' "$esc" "$1" "$rule" "$esc"
}
# Text from the pull request, with its own escape characters and carriage
# returns shown as ^[ and ^M, so it can't color, move or hide what is around it.
plain() { sed -e "s/$esc/^[/g" -e 's/\r/^M/g'; }

echo "Pull request: https://github.com/$repo/pull/$pr"
echo "This diff on GitHub: https://github.com/$repo/compare/$base_ref...$head"
# The pager may quit before the end of a long diff, which ends what writes to it
# with SIGPIPE: that is reading, not a failure, and still leads to the prompt.
set +e
{
  printf '%s[1;7m #%s %s %s[0m\n' "$esc" "$pr" "$(jq -r .title <<< "$pr_json" | plain)" "$esc"
  printf '%s[2mby %s, at %s%s[0m\n' "$esc" "$(jq -r .author.login <<< "$pr_json" | plain)" "$head" "$esc"
  section "What it says it does"
  jq -r '.body // ""' <<< "$pr_json" | plain | sed 's/^/  /'
  if found="$(report)"; then
    section "Why it needs your approval ($(jq '.findings | length' <<< "$found") findings)"
    jq -r --arg rule "${esc}[1;33m" --arg check "${esc}[36m" --arg off "${esc}[0m" \
      '.findings | group_by(.rule) | to_entries[] |
      (if .key > 0 then "" else empty end),
      "\($rule)\(.value[0].rule | gsub("\u001b"; "^["))\($off)",
      "  \($check)Check:\($off) \(.value[0].verify | gsub("\u001b"; "^["))",
      (.value[] | "  • \(.path | gsub("\u001b"; "^[")): \(.why | gsub("\u001b"; "^["))")' <<< "$found" \
      | sed 's/\r/^M/g'
  else
    section "Why it needs your approval"
    printf '  %s[1;31mThe gate'"'"'s report for this head is not available.%s[0m\n' "$esc" "$esc"
    printf '  %s\n' "$found" | plain
    echo "  See the security-gate check on the pull request for its findings."
  fi
  echo
  printf '%s[33m  Approving says you checked each of these in the diff below, and that the\n' "$esc"
  printf '  change does what its description says and nothing else.%s[0m\n' "$esc"
  section "Files changed ($(grep -c . <<< "$files" || true))"
  plain <<< "$files" | sed 's/^/  /'
  section "The diff"
  # In color for less -R.
  printf '%s\n' "$diff" \
    | plain \
    | sed -e "s/^\(diff --git \|index \|--- \|+++ \).*/${esc}[1m&${esc}[0m/" \
      -e "s/^@@.*/${esc}[36m&${esc}[0m/" \
      -e "s/^+.*/${esc}[32m&${esc}[0m/" \
      -e "s/^-.*/${esc}[31m&${esc}[0m/"
# Through the shell, as git runs it, so PAGER may carry arguments.
} | LESS="-R ${LESS:-}" sh -c "${PAGER:-less}"
shown=("${PIPESTATUS[@]}")
set -e
if [ "${shown[1]}" -ne 0 ] || { [ "${shown[0]}" -ne 0 ] && [ "${shown[0]}" -ne 141 ]; }; then
  echo "Couldn't show the pull request (exit ${shown[*]}), so there is nothing to sign." >&2
  exit 1
fi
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
