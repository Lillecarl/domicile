#!/usr/bin/env bash
# Tags the release checked out and moves `release` to it.
#
#   .github/scripts/release-tag.sh
#
# - `<package>@<version>` for each package version not tagged yet;
#   `domicile@<version>` is the distribution packages'. Tagged here rather than
#   by `changeset tag`, so nothing from npm runs beside the token.
# - `release-<YYYYMMDD>-<HHMMSS>`, in UTC, for the release as a whole.
#
# Pushes the tags, then `release`, which only moves forward, with
# DOMICILE_RELEASE_TOKEN when set.
# `DOMICILE_RELEASE_DRY_RUN=1` makes the tags locally and pushes nothing.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

# `--force`: moving tags (`packages-latest`, `engine-nightly`) can move while
# the release runs, and a plain fetch refuses to clobber them, quietly.
git fetch -q --tags --force origin
before="$(git tag | sort)"
mapfile -t manifests < <(distro/workspace-manifests.sh bun .)
versions="$(jq -r '"\(.name)@\(.version)"' "${manifests[@]}")"
while IFS= read -r version; do
  git rev-parse -q --verify "refs/tags/$version" >/dev/null || git tag -a "$version" -m "$version"
done <<<"$versions"
stamp="release-$(date -u +%Y%m%d-%H%M%S)"
git tag -a "$stamp" -m "$stamp"
mapfile -t new < <(comm -13 <(echo "$before") <(git tag | sort))

printf 'tagged %s\n' "${new[@]}"
if [ "${DOMICILE_RELEASE_DRY_RUN:-}" = 1 ]; then
  echo "dry run: pushing no tags, and not moving release"
  exit 0
fi
push() {
  if [ -n "${DOMICILE_RELEASE_TOKEN:-}" ]; then
    local auth
    auth="$(printf 'x-access-token:%s' "$DOMICILE_RELEASE_TOKEN" | base64 | tr -d '\n')"
    GIT_CONFIG_COUNT=1 \
      GIT_CONFIG_KEY_0=http.https://github.com/.extraheader \
      GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $auth" \
      git push -q origin "$@"
  else
    git push -q origin "$@"
  fi
}
push "${new[@]/#/refs/tags/}"
push HEAD:refs/heads/release
echo "release is now $(git rev-parse --short=12 HEAD)"
