#!/usr/bin/env bash
# Checks that the patch series makes a missing window image say which image
# and why.
#
# A tty desktop that fell back to the CPU sometimes leaves a window blank. Viz
# looks for the window's first image, and `SharedImageManager::ProduceMemory`
# finds no such mailbox. The quad then draws nothing until its surface is
# damaged. Chromium's own line names no image, so these lines tell whether the
# image was never made, made late or already destroyed:
#
# - viz names the image, the sync token it waited on, and whether that token
#   had already passed (`display_resource_provider_software.cc`);
# - the shared-image stub logs each image it makes from a buffer and each one
#   it destroys, at VLOG 1, and says why it refuses a buffer or format when
#   it closes the channel (`shared_image_stub.cc`).
#
# The tty VM checks in flake.nix turn the stub's VLOG on and print these
# lines when they miss.
#
# Reads the patches, not a Chromium tree, so it runs in the shell group.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
PATCHES="$ROOT/platform/core/engine/patches"
[ -d "$PATCHES" ] || { echo "no patch series at $PATCHES" >&2; exit 1; }

failed=0

# Prints the lines the series adds to files matching $1.
added_in() {
  awk -v want="$1" '
    /^diff --git a\// { in_file = ($0 ~ want) }
    !in_file { next }
    /^\+\+\+ / { next }
    /^\+/ { print substr($0, 2) }
  ' "$PATCHES"/*.patch
}

expect() {
  local what="$1" file="$2" needle="$3"
  if added_in "$file" | grep -qF -- "$needle"; then
    echo "  ok    $what"
  else
    echo "  FAIL  $what"
    echo "    no line added to $file has: $needle"
    failed=$((failed + 1))
  fi
}

viz='display_resource_provider_software\.cc$'
stub='gpu/ipc/service/shared_image_stub\.cc$'

expect "viz names an image it cannot find" "$viz" '"domicile: viz found no image "'
expect "viz says whether it had a token to wait on" "$viz" '"had no sync token to wait on"'
expect "viz says whether the token passed before the wait" "$viz" 'IsSyncTokenReleased('
expect "the stub says when it makes a window's image" "$stub" '"domicile: made image "'
expect "the stub says when it destroys an image" "$stub" '"domicile: destroying image "'
expect "the stub says why it refuses a buffer" "$stub" 'does not fit its size and format'
expect "the stub says why it refuses a format or usage" "$stub" 'has a format or usage this client may not ask for'

# The checks that miss must turn the stub's VLOG on, or its lines never show.
for check in tty-on-a-card-with-no-3d tty-with-an-engine-that-fell-back-to-the-cpu; do
  args="$(awk -v name="$check" '
    $0 ~ "^        " name " = " { inside = 1 }
    inside && /DOMICILE_ENGINE_ARGS=/ { print; exit }
  ' "$ROOT/flake.nix")"
  case "$args" in
    (*'*shared_image_stub*=1'*) echo "  ok    $check logs the stub's images" ;;
    (*)
      echo "  FAIL  $check logs the stub's images"
      echo "    its DOMICILE_ENGINE_ARGS: ${args:-none found}"
      failed=$((failed + 1)) ;;
  esac
done

if [ "$failed" -ne 0 ]; then
  echo "$failed failed"
  exit 1
fi
echo "all ok"
