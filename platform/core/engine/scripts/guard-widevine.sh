#!/usr/bin/env bash
# Checks that the engine is built with Widevine, the DRM Spotify, Netflix and
# most streaming sites play through.
#
#   nix develop .#full --command \
#     ./platform/core/engine/scripts/guard-widevine.sh /build/chromium/src
#
# `enable_widevine` (src/build/args/domicile_codecs.gn) registers the Widevine
# CDM component, which patch 0291 keeps, and the component makes its
# directory in the profile at start. The CDM itself comes later, from the
# component updater, as Chrome's does; this checks the registration, so it
# needs no route to Google.
#
# The control is in the same run: CRLSet, which every build registers, must
# make its directory too.
#
# Headless, with no compositor or client.
set -u

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=platform/core/engine/scripts/lib-annotate.sh
. "$SCRIPTS/lib-annotate.sh"
# shellcheck source=platform/core/engine/scripts/lib-profile.sh
. "$SCRIPTS/lib-profile.sh"
# shellcheck source=platform/core/engine/scripts/lib-broker.sh
. "$SCRIPTS/lib-broker.sh"

CHROMIUM="${1:-}"
if [ -z "$CHROMIUM" ]; then
  annotate "guard-widevine: no path to chromium/src was given"
  exit 1
fi

OUT="${OUT:-out/Domicile}"
# Not any other guard's paths: CI runs the guards in one job.
BROKER="${BROKER:-/tmp/domicile-widevine-broker}"
PROFILE="${PROFILE:-/tmp/domicile-widevine-profile}"
ENGINE_LOG="${ENGINE_LOG:-/tmp/domicile-widevine-engine.log}"
FOR_SECONDS="${FOR_SECONDS:-60}"
# The updater's downloads land in the engine's TMPDIR: see
# test-the-guards-disable-component-updates.sh.
ENGINE_TMP="${ENGINE_TMP:-/tmp/domicile-widevine-tmp}"

STARTED=()
cleanup() {
  if [ ${#STARTED[@]} -gt 0 ]; then
    kill "${STARTED[@]}" 2>/dev/null
  fi
  remove_profile "$PROFILE"
  rm -rf "$ENGINE_TMP"
}
trap cleanup EXIT

[ -x "$CHROMIUM/$OUT/chrome" ] || {
  annotate "guard-widevine: no engine at $CHROMIUM/$OUT/chrome; build it with ./platform/core/engine/scripts/build.sh"
  exit 1
}

fresh_broker
rm -rf "$PROFILE"; mkdir -p "$PROFILE"

rm -f "$ENGINE_LOG"
rm -rf "$ENGINE_TMP"; mkdir -p "$ENGINE_TMP"
# component updates on: with them off, no component registers.
TMPDIR="$ENGINE_TMP" "$CHROMIUM/$OUT/chrome" \
  --ozone-platform=headless \
  --disable-gpu \
  --no-sandbox --password-store=basic --no-first-run \
  --user-data-dir="$PROFILE" \
  --enable-logging=stderr --log-level=0 \
  --domicile-broker-socket="$BROKER" \
  about:blank >"$ENGINE_LOG" 2>&1 &
STARTED+=($!)

# The components register together, so the control's directory is the moment
# to look for Widevine's.
for _ in $(seq 1 $((FOR_SECONDS * 4))); do
  [ -d "$PROFILE/CertificateRevocation" ] && break
  sleep 0.25
done
sleep 2

FAILURE=""
if [ ! -d "$PROFILE/CertificateRevocation" ]; then
  FAILURE="the control failed: the profile has no CertificateRevocation directory, so the engine never registered its components or never started"
elif [ ! -d "$PROFILE/WidevineCdm" ]; then
  FAILURE="the engine registers no Widevine CDM component: it was built without enable_widevine (src/build/args/domicile_codecs.gn), so Spotify, Netflix and most streaming sites cannot play"
fi

echo "profile: $(find "$PROFILE" -mindepth 1 -maxdepth 1 -printf '%f\n' | sort | tr '\n' ' ')"

if [ -n "$FAILURE" ]; then
  annotate_from "guard-widevine: $FAILURE" "$ENGINE_LOG"
  echo "guard-widevine: $FAILURE" >&2
  echo "the engine said:" >&2
  tail -40 "$ENGINE_LOG" >&2
  exit 1
fi
echo "PASS: the engine registers the Widevine CDM component"
