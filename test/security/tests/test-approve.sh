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
# that adds two workflows and a binary.
REMOTE="$WORK/remote.git"
git init -q -b main "$WORK/src"
git -C "$WORK/src" -c user.name=t -c user.email=t@t commit -q --allow-empty -m base
mkdir -p "$WORK/src/.github"
echo 'on: push' > "$WORK/src/.github/x.yml"
echo 'on: pull_request' > "$WORK/src/.github/y.yml"
printf '\0\1\2' > "$WORK/src/blob.bin"
git -C "$WORK/src" add -A
git -C "$WORK/src" -c user.name=t -c user.email=t@t commit -q -m change
HEAD_SHA="$(git -C "$WORK/src" rev-parse HEAD)"
git clone -q --bare "$WORK/src" "$REMOTE"
git -C "$REMOTE" config uploadpack.allowFilter true
git -C "$REMOTE" update-ref refs/heads/main "$HEAD_SHA~1"
git -C "$REMOTE" update-ref refs/pull/7/head "$HEAD_SHA"
export DOMICILE_GATE_REMOTE="file://$REMOTE"
export XDG_CACHE_HOME="$WORK/cache"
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
  ("pr view") printf '{"headRefOid":"$HEAD_SHA","baseRefName":"main","title":"Add a \\\\u001b[8mthing","body":"It adds the thing.\\\\r","author":{"login":"someone"}}\n' ;;
  ("api -H") printf '%s\n' "\$*" >> "$WORK/diffs"; printf 'the diff\n+added \033[8mhidden\r\n'
    # A diff longer than a pipe holds, for a pager quit before its end.
    [ ! -e "$WORK/long" ] || seq 200000 ;;
  ("api --paginate") printf 'a.ts\n' ;;
  ("pr comment") shift 2; printf '%s\n' "\$@" > "$WORK/comment" ;;
  (*) echo "unexpected gh \$*" >&2; exit 1 ;;
esac
STUB
chmod +x "$WORK/bin/gh"

export PAGER=cat
printf 'n\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 > /dev/null 2>&1
expect "declining posts nothing" "no" "$([ -e "$WORK/comment" ] && echo yes || echo no)"
expect "it shows the diff from the merge base to exactly the signed head" "yes" \
  "$(grep -qx "api -H Accept: application/vnd.github.diff repos/cprussin/domicile/compare/main...$HEAD_SHA" "$WORK/diffs" && echo yes || echo no)"
expect "it pages the diff and links it on GitHub" "yes" \
  "$(printf 'n\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 2>/dev/null \
    | grep -c -e '^the diff$' -e "^This diff on GitHub: https://github.com/cprussin/domicile/compare/main...$HEAD_SHA\$" \
    | grep -qx 2 && echo yes || echo no)"

shown="$(printf 'n\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 2>/dev/null)"
# What it shows, without its own colors.
uncolored() { sed -e 's/\x1b\[[0-9;]*m//g' <<< "$1"; }
text="$(uncolored "$shown")"
expect "it colors added lines" "yes" \
  "$(grep -q $'\e\\[32m+added' <<< "$shown" && echo yes || echo no)"
expect "the diff's own escapes and carriage returns show as text" "yes" \
  "$(grep -qF '+added ^[[8mhidden^M' <<< "$shown" && echo yes || echo no)"

expect "it shows the title, author and description, with their escapes as text" "yes" \
  "$(grep -qxF ' #7 Add a ^[[8mthing ' <<< "$text" && grep -qx "by someone, at $HEAD_SHA" <<< "$text" \
    && grep -qxF '  It adds the thing.^M' <<< "$text" && echo yes || echo no)"
findings="$(sed -n '/^── Why it needs/,/^── Files changed/p' <<< "$text")"
expect "it runs the gate's checks on the pull request and lists the findings by rule" "yes" \
  "$(grep -q '^── Why it needs your approval (3 findings) ─' <<< "$findings" \
    && grep -qx 'binary-file' <<< "$findings" && grep -qx 'sensitive-path' <<< "$findings" \
    && [ "$(grep -c '^  Check: ' <<< "$findings")" = 2 ] \
    && grep -q '^  • .github/x.yml: ' <<< "$findings" && grep -q '^  • .github/y.yml: ' <<< "$findings" \
    && grep -q '^  • blob.bin: ' <<< "$findings" && echo yes || echo no)"
