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

# What the gate finds at this head, and what to check for each: the flake's
# gate checks (DOMICILE_GATE_FINDINGS), run on the pull request's commits in a
# clone kept under ~/.cache. It fetches commits and trees, and only the
# contents the checks read. DOMICILE_GATE_REMOTE overrides where it fetches
# from. Prints the report, or why there is none, and fails without one: a
# missing report leaves the diff to judge alone.
report() {
  local cache remote out
  cache="${XDG_CACHE_HOME:-$HOME/.cache}/domicile-approve/${repo//\//-}.git"
  remote="${DOMICILE_GATE_REMOTE:-https://github.com/$repo}"
  [ -n "${DOMICILE_GATE_FINDINGS:-}" ] || {
    echo "This approve has no gate checks to run: run it with nix run."
    return 1
  }
  if [ ! -d "$cache" ]; then
    out="$(git init -q --bare "$cache" 2>&1 &&
      git -C "$cache" remote add origin "$remote" 2>&1 &&
      git -C "$cache" config remote.origin.promisor true 2>&1 &&
      git -C "$cache" config remote.origin.partialclonefilter blob:none 2>&1)" || {
      rm -rf "$cache"
      echo "Couldn't set up a clone in $cache: $out"
      return 1
    }
    echo "Fetching $repo's history once, into $cache..." >&2
  fi
  git -C "$cache" remote set-url origin "$remote"
  out="$(git -C "$cache" fetch -q --no-tags --filter=blob:none origin \
    "+refs/pull/$pr/head:refs/gate/head" "+refs/heads/$base_ref:refs/gate/base" 2>&1)" || {
    echo "Couldn't fetch the pull request from $remote: $out"
    return 1
  }
  [ "$(git -C "$cache" rev-parse refs/gate/head)" = "$head" ] || {
    echo "The pull request moved while it was read: run approve again."
    return 1
  }
  out="$(GIT_DIR="$cache" "$DOMICILE_GATE_FINDINGS" --base refs/gate/base --head "$head" 2>&1)" || {
    echo "The gate's checks failed: $(tail -n 3 <<< "$out")"
    return 1
  }
  printf '%s\n' "$out"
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

# Found before the pager, which runs in a subshell: the report's fingerprint
# is what gets signed.
if found="$(report)"; then
  reported=yes
else
  reported=no
fi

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
  if [ "$reported" = yes ]; then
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
  printf '  change does what its description says and nothing else. It lasts while what\n'
  printf '  these findings judged stays as it is: a merge or a change elsewhere keeps it.%s[0m\n' "$esc"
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
read -r -p "Sign an approval of these findings, at $head? [y/N] " answer
[ "$answer" = y ] || {
  echo "not approved"
  exit 1
}

# What the findings judged, by fingerprint, so a new head that leaves them as
# they are keeps this approval. Without a report, only this head.
if [ "$reported" = yes ]; then
  subject="held $(jq -r .fingerprint <<< "$found")"
else
  subject="head $head"
fi
signature="$(
  printf 'domicile-gate approve\nrepository %s\npull-request %s\n%s\n' "$repo" "$pr" "$subject" \
    | gpg --armor --detach-sign ${DOMICILE_GATE_KEY:+--local-user "$DOMICILE_GATE_KEY"}
)"
gh pr comment "$pr" --repo "$repo" --body "Security gate approval of \`$head\`'s findings (\`$subject\`).

\`\`\`
$signature
\`\`\`"
