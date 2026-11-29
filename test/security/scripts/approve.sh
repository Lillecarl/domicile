#!/usr/bin/env bash
# Approves a pull request for the security gate: signs its current head with
# your GPG key and posts the signature as a comment, which reruns the gate.
#
#   nix run github:cprussin/domicile#approve -- <pull request>
#
# Shows the diff being signed, with a link to it on GitHub, before asking. A
# push after this voids the approval. DOMICILE_GATE_REPOSITORY overrides the
# repository, DOMICILE_GATE_KEY the key gpg signs with.
set -euo pipefail

[ "$#" -eq 1 ] || {
  echo "usage: approve <pull request>" >&2
  exit 2
}
pr="$1"
repo="${DOMICILE_GATE_REPOSITORY:-cprussin/domicile}"

pr_json="$(gh pr view "$pr" --repo "$repo" --json headRefOid,baseRefName)"
head="$(jq -r .headRefOid <<< "$pr_json")"
base_ref="$(jq -r .baseRefName <<< "$pr_json")"
# The diff the gate reads: from the merge base with the base branch to exactly
# the head being signed, so a push while you read can't swap it.
compare="repos/$repo/compare/$base_ref...$head"
diff="$(gh api -H "Accept: application/vnd.github.diff" "$compare")"
echo "Pull request: https://github.com/$repo/pull/$pr"
echo "This diff on GitHub: https://github.com/$repo/compare/$base_ref...$head"
echo "Files changed at $head:"
gh api --paginate "$compare" --jq '.files[].filename' | sed 's/^/  /'
echo "The gate's findings are in its check on that pull request."
# In color for less -R. Escape characters and carriage returns in the diff
# itself show as ^[ and ^M first, so a pull request can't color, move or hide
# its own lines.
esc=$'\e'
printf '%s\n' "$diff" \
  | sed -e "s/$esc/^[/g" -e 's/\r/^M/g' \
    -e "s/^\(diff --git \|index \|--- \|+++ \).*/${esc}[1m&${esc}[0m/" \
    -e "s/^@@.*/${esc}[36m&${esc}[0m/" \
    -e "s/^+.*/${esc}[32m&${esc}[0m/" \
    -e "s/^-.*/${esc}[31m&${esc}[0m/" \
  | LESS="-R ${LESS:-}" "${PAGER:-less}"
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
