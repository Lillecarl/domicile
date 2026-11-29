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
cat > "$WORK/bin/gh" <<STUB
#!/usr/bin/env bash
case "\$1 \$2" in
  ("pr view") printf 'abc123\n' ;;
  ("pr diff") printf '.github/workflows/ci.yml\n' ;;
  ("pr comment") shift 2; printf '%s\n' "\$@" > "$WORK/comment" ;;
  (*) echo "unexpected gh \$*" >&2; exit 1 ;;
esac
STUB
chmod +x "$WORK/bin/gh"

printf 'n\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 > /dev/null 2>&1
expect "declining posts nothing" "no" "$([ -e "$WORK/comment" ] && echo yes || echo no)"

printf 'y\n' | PATH="$WORK/bin:$PATH" "$ROOT/scripts/approve.sh" 7 > /dev/null 2>&1
sed -n '/BEGIN PGP SIGNATURE/,/END PGP SIGNATURE/p' "$WORK/comment" > "$WORK/sig.asc"
printf 'domicile-gate approve\nrepository cprussin/domicile\npull-request 7\nhead abc123\n' > "$WORK/message"
expect "the comment holds a signature of the head" "0" \
  "$(gpg --batch --verify "$WORK/sig.asc" "$WORK/message" 2>/dev/null; echo $?)"

exit "$FAILED"
