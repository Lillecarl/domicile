#!/usr/bin/env bash
# Checks an image dragged from one page to another arrives as the image.
#
# <webview>s and Electron windows are guests of the shell's page, so a drag
# between them never leaves the shell's WebContentsViewAura. Upstream withholds
# the image's bytes there unless the source frame could read the image, and
# the target gets only its link. The series decides per target instead
# (`domicile::DropGivesImage`, tested by `DroppedImageTest`).
#
# Reads the patches, not a Chromium tree, so it runs in the shell group.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
ENGINE="$ROOT/platform/core/engine"
PATCHES="$ENGINE/patches"
[ -d "$PATCHES" ] || { echo "no patch series at $PATCHES" >&2; exit 1; }

failed=0

# Prints the lines the series adds to files matching $2.
added_in() {
  awk -v want="$2" '
    /^diff --git a\// { in_file = ($0 ~ want) }
    !in_file { next }
    /^\+\+\+ / { next }
    /^\+/ { print substr($0, 2) }
  ' "$1"/*.patch
}

check() {
  local name="$1" added="$2" pattern="$3" why="$4"
  # shellcheck disable=SC2254
  case "$added" in
    ($pattern) echo "  ok    $name" ;;
    (*)
      echo "  FAIL  $name"
      echo "    $why"
      failed=$((failed + 1)) ;;
  esac
}

aura="$(added_in "$PATCHES" 'web_contents_view_aura[.]cc$')"

check 'the drag entering a page decides by its target' \
  "$aura" \
  '*DropImageIfInaccessible(current_drag_data_.get(), target_rwh);*' \
  'DragEnteredCallback never takes the image out for a target that may not have it.'

check 'the drop data is read without the source-only check' \
  "$aura" \
  '*DropImageIfInaccessible() takes it back out then.*' \
  'PrepareDropData still asks IsImageAccessibleFromFrame(), so a drop into another guest gets only the link.'

check 'the security info asks the shared rule' \
  "$(added_in "$PATCHES" 'web_contents_view_drag_security_info[.]cc$')" \
  '*IsDragBetweenGuestAndOtherPage*DropGivesImage(*' \
  'IsImageAccessibleTo never treats a drag between a guest and another page as crossing pages.'

# A `--gtest_filter` matching nothing exits zero.
if grep -q 'DroppedImageTest[.][*]' "$ENGINE/scripts/unit-tests.sh"; then
  echo "  ok    the unit test filter runs DroppedImageTest"
else
  echo "  FAIL  the unit test filter runs DroppedImageTest"
  echo "    scripts/unit-tests.sh never names DroppedImageTest, so the suite does not run."
  failed=$((failed + 1))
fi

[ "$failed" -eq 0 ] || { echo "$failed failed"; exit 1; }
echo "all ok"
