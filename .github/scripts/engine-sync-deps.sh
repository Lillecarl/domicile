#!/usr/bin/env bash
# The `gclient sync` itself, from inside Chromium's shell.
#
#   NIX_SHELL_RUN=".../engine-sync-deps.sh /build/chromium/src <pin> <sentinel>" \
#     nix-shell /build/chromium/src/tools/nix/shell.nix
#
# A separate file because NIX_SHELL_RUN's value passes through three shells,
# and a path survives that quoting where a composed command does not.
# engine-sync.sh decides when this runs.
set -euo pipefail

CHROMIUM="${1:?usage: engine-sync-deps.sh <chromium/src> <pin> <sentinel>}"
PIN="${2:?usage: engine-sync-deps.sh <chromium/src> <pin> <sentinel>}"
SENTINEL="${3:?usage: engine-sync-deps.sh <chromium/src> <pin> <sentinel>}"
HERE="$(cd "$(dirname "$0")" && pwd)"

TOOLS="$("$HERE/engine-depot-tools.sh" "$CHROMIUM")"

# A pull request's sync runs in crux's sandbox, where /build/depot_tools is the
# person's read-only checkout. Its `cipd` wrapper rewrites its own client
# whenever the trusted runs have moved `cipd_client_version` past it, and
# gclient writes its metrics config there, so a sync from it dies on the
# write. A repin syncs rarely, so it takes a copy it may write.
if [ ! -w "$TOOLS" ]; then
  COPY="${TMPDIR:-/tmp}/depot_tools"
  echo "$TOOLS is read-only here; syncing with a copy at $COPY"
  rm -rf "$COPY"
  # Some of the person's files are theirs alone: `cipd`'s client binary and
  # lock files, python caches. Each is one `cipd` fetches or makes again, so
  # those are left behind; any other failure to copy stops the sync.
  if ! cp -a --reflink=auto "$TOOLS" "$COPY" 2>"$COPY.err"; then
    if grep -v 'Permission denied$' "$COPY.err" >&2; then
      echo "could not copy $TOOLS" >&2
      exit 1
    fi
    echo "left behind $(wc -l <"$COPY.err") path(s) this job may not read, which cipd makes again"
  fi
  rm -f "$COPY.err"
  # `-a` keeps the modes, and a copy no more writable than its source fails
  # the same way.
  chmod -R u+w "$COPY"
  TOOLS="$COPY"
fi

PATH="$TOOLS:$PATH"
export PATH

# `.gclient` names the solution after the checkout's last path component.
SOLUTION="$(basename "$CHROMIUM")"

# Run from the directory that holds `.gclient`.
cd "$(dirname "$CHROMIUM")"

# - `--revision`: keeps a `managed` solution on the pin instead of its branch
#   head.
# - `--reset`: the tree is shared, and a locally modified dep would stop the
#   sync.
# - `--delete_unversioned_trees`: removes deps dropped from DEPS. A stale
#   third-party directory breaks the build with a confusing error.
#
# Hooks stay enabled because they fetch the clang the new pin needs.
gclient sync --revision "$SOLUTION@$PIN" --reset --delete_unversioned_trees

# Proves the sync finished. Chromium's shell can lose the exit status, so the
# caller checks for this file instead.
touch "$SENTINEL"
echo "engine-sync-deps.sh finished"
