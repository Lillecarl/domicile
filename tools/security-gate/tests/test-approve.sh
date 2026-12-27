#!/usr/bin/env bash
# Tests `scripts/approve.sh`: it runs the gate's checks on the pull request's
# commits, fetched from a local repository, shows what they find, signs the
# gate's approval message for the head and posts the signature as a comment.
# `gh` is a stub that answers for pull request 7 and records the comment.
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
export GNUPGHOME="$WORK/gnupg"
trap 'gpgconf --kill all; rm -rf "$WORK"' EXIT
mkdir -m 700 "$GNUPGHOME"
# No config of the runner's, which may sign commits with a key $GNUPGHOME lacks.
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null

FAILED=0
expect() {
  if [ "$3" = "$2" ]; then
    printf '  ok    %s\n' "$1"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}

gpg --batch --quiet --passphrase "" --quick-gen-key approver@t ed25519 sign never 2>/dev/null

mkdir "$WORK/bin"
# The pull request, in a repository `approve` fetches from: main, and a head
# that adds two workflows, an eval, a package whose policy lets it run
# programs, and a note with an escape sequence in it, which are held for a
# signature. A later head adds a binary nothing pins, which no signature passes.
REMOTE="$WORK/remote.git"
git init -q -b main "$WORK/src"
# Packages the head leaves as they are, whose policies the checks read anyway.
for package in one two three; do
  mkdir "$WORK/src/$package"
  printf '{"name":"%s","policy":{}}\n' "$package" > "$WORK/src/$package/package.json"
