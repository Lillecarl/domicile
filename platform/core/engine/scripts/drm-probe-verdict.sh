#!/usr/bin/env bash
# Fails unless `drm-probe.sh` got through every stage, naming the first it
# did not. Reads the sentinels it leaves, since Chromium's shell does not
# reliably return its exit status.
#
#   drm-probe-verdict.sh <sentinel prefix>
#
# `-ran` tells "Chromium's shell never ran the probe" apart from "the tree did
# not build".
set -euo pipefail

PREFIX="${1:?usage: drm-probe-verdict.sh <sentinel prefix>}"

[ -e "$PREFIX-ran" ] || {
  echo "::error::Chromium's shell did not run the probe; its last words are above" >&2
  exit 1
}
[ -e "$PREFIX-built" ] || {
  echo "::error::the probe ran and //ui/ozone did not build with ozone_platform_drm = true; the first failure is above" >&2
  exit 1
}
[ -e "$PREFIX-tested" ] || {
  echo "::error::the probe ran, //ui/ozone built, and ozone_unittests did not; the first failure is above" >&2
  exit 1
}
echo "ozone_platform_drm = true configures and //ui/ozone compiles at this pin"
