#!/usr/bin/env bash
# Adds a release's distribution packages to the repositories published on R2.
#
#   .github/scripts/release-repos.sh <packages> <repo>
#
# Downloads the bucket into <repo>, runs `distro/repo.sh`, and uploads it: the
# packages first, then the indexes that name them, deleting what `repo.sh`
# pruned. A client never reads an index naming a package not yet uploaded.
# Then compares the two, and fails if the bucket differs.
# `DOMICILE_RELEASE_DRY_RUN=1` shows the upload instead.
#
# Needs `aws` and `distro/repo-tools` on PATH, and:
#
# - `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`: an R2 token that can read and
#   write the bucket;
# - `R2_ACCOUNT_ID`, `DOMICILE_R2_BUCKET`: override Domicile's Cloudflare
#   account and the `domicile-packages` bucket;
# - `DOMICILE_SIGNING_KEY`: for `distro/repo.sh`.
set -euo pipefail

[ "$#" -eq 2 ] || {
  echo "usage: release-repos.sh <packages> <repo>" >&2
  exit 2
}
PACKAGES="$1"
REPO="$2"

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

: "${R2_ACCESS_KEY_ID:?}" "${R2_SECRET_ACCESS_KEY:?}" "${DOMICILE_SIGNING_KEY:?}"
R2_ACCOUNT_ID="${R2_ACCOUNT_ID:-9e3478be0713138076f5a66696ba7817}"
DOMICILE_R2_BUCKET="${DOMICILE_R2_BUCKET:-domicile-packages}"
export AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
export AWS_DEFAULT_REGION=auto
BUCKET="s3://$DOMICILE_R2_BUCKET"

# The part of the bucket that is the repositories. `nix/` holds the Nix cache
# (`nix-cache-push.sh`): too big to bring down, and not this script's to delete.
PREFIXES=(apt/ arch/ rpm/ domicile.asc)

r2() { # aws arguments...
  aws "$@" --endpoint-url "https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com"
}

# Never `--delete`: `aws s3 sync` walks both sides in order and expects S3's,
# but R2 lists `Release.gpg` before `Release`. So it takes `Release` for both
# missing and left over, and uploads and deletes it at once. 1.3.1 lost three
# files to that.
sync() { # from, to, flags...
  r2 s3 sync "$1" "$2" --exclude 'nix/*' "${@:3}"
}

# The size and name of each file the bucket holds, and of each in <repo>.
published() {
  local prefix
  for prefix in "${PREFIXES[@]}"; do
    # shellcheck disable=SC2016 # JMESPath's backquotes, not the shell's.
    r2 s3api list-objects-v2 --bucket "$DOMICILE_R2_BUCKET" --prefix "$prefix" \
      --query '(Contents || `[]`)[].[Size, Key]' --output text || return
  done | sort
}
built() {
  (cd "$REPO" && find "${PREFIXES[@]}" -type f -printf '%s\t%p\n') | sort
}

mkdir -p "$REPO"
sync "$BUCKET" "$REPO" --only-show-errors
"$ROOT/distro/repo.sh" "$PACKAGES" "$REPO"

# What `repo.sh` pruned. Each list is read first, so failing to read one stops
# here, rather than passing for an empty one and deleting everything.
before="$(published)"
wanted="$(built)"
left_over="$(comm -23 <(cut -f2 <<<"$before" | sort) <(cut -f2 <<<"$wanted" | sort))"

if [ "${DOMICILE_RELEASE_DRY_RUN:-}" = 1 ]; then
  echo "dry run: the upload would be"
  sync "$REPO" "$BUCKET" --dryrun
  [ -z "$left_over" ] || sed 's/^/(dryrun) delete: /' <<<"$left_over"
  exit 0
fi
sync "$REPO" "$BUCKET" --only-show-errors --exclude '*' --include '*.deb' \
  --include '*.rpm' --include '*.pkg.tar.zst' --include '*.pkg.tar.zst.sig'
sync "$REPO" "$BUCKET" --only-show-errors
while IFS= read -r key; do
  [ -z "$key" ] || r2 s3 rm "$BUCKET/$key" --only-show-errors
done <<<"$left_over"

after="$(published)"
difference="$(diff <(echo "$after") <(echo "$wanted"))" || {
  echo "after the upload, the bucket (<) differs from $REPO (>):" >&2
  echo "$difference" >&2
  exit 1
}
