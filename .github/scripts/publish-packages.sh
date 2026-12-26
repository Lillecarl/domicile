#!/usr/bin/env bash
# Builds every public `@domicile-desktop/*` package and publishes it to npm.
#
#   publish-packages.sh pack <dir>      build each package's tarball into <dir>
#   publish-packages.sh unpack <dir>    check and unpack them into <dir>/unpacked
#   publish-packages.sh publish <dir>   unpack them and publish each
#
# `pack` runs the packages' builds, and so every build tool from npm. `unpack`
# and `publish` run none of it and need no `bun install`: publish-packages.yml
# publishes from a job that holds npm's token, and packs in one that holds
# nothing.
#
# Versions are `0.0.0-alpha-<sha>` (`distro/stamp-version.sh`), published under
# the `next` dist-tag. With `DOMICILE_RELEASE=1`, each is the one changesets
# gave it, published under `latest`, skipping those npm already has.
#
# - `bun pm pack`: bun rewrites `workspace:*` and `catalog:` to real ranges.
# - `npm publish`: npm supports trusted publishing (GitHub's OIDC token, no
#   secret) and provenance. It publishes each tarball unpacked, because npm
#   sends the README to the registry only from a directory; from a tarball,
#   npmjs.com shows none. npm runs `prepare` on a directory even with
#   `--ignore-scripts`, and the tarballs hold what it would build, so the
#   unpacked copies drop every script npm runs on a publish.
set -euo pipefail

usage() {
  sed -n '4,6s/^# *//p' "$0" >&2
  exit 2
}
[ "$#" -eq 2 ] || usage
ACTION="$1"
mkdir -p "$2"
OUT="$(cd "$2" && pwd)"

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

mapfile -t PACKAGES < <(grep -v '^\(#\|$\)' .github/scripts/published-packages)
if [ "${DOMICILE_RELEASE:-}" = 1 ]; then
  TAG=latest
else
  TAG=next
fi

pack() {
  # Versions go into the manifests and `bun.lock`, where `bun pm pack` reads a
  # sibling's version for `workspace:*`. All of it is restored on exit, because
  # the test runs in a working copy.
  SAVED="$(mktemp -d)"
  for package in "${PACKAGES[@]}"; do
    cp "$package/package.json" "$SAVED/${package//\//-}.json"
  done
  cp bun.lock "$SAVED/bun.lock"
  trap restore EXIT

  # What the tarballs hold that git does not: each library's `dist/` and the
  # Panda `styled-system/` the component library and manganese's packages
  # import. Built before the versions are stamped, which the builds do not
  # read, so the tools/testing/ci-workflows check that runs this finds them in
  # turbo's cache.
  bun run turbo run build:publish "${PACKAGES[@]/#/--filter=./}"

  if [ "$TAG" = next ]; then
    distro/stamp-version.sh "$(git rev-parse HEAD)" "${PACKAGES[@]/%//package.json}" >/dev/null
    bun install --ignore-scripts
  fi
  for package in "${PACKAGES[@]}"; do
    (cd "$package" && bun pm pack --quiet --ignore-scripts --destination "$OUT")
  done
  echo "packed ${#PACKAGES[@]} packages into $OUT"
}
restore() {
  for package in "${PACKAGES[@]}"; do
    cp "$SAVED/${package//\//-}.json" "$package/package.json"
  done
  cp "$SAVED/bun.lock" bun.lock
  rm -rf "$SAVED"
}

# The version this commit's <package> publishes as.
version_of() { # package directory
  if [ "$TAG" = latest ]; then
    jq -r .version "$1/package.json"
  else
    local manifest
    manifest="$(mktemp)"
    echo '{}' >"$manifest"
    distro/stamp-version.sh "$(git rev-parse HEAD)" "$manifest"
    rm "$manifest"
  fi
}

# The tarball's name for <name>@<version>, without its extension.
stem() { echo "$(tr -d @ <<<"$1" | tr / -)-$2"; }

refuse() { echo "::error::$*" >&2; exit 1; }

# Whether <packed> is <committed> at <version>, with each `workspace:*` and
# `catalog:` as this commit fills it in. A script, dependency or publishing
# setting the commit lacks would reach whoever installs it. Dev dependencies,
# which nobody installs, may name unpublished siblings, so they aren't compared.
same_manifest() { # committed, packed, version, siblings' versions
  jq -e -n --slurpfile committed "$1" --slurpfile packed "$2" --arg version "$3" \
    --argjson siblings "$4" --slurpfile root package.json '
    def filled: with_entries(
      if .value == "workspace:*" then .value = $siblings[.key]
      elif .value == "catalog:" then .value = $root[0].catalog[.key]
      else . end);
    def filled(kind): if kind then kind |= filled else . end;
    ($packed | length) == 1
      and ($committed[0] | .version = $version
        | filled(.dependencies) | filled(.optionalDependencies) | filled(.peerDependencies)
        | del(.devDependencies)) == ($packed[0] | del(.devDependencies))' >/dev/null
}

# The tarballs come from a job that ran build tools from npm, so each is held
# to the package.json its commit gives it, and to plain files.
unpack() {
  local package name version tarball dir listing siblings
  rm -rf "$OUT/unpacked"
  siblings="$(for package in "${PACKAGES[@]}"; do
    jq --arg version "$(version_of "$package")" '{(.name): $version}' "$package/package.json"
  done | jq -s add)"
  for package in "${PACKAGES[@]}"; do
    name="$(jq -r .name "$package/package.json")"
    version="$(version_of "$package")"
    tarball="$OUT/$(stem "$name" "$version").tgz"
    [ -f "$tarball" ] || refuse "no tarball of $name@$version in $OUT"
    listing="$(tar -tvzf "$tarball")"
    ! grep -qv '^[-d]' <<<"$listing" ||
      refuse "$name's tarball holds something other than plain files"
    dir="$OUT/unpacked/$(stem "$name" "$version")"
    mkdir -p "$dir"
    tar -xzf "$tarball" -C "$dir" --strip-components=1
    same_manifest "$package/package.json" "$dir/package.json" "$version" "$siblings" ||
      refuse "$name's tarball has another package.json than its commit"
    # npm adds an install script to a package that has one.
    ! compgen -G "$dir/*.gyp" >/dev/null || refuse "$name's tarball holds a .gyp file"
    jq 'if .scripts then .scripts |= with_entries(select(.key
      | test("^(pre|post)?(prepare|pack|publish|publishOnly)$") | not)) else . end' \
      "$dir/package.json" >"$dir/package.json.tmp"
    mv "$dir/package.json.tmp" "$dir/package.json"
  done
  echo "unpacked ${#PACKAGES[@]} packages, to publish under the $TAG dist-tag"
}

publish() {
  local package name version
  for package in "${PACKAGES[@]}"; do
    name="$(jq -r .name "$package/package.json")"
    version="$(version_of "$package")"
    # A release skips the packages that did not change; a rerun of a run that
    # stopped partway skips what it already published.
    if npm view "$name@$version" version >/dev/null 2>&1; then
      echo "$name@$version is already on npm"
      continue
    fi
    npm publish "$OUT/unpacked/$(stem "$name" "$version")" \
      --tag "$TAG" --access public --provenance --ignore-scripts
  done
}

case "$ACTION" in
  pack) pack ;;
  unpack) unpack ;;
  publish)
    unpack
    publish
    ;;
  *) usage ;;
esac