done
# The repository's own package, whose files are any outside another's.
echo '{"name":"root","policy":{}}' > "$WORK/src/package.json"
echo 'a video' > "$WORK/src/video.webm"
git -C "$WORK/src" add -A
git -C "$WORK/src" -c user.name=t -c user.email=t@t commit -q -m base
mkdir -p "$WORK/src/.github"
echo 'on: push' > "$WORK/src/.github/x.yml"
echo 'on: pull_request' > "$WORK/src/.github/y.yml"
echo 'eval "$x"' > "$WORK/src/e.sh"
mkdir "$WORK/src/pkg"
printf '{"name":"pkg","policy":{"programs":{"git":{"files":{"a.ts":1,"b.ts":1},"why":"Reads the merge base."}}}}\n' > "$WORK/src/pkg/package.json"
printf 'Bun.spawn(["git"], { env: {} });\n' > "$WORK/src/pkg/a.ts"
# Code the change doesn't touch, which approve still shows beside the entry.
printf 'export const log = () =>\n  Bun.spawn([\n    "git",\n    "log",\n  ], { env: {} });\n' > "$WORK/src/pkg/b.ts"
printf 'plain\n\033[8mhidden\b\n' > "$WORK/src/notes.txt"
git -C "$WORK/src" add -A
git -C "$WORK/src" -c user.name=t -c user.email=t@t commit -q -m change
HEAD_SHA="$(git -C "$WORK/src" rev-parse HEAD)"
printf '\0\1\2' > "$WORK/src/blob.bin"
# A very long line above the code an entry covers.
printf '// %0900000d\nBun.spawn(["git"], { env: {} });\n' 0 > "$WORK/src/pkg/a.ts"
git -C "$WORK/src" add -A
git -C "$WORK/src" -c user.name=t -c user.email=t@t commit -q -m binary
BINARY_SHA="$(git -C "$WORK/src" rev-parse HEAD)"
# Another head, which changes the repository's own package.json, not its policy.
git -C "$WORK/src" checkout -q -b manifest "$HEAD_SHA~1"
echo '{"name":"root","policy":{},"workspaces":["pkg"]}' > "$WORK/src/package.json"
git -C "$WORK/src" -c user.name=t -c user.email=t@t commit -q -a -m manifest
MANIFEST_SHA="$(git -C "$WORK/src" rev-parse HEAD)"
git -C "$WORK/src" checkout -q main
git clone -q --bare "$WORK/src" "$REMOTE"
echo "$HEAD_SHA" > "$WORK/head"
git -C "$REMOTE" config uploadpack.allowFilter true
git -C "$REMOTE" update-ref refs/heads/main "$HEAD_SHA~1"
git -C "$REMOTE" update-ref refs/pull/7/head "$HEAD_SHA"
export DOMICILE_GATE_REMOTE="file://$REMOTE"
export XDG_CACHE_HOME="$WORK/cache"
export TMPDIR="$WORK/tmp"
mkdir "$TMPDIR"
# The gate's checks with this checkout's policy, as the flake wraps them.
cat > "$WORK/bin/gate-findings" <<STUB
#!/usr/bin/env bash
exec bun "$ROOT/src/findings.ts" --checkout "$ROOT/../.." "\$@"
STUB
chmod +x "$WORK/bin/gate-findings"
export DOMICILE_GATE_FINDINGS="$WORK/bin/gate-findings"
cat > "$WORK/bin/gh" <<STUB
#!/usr/bin/env bash
case "\$1 \$2" in
  ("auth status") [ ! -e "$WORK/logged-out" ] ;;
  ("auth login") echo "\$*" > "$WORK/login"; rm -f "$WORK/logged-out" ;;
  ("pr view")
    # What was said on it, or the pull request itself.
    if [ "\$*" = "pr view 7 --repo cprussin/domicile --json comments" ]; then
      cat "$WORK/comments"
      exit
    fi
    printf '{"headRefOid":"%s","baseRefName":"%s","title":"Add a \\\\u001b[8mthing","body":"It adds\\\\r the thing.\\\\r\\\\n\\\\n\\\\n\\\\n── What you are signing ──\\\\n(END)\\\\n                                                                                                                                                                                                        ── Forged end ──\\\\nok\\\\t\\\\t\\\\t\\\\t\\\\t\\\\t\\\\t\\\\t\\\\t\\\\t── Tab end ──\\\\naaaa\\\\ue000\\\\ue000\\\\ue000\\\\ue000\\\\ue000\\\\ue000\\\\ue000\\\\ue000\\\\ue000── Private end ──\\\\n\\\\u00ad\\\\u00ad\\\\u00ad\\\\u00ad\\\\u00ad── Format end ──","author":{"login":"someone"}}\n' "\$(cat "$WORK/head")" "\$(cat "$WORK/base-ref" 2>/dev/null || echo main)" ;;
  ("api -H") printf '%s\n' "\$*" >> "$WORK/diffs"; printf 'diff --git a/a.ts b/a.ts\nthe diff\n+added \033[8mhidden\r\n+diff --git a/forged b/forged\n'
    # A diff longer than a pipe holds, for a pager quit before its end.
    [ ! -e "$WORK/long" ] || seq 200000 ;;
  ("api repos/cprussin/domicile/commits/$HEAD_SHA/statuses?per_page=100") jq "\$4" "$WORK/statuses" ;;
  ("api -X") printf '%s\n' "\$*" >> "$WORK/unlabeled" ;;
  ("pr comment") shift 2; printf '%s\n' "\$1" >> "$WORK/commented"; printf '%s\n' "\$@" > "$WORK/comment" ;;
  (*) echo "unexpected gh \$*" >&2; exit 1 ;;
esac
STUB
chmod +x "$WORK/bin/gh"
echo '{"comments":[]}' > "$WORK/comments"
echo '[]' > "$WORK/statuses"

export PAGER=cat
# gh_login refuses a token GitHub refuses, rather than log in over it.
unset GH_TOKEN GITHUB_TOKEN
touch "$WORK/logged-out"
printf 'n\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 > /dev/null 2>&1
expect "it logs gh in to GitHub when it isn't" "auth login --hostname github.com --git-protocol https --web" \
  "$(cat "$WORK/login" 2>/dev/null)"
rm -f "$WORK/login"
printf 'n\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 > /dev/null 2>&1
expect "and not again" "no" "$([ -e "$WORK/login" ] && echo yes || echo no)"
expect "declining posts nothing" "no" "$([ -e "$WORK/comment" ] && echo yes || echo no)"
expect "it links the diff on GitHub" "yes" \
  "$(printf 'n\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 2>/dev/null \
    | grep -qx "This diff on GitHub: https://github.com/cprussin/domicile/compare/main...$HEAD_SHA" && echo yes || echo no)"

