#!/usr/bin/env bash
# Applies the pending changesets for changesets.yml, in two halves, so the job
# holding the domicile-ci app's key runs none of the tools that make them.
#
#   .github/scripts/version-packages.sh make [<dir>]
#   .github/scripts/version-packages.sh apply [<dir>]
#
# - `make` runs `bun run version-packages` and leaves what it changed in
#   <dir>/changes.patch.
# - `apply` makes those changes here, once they are only what versioning does:
#   changesets spent, changelogs written, and the version alone moved in a
#   package.json and bun.lock. <dir> is data: nothing from it runs.
#   It is $RUNNER_TEMP/version unless given, as changesets/action's command
#   expands no variable.
set -euo pipefail

[ "$#" -eq 1 ] || [ "$#" -eq 2 ] || { sed -n '5,6s/^# *//p' "$0" >&2; exit 2; }
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PATCH="$(realpath -m "${2:-${RUNNER_TEMP:?}/version}")/changes.patch"
cd "$ROOT"

# A file without the versions it names.
unversioned() { sed 's/^\( *"version": "\)[^"]*"/\1"/'; }

# Whether a changed file is one versioning changes, changed as it does. Reads
# the new contents from the index.
versioning() { # old mode, new mode, status, path
  case "$3 $1 $2 $4" in
    ("D 100644 000000 .changeset/README.md") return 1 ;;
    ("D 100644 000000 .changeset/"*.md) ;;
    ("M 100644 100644 "*CHANGELOG.md | "A 000000 100644 "*CHANGELOG.md)
      [ "${4##*/}" = CHANGELOG.md ]
      ;;
    ("M 100644 100644 package.json" | "M 100644 100644 "*/package.json | "M 100644 100644 bun.lock")
      [ "$(git show "HEAD:$4" | unversioned)" = "$(git show ":$4" | unversioned)" ]
      ;;
    (*) return 1 ;;
  esac
}

case "$1" in
  make)
    mkdir -p "$(dirname "$PATCH")"
    bun run version-packages
    git add -A
    git diff --cached --binary --no-renames HEAD >"$PATCH"
    ;;
  apply)
    [ -s "$PATCH" ] || { echo "::error::versioning changed nothing, though changesets are pending" >&2; exit 1; }
    # Tried on an index of its own first, so a refused change is never on disk,
    # where it could replace this script as it runs.
    index="$(mktemp -d)"
    trap 'rm -rf "$index"' EXIT
    export GIT_INDEX_FILE="$index/index"
    git read-tree HEAD
    git apply --whitespace=nowarn --cached "$PATCH"
    while IFS=' ' read -r -d '' old new _ _ status && IFS= read -r -d '' path; do
      versioning "${old#:}" "$new" "$status" "$path" || {
        echo "::error::versioning packages does not change $path so" >&2
        exit 1
      }
    done < <(git diff --cached --raw --no-renames -z HEAD)
    unset GIT_INDEX_FILE
    git apply --whitespace=nowarn "$PATCH"
    ;;
  *)
    sed -n '5,6s/^# *//p' "$0" >&2
    exit 2
    ;;
esac
