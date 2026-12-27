#!/usr/bin/env bash
# Publishes the engine a run of engine.yml built, and pins it on the pull
# request's branch.
#
#   .github/scripts/writeback-engine.sh check <dir> <run-commit>
#   .github/scripts/writeback-engine.sh publish <dir> <stage> <commit>
#   .github/scripts/writeback-engine.sh pin <dir> <branch> <run-commit>
#
# <dir> is what engine.yml's release job handed over. It is a pull request's
# own data, so `check` holds each file to its form before a later step uses it:
#
#   identity   the series' hash (engine-series-stamp.sh)
#   pin        the Chromium commit
#   artifact   the packaged release's artifact id; empty when the series is
#              already published
#   sha256     that release's hash; empty with `artifact`
#
# `check` also holds `identity` and `pin` to <run-commit>'s own files, which it
# reads from GitHub as data. So a run can't publish or pin its engine as
# another series'. A pull request's run builds its merge into the main of that
# time, so it may name any such merge's instead. Needs main's whole history.
#
# `publish` puts the tarball in <stage> on its release, once it has that hash.
# engine-release-publish.sh never replaces a published series.
#
# `pin` writes engine-release.nix from the published release and pushes it as
# one commit on <run-commit>, while that is <branch>'s tip. Both come from
# GitHub, not from <dir>. It never checks the branch out: this job holds the
# app's key, so it runs only main's code.
set -euo pipefail

usage() {
  sed -n '5,7s/^# *//p' "$0" >&2
  exit 2
}
ACTION="${1:-}"
DIR="${2:-}"
[ -n "$DIR" ] || usage

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
FILE=platform/core/engine/engine-release.nix

field() { # name, pattern
  local value
  value="$(cat "$DIR/$1")"
  [[ "$value" =~ ^($2)$ ]] || {
    echo "::error::the run's $1 is not one engine.yml writes" >&2
    exit 1
  }
  printf '%s' "$value"
}
identity="$(field identity '[0-9a-f]{64}')"
pin="$(field pin '[0-9a-f]{40}')"
artifact="$(field artifact '[0-9]*')"
sha256="$(field sha256 '([0-9a-f]{64})?')"
[ -z "$artifact" ] || [ -n "$sha256" ] || {
  echo "::error::the run built a release and gave no hash for it" >&2
  exit 1
}

# The series and the Chromium pin a commit or tree holds, as `identity pin`.
series() { # tree-ish
  printf '%s %s\n' "$(.github/scripts/engine-series-stamp.sh identity "$1")" \
    "$(git show "$1:platform/core/engine/CHROMIUM_PIN" | grep -v '^#' | tr -d '[:space:]')"
}

# Whether a commit not on main, merged into main as it was at some point since
# they parted, holds the series and pin `handed`. Newest first: a run is recent.
merged_series() { # commit, handed
  local base main tree engine seen=" "
  base="$(git merge-base origin/main "$1")" || return 1
  [ "$base" != "$(git rev-parse "$1^{commit}")" ] || return 1
  for main in $(git rev-list --first-parent "$base..origin/main" -- platform/core/engine); do
    # A conflict: GitHub ran no such merge.
    tree="$(git merge-tree --write-tree --no-messages "$main" "$1")" || continue
    engine="$(git rev-parse "$tree:platform/core/engine")"
    [[ "$seen" != *" $engine "* ]] || continue
    seen+="$engine "
    [ "$(series "$tree")" != "$2" ] || return 0
  done
  return 1
}