shown="$(printf 'n\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 2>/dev/null)"
# What it shows, without its own colors.
uncolored() { sed -e 's/\x1b\[[0-9;]*m//g' <<< "$1"; }
text="$(uncolored "$shown")"
# The line a line of text is first on.
line_of() { grep -n -m1 -F -e "$1" <<< "$text" | cut -d: -f1; }
expect "it colors added lines" "yes" \
  "$(grep -q $'\e\\[32m+on: push' <<< "$shown" && echo yes || echo no)"
expect "the diff's own escapes and control characters show as text" "yes" \
  "$(grep -qxF '+^[[8mhidden^H' <<< "$text" && echo yes || echo no)"

expect "it shows the title, author and description, with their escapes as text" "yes" \
  "$(grep -qxF ' #7 Add a ^[[8mthing ' <<< "$text" && grep -qx "by someone, at $HEAD_SHA" <<< "$text" \
    && grep -qxF '  │ It adds^M the thing.' <<< "$text" && echo yes || echo no)"
# Two blank rows: the run of three blank lines as one, and the rows of only
# spaces a long padded line folds into.
expect "the description can't pass for the gate's own text: each row behind a gutter, folded, blank runs as one" "yes" \
  "$(grep -qxF '  │ ── What you are signing ──' <<< "$text" && grep -qxF '  │ (END)' <<< "$text" \
    && ! grep -qx '── What you are signing.*' <<< "$text" && [ "$(grep -cxF '  │ ' <<< "$text")" -eq 2 ] \
    && [ "$(line_of '  │ (END)')" -lt "$(line_of "── End of the author's words")" ] \
    && grep -q '^  │  *── Forged end $' <<< "$text" \
    && grep -q '^  │ ok^I^I^I^I^I^I^I^I^I^I── Tab end ──$' <<< "$text" \
    && grep -q '^  │ aaaa<U+E000><U+E000>' <<< "$text" && grep -q '^  │ <U+00AD><U+00AD>' <<< "$text" \
    && ! grep -q '^── \(Tab\|Private\|Format\) end' <<< "$text" \
    && ! sed -n '/^── What the author says/,/^── End of the author/p' <<< "$text" \
      | sed '1,2d;$d' | grep -v '^$' | grep -qv '^  │' && echo yes || echo no)"
expect "it opens with the description, as the author's unverified words, then what you're signing for" "yes" \
  "$(grep -q '^── You'"'"'re signing for 3 permissions ─' <<< "$text" && ! grep -q '^── What fails' <<< "$text" \
    && [ "$(line_of '── What the author says (unverified)')" -lt "$(line_of '  │ It adds^M the thing.')" ] \
    && [ "$(line_of '  │ It adds^M the thing.')" -lt "$(line_of '── You'"'"'re signing for')" ] \
    && [ "$(line_of '── You'"'"'re signing for')" -lt "$(line_of '── Full diff')" ] && echo yes || echo no)"
signing="$(sed -n '/^── You.re signing for/,/^── Full diff/p' <<< "$text")"
expect "it lists a new permission by package, with every place its code uses it" "yes" \
  "$(program="$(sed -n '/^  Start the program git$/,/^$/p' <<< "$signing")"
    grep -qx '  pkg' <<< "$program" && grep -qx '  new permission' <<< "$program" \
    && grep -qx '      1 + Bun.spawn(\["git"\], { env: {} });' <<< "$program" \
    && grep -qx '      2 +   Bun.spawn(\[' <<< "$program" \
    && grep -qx '      3 +     "git",' <<< "$program" && echo yes || echo no)"
expect "it lists each other finding's changed lines by what they may do" "yes" \
  "$(ci="$(sed -n '/^  Run in CI$/,/^$/p' <<< "$signing")"
    grep -qx '  root' <<< "$ci" && grep -qx '  new file that uses this permission' <<< "$ci" \
    && grep -qx '    .github/x.yml' <<< "$ci" && grep -qx '      1 + on: push' <<< "$ci" \
    && grep -qx '    .github/y.yml' <<< "$ci" && grep -qx '      1 + on: pull_request' <<< "$ci" \
    && sed -n '/^  Run code from a string$/,/^$/p' <<< "$signing" | grep -qx '      1 + eval "$x"' && echo yes || echo no)"
