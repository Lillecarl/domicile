#!/usr/bin/env bash
# Tests `scripts/approve.sh`: it signs the gate's approval message for the pull
# request's current head and posts the signature as a comment. `gh` is a stub
# that answers for pull request 7 at head `abc123` and records the comment.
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
# The gate's report, as its job logs it.
report="$(printf '{"head":"abc123","findings":[{"rule":"sensitive-path","path":".github/x.yml","why":"CI.","verify":"Read every line."},{"rule":"sensitive-path","path":".github/y.yml","why":"CI.","verify":"Read every line."},{"rule":"new-dependency","path":"bun.lock","why":"left-pad is new.","verify":"Check the name."}]}' | base64 -w0)"
stale="$(printf '{"head":"old999","findings":[]}' | base64 -w0)"
cat > "$WORK/bin/gh" <<STUB
#!/usr/bin/env bash
case "\$1 \$2" in
  ("pr view") printf '{"headRefOid":"abc123","baseRefName":"main","title":"Add a \\\\u001b[8mthing","body":"It adds the thing.\\\\r","author":{"login":"someone"}}\n' ;;
  ("api -H") printf '%s\n' "\$*" >> "$WORK/diffs"; printf 'the diff\n+added \033[8mhidden\r\n' ;;
  ("api --paginate") printf 'a.ts\n' ;;
  ("api repos/cprussin/domicile/commits/abc123/statuses")
    [ -e "$WORK/no-status" ] || echo https://github.com/cprussin/domicile/actions/runs/42 ;;
  ("api repos/cprussin/domicile/actions/runs/42/jobs") echo 9 ;;
  ("api repos/cprussin/domicile/actions/jobs/9/logs")
    echo "2026-11-30T00:00:00Z domicile-gate-report $stale"
    if [ -e "$WORK/stale" ]; then
      echo "2026-11-30T00:00:01Z domicile-gate-report $stale"
    else
      echo "2026-11-30T00:00:01Z domicile-gate-report $report"
    fi ;;
  ("pr comment") shift 2; printf '%s\n' "\$@" > "$WORK/comment" ;;
  (*) echo "unexpected gh \$*" >&2; exit 1 ;;
esac
STUB
chmod +x "$WORK/bin/gh"

export PAGER=cat
printf 'n\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 > /dev/null 2>&1
expect "declining posts nothing" "no" "$([ -e "$WORK/comment" ] && echo yes || echo no)"
expect "it shows the diff from the merge base to exactly the signed head" "yes" \
  "$(grep -qx 'api -H Accept: application/vnd.github.diff repos/cprussin/domicile/compare/main...abc123' "$WORK/diffs" && echo yes || echo no)"
expect "it pages the diff and links it on GitHub" "yes" \
  "$(printf 'n\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 2>/dev/null \
    | grep -c -e '^the diff$' -e '^This diff on GitHub: https://github.com/cprussin/domicile/compare/main...abc123$' \
    | grep -qx 2 && echo yes || echo no)"

shown="$(printf 'n\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 2>/dev/null)"
expect "it colors added lines" "yes" \
  "$(grep -q $'\e\\[32m+added' <<< "$shown" && echo yes || echo no)"
expect "the diff's own escapes and carriage returns show as text" "yes" \
  "$(grep -qF '+added ^[[8mhidden^M' <<< "$shown" && echo yes || echo no)"

expect "it shows the title, author and description, with their escapes as text" "yes" \
  "$(grep -qF '#7 Add a ^[[8mthing' <<< "$shown" && grep -qx 'by someone, at abc123' <<< "$shown" \
    && grep -qxF '  It adds the thing.^M' <<< "$shown" && echo yes || echo no)"
expect "it lists the findings by rule, each rule with what to check" \
  "Why it needs your approval (3 findings)

new-dependency
  Check: Check the name.
  - bun.lock: left-pad is new.

sensitive-path
  Check: Read every line.
  - .github/x.yml: CI.
  - .github/y.yml: CI." \
  "$(sed -n -e 's/\x1b\[[0-9;]*m//g' -e '/^Why it needs/,/^  - .github\/y.yml/p' <<< "$shown")"
expect "the findings come before the diff" "yes" \
  "$([ "$(grep -n '^sensitive-path$' <<< "$shown" | cut -d: -f1)" -lt "$(grep -n '^the diff$' <<< "$shown" | cut -d: -f1)" ] && echo yes || echo no)"

touch "$WORK/stale"
shown="$(printf 'n\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 2>/dev/null)"
expect "a report of another head is not shown" "yes" \
  "$(grep -q "report for abc123 isn't available" <<< "$shown" && ! grep -q '^sensitive-path$' <<< "$shown" && echo yes || echo no)"
rm "$WORK/stale"
touch "$WORK/no-status"
shown="$(printf 'n\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 2>/dev/null)"
expect "without the gate's status it still shows the diff" "yes" \
  "$(grep -q "report for abc123 isn't available" <<< "$shown" && grep -qx 'the diff' <<< "$shown" && echo yes || echo no)"
rm "$WORK/no-status"

printf 'y\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 > /dev/null 2>&1
sed -n '/BEGIN PGP SIGNATURE/,/END PGP SIGNATURE/p' "$WORK/comment" > "$WORK/sig.asc"
printf 'domicile-gate approve\nrepository cprussin/domicile\npull-request 7\nhead abc123\n' > "$WORK/message"
expect "the comment holds a signature of the head" "0" \
  "$(gpg --batch --verify "$WORK/sig.asc" "$WORK/message" 2>/dev/null; echo $?)"

exit "$FAILED"
