#!/usr/bin/env bash
# Publish every public `@domicile-desktop/*` package to npm as
# `0.0.0-alpha-<sha>` under the `next` dist-tag. With `DOMICILE_RELEASE=1`,
# publish each at the version changesets gave it, under `latest`, skipping
# those npm already has.
#
# - `bun pm pack`: bun rewrites `workspace:*` and `catalog:` to real ranges.
# - `npm publish`: npm supports trusted publishing (GitHub's OIDC token, no
#   secret) and provenance. It publishes each tarball unpacked, because npm
#   sends the README to the registry only from a directory; from a tarball,
#   npmjs.com shows none. npm runs `prepare` on a directory even with
#   `--ignore-scripts`, and the tarballs hold what it would build, so the
#   unpacked copies drop it.
# - The alpha version is `distro/stamp-version.sh`'s.
#
# DOMICILE_PUBLISH_DRY_RUN=<dir> packs into <dir> and publishes nothing, for
# tools/testing/ci-workflows/tests/test-publish-packages.sh.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

mapfile -t PACKAGES < <(grep -v '^\(#\|$\)' .github/scripts/published-packages)
OUT="${DOMICILE_PUBLISH_DRY_RUN:-$(mktemp -d)}"

# Versions go into the manifests and `bun.lock`, where `bun pm pack` reads a
# sibling's version for `workspace:*`. All of it is restored on exit, because a
# dry run runs in a working copy.
SAVED="$(mktemp -d)"
restore() {
  for package in "${PACKAGES[@]}"; do
    cp "$SAVED/${package//\//-}.json" "$package/package.json"
  done
  cp "$SAVED/bun.lock" bun.lock
  rm -rf "$SAVED"
}
for package in "${PACKAGES[@]}"; do
  cp "$package/package.json" "$SAVED/${package//\//-}.json"
done
cp bun.lock "$SAVED/bun.lock"
trap restore EXIT

# What the tarballs hold that git does not: each library's `dist/` and the
# Panda `styled-system/` the component library and manganese's packages
# import. Manganese depends on every other package published here. Built
# before the versions are stamped, which the builds do not read, so the
# tools/testing/ci-workflows check that runs this finds them in turbo's cache.
bun run turbo run build:publish --filter @domicile-desktop/manganese

MANIFESTS=()
for package in "${PACKAGES[@]}"; do
  MANIFESTS+=("$package/package.json")
done
if [ "${DOMICILE_RELEASE:-}" = 1 ]; then
  TAG=latest
  VERSION="each package's own version"
else
  TAG=next
  VERSION="$(distro/stamp-version.sh "$(git rev-parse HEAD)" "${MANIFESTS[@]}")"
  bun install --ignore-scripts
fi

for package in "${PACKAGES[@]}"; do
  (cd "$package" && bun pm pack --quiet --ignore-scripts --destination "$OUT")
done

# unpacked <name> <version>: where the tarball of <name>@<version> is unpacked.
unpacked() { echo "$OUT/unpacked/$(tr -d @ <<<"$1" | tr / -)-$2"; }
for package in "${PACKAGES[@]}"; do
  name="$(jq -r .name "$package/package.json")"
  version="$(jq -r .version "$package/package.json")"
  dir="$(unpacked "$name" "$version")"
  mkdir -p "$dir"
  tar -xzf "$OUT/$(tr -d @ <<<"$name" | tr / -)-$version.tgz" -C "$dir" --strip-components=1
  jq 'if .scripts then .scripts |= del(.prepare, .prepack, .postpack) else . end' \
    "$dir/package.json" >"$dir/package.json.tmp"
  mv "$dir/package.json.tmp" "$dir/package.json"
done

if [ -n "${DOMICILE_PUBLISH_DRY_RUN:-}" ]; then
  echo "packed $VERSION into $OUT, to publish under the $TAG dist-tag"
  exit 0
fi

for package in "${PACKAGES[@]}"; do
  name="$(jq -r .name "$package/package.json")"
  version="$(jq -r .version "$package/package.json")"
  # A release skips the packages that did not change; a rerun of a run that
  # stopped partway skips what it already published.
  if bun info "$name@$version" version >/dev/null 2>&1; then
    echo "$name@$version is already on npm"
    continue
  fi
  npm publish "$(unpacked "$name" "$version")" --tag "$TAG" --access public --provenance --ignore-scripts
done