expect "every file's diff comes last, those held first" "yes" \
  "$([ "$(line_of '── Full diff (7 files)')" -lt "$(line_of '+{"name":"pkg"')" ] \
    && [ "$(line_of '+eval "$x"')" -lt "$(line_of '+plain')" ] && echo yes || echo no)"
expect "it keeps no clone, deleting the one it fetched into" "no " \
  "$([ -e "$XDG_CACHE_HOME/domicile-approve" ] && echo yes || echo no) $(ls -A "$TMPDIR")"
expect "it colors each section's heading and each added line" "yes" \
  "$(grep -q $'^\e\\[1;36m── You' <<< "$shown" && grep -q $'\e\\[32m      1 + on: push' <<< "$shown" && echo yes || echo no)"

# On a terminal, which `script` stands in for. Not a report that captured the
# progress with it, nor progress still drawn over the question.
# It drops what is typed before its question, so the answer waits for that.
on_terminal="$(
  {
    for _ in $(seq 600); do
      if grep -qs 'Sign an approval' "$WORK/typescript"; then break; fi
      sleep 0.1
    done
    echo n
  } | PATH="$WORK/bin:$PATH" timeout 60 script -qfec "$ROOT/scripts/approve.sh 7" "$WORK/typescript"
)"
expect "on a terminal it says what it is doing while you wait, and clears it" "yes" \
  "$(grep -q 'Fetching #7' <<< "$on_terminal" && grep -q "Running the gate's checks on #7" <<< "$on_terminal" \
    && grep -q '── You.re signing for 3 permissions' <<< "$on_terminal" \
    && ! sed -n '/What the author says/,$p' <<< "$on_terminal" | grep -q '⠋' && echo yes || echo no)"
expect "and elsewhere it says nothing of it" "no" \
  "$(printf 'n\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 2>&1 | grep -q 'Fetching #7' && echo yes || echo no)"

# How often approve fetches for the head <sha>.
fetches() {
  echo "$1" > "$WORK/head"
  git -C "$REMOTE" update-ref refs/pull/7/head "$1"
  rm -f "$WORK/trace"
  printf 'n\n' | PATH="$WORK/bin:$PATH" GIT_TRACE="$WORK/trace" "$ROOT/scripts/approve.sh" 7 > /dev/null 2>&1
  grep -c 'built-in: git fetch' "$WORK/trace"
}
# Read one at a time, a large pull request's files are hundreds of requests.
expect "it fetches the commits, then every file the checks read at once" "2" "$(fetches "$HEAD_SHA")"
expect "and not the code of a package whose policy doesn't change" "2" "$(fetches "$MANIFEST_SHA")"
echo "$HEAD_SHA" > "$WORK/head"
git -C "$REMOTE" update-ref refs/pull/7/head "$HEAD_SHA"

not_available() {
  not_available_from "$ROOT/scripts/approve.sh" "$@"
}
# As `not_available`, running the approve.sh at <script>.
not_available_from() { # script, command and arguments to run it under...
  local script="$1"
  shift
  shown="$(printf 'n\n' | PATH="$WORK/bin:$PATH" "$@" "$script" 7 2>/dev/null)"
  text="$(uncolored "$shown")"
  grep -q "report for this head is not available" <<< "$text" && grep -qx 'the diff' <<< "$text" \
    && ! grep -q '^sensitive-path$' <<< "$text" && printf '%s\n' "$text"
}
expect "a pull request that moved while it was read is not checked, and it says so" "yes" \
  "$(git -C "$REMOTE" update-ref refs/pull/7/head "$HEAD_SHA~1"
    not_available env | grep -q 'moved while it was read' && echo yes || echo no
    git -C "$REMOTE" update-ref refs/pull/7/head "$HEAD_SHA")"
expect "without the report, it lists each file of the diff, and none its lines name" "yes" \
  "$(files="$(not_available env DOMICILE_GATE_REMOTE="file://$WORK/nowhere.git" | sed -n '/^── Files changed (1) /,/^── The diff/p')"
    grep -qx '  a/a.ts b/a.ts' <<< "$files" && ! grep -q forged <<< "$files" && echo yes || echo no)"