case "$ACTION" in
  check)
    [ "$#" -eq 3 ] || usage
    ran="$3"
    git fetch -q --no-tags origin "+refs/heads/main:refs/remotes/origin/main" "$ran"
    handed="$identity $pin"
    own="$(series "$ran")"
    [ "$handed" = "$own" ] || merged_series "$ran" "$handed" || {
      echo "::error::the run handed over series ${identity:0:12} on Chromium ${pin:0:12}, but ${ran:0:12} holds ${own:0:12} on ${own: -40:12}, and no merge of it into main holds the other" >&2
      exit 1
    }
    echo "artifact=$artifact" >>"${GITHUB_OUTPUT:?}"
    ;;
  publish)
    [ "$#" -eq 4 ] || usage
    stage="$3"
    tarball="domicile-engine-s${identity:0:12}-linux-x64.tar.zst"
    # The artifact is a pull request's too: take the one file, not a link.
    if [ ! -f "$stage/$tarball" ] || [ -L "$stage/$tarball" ]; then
      echo "::error::the run's artifact holds no $tarball" >&2
      exit 1
    fi
    got="$(sha256sum "$stage/$tarball")"
    [ "${got%% *}" = "$sha256" ] || {
      echo "::error::$tarball is not the release the run built (expected $sha256, got ${got%% *})" >&2
      exit 1
    }
    rm -f "$stage/$tarball.sha256"
    echo "$sha256  $tarball" >"$stage/$tarball.sha256"
    DOMICILE_ENGINE_IDENTITY="$identity" DOMICILE_ENGINE_CHROMIUM_PIN="$pin" \
      DOMICILE_ENGINE_COMMIT="$4" \
      .github/scripts/engine-release-publish.sh "$stage" "$tarball"
    ;;
  pin)
    [ "$#" -eq 4 ] || usage
    branch="$3"
    ran="$4"
    case "$branch" in
      main | stable | site | release | release-* | changeset-release/*)
        echo "::error::$branch is not a pull request branch a write-back may change" >&2
        exit 1
        ;;
    esac
    : "${DOMICILE_WRITEBACK_TOKEN:?the write-back token is only in the publish environment}"
    tag="engine-s${identity:0:12}"
    work="$(mktemp -d)"
    trap 'rm -rf "$work"' EXIT

    git fetch -q --no-tags origin "+refs/heads/$branch:refs/writeback/tip"
    tip="$(git rev-parse refs/writeback/tip)"
    if [ "$tip" != "$ran" ]; then
      echo "::notice::$branch moved from ${ran:0:12} to ${tip:0:12} since the run; its new run writes back"
      exit 0
    fi

    DOMICILE_ENGINE_TAG="$tag" DOMICILE_ENGINE_PIN_FILE="$work/pin" \
      platform/core/engine/build/update-engine-release.sh
    blob="$(git hash-object -w --no-filters "$work/pin")"
    if [ "$(git rev-parse "$tip:$FILE")" = "$blob" ]; then
      echo "$FILE already names $tag; nothing to push"
      exit 0
    fi
    # Built in an index of its own, so no file of the branch is written here.
    export GIT_INDEX_FILE="$work/index"
    git read-tree "$tip"
    git update-index --cacheinfo "100644,$blob,$FILE"
    tree="$(git write-tree)"
    unset GIT_INDEX_FILE
    commit="$(GIT_AUTHOR_NAME="domicile CI" GIT_AUTHOR_EMAIL="ci@domicile.invalid" \
      GIT_COMMITTER_NAME="domicile CI" GIT_COMMITTER_EMAIL="ci@domicile.invalid" \
      git commit-tree "$tree" -p "$tip" -F - <<MSG
Point the flake at $tag

Generated by platform/core/engine/build/update-engine-release.sh and pushed by
writeback.yml, which published that engine. A fixed-output derivation needs the
tarball's hash and Chromium does not build byte-for-byte twice, so the file can
only be written after the build.
MSG
)"
    auth="$(printf 'x-access-token:%s' "$DOMICILE_WRITEBACK_TOKEN" | base64 | tr -d '\n')"
    git -c http.https://github.com/.extraheader= \
      -c "http.https://github.com/.extraheader=AUTHORIZATION: basic $auth" \
      push -q --force-with-lease="refs/heads/$branch:$tip" origin "$commit:refs/heads/$branch"
    echo "pushed ${commit:0:12} to $branch"
    echo "commit=$commit" >>"${GITHUB_OUTPUT:?}"
    ;;
  *) usage ;;
esac
