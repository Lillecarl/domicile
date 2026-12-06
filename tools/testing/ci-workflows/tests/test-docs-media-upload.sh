#!/usr/bin/env bash
# Tests `docs-media-upload.sh`, which uploads a pull request's docs/media to
# R2 with the R2 keys in its environment. Those files are the pull request's
# data, so a symlink, which could point the upload at /proc/self/environ, is
# refused. `aws` is a stub that records what it is asked.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
UPLOAD="$ROOT/.github/scripts/docs-media-upload.sh"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILED=0
expect() {
  if [ "$3" = "$2" ]; then
    printf '  ok    %s\n' "$1"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$1" "$2" "$3"
    FAILED=$((FAILED + 1))
  fi
}

mkdir "$WORK/bin" "$WORK/media"
cat >"$WORK/bin/aws" <<STUB
#!/usr/bin/env bash
printf '%s\n' "\$*" >>"$WORK/calls"
# head-object: nothing is there yet.
case "\$1 \$2" in ("s3api head-object") exit 1 ;; esac
STUB
chmod +x "$WORK/bin/aws"
export R2_ACCESS_KEY_ID=id R2_SECRET_ACCESS_KEY=secret

printf 'png' >"$WORK/media/a.png"
PATH="$WORK/bin:$PATH" "$UPLOAD" "$WORK/media" >/dev/null 2>&1
expect "a plain file is uploaded" 1 "$(grep -c '^s3 cp .*/a.png ' "$WORK/calls")"

rm -f "$WORK/calls"
ln -s /proc/self/environ "$WORK/media/b.png"
PATH="$WORK/bin:$PATH" "$UPLOAD" "$WORK/media" >/dev/null 2>&1
expect "a symlink fails the upload" 1 "$?"
expect "and is not uploaded" 0 "$(grep -c 'b.png' "$WORK/calls" 2>/dev/null || true)"

exit "$FAILED"