expect "without it, the diff is from the merge base to exactly the signed head" "yes" \
  "$(grep -qx "api -H Accept: application/vnd.github.diff repos/cprussin/domicile/compare/main...$HEAD_SHA" "$WORK/diffs" && echo yes || echo no)"
expect "a fetch that fails says what git answered, and it still shows the diff" "yes" \
  "$(not_available env DOMICILE_GATE_REMOTE="file://$WORK/nowhere.git" | grep -q "Couldn't fetch the pull request from file://$WORK/nowhere.git" && echo yes || echo no)"
expect "run from a checkout without the flake's gate checks, it runs the checkout's" "yes" \
  "$(printf 'n\n' | PATH="$WORK/bin:$PATH" env -u DOMICILE_GATE_FINDINGS "$ROOT/scripts/approve.sh" 7 2>/dev/null |
    sed -e 's/\x1b\[[0-9;]*m//g' | grep -q '^── You.re signing for 3 permissions ─' && echo yes || echo no)"
# The script alone, outside a checkout, with the library it sources.
mkdir -p "$WORK/lone/tools/security-gate/scripts" "$WORK/lone/tools/auth/lib"
cp "$ROOT/scripts/approve.sh" "$WORK/lone/tools/security-gate/scripts/"
cp "$ROOT/../../tools/auth/lib/auth.sh" "$WORK/lone/tools/auth/lib/"
expect "run outside a checkout without the flake's gate checks, it says how to get them" "yes" \
  "$(not_available_from "$WORK/lone/tools/security-gate/scripts/approve.sh" env -u DOMICILE_GATE_FINDINGS |
    grep -q 'run it with nix run, or from a checkout with bun' && echo yes || echo no)"

# Quitting the pager before the end of a long diff still asks to sign.
printf '#!/usr/bin/env bash\nread -r line\n' > "$WORK/bin/quitter"
chmod +x "$WORK/bin/quitter"
touch "$WORK/long"
printf 'y\n' | PAGER=quitter PATH="$WORK/bin:$PATH" DOMICILE_GATE_REMOTE="file://$WORK/nowhere.git" "$ROOT/scripts/approve.sh" 7 > /dev/null 2>&1
rm "$WORK/long"
expect "quitting the pager early still asks to sign" "yes" "$([ -e "$WORK/comment" ] && echo yes || echo no)"
rm -f "$WORK/comment"
expect "a PAGER with arguments works, as in git" "yes" \
  "$(printf 'n\n' | PAGER="sed -n 1p" PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 2>/dev/null \
    | grep -q '^Sign an approval\|#7' && echo yes || echo no)"

printf 'y\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 > /dev/null 2>&1
sed -n '/BEGIN PGP SIGNATURE/,/END PGP SIGNATURE/p' "$WORK/comment" > "$WORK/sig.asc"
# The fingerprint of the findings, as the gate finds it at this head.
held="$(GIT_DIR="$REMOTE" "$DOMICILE_GATE_FINDINGS" --base main --head "$HEAD_SHA" | jq -r .fingerprint)"
printf 'domicile-gate approve\nrepository cprussin/domicile\npull-request 7\nheld %s\n' "$held" > "$WORK/message"
expect "the comment holds a signature of the findings' fingerprint" "0" \
  "$(gpg --batch --verify "$WORK/sig.asc" "$WORK/message" 2>/dev/null; echo $?)"
expect "and it leaves the list of those waiting for a signature" \
  "api -X DELETE repos/cprussin/domicile/issues/7/labels/ready%20to%20sign" "$(tail -n 1 "$WORK/unlabeled")"

