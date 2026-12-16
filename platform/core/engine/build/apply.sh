#!/usr/bin/env bash
# Apply this series to a Chromium checkout: copy in `src/`, then `git am` the
# patches.
#
#   ./build/apply.sh /build/chromium/src
#
# Not idempotent: `git am` refuses a patch that is already applied. Refuses a
# dirty tree.
set -u

SERIES="$(cd "$(dirname "$0")/.." && pwd)"
CHROMIUM="${1:-}"

if [ -z "$CHROMIUM" ]; then
  echo "usage: apply.sh <path to chromium/src>" >&2
  exit 1
fi

# In a worktree `.git` is a file, so test with `git rev-parse`.
if ! git -C "$CHROMIUM" rev-parse --git-dir >/dev/null 2>&1; then
  echo "$CHROMIUM is not a git checkout" >&2
  exit 1
fi

# The series only applies cleanly to the revision it was written against.
PIN="$(grep -v '^#' "$SERIES/CHROMIUM_PIN" | tr -d '[:space:]')"
HEAD="$(git -C "$CHROMIUM" rev-parse HEAD)"
if [ "${HEAD#"$PIN"}" = "$HEAD" ]; then
  echo "checkout is at $HEAD" >&2
  echo "series pins     $PIN" >&2
  echo "sync the checkout, or bump CHROMIUM_PIN and re-measure the rebase" >&2
  exit 1
fi

if [ -n "$(git -C "$CHROMIUM" status --porcelain)" ]; then
  echo "$CHROMIUM has uncommitted changes; clean it before applying" >&2
  exit 1
fi

# New files only, never a file Chromium already has. See
# docs/architecture/ENGINE-FORK.md. Crux's trusted runners run this before
# they run the tree's own tools (`tools/nix/shell.nix`, the build's config and
# scripts), and the security gate reads the series' code but not every file in
# `src/`: an edit to one of Chromium's files belongs in a patch, which the gate
# reads. So the copy refuses anything that would replace or shadow one: a path
# that already exists (the tree is reset, so it is Chromium's or a dep's), a
# name starting with `.` (the tools read `.gn`, `.vpython3`, `.gitattributes`
# and the like by name), something other than a plain file or directory, or a
# directory in the tree that leads out of it.
if [ -n "$(ls -A "$SERIES/src" 2>/dev/null | grep -v '^\.gitkeep$')" ]; then
  REAL="$(cd "$CHROMIUM" && pwd -P)"
  refused=""
  while IFS= read -r -d '' entry; do
    rel="${entry#"$SERIES/src/"}"
    case "/$rel" in
      (*/.*) refused+="  $rel: a name starting with ."$'\n'; continue ;;
      # Where the build writes, which may not exist yet: a file laid in there
      # could pass for its output.
      (/out|/out/*|/out_*) refused+="  $rel: the build's output directory"$'\n'; continue ;;
    esac
    if [ -L "$entry" ] || { [ ! -f "$entry" ] && [ ! -d "$entry" ]; }; then
      refused+="  $rel: not a plain file or directory"$'\n'
    elif [ -d "$entry" ]; then
      if [ -e "$CHROMIUM/$rel" ] || [ -L "$CHROMIUM/$rel" ]; then
        if [ -L "$CHROMIUM/$rel" ] || [ ! -d "$CHROMIUM/$rel" ]; then
          refused+="  $rel: the tree has it, and not as a plain directory"$'\n'
        else
          case "$(cd "$CHROMIUM/$rel" && pwd -P)/" in
            ("$REAL"/*) ;;
            (*) refused+="  $rel: the tree's directory leads out of the tree"$'\n' ;;
          esac
        fi
      fi
    elif [ -e "$CHROMIUM/$rel" ] || [ -L "$CHROMIUM/$rel" ]; then
      refused+="  $rel: the tree already has it, so change it with a patch"$'\n'
    fi
  done < <(find "$SERIES/src" -mindepth 1 ! -path "$SERIES/src/.gitkeep" -print0)
  if [ -n "$refused" ]; then
    echo "the series' src/ would replace or shadow what the tree has:" >&2
    printf '%s' "$refused" >&2
    exit 1
  fi
  echo "laying in new files..."
  cp -r "$SERIES/src/." "$CHROMIUM/"
fi

# Edits to Chromium's own files. These are what a pin bump can reject.
PATCHES="$(find "$SERIES/patches" -name '*.patch' | sort)"
if [ -n "$PATCHES" ]; then
  echo "applying patches..."
  # shellcheck disable=SC2086
  git -C "$CHROMIUM" am --keep-non-patch $PATCHES || {
    echo >&2
    echo "a patch did not apply. Resolve it in $CHROMIUM, then:" >&2
    echo "  git -C $CHROMIUM am --continue" >&2
    echo "and regenerate the series with ./scripts/extract.sh" >&2
    exit 1
  }
fi

echo "series applied to $CHROMIUM"
