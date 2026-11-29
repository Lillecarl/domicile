#!/usr/bin/env bash
# Approves a pull request for the security gate: signs its current head with
# your GPG key and posts the signature as a comment, which reruns the gate.
#
#   nix run github:cprussin/domicile#approve -- <pull request>
#
# A push after this voids the approval. DOMICILE_GATE_REPOSITORY overrides the
# repository, DOMICILE_GATE_KEY the key gpg signs with.
set -euo pipefail

[ "$#" -eq 1 ] || {
  echo "usage: approve <pull request>" >&2
  exit 2
}
pr="$1"
repo="${DOMICILE_GATE_REPOSITORY:-cprussin/domicile}"

head="$(gh pr view "$pr" --repo "$repo" --json headRefOid --jq .headRefOid)"
echo "https://github.com/$repo/pull/$pr at $head changes:"
gh pr diff "$pr" --repo "$repo" --name-only | sed 's/^/  /'
echo "The gate's findings are in its check on that pull request."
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