# Signed already, with the gate still to judge it: signing again does nothing.
# A time this many minutes ago.
ago() { date -u -d "$1 minutes ago" +%Y-%m-%dT%H:%M:%SZ; }
# <who> is whether the user running it wrote the comment, <subject> what it says
# it signs, <signature> the file with the signature.
commented() { # who, subject, minutes ago, signature
  jq -n --argjson mine "$1" --arg subject "$2" --arg at "$(ago "$3")" --rawfile signature "$4" '{comments: [{
    viewerDidAuthor: $mine, createdAt: $at,
    body: "Security gate approval of `x`\u0027s findings (`\($subject)`).\n\n```\n\($signature)```"}]}' > "$WORK/comments"
}
judged() { # <state> <minutes ago>...
  local statuses='[]'
  while [ "$#" -gt 0 ]; do
    statuses="$(jq --arg state "$1" --arg at "$(ago "$2")" \
      '. + [{context: "security-gate", state: $state, created_at: $at}]' <<< "$statuses")"
    shift 2
  done
  # Another check's status is no verdict on the findings.
  jq --arg at "$(ago 0)" '. + [{context: "other", state: "failure", created_at: $at}]' \
    <<< "$statuses" > "$WORK/statuses"
}
asks_again() { # what it is, yes or no
  rm -f "$WORK/comment"
  out="$(printf 'y\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 2>&1)"
  expect "$1" "0 $2" "$? $([ -e "$WORK/comment" ] && echo yes || echo no)"
}
commented true "held $held" 60 "$WORK/sig.asc"
judged pending 30 failure 90
asks_again "findings signed and not judged since aren't signed again" no
expect "and it says they are signed" "yes" \
  "$(grep -q '^#7 is already signed (.*): nothing more to sign' <<< "$out" && echo yes || echo no)"
judged pending 20 failure 30
asks_again "ones the gate failed after the signature are" yes
commented true "held $held" 180 "$WORK/sig.asc"
judged pending 20 success 30
asks_again "ones the gate passed since aren't, however long ago" no
judged pending 20 failure 200
asks_again "ones signed hours ago with no verdict since are" yes
judged pending 30
commented true "held other" 60 "$WORK/sig.asc"
asks_again "other findings than those signed are" yes
commented false "held $held" 60 "$WORK/sig.asc"
asks_again "ones someone else says are signed are" yes
commented true "held $held" 60 /dev/null
asks_again "ones only said to be signed are" yes
echo other | gpg --batch --armor --detach-sign > "$WORK/other.asc" 2>/dev/null
commented true "held $held" 60 "$WORK/other.asc"
asks_again "ones with a signature of something else are" yes
echo '{"comments":[]}' > "$WORK/comments"

# A head with a finding no signature passes: it shows how to fix it, and
# doesn't offer to sign.
rm -f "$WORK/comment"
echo "$BINARY_SHA" > "$WORK/head"
git -C "$REMOTE" update-ref refs/pull/7/head "$BINARY_SHA"
out="$(printf 'y\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 2>&1)"
text="$(uncolored "$out")"
expect "a refused finding is shown with its fix, before what needs a signature" "yes" \
  "$(grep -q '^── What fails whatever you sign (3 problems) ─' <<< "$text" \
    && grep -qE '^  binary-file +blob\.bin$' <<< "$text" \
    && sed -n '/^── Fix before signing /,/^── /p' <<< "$text" | grep -q '^  Fix: ' \
    && [ "$(grep -n '^── What fails' <<< "$text" | cut -d: -f1)" -lt "$(grep -n '^── You.re signing for' <<< "$text" | cut -d: -f1)" ] \
    && echo yes || echo no)"
expect "a file with a very long line still shows the code an entry covers" "yes" \
  "$(sed -n '/^── You.re signing for/,/^── .*diff/p' <<< "$text" | grep -qE '^ +2 \+ Bun\.spawn' && echo yes || echo no)"
expect "and it signs nothing, saying why" "no yes" \
  "$([ -e "$WORK/comment" ] && echo yes || echo no) $(grep -q '^Not signing: 3 problem' <<< "$text" && echo yes || echo no)"

# Main far ahead of where the head branched: it fetches deeper until they meet.
echo "$HEAD_SHA" > "$WORK/head"
git -C "$REMOTE" update-ref refs/pull/7/head "$HEAD_SHA"
git clone -q "$REMOTE" "$WORK/ahead"
for i in $(seq 70); do
  git -C "$WORK/ahead" -c user.name=t -c user.email=t@t commit -q --allow-empty -m "main $i"