expect "it keeps its clone, holding no file contents but those the checks read" "yes" \
  "$(git -C "$XDG_CACHE_HOME/domicile-approve/cprussin-domicile.git" config remote.origin.partialclonefilter | grep -qx blob:none && echo yes || echo no)"
expect "it colors each section's heading and each rule" "yes" \
  "$(grep -q $'^\e\\[1;36m── Why it needs' <<< "$shown" && grep -qx $'\e\\[1;33msensitive-path\e\\[0m' <<< "$shown" && echo yes || echo no)"
expect "the findings come before the diff" "yes" \
  "$([ "$(grep -n '^sensitive-path$' <<< "$text" | cut -d: -f1)" -lt "$(grep -n '^the diff$' <<< "$text" | cut -d: -f1)" ] && echo yes || echo no)"

not_available() {
  shown="$(printf 'n\n' | PATH="$WORK/bin:$PATH" "$@" "$ROOT/scripts/approve.sh" 7 2>/dev/null)"
  text="$(uncolored "$shown")"
  grep -q "report for this head is not available" <<< "$text" && grep -qx 'the diff' <<< "$text" \
    && ! grep -q '^sensitive-path$' <<< "$text" && printf '%s\n' "$text"
}
expect "a pull request that moved while it was read is not checked, and it says so" "yes" \
  "$(git -C "$REMOTE" update-ref refs/pull/7/head "$HEAD_SHA~1"
    not_available env | grep -q 'moved while it was read' && echo yes || echo no
    git -C "$REMOTE" update-ref refs/pull/7/head "$HEAD_SHA")"
expect "a fetch that fails says what git answered, and it still shows the diff" "yes" \
  "$(not_available env DOMICILE_GATE_REMOTE="file://$WORK/nowhere.git" | grep -q "Couldn't fetch the pull request from file://$WORK/nowhere.git" && echo yes || echo no)"
expect "run without the flake's gate checks, it says how to get them" "yes" \
  "$(not_available env -u DOMICILE_GATE_FINDINGS | grep -q 'run it with nix run' && echo yes || echo no)"

# Quitting the pager before the end of a long diff still asks to sign.
printf '#!/usr/bin/env bash\nread -r line\n' > "$WORK/bin/quitter"
chmod +x "$WORK/bin/quitter"
touch "$WORK/long"
printf 'y\n' | PAGER=quitter PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 > /dev/null 2>&1
rm "$WORK/long"
expect "quitting the pager early still asks to sign" "yes" "$([ -e "$WORK/comment" ] && echo yes || echo no)"
rm -f "$WORK/comment"
expect "a PAGER with arguments works, as in git" "yes" \
  "$(printf 'n\n' | PAGER="sed -n 1p" PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 2>/dev/null \
    | grep -q '^Sign an approval\|#7' && echo yes || echo no)"

printf 'y\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 > /dev/null 2>&1
sed -n '/BEGIN PGP SIGNATURE/,/END PGP SIGNATURE/p' "$WORK/comment" > "$WORK/sig.asc"
# The fingerprint of the findings, as the gate finds it at this head.
held="$(GIT_DIR="$XDG_CACHE_HOME/domicile-approve/cprussin-domicile.git" "$DOMICILE_GATE_FINDINGS" \
  --base refs/gate/base --head "$HEAD_SHA" | jq -r .fingerprint)"
printf 'domicile-gate approve\nrepository cprussin/domicile\npull-request 7\nheld %s\n' "$held" > "$WORK/message"
expect "the comment holds a signature of the findings' fingerprint" "0" \
  "$(gpg --batch --verify "$WORK/sig.asc" "$WORK/message" 2>/dev/null; echo $?)"

exit "$FAILED"
