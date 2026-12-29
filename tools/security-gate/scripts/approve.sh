#!/usr/bin/env bash
# Approves a pull request for the security gate: signs its current head with
# your GPG key and posts the signature as a comment, which reruns the gate.
#
#   nix run github:cprussin/domicile#approve -- <pull request>...
#   tools/security-gate/scripts/approve.sh <pull request>...   # from a checkout
#
# Given several pull requests, it goes through them one at a time, each on
# its own as if approved alone (its own report, diff, prompt and signature),
# then says which it signed. It fails if it signed fewer than all of them.
#
# Before asking, shows the pull request's own description, marked as the
# author's unverified words, then each permission being signed for with its
# changed lines, and the diff being signed, with a link to it on GitHub. A push after this
# voids the approval. Findings you signed in the last two hours, or that the
# gate passed since, aren't asked about again. DOMICILE_GATE_REPOSITORY overrides the repository,
# DOMICILE_GATE_KEY the key gpg signs with.
set -euo pipefail

[ "$#" -ge 1 ] || {
  echo "usage: approve <pull request>..." >&2
  exit 2
}
for pr in "$@"; do
  [[ "$pr" =~ ^[1-9][0-9]*$ ]] || {
    echo "approve: not a pull request number: $pr" >&2
    exit 2
  }
done
repo="${DOMICILE_GATE_REPOSITORY:-cprussin/domicile}"

# shellcheck source=/dev/null # tools/auth/lib/auth.sh, in the tree or the store
source "${DOMICILE_AUTH_LIB:-$(dirname "${BASH_SOURCE[0]}")/../../../tools/auth/lib/auth.sh}"
gh_login

# The terminal, for `loading` where what it runs has its output captured.
exec 3>&2

# Runs <command>, showing <what> it does and for how long while it runs, if
# there is a terminal to show it on.
loading() { # what, command...
  local what="$1" status=0 spinner parent="$BASHPID"
  shift
  if [ ! -t 3 ]; then
    "$@"
    return
  fi
  # Until this process ends too: Ctrl-C stops it, but not what it runs in the
  # background.
  (
    frames=(⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏)
    SECONDS=0
    for ((i = 0; ; i++)); do
      kill -0 "$parent" 2>/dev/null || exit 0
      printf '\r\e[K\e[36m%s\e[0m %s \e[2m%ss\e[0m' "${frames[i % 10]}" "$what" "$SECONDS" >&3
      sleep 0.1
    done
  ) >/dev/null 2>&1 &
  spinner=$!
  "$@" || status=$?
  kill "$spinner"
  wait "$spinner" 2>/dev/null || true
  printf '\r\e[K' >&3
  return "$status"
}

