#!/usr/bin/env bash
# Approves a pull request for the security gate: signs its current head with
# your GPG key and posts the signature as a comment, which reruns the gate.
#
#   nix run github:cprussin/domicile#approve -- <pull request>
#   tools/security-gate/scripts/approve.sh <pull request>   # from a checkout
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

# shellcheck source=/dev/null # tools/auth/lib/auth.sh, in the tree or the store
source "${DOMICILE_AUTH_LIB:-$(dirname "${BASH_SOURCE[0]}")/../../../tools/auth/lib/auth.sh}"
gh_login

pr_json="$(gh pr view "$pr" --repo "$repo" --json headRefOid,baseRefName,title,body,author)"
head="$(jq -r .headRefOid <<< "$pr_json")"
base_ref="$(jq -r .baseRefName <<< "$pr_json")"
# The gate passes only pull requests into main, as a status belongs to a
# commit: there is nothing to sign for any other.
[ "$base_ref" = main ] || {
  echo "#$pr is into another branch than main, which the gate never passes: nothing to sign." >&2
  exit 1
}
# The diff the gate reads: from the merge base with the base branch to exactly
# the head being signed, so a push while you read can't swap it.
compare="repos/$repo/compare/$base_ref...$head"
diff="$(gh api -H "Accept: application/vnd.github.diff" "$compare")"
files="$(gh api --paginate "$compare" --jq '.files[].filename')"

# What the gate finds at this head, and what to check for each: the flake's
# gate checks (DOMICILE_GATE_FINDINGS), or without it the checks of the
# checkout this script is in (after `bun install`), run on the pull request's
# commits in a throwaway clone. It fetches only main's tip, the head and the
# commits back to their merge base, without file contents but those the checks
# read. DOMICILE_GATE_REMOTE overrides where it fetches from. Prints the report,
# or why there is none, and fails without one: a missing report leaves the
# diff to judge alone.
report() {
  local cache remote out depth
  remote="${DOMICILE_GATE_REMOTE:-https://github.com/$repo}"
  local findings=("${DOMICILE_GATE_FINDINGS:-}")
  if [ -z "${findings[0]}" ]; then
    local checkout
    checkout="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
    if [ ! -f "$checkout/tools/security-gate/src/findings.ts" ] || ! command -v bun >/dev/null; then
      echo "This approve has no gate checks to run: run it with nix run, or from a checkout with bun."
      return 1
    fi
    findings=(bun "$checkout/tools/security-gate/src/findings.ts" --checkout "$checkout")
  fi
  # Run in a subshell, so this goes when it returns.
  cache="$(mktemp -d)"
  # Expanded now: `cache` is local, gone by the time the trap runs.
  # shellcheck disable=SC2064
  trap "rm -rf -- $(printf %q "$cache")" EXIT
  out="$(git init -q --bare "$cache" 2>&1 &&
    git -C "$cache" remote add origin "$remote" 2>&1 &&
    git -C "$cache" config remote.origin.promisor true 2>&1 &&
    git -C "$cache" config remote.origin.partialclonefilter blob:none 2>&1)" || {
    echo "Couldn't set up a clone in $cache: $out"
    return 1
  }
  # Deeper until the head and main's tip meet, as the checks read the change
  # from their merge base; then the whole history, if they never do.
  depth=50
  while true; do
    # Past this, all of it: the largest depth git takes.
    [ "$depth" -le 25600 ] || depth=2147483647
    out="$(git -C "$cache" fetch -q --no-tags --filter=blob:none --depth="$depth" origin \
      "+refs/pull/$pr/head:refs/gate/head" "+refs/heads/$base_ref:refs/gate/base" 2>&1)" || {
      echo "Couldn't fetch the pull request from $remote: $out"
      return 1
    }
    if git -C "$cache" merge-base refs/gate/base refs/gate/head >/dev/null 2>&1 ||
      [ "$depth" -eq 2147483647 ]; then
      break
    fi
    depth=$((depth * 4))
  done
  [ "$(git -C "$cache" rev-parse refs/gate/head)" = "$head" ] || {
    echo "The pull request moved while it was read: run approve again."
    return 1
  }
  out="$(GIT_DIR="$cache" "${findings[@]}" --base refs/gate/base --head "$head" --view 2>&1)" || {
    # Said wherever bun puts its trace.
    if grep -q "doesn't merge cleanly into" <<< "$out"; then
      echo "It doesn't merge cleanly into main."
    else
      echo "The gate's checks failed: $(tail -n 3 <<< "$out")"
    fi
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
# is what gets signed, and whether anything is refused decides whether there
# is anything to sign.
refused=0
if found="$(report)"; then
  reported=yes
  refused="$(jq '.refused | length' <<< "$found")"
else
  reported=no
  # It has no findings to sign yet, only this head, which the push fixing the
  # conflict replaces.
  if [ "$found" = "It doesn't merge cleanly into main." ]; then
    echo "Not signing: #$pr doesn't merge cleanly into main. Merge main into it, then approve the new head." >&2
    exit 1
  fi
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
    # What fails whatever is signed, then policy changes as sentences, then
    # each file with a finding and its diff, then everything else: escaped
    # and colored by src/approve-view.ts.
    jq -r .view <<< "$found"
  else
    section "Why it needs your approval"
    printf '  %s[1;31mThe gate'"'"'s report for this head is not available.%s[0m\n' "$esc" "$esc"
    printf '  %s\n' "$found" | plain
    echo "  See the security-gate check on the pull request for its findings."
    echo
    printf '%s[33m  Approving says you checked the diff below, and that the change does what\n' "$esc"
    printf '  its description says and nothing else.%s[0m\n' "$esc"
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
  fi
# Through the shell, as git runs it, so PAGER may carry arguments.
} | LESS="-R ${LESS:-}" sh -c "${PAGER:-less}"
shown=("${PIPESTATUS[@]}")
set -e
if [ "${shown[1]}" -ne 0 ] || { [ "${shown[0]}" -ne 0 ] && [ "${shown[0]}" -ne 141 ]; }; then
  echo "Couldn't show the pull request (exit ${shown[*]}), so there is nothing to sign." >&2
  exit 1
fi
# A signature can't pass a refused finding, so there is nothing to sign yet.
if [ "$refused" -gt 0 ]; then
  echo "Not signing: $refused problem(s) fail the gate whatever is signed. Fix them, then approve the new head." >&2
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
