# Patches a checkout nested in the Chromium checkout, for engine-node.sh and
# engine-deps.sh. Sourced, not run.
#
# The Chromium checkout must not see any of this: `apply.sh` refuses a dirty
# tree, and the series stamp counts only the series' own files. So git status
# ignores the nested checkout's commits (`submodule.<path>.ignore`, set by the
# caller). Its base is always the commit the pin records, so a sync that moved
# it, or a repin, is caught here.
#
# A stamp in the checkout's own `.git` names what it carries, so a warm run
# does nothing and keeps the mtimes ninja reads. Anything else starts that
# checkout again from its base. The stamp keeps the name it had when only
# Node's deps were patched, so existing checkouts stay warm; engine-reset.sh
# reads it too.

# Deps Electron's Node patches, as <series>:<path in the checkout>. Read by
# engine-node.sh, and by engine-reset.sh to know which to leave patched.
NODE_DEPS="v8:v8 boringssl:third_party/boringssl/src"

# patch_checkout <series dir> <what, for messages> <chromium> <path in it>
#                <base commit> [<url to fetch it from>]
patch_checkout() {
  local series="$1" what="$2" chromium="$3" path="$4" base="$5" url="${6:-}"
  local repo="$chromium/$path" identity stamp patch count=0
  [ -f "$series/.patches" ] || {
    echo "::error::$series/.patches, the order $what patches go on in, is missing" >&2
    exit 1
  }
  identity="$({
    printf 'base %s\n' "$base"
    while IFS= read -r patch; do
      [ -n "$patch" ] || continue
      printf '%s ' "$patch"
      sha256sum <"$series/$patch" | cut -d' ' -f1
    done <"$series/.patches"
  } | sha256sum | cut -d' ' -f1)"

  if [ -z "$url" ] && [ ! -e "$repo/.git" ]; then
    echo "::error::$path is not checked out, so its patches have nothing to go on; run engine-sync.sh first" >&2
    exit 1
  fi
  [ -e "$repo/.git" ] || {
    rm -rf "$repo"
    git init -q "$repo"
  }
  stamp="$(git -C "$repo" rev-parse --absolute-git-dir)/domicile-node-stamp"
  if [ -f "$stamp" ] &&
    [ "$(sed -n 1p "$stamp")" = "$identity" ] &&
    [ "$(sed -n 2p "$stamp")" = "$(git -C "$repo" rev-parse HEAD 2>/dev/null)" ] &&
    [ -z "$(git -C "$repo" status --porcelain)" ]; then
    echo "$path already carries $what patches over $base"
    return 0
  fi

  rm -f "$stamp"
  git -C "$repo" config user.name "domicile CI"
  git -C "$repo" config user.email "ci@domicile.invalid"
  git -C "$repo" am --abort >/dev/null 2>&1 || true
  if ! git -C "$repo" cat-file -e "$base^{commit}" 2>/dev/null; then
    [ -n "$url" ] || {
      echo "::error::$path does not have $base, the commit the pin records; run engine-sync.sh first" >&2
      exit 1
    }
    git -C "$repo" fetch -q --depth 1 "$url" "$base"
  fi
  git -C "$repo" checkout -q --force --detach "$base"
  git -C "$repo" clean -qfdx

  while IFS= read -r patch; do
    [ -n "$patch" ] || continue
    # `--keep-cr`: some of Node's files have CRLF line ends the patches keep.
    git -C "$repo" am -q --keep-cr --3way "$series/$patch" || {
      git -C "$repo" am --abort >/dev/null 2>&1 || true
      echo "::error::$what patch $patch does not apply over $base" >&2
      exit 1
    }
    count=$((count + 1))
  done <"$series/.patches"

  printf '%s\n%s\n' "$identity" "$(git -C "$repo" rev-parse HEAD)" >"$stamp"
  echo "$path: $base with $count of $what patches"
}
