#!/usr/bin/env bash
# Tests that publish-packages.sh publishes a tarball only when it has its
# commit's package.json, at the version published, and holds plain files, and
# that no script npm runs on a publish is left in it. In a scratch repository,
# with a stub npm.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"

FAILED=0
ok() { printf '  ok    %s\n' "$1"; }
fail() {
  printf '  FAIL  %s\n    %s\n' "$1" "$2"
  FAILED=$((FAILED + 1))
}

SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
REPO="$SCRATCH/repo"
mkdir -p "$REPO/.github/scripts" "$REPO/distro" "$REPO/lib" "$SCRATCH/bin"
cp "$ROOT/.github/scripts/publish-packages.sh" "$REPO/.github/scripts/"
cp "$ROOT/distro/stamp-version.sh" "$REPO/distro/"
printf 'sibling\nlib\n' >"$REPO/.github/scripts/published-packages"
mkdir "$REPO/sibling"
echo '{"name":"@x/sibling","version":"4.0.0"}' >"$REPO/sibling/package.json"
echo '{"catalog":{"from-catalog":"^3.1.0"}}' >"$REPO/package.json"
cat >"$REPO/lib/package.json" <<'JSON'
{
  "name": "@x/lib",
  "version": "1.2.0",
  "publishConfig": { "access": "public" },
  "scripts": { "prepare": "a", "prepublishOnly": "b", "postpublish": "c", "test": "d" },
  "dependencies": { "@x/sibling": "workspace:*", "from-catalog": "catalog:", "plain": "^2.0.0" }
}
JSON
git -C "$REPO" init -q
git -C "$REPO" add .
git -C "$REPO" -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false commit -qm one
alpha="0.0.0-alpha-$(git -C "$REPO" rev-parse --short=12 HEAD)"

# Answers `npm view` with $PUBLISHED's status and records each publish.
cat >"$SCRATCH/bin/npm" <<'NPM'
#!/usr/bin/env bash
if [ "$1" = view ]; then
  [ "${PUBLISHED:-}" = "$2" ]
else
  echo "$*" >>"$NPM_LOG"
  cp "$2/package.json" "$NPM_LOG.json"
fi
NPM
chmod +x "$SCRATCH/bin/npm"
export NPM_LOG="$SCRATCH/npm.log"

# Packs <manifest> as <file>'s tarball.
tarball() { # file, manifest
  rm -rf "$SCRATCH/tarballs" "$SCRATCH/make" "$NPM_LOG" "$NPM_LOG.json"
  mkdir -p "$SCRATCH/tarballs" "$SCRATCH/make/package"
  echo "$2" >"$SCRATCH/make/package/package.json"
  repack "$1"
  # The sibling, published first, as it should be.
  local version="${1#x-lib-}"
  version="${version%.tgz}"
  [ "$version" != 1.2.0 ] || version=4.0.0
  mkdir -p "$SCRATCH/sibling/package"
  jq --arg version "$version" '.version = $version' "$REPO/sibling/package.json" >"$SCRATCH/sibling/package/package.json"
  tar -czf "$SCRATCH/tarballs/x-sibling-$version.tgz" -C "$SCRATCH/sibling" package
}
# Packs $SCRATCH/make/package again, with what was added to it.
repack() { tar -czf "$SCRATCH/tarballs/$1" -C "$SCRATCH/make" package; }
publish() { PATH="$SCRATCH/bin:$PATH" "$REPO/.github/scripts/publish-packages.sh" publish "$SCRATCH/tarballs" 2>&1; }
refused() { # what, expected message
  local said
  if said="$(publish)"; then
    fail "refuses $1" "it passed: $said"
  elif [ -e "$NPM_LOG" ]; then
    fail "refuses $1" "npm ran: $(cat "$NPM_LOG")"
  elif ! grep -q "$2" <<<"$said"; then
    fail "refuses $1" "$said"
  else
    ok "refuses $1"
  fi
}

# The package's package.json as `bun pm pack` writes it, then changed by <edit>.
packed() { # version, edit
  jq -c --arg version "$1" '.version = $version
    | .dependencies["@x/sibling"] = (if $version == "1.2.0" then "4.0.0" else $version end)
    | .dependencies["from-catalog"] = "^3.1.0"
    | '"${2:-.}" "$REPO/lib/package.json"
}
good="$(packed "$alpha")"
tarball "x-lib-$alpha.tgz" "$good"
said="$(publish)"
grep -q -- "--tag next --access public --provenance --ignore-scripts" "$NPM_LOG" 2>/dev/null &&
  ok "publishes the commit's own package under next" ||
  fail "publishes the commit's own package under next" "$said"
[ "$(jq -c .scripts "$NPM_LOG.json")" = '{"test":"d"}' ] &&
  ok "drops the scripts npm runs on a publish" ||
  fail "drops the scripts npm runs on a publish" "$(cat "$NPM_LOG.json")"

rm "$NPM_LOG"
said="$(PUBLISHED="@x/lib@$alpha" publish)"
! grep -q "/x-lib-" "$NPM_LOG" && grep -q "already on npm" <<<"$said" &&
  ok "skips a version npm has" ||
  fail "skips a version npm has" "$said"

tarball "x-lib-$alpha.tgz" "$good"
rm "$SCRATCH/tarballs/x-lib-$alpha.tgz"
refused "a run without the package's tarball" "no tarball of @x/lib"
while IFS='|' read -r what edit; do
  tarball "x-lib-$alpha.tgz" "$(packed "$alpha" "$edit")"
  refused "$what" "has another package.json than its commit"
done <<'CASES'
another package's name|.name = "@x/other"
another version|.version = "9.9.9"
publishing settings its commit lacks|.publishConfig.tag = "latest"
an install script its commit lacks|.scripts.postinstall = "e"
a dependency its commit lacks|.dependencies.more = "^1.0.0"
a changed range|.dependencies.plain = "^9.0.0"
a sibling from another address|.dependencies["@x/sibling"] = "https://example.com/a.tgz"
a catalog range naming another package|.dependencies["from-catalog"] = "npm:other@1.0.0"
another version of a sibling|.dependencies["@x/sibling"] = "9.9.9"
a range the catalog does not give|.dependencies["from-catalog"] = "99.0.0"
a missing dependency|del(.dependencies["from-catalog"])
CASES
tarball "x-lib-$alpha.tgz" "$good"
ln -s /etc/hostname "$SCRATCH/make/package/link"
repack "x-lib-$alpha.tgz"
refused "a symbolic link" "other than plain files"
tarball "x-lib-$alpha.tgz" "$good"
echo a >"$SCRATCH/make/package/a"
ln "$SCRATCH/make/package/a" "$SCRATCH/make/package/b"
repack "x-lib-$alpha.tgz"
refused "a hard link" "other than plain files"
tarball "x-lib-$alpha.tgz" "$good"
echo {} >"$SCRATCH/make/package/binding.gyp"
repack "x-lib-$alpha.tgz"
refused "a .gyp file, for which npm adds an install script" "holds a .gyp file"

tarball x-lib-1.2.0.tgz "$(packed 1.2.0)"
said="$(DOMICILE_RELEASE=1 publish)"
grep -q -- "--tag latest" "$NPM_LOG" 2>/dev/null &&
  ok "a release publishes the committed version under latest" ||
  fail "a release publishes the committed version under latest" "$said"

[ "$FAILED" -eq 0 ]