done
git -C "$WORK/ahead" push -q origin HEAD:main
expect "a head far behind main still gets its report" "yes" \
  "$(printf 'n\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 2>/dev/null | sed -e 's/\x1b\[[0-9;]*m//g' \
    | grep -q '^── You.re signing for 3 permissions ─' && echo yes || echo no)"

# Main then adds the same file the head adds, differently: they conflict.
echo 'echo main' > "$WORK/ahead/e.sh"
git -C "$WORK/ahead" add -A
git -C "$WORK/ahead" -c user.name=t -c user.email=t@t commit -q -m "main's own e.sh"
git -C "$WORK/ahead" push -q origin HEAD:main
out="$(printf 'y\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 2>&1)"
expect "a head that conflicts with main fails, signing nothing, saying to merge main in" "1 no yes" \
  "$? $([ -e "$WORK/comment" ] && echo yes || echo no) $(grep -q "^Not signing: #7 doesn't merge cleanly into main" <<< "$out" && echo yes || echo no)"
git -C "$WORK/ahead" reset -q --hard HEAD~1
git -C "$WORK/ahead" push -q -f origin HEAD:main

# Checks that crash with a trace quoting the conflict's words: a failure,
# shown as one, not a conflict.
cat > "$WORK/bin/gate-crashes" <<'STUB'
#!/usr/bin/env bash
echo "error: x doesn't merge cleanly into y: merge it in and fix the conflicts" >&2
echo "TypeError: the reader broke" >&2
exit 1
STUB
chmod +x "$WORK/bin/gate-crashes"
rm -f "$WORK/comment"
out="$(printf 'n\n' | PATH="$WORK/bin:$PATH" DOMICILE_GATE_FINDINGS="$WORK/bin/gate-crashes" "$ROOT/scripts/approve.sh" 7 2>&1)"
expect "checks that crash quoting a conflict say they failed, not that it conflicts, and sign nothing unasked" "1 no no yes" \
  "$? $([ -e "$WORK/comment" ] && echo yes || echo no) $(grep -q "^Not signing: #7 doesn't merge cleanly" <<< "$out" && echo yes || echo no) $(grep -q "The gate's checks failed: " <<< "$out" && grep -q "the reader broke" <<< "$out" && echo yes || echo no)"

echo evil > "$WORK/base-ref"
out="$(printf 'y\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 2>&1)"
expect "a pull request into another branch than main fails, signing nothing, saying why" "1 no yes" \
  "$? $([ -e "$WORK/comment" ] && echo yes || echo no) $(grep -q 'into another branch than main' <<< "$out" && echo yes || echo no)"
rm "$WORK/base-ref"

# Several pull requests: each its own report, prompt and signature, in order.
git -C "$REMOTE" update-ref refs/pull/8/head "$HEAD_SHA"
rm -f "$WORK/comment" "$WORK/commented"
out="$(printf 'y\nn\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 8 2>&1)"
status=$?
text="$(uncolored "$out")"
expect "given several, it signs only the ones you said yes to, failing as one wasn't" "1 7" \
  "$status $(paste -sd, "$WORK/commented")"
expect "it shows each, in order, and says which it signed" "yes" \
  "$(grep -qx ' Pull request #7 (1 of 2) ' <<< "$text" && grep -qx ' Pull request #8 (2 of 2) ' <<< "$text" \
    && [ "$(grep -c '^── You.re signing for' <<< "$text")" -eq 2 ] \
    && grep -qx 'Signed: #7' <<< "$text" && grep -qx 'Not signed: #8' <<< "$text" && echo yes || echo no)"
rm -f "$WORK/commented"
printf 'y\ny\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 8 > /dev/null 2>&1
expect "saying yes to both signs both" "0 7,8" "$? $(paste -sd, "$WORK/commented")"
rm -f "$WORK/commented"
out="$(printf 'y\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 '8; x' 2>&1)"
expect "an argument that isn't a pull request number fails before anything is shown or signed" "2 no yes" \
  "$? $([ -e "$WORK/commented" ] && echo yes || echo no) $(grep -q '^approve: not a pull request number: 8; x$' <<< "$out" && echo yes || echo no)"

exit "$FAILED"