# One pull request, start to end. Run in a subshell, so its `exit` ends only it.
approve_one() {
  local pr="$1"

  pr_json="$(loading "Reading #$pr" gh pr view "$pr" --repo "$repo" --json headRefOid,baseRefName,title,body,author)"
  head="$(jq -r .headRefOid <<< "$pr_json")"
  base_ref="$(jq -r .baseRefName <<< "$pr_json")"
  # The gate passes only pull requests into main, as a status belongs to a
  # commit: there is nothing to sign for any other.
  [ "$base_ref" = main ] || {
    echo "#$pr is into another branch than main, which the gate never passes: nothing to sign." >&2
    exit 1
  }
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
      out="$(loading "Fetching #$pr" git -C "$cache" fetch -q --no-tags --filter=blob:none --depth="$depth" origin \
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
    local code=0
    out="$(loading "Running the gate's checks on #$pr" env GIT_DIR="$cache" "${findings[@]}" --base refs/gate/base --head "$head" --view 2>&1)" || code=$?
    # A conflict by its exit code (findings.ts), never by its words: a crash's
    # trace can quote them.
    if [ "$code" = 3 ]; then
      echo "It doesn't merge cleanly into main."
      return 1
    elif [ "$code" != 0 ]; then
      echo "The gate's checks failed: $(tail -n 3 <<< "$out")"
      return 1
    fi
    printf '%s\n' "$out"
  }

  esc=$'\e'
  # A section's heading: a colored rule across the screen with its name in it.
  section() {
    local rule
    rule="$(printf '%*s' $((72 - ${#1})) '' | sed 's/ /─/g')"
    printf '\n%s[1;36m── %s %s%s[0m\n\n' "$esc" "$1" "$rule" "$esc"
  }
  # Text from the pull request, with its own escape characters and carriage
  # returns shown as ^[ and ^M, so it can't color, move or hide what is around it.
  plain() { sed -e "s/$esc/^[/g" -e 's/\r/^M/g'; }
  # The pull request's own text as src/approve-view.ts's `shown` shows it:
  # control characters as ^[, ^M and the like; C1 controls, Unicode's format
  # characters (bidi, zero-width, soft hyphen, tags and the like), line and
  # paragraph separators and private-use characters as <U+202E>, so it can't color, move or hide what is around it
  # (less draws the last ones as a wide <U+E000> of its own, which a count of
  # columns would miss).
  shown_jq='
    def hex: [recurse(if . >= 16 then (. / 16 | floor) else empty end) | . % 16]
      | reverse | map("0123456789ABCDEF"[.:. + 1]) | join("");
    def shown: [explode[]
      | if . == 127 then "^?"
        elif . < 32 and . != 9 and . != 10 then "^" + ([. + 64] | implode)
        elif (. >= 128 and . <= 159) or . == 173 or (. >= 1536 and . <= 1541) or
          . == 1564 or . == 1757 or . == 1807 or (. >= 2192 and . <= 2193) or
          . == 2274 or . == 6158 or (. >= 8203 and . <= 8207) or
          (. >= 8234 and . <= 8238) or (. >= 8288 and . <= 8292) or
          (. >= 8294 and . <= 8303) or . == 65279 or (. >= 65529 and . <= 65531) or
          . == 69821 or . == 69837 or (. >= 78896 and . <= 78911) or
          (. >= 113824 and . <= 113827) or (. >= 119155 and . <= 119162) or
          . == 917505 or (. >= 917536 and . <= 917631) or . == 8232 or . == 8233 or
          (. >= 57344 and . <= 63743) or . >= 983040
        then "<U+" + (hex | if length < 4 then ("0000"[length:]) + . else . end) + ">"
        else [.] | implode end] | join("");
    def shown_line: shown | gsub("\n"; "^J") | gsub("\t"; "^I");'
  # The description, fenced: every row behind a gutter the author can't
  # draw, so a heading, a summary or a pager'"'"'s (END) in it reads as theirs.
  # Each line is folded to 72 columns (a wide character counted as 2, a tab
  # shown as ^I), so the pager never wraps one out of the gutter; rows of only
  # spaces count as blank, runs of blank rows as one, and at most 60 rows.
  description() {
    jq -r --arg bar "${esc}[2m│${esc}[0m" "$shown_jq"'
      def columns: if . >= 4352 then 2 else 1 end;
      def fold($width):
        def fits: reduce .[] as $c ({n: 0, i: 0, full: false};
          if .full then .
          elif .n + ($c | columns) > $width then .full = true
          else .n += ($c | columns) | .i += 1 end) | .i;
        def rows:
          if length == 0 then empty
          else (.[:$width] | fits) as $i
            | if $i >= length then .
              else ([.[:$i] | indices(32)[]] | last) as $space
                | (if $space != null and $space >= ($i / 2) then $space + 1 else $i end) as $cut
                | .[:$cut], (.[$cut:] | rows)
              end
          end;
        explode | if length == 0 then "" else limit(61; rows) | implode end;
      (.body // "" | split("\r\n") | join("\n") | shown | split("\t") | join("^I")
        | split("\n")
        | [.[] | fold(72) | if test("^ *$") then "" else . end]
        | reduce .[] as $row ([];
            if $row == "" and length > 0 and .[-1] == "" then . else . + [$row] end))
      | if . == [] or . == [""] then ["(no description)"] else . end
      | if length > 60 then .[:60] + ["… cut here: read the rest on GitHub"] else . end
      | .[] | "  \($bar) \(.)"' <<< "$pr_json"
  }

  # What an approval signs: the gate checks a signature against the same text.
  message() {
    printf 'domicile-gate approve\nrepository %s\npull-request %s\n%s\n' "$repo" "$pr" "$subject"
  }
  # When you signed $subject, if the gate has passed this head since, or has yet
  # to judge it and may still be about to: nothing otherwise. After two hours it
  # asks again, as a run that got lost needs a new signature to start another.
  # A request GitHub refuses leads to the prompt.
  unjudged_signature() {
    local comments statuses comment
    comments="$(loading "Looking for your signature on #$pr" gh pr view "$pr" --repo "$repo" --json comments)" || return 1
    statuses="$(loading "Looking for the gate's verdict on #$pr" gh api "repos/$repo/commits/$head/statuses?per_page=100" \
      --jq '[.[] | select(.context == "security-gate") | {state, created_at}]')" || return 1
    comment="$(jq -c --arg subject "(\`$subject\`)." --argjson statuses "$statuses" '
      ([.comments[]
        | select(.viewerDidAuthor and (.body | startswith("Security gate approval of ")))
        | select(.body | split("\n")[0] | endswith($subject))] | max_by(.createdAt)) as $signed
      | ([$statuses[] | select(.state != "pending")] | max_by(.created_at)) as $judged
      | select($signed != null)
      | (if $judged != null and $judged.created_at > $signed.createdAt then $judged.state
         else "waiting" end) as $since
      | select($since == "success" or
          ($since == "waiting" and now - ($signed.createdAt | fromdateiso8601) < 7200))
      | $signed' <<< "$comments")" || return 1
    [ -n "$comment" ] || return 1
    # The words alone could be anyone's who posts as you.
    gpg --batch --verify \
      <(jq -r .body <<< "$comment" | sed -n '/^-----BEGIN PGP SIGNATURE-----/,/^-----END PGP SIGNATURE-----/p') \
      <(message) 2>/dev/null || return 1
    jq -r .createdAt <<< "$comment"
  }
  # Takes it off the list of pull requests waiting for you, if it is on it.
  not_waiting() {
    gh api -X DELETE "repos/$repo/issues/$pr/labels/ready%20to%20sign" >/dev/null 2>&1 || true
  }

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
    # Shown in the report's place: from the merge base with the base branch to
    # exactly the head being signed, so a push while you read can't swap it.
    diff="$(loading "Reading the diff of #$pr" gh api -H "Accept: application/vnd.github.diff" \
      "repos/$repo/compare/$base_ref...$head")"
    # Read from the diff, as GitHub's own list stops at 300 files. Only a file's
    # header starts so: a line of its content starts with a space, + or -.
    files="$(sed -n 's/^diff --git //p' <<< "$diff")"
  fi

  # What the findings judged, by fingerprint, so a new head that leaves them as
  # they are keeps this approval. Without a report, only this head.
  if [ "$reported" = yes ]; then
    subject="held $(jq -r .fingerprint <<< "$found")"
  else
    subject="head $head"
  fi
  # The gate can take a while to read a signature, and until then the pull
  # request looks unsigned.
  if [ "$refused" -eq 0 ] && signed_at="$(unjudged_signature)"; then
    echo "#$pr is already signed ($signed_at): nothing more to sign, the gate checks it on its own."
    not_waiting
    exit 0
  fi

  echo "Pull request: https://github.com/$repo/pull/$pr"
  echo "This diff on GitHub: https://github.com/$repo/compare/$base_ref...$head"
  # The pager may quit before the end of a long diff, which ends what writes to it
  # with SIGPIPE: that is reading, not a failure, and still leads to the prompt.
  set +e
  {
    printf '%s[1;7m #%s %s %s[0m\n' "$esc" "$pr" "$(jq -r "$shown_jq"' .title | shown_line' <<< "$pr_json")" "$esc"
    printf '%s[2mby %s, at %s%s[0m\n' "$esc" "$(jq -r "$shown_jq"' .author.login | shown_line' <<< "$pr_json")" "$head" "$esc"
    # The author's own words, which can say anything, an attacker's included:
    # context for the facts after it, never a check of them.
    section "What the author says (unverified)"
    description
    section "End of the author's words: from here on, the gate's own"
    if [ "$reported" = yes ]; then
      # What fails whatever is signed, then each permission being signed for,
      # then every diff: escaped and colored by src/approve-view.ts.
      jq -r .view <<< "$found"
    else
      section "Why it needs your approval"
      printf '  %s[1;31mThe gate'"'"'s report for this head is not available.%s[0m\n' "$esc" "$esc"
      printf '  %s\n' "$found" | plain
      echo "  See the security-gate check on the pull request for its findings."
      echo
      printf '%s[33m  Approving says you checked the diff below yourself, not by the\n' "$esc"
      printf '  author'"'"'s description.%s[0m\n' "$esc"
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
  # Drops what was typed before the question, such as a `y` meant for the
  # last pull request, so only an answer to this one signs it.
  # Key by key, as a line not yet ended reads as nothing pending.
  if [ -t 0 ]; then
    while read -r -s -t 0.05 -n 1 _; do :; done
  fi
  read -r -p "Sign an approval of #$pr's findings, at $head? [y/N] " answer
  [ "$answer" = y ] || {
    echo "not approved"
    exit 1
  }

  signature="$(
    message \
      | gpg --armor --detach-sign ${DOMICILE_GATE_KEY:+--local-user "$DOMICILE_GATE_KEY"}
  )"
  gh pr comment "$pr" --repo "$repo" --body "Security gate approval of \`$head\`'s findings (\`$subject\`).

\`\`\`
$signature
\`\`\`"
  not_waiting
}

exec_one=
[ "$#" -gt 1 ] || exec_one=yes
signed=()
unsigned=()
for pr in "$@"; do
  [ "${exec_one:-}" = yes ] ||
    printf '\n\e[1;7m Pull request #%s (%s of %s) \e[0m\n' "$pr" $((${#signed[@]} + ${#unsigned[@]} + 1)) "$#"
  # Not as a condition, which would turn off `set -e` inside it.
  set +e
  (
    set -e
    approve_one "$pr"
  )
  status=$?
  set -e
  if [ "$status" -eq 0 ]; then
    signed+=("#$pr")
  else
    unsigned+=("#$pr")
  fi
done
if [ "${exec_one:-}" != yes ]; then
  echo
  echo "Signed: ${signed[*]:-none}"
  echo "Not signed: ${unsigned[*]:-none}"
fi
[ "${#unsigned[@]}" -eq 0 ]
