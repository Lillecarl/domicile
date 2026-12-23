#!/usr/bin/env bash
# Tests that `egress-build.sh` passes when its builds do, and leaves nothing
# behind, though a build left a directory nothing can be deleted from.
#
# A stand-in for `egress-box.sh` plays the builds.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SCRIPT="$ROOT/.github/scripts/egress-build.sh"
[ -x "$SCRIPT" ] || { echo "no $SCRIPT" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'chmod -R u+rwX "$WORK" 2>/dev/null || true; rm -rf "$WORK"' EXIT

mkdir -p "$WORK/repo/.github/scripts" "$WORK/tmp"
cp "$SCRIPT" "$WORK/repo/.github/scripts/"
cat >"$WORK/repo/.github/scripts/egress-box.sh" <<'BOX'
#!/usr/bin/env bash
set -eu
[ ! -e "$1/home/left" ] || exit 0
mkdir -p "$1/home/left/within"
touch "$1/home/left/within/file"
chmod 0555 "$1/home/left/within"
chmod 0 "$1/home/left"
BOX
chmod +x "$WORK/repo/.github/scripts/egress-box.sh"
git -C "$WORK/repo" init -q
git -C "$WORK/repo" add .
git -C "$WORK/repo" -c user.name=test -c user.email=test@domicile-desktop.com commit -qm test

# Root can delete from any directory, so the build runs as somebody else.
AS=()
if [ "$(id -u)" = 0 ]; then
  chown -R 65534:65534 "$WORK"
  AS=(setpriv --reuid 65534 --regid 65534 --clear-groups)
fi

if ! OUT="$("${AS[@]}" env HOME="$WORK" TMPDIR="$WORK/tmp" "$WORK/repo/.github/scripts/egress-build.sh" 2>&1)"; then
  echo "  FAIL  passes when its builds do" >&2
  echo "$OUT" >&2
  exit 1
fi
echo "  ok    passes when its builds do"
if [ -n "$(ls -A "$WORK/tmp")" ]; then
  echo "  FAIL  leaves nothing behind" >&2
  exit 1
fi
echo "  ok    leaves nothing behind"

# A chmod that opens what it can, then fails, as one does over a file it may
# not change.
mkdir "$WORK/bin"
cat >"$WORK/bin/chmod" <<CHMOD
#!/usr/bin/env bash
"$(command -v chmod)" "\$@"
[ "\$1" != -R ]
CHMOD
chmod 0755 "$WORK/bin" "$WORK/bin/chmod"
if ! OUT="$("${AS[@]}" env HOME="$WORK" TMPDIR="$WORK/tmp" PATH="$WORK/bin:$PATH" "$WORK/repo/.github/scripts/egress-build.sh" 2>&1)"; then
  echo "  FAIL  passes when only its cleanup's chmod fails" >&2
  echo "$OUT" >&2
  exit 1
fi
if [ -n "$(ls -A "$WORK/tmp")" ]; then
  echo "  FAIL  leaves nothing behind when chmod fails" >&2
  exit 1
fi
echo "  ok    leaves nothing behind when chmod fails"
