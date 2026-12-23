#!/usr/bin/env bash
# Tests `release-repos.sh`, which brings the published repositories down from
# R2, adds a release with `distro/repo.sh` and puts them back: the packages
# before the indexes that name them, and deletions last. Then it checks the
# bucket holds what was built. The Nix cache under `nix/` is neither downloaded
# nor deleted.
#
# Stand-ins for `aws` and `distro/repo.sh` record what they are asked to do. The
# bucket is a directory.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
RELEASE_REPOS="$ROOT/.github/scripts/release-repos.sh"
[ -x "$RELEASE_REPOS" ] || { echo "no $RELEASE_REPOS" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

FAILED=0
expect() {
  local what="$1" want="$2" got="$3"
  if [ "$got" = "$want" ]; then
    printf '  ok    %s\n' "$what"
  else
    printf '  FAIL  %s\n    wanted: %s\n    got:    %s\n' "$what" "$want" "$got"
    FAILED=$((FAILED + 1))
  fi
}

# A checkout holding the script and a stand-in `distro/repo.sh`.
mkdir -p "$WORK/checkout/.github/scripts" "$WORK/checkout/distro" "$WORK/bin" "$WORK/packages"
cp "$RELEASE_REPOS" "$WORK/checkout/.github/scripts/"
cat >"$WORK/checkout/distro/repo.sh" <<'STAND_IN'
#!/usr/bin/env bash
echo "repo.sh $* key=${DOMICILE_SIGNING_KEY:0:4}" >>"$LOG"
[ -z "${LOSES_REPO:-}" ] || { mv "$2/apt" "$2/gone"; exit 0; }
mv "$2/apt/old.deb" "$2/apt/new.deb"
echo "new index" >"$2/apt/Release"
STAND_IN
cat >"$WORK/bin/aws" <<'STAND_IN'
#!/usr/bin/env bash
echo "aws $* id=$AWS_ACCESS_KEY_ID region=$AWS_DEFAULT_REGION" >>"$LOG"
at() { sed -E "s|^s3://[a-z-]+|$STORE|" <<<"$1"; }
case "$*" in
  (*--dryrun*) echo "(dryrun) upload: apt/new.deb" ;;
  ("s3 sync "*"--include"*) ;;
  ("s3 sync "*)
    cp -r "$(at "$3")/." "$(at "$4")"
    [ -z "${LOSES:-}" ] || unlink "$STORE/$LOSES"
    ;;
  ("s3 rm "*) unlink "$(at "$3")" ;;
  ("s3api list-objects-v2 "*)
    [ -z "${LIST_FAILS:-}" ] || exit 1
    while [ "$1" != --prefix ]; do shift; done
    [ ! -e "$STORE/$2" ] || (cd "$STORE" && find "$2" -type f -printf '%s\t%p\n')
    ;;
  (*) exit 2 ;;
esac
STAND_IN
chmod +x "$WORK/checkout/distro/repo.sh" "$WORK/bin/aws"

# A run on a bucket holding one package, its index and the key.
run() { # environment...
  : >"$WORK/log"
  local store="$WORK/$RUN/store"
  mkdir -p "$store/apt" "$store/arch" "$store/rpm"
  echo old >"$store/apt/old.deb"
  echo index >"$store/apt/Release"
  echo key >"$store/domicile.asc"
  (cd "$WORK/checkout" && env PATH="$WORK/bin:$PATH" LOG="$WORK/log" STORE="$store" \
    R2_ACCOUNT_ID=acct R2_ACCESS_KEY_ID=id R2_SECRET_ACCESS_KEY=secret \
    DOMICILE_R2_BUCKET=bucket DOMICILE_SIGNING_KEY=real-key "$@" \
    bash .github/scripts/release-repos.sh "$WORK/packages" "$WORK/$RUN/repo" 2>&1)
}
# What was asked of `aws` and `repo.sh`, less the listings.
asked() { grep -v "^aws s3api" "$WORK/log"; }
in_store() { (cd "$WORK/$RUN/store" && find . -type f | sort | paste -sd' '); }
ENDPOINT="--endpoint-url https://acct.r2.cloudflarestorage.com"
CREDENTIALS="id=id region=auto"

echo "== a release =="
RUN=release
if out="$(run)"; then
  expect "downloads, adds, uploads the packages, then the rest, then deletes" \
    "aws s3 sync s3://bucket $WORK/$RUN/repo --exclude nix/* --only-show-errors $ENDPOINT $CREDENTIALS
repo.sh $WORK/packages $WORK/$RUN/repo key=real
aws s3 sync $WORK/$RUN/repo s3://bucket --exclude nix/* --only-show-errors --exclude * --include *.deb --include *.rpm --include *.pkg.tar.zst --include *.pkg.tar.zst.sig $ENDPOINT $CREDENTIALS
aws s3 sync $WORK/$RUN/repo s3://bucket --exclude nix/* --only-show-errors $ENDPOINT $CREDENTIALS
aws s3 rm s3://bucket/apt/old.deb --only-show-errors $ENDPOINT $CREDENTIALS" \
    "$(asked)"
  expect "leaves the bucket holding what was built" \
    "./apt/Release ./apt/new.deb ./domicile.asc" "$(in_store)"
else
  printf '  FAIL  the release succeeds\n    %s\n' "$out"
  FAILED=$((FAILED + 1))
fi

echo "== an upload that loses a file =="
RUN=loses
if out="$(run LOSES=apt/Release)"; then
  printf '  FAIL  is refused\n    it succeeded\n'
  FAILED=$((FAILED + 1))
else
  case "$out" in
    (*"differs"*"apt/Release"*) printf '  ok    fails, naming the file\n' ;;
    (*)
      printf '  FAIL  fails, naming the file\n    got: %s\n' "$out"
      FAILED=$((FAILED + 1))
      ;;
  esac
fi

for lost in LIST_FAILS=1 LOSES_REPO=1; do
  echo "== a list that can't be read ($lost) =="
  RUN="$lost"
  if out="$(run "$lost")"; then
    printf '  FAIL  is refused\n    it succeeded\n'
    FAILED=$((FAILED + 1))
  else
    expect "deletes nothing" "./apt/Release ./apt/old.deb ./domicile.asc" "$(in_store)"
  fi
done

echo "== a dry run =="
RUN=dry
if out="$(run DOMICILE_RELEASE_DRY_RUN=1)"; then
  expect "downloads and adds, and only shows the upload" \
    "aws s3 sync s3://bucket $WORK/$RUN/repo --exclude nix/* --only-show-errors $ENDPOINT $CREDENTIALS
repo.sh $WORK/packages $WORK/$RUN/repo key=real
aws s3 sync $WORK/$RUN/repo s3://bucket --exclude nix/* --dryrun $ENDPOINT $CREDENTIALS" \
    "$(asked)"
  expect "shows what it would delete" "(dryrun) delete: apt/old.deb" \
    "$(grep delete <<<"$out")"
else
  printf '  FAIL  the dry run succeeds\n    %s\n' "$out"
  FAILED=$((FAILED + 1))
fi

echo "== a release without the R2 credentials =="
RUN=denied
if out="$(run R2_SECRET_ACCESS_KEY=)"; then
  printf '  FAIL  is refused\n    it succeeded\n'
  FAILED=$((FAILED + 1))
else
  expect "is refused before anything runs" "" "$(cat "$WORK/log")"
fi

echo "== a release with neither account nor bucket set =="
RUN=defaults
if out="$(run R2_ACCOUNT_ID= DOMICILE_R2_BUCKET=)"; then
  expect "uses Domicile's account and bucket" \
    "aws s3 sync s3://domicile-packages $WORK/$RUN/repo --exclude nix/* --only-show-errors --endpoint-url https://9e3478be0713138076f5a66696ba7817.r2.cloudflarestorage.com $CREDENTIALS" \
    "$(head -1 "$WORK/log")"
else
  printf '  FAIL  the release succeeds\n    %s\n' "$out"
  FAILED=$((FAILED + 1))
fi

[ "$FAILED" -eq 0 ]
