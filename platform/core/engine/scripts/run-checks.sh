#!/usr/bin/env bash
# Runs the engine's checks against a built tree: its unit tests, the
# compositor build against it, and every guard with its control.
#
#   nix develop .#full -c platform/core/engine/scripts/run-checks.sh
#   nix develop .#full -c platform/core/engine/scripts/run-checks.sh guard-client-window
#
# With no argument it runs every check and reports each, as `test:engine`.
# With a check's name it runs only that check and reports nothing.
#
# Every check uses the one Chromium tree on `crux`, so the cheap checks run
# first and a failure stops the expensive guards. A missing tree is a skip;
# see `lib-engine-guard.sh` for which build a check runs against. See
# docs/TESTING.md and docs/GUARDS.md.
set -u

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
SCRIPTS="$ROOT/platform/core/engine/scripts"

# Run one at a time, before the rest.
FIRST=(
  build-produced-what-the-guards-load
  locales-are-trimmed
  node-runs-on-the-engine
  native-modules-load-on-the-engine
  unit-tests
  drm-unit-tests
  build-the-compositor
  guard-shortcuts-inhibitor
  guard-client-window
  guard-client-window-in-memory
  guard-client-window-after-a-gpu-restart
  guard-client-window-in-memory-on-headless
  guard-two-windows
  guard-buffer-transform
  guard-buffer-formats
  guard-shader-effect
  guard-shader-mesh
  guard-shader-image
  guard-app-3d-transform
  guard-scrolling-bubble
  guard-resized-bubble
  guard-webview-permissions
  guard-electron-permissions
  guard-app-survives-load-shell
  guard-app-survives-compositor-restart
  guard-shell
  guard-shell-manganese
  guard-shell-shortcuts
)

# Run together: they are headless and share no card, port, broker, profile or
# log. At most `CHECKS_AT_ONCE` at a time.
#
# Slowest first, by the "how long the checks took" list a run ends with, so no
# long check starts last and holds the stage open alone. A new check goes
# where its time puts it.
TOGETHER=(
  # These seven sweep four delays each: four engine runs in a row.
  guard-focus-app-then-key
  guard-focus-page-then-key
  guard-focus-release-then-key
  guard-focus-popup-key
  guard-focus-stale-request
  guard-focus-field-keeps
  guard-focus-overlay-keeps
  guard-agent-input-keeps-focus
  guard-webview-press-keeps-focus
  guard-focus-stale-app
  guard-focus-app-gone
  guard-focus-inhibited-chord
  guard-focus-touch-scroll
  guard-focus-chrome-button
  guard-focus-locked-page
  guard-webview-discard
  guard-headless-desk
  guard-engine-stays-quiet
  guard-shell-hmr
  guard-webview-scale-animation
  guard-shell-crash
  guard-shell-oom-score
  guard-webview-context-menu
  guard-webview-spellcheck
  guard-webview-reshown-tiles
  guard-webview-slide-screen-rects
  guard-extension-page
  guard-webview-crash
  guard-webview-crash-redrawn
  guard-webview-undrawn-popup
  guard-webview-closed-with-list
  guard-iframe-renderer-lingers
  guard-webview-escape
  guard-webview-hidden-theme
  guard-webview-survives-load-shell
  guard-webview-new-window
  guard-webview-empty-window
  guard-webview-file-access
  guard-webview-upload
  guard-webview-download
  guard-extension-download
  guard-extension-tab-partition
  guard-extension-create-tab
  guard-extension-permissions
  guard-webview-routed-link
  guard-webview-save-picker
  guard-exit-unload
  guard-webview-page-picker
  guard-webview-page-picker-emails
  guard-media-services-at-rest
  guard-no-chrome-component-extensions
  guard-notification-site-icon
  guard-webview-paused
  guard-webview-keyboard
  guard-webview-history
  guard-webview-hidden
  guard-webview-frozen
  guard-extension-tray
  guard-webview-history-menu
  guard-ad-blocking
  guard-ad-blocking-before-config
  guard-block-lists-once-online
  guard-webview-history-new-window
  guard-webview-click
  guard-webview-focus-stays-in-shell
  guard-webview-focus-not-echoed
  guard-webview-focus-crossing
  guard-webview-frame-focus
  guard-notification-server-late
  guard-notification-server-restart
  guard-window-fills-its-box
  guard-webview-fullscreen
  guard-webview-moved
  guard-webview-changes-site
  guard-agent-seat-in-pages
  guard-agent-popup
  guard-agent-popup-covered
  guard-agent-popup-unseen
  guard-agent-hidden-window
  guard-agent-clipboard
  guard-agent-clipboard-in-view
  guard-agent-clipboard-in-view-seat
  guard-shell-local-network
  guard-webview-notifications
  guard-webview-find
  guard-site-privacy
  guard-hidden-elements
  guard-popup-blocking
  guard-webview-framing
  guard-agent-fullscreen
  guard-shell-web-apis
  guard-webview-content-script
  guard-webview-target-url
  guard-webview-tooltip
  guard-webview-external-app
  guard-webview-active-tab
  guard-click-activates-tab
  guard-extension-focus-names-desk
  guard-profile-routing
  guard-reopen-closed
  guard-app-module
  guard-extension-installer
  guard-extension-in-private
  guard-webview-window-open
  guard-webview-device-request
  guard-webview-dialog
  guard-webview-passkey-extension
  guard-agent-file-chooser
  guard-agent-load-and-close
  guard-extension-reload
  guard-webview-browser-page
  guard-webview-activate
  guard-webview-popup-window
  guard-extension-events
  guard-extension-move-tab
  guard-extension-hears-tabs
  guard-extension-private-windows
  guard-extension-pages-close
  guard-webview-private
  guard-webview-beforeunload
  guard-webview-wake-lock
  guard-webview-sign-in-with
  guard-webview-print
  guard-held-moments
  guard-hidden-elements
  guard-pdf-after-hiding
  guard-app-window-reuse
  guard-webview-sign-in
  guard-webview-page-failure
  guard-webview-resend-form
  guard-animation-main-frames
  guard-extension-open-popup
  guard-extension-side-panel
  guard-extension-sign-in
  guard-webview-untrusted-cert
  guard-webview-tabs
  guard-app-routes-input
  guard-shell-fullscreen-escape
  guard-electron-menu-bar
  guard-electron-spellcheck
  guard-webview-will-navigate
  guard-locked-keys-stay-on-the-page
  guard-locked-keys-stay-off-a-webview
  guard-extension-menu
  guard-extension-commands
  guard-webview-partition
  guard-webview-video-picture-in-picture
  guard-shortcut-chords
  guard-electron-window-state
  guard-electron-focus
  guard-webview-app-window
  guard-windows-state
  guard-asks-promise
  guard-electron-window-open
  guard-electron-node
  guard-electron-message-box
  guard-notification-window
  guard-worker-open-window
  guard-session-bus-restart
  guard-extension-kept-key
  guard-webview-media-devices
  guard-webview-count-matches
  guard-webview-click-match
  guard-webview-pick
  guard-webview-hint-targets
  guard-webview-login
  guard-browser-protections
  guard-shell-handover
  guard-pdf-scaled-text
  guard-pdf-zoom
  guard-electron-socket
  guard-electron-protocol
  guard-electron-web-request
  guard-agent-devtools-shell
  guard-agent-private-areas
  guard-debug-pipe
  guard-display-capture
  guard-webview-chrome-sheets
  guard-desktop-geometry
  guard-portal-requests
  guard-shell-pdf
  guard-electron-preload
  guard-electron-schemes
  guard-electron-session
  guard-electron-debugged
  guard-electron-views
  guard-clean-exit
  guard-console-log
  guard-desk-state
  guard-shell-script-src
  guard-shell-stays
  guard-app-only-in-shell
  guard-domicile-fetch
  guard-shell-workers
  guard-shader-effects-off-without-gpu
  guard-video-codecs
  guard-widevine
  guard-browser-brand
  guard-engine-flags
  guard-mobile-user-agent
  guard-app-box-keeps-its-size
)

# Run one at a time, after the rest. Latency measures time, so it runs alone.
# The chord runs last: it can fail because of the host compositor, not the
# build, and that should not stop the other guards.
LAST=(
  guard-css-and-resize
  guard-latency
  guard-shortcuts-inhibitor-chord
)

# Guards with no control run.
ONCE=(
  guard-block-lists-once-online
  node-runs-on-the-engine
  native-modules-load-on-the-engine
  guard-agent-clipboard-in-view
  guard-agent-devtools-shell
  guard-agent-private-areas
  guard-debug-pipe
  guard-asks-promise
  guard-browser-brand
  guard-click-activates-tab
  guard-console-log
  guard-desk-state
  guard-desktop-geometry
  guard-domicile-fetch
  guard-engine-flags
  guard-engine-stays-quiet
  guard-shell-hmr
  guard-electron-menu-bar
  guard-electron-spellcheck
  guard-electron-window-state
  guard-electron-focus
  guard-electron-message-box
  guard-electron-node
  guard-electron-preload
  guard-electron-protocol
  guard-electron-permissions
  guard-electron-schemes
  guard-electron-session
  guard-electron-debugged
  guard-electron-socket
  guard-electron-views
  guard-electron-web-request
  guard-electron-window-open
  guard-extension-events
  guard-extension-move-tab
  guard-extension-hears-tabs
  guard-extension-private-windows
  guard-extension-pages-close
  guard-held-moments
  guard-hidden-elements
  guard-mobile-user-agent
  guard-notification-server-restart
  guard-pdf-scaled-text
  guard-pdf-after-hiding
  guard-pdf-zoom
  guard-popup-blocking
  guard-portal-requests
  guard-session-bus-restart
  guard-shell-handover
  guard-shell-pdf
  guard-shell-script-src
  guard-shell-stays
  guard-shell-workers
  guard-shader-effects-off-without-gpu
  guard-shortcut-chords
  guard-video-codecs
  guard-widevine
  guard-windows-state
)

# Guards that read a client's pixels, so they run under a headless wlroots
# compositor: `--ozone-platform=headless` cannot import a dmabuf. And guards
# whose page asks for a permission: PermissionRequestManager denies every
# request on a headless screen before any prompt.
UNDER_WAYLAND=(
  guard-app-survives-compositor-restart
  guard-electron-permissions
  guard-app-3d-transform
  guard-app-survives-load-shell
  guard-buffer-formats
  guard-buffer-transform
  guard-client-window
  guard-resized-bubble
  guard-scrolling-bubble
  guard-shader-effect
  guard-shader-image
  guard-shader-mesh
  guard-shell
  guard-shortcuts-inhibitor
  guard-shortcuts-inhibitor-chord
  guard-two-windows
  guard-webview-permissions
)

# Each check's timeout. The budget is a cold cargo build's.
ENGINE_CHECK_TIMEOUT="${DOMICILE_ENGINE_CHECK_TIMEOUT:-1800}"

# How many of TOGETHER run at once. Each starts a browser or two, and `crux`
# runs two engine jobs: all of them at once starve the browsers of CPU and
# memory until they miss their guards' deadlines. Half the cores, so both
# jobs' batches together fill the machine.
CHECKS_AT_ONCE="${DOMICILE_ENGINE_CHECKS_AT_ONCE:-$(( $(nproc) / 2 > 0 ? $(nproc) / 2 : 1 ))}"

main() {
  if [ "$#" -gt 0 ]; then
    one "$@"
  else
    every
  fi
}

# Runs one check in this process, unreported.
one() { # name, args...
  local name="$1"; shift
  case "$name" in
    build-produced-what-the-guards-load|unit-tests|drm-unit-tests|build-the-compositor)
      exec "$SCRIPTS/$name.sh" "$@" ;;
    guard-css-and-resize) exec "$SCRIPTS/check-css-and-resize.sh" ;;
    guard-latency) exec "$SCRIPTS/check-latency.sh" ;;
  esac
  listed "$name" "${FIRST[@]}" "${TOGETHER[@]}" "${LAST[@]}" || {
    echo "run-checks: no check named '$name'" >&2
    exit 2
  }
  . "$SCRIPTS/lib-engine-guard.sh"
  require_engine_out
  case "$name" in
    guard-client-window-in-memory)
      SOFTWARE=1 engine_guard_and_control_under_wayland guard-client-window.sh ;;
    guard-client-window-after-a-gpu-restart)
      # No control: guard-client-window's shows the probe reads what is drawn.
      GPU_RESTART=1 engine_guard_under_wayland guard-client-window.sh ;;
    guard-client-window-in-memory-on-headless)
      SOFTWARE=1 HEADLESS=1 engine_guard_and_control guard-client-window.sh ;;
    guard-shell-manganese)
      engine_guard_and_control_under_wayland guard-shell.sh manganese ;;
    guard-agent-popup-covered)
      # No control: guard-agent-popup's shows a click in the page is heard.
      COVERED=1 engine_guard guard-agent-popup.sh ;;
    guard-agent-popup-unseen)
      UNSEEN=1 engine_guard_and_control guard-agent-popup.sh ;;
    guard-webview-page-picker-emails)
      EMAILS=1 engine_guard_and_control guard-webview-page-picker.sh ;;
    guard-agent-clipboard-in-view-seat)
      SEAT=1 engine_guard guard-agent-clipboard-in-view.sh ;;
    *)
      if listed "$name" "${ONCE[@]}" && listed "$name" "${UNDER_WAYLAND[@]}"; then
        engine_guard_under_wayland "$name.sh"
      elif listed "$name" "${ONCE[@]}"; then
        engine_guard "$name.sh"
      elif listed "$name" "${UNDER_WAYLAND[@]}"; then
        engine_guard_and_control_under_wayland "$name.sh"
      else
        engine_guard_and_control "$name.sh"
      fi
      ;;
  esac
}

# Whether `name` is one of the rest of the arguments.
listed() { # name, names...
  local name="$1" each; shift
  for each in "$@"; do [ "$each" = "$name" ] && return 0; done
  return 1
}

# Runs every check in order and reports each, stopping at the first failure.
every() {
  . "$ROOT/tools/testing/runner/src/report.sh"
  report_start
  # `engine-diagnostics.sh` prints every kept log, so keep only this run's.
  rm -rf "$KEEP_LOGS"; mkdir -p "$KEEP_LOGS"
  # A skip does not stop the run, so a machine with no tree reports every
  # check that did not run.
  TOOK="$(mktemp)"
  stage first serial "${FIRST[@]}" &&
    { stage together together "${TOGETHER[@]}"; ! stop; } &&
    stage last last
  how_long
  rm -f "$TOOK"
  report_end
}

# The checks after the rest: latency runs as none, so it is not `serial`.
last() {
  serial guard-css-and-resize &&
    timed guard-latency run guard-latency "$0" guard-latency &&
    serial guard-shortcuts-inhibitor-chord
}

# Runs a stage's command and writes down how long it took.
stage() { # name, command...
  local name="$1"; shift
  timed "stage: $name" "$@"
}

# Runs a command and writes down how long it took, under `name`.
timed() { # name, command...
  local name="$1" start="$EPOCHSECONDS" status; shift
  "$@"
  status=$?
  echo "$((EPOCHSECONDS - start)) $name" >>"$TOOK"
  return "$status"
}

# Prints each stage and check that ran, slowest first.
how_long() {
  echo
  echo "== how long the checks took =="
  sort -rn "$TOOK" | awk '{ s = $1; $1 = ""; printf "  %6ss %s\n", s, substr($0, 2) }'
}

# Runs checks one at a time as noise, stopping at the first failure.
serial() { # names...
  local name
  for name in "$@"; do
    timed "$name" run "$name" noisy "$name"
    stop && return 1
  done
  return 0
}

# Runs checks `CHECKS_AT_ONCE` at a time as noise, then prints their verdicts
# in order.
together() { # names...
  local dir name running=0; dir="$(mktemp -d)"
  for name in "$@"; do
    if [ "$running" -ge "$CHECKS_AT_ONCE" ]; then
      wait -n
      running=$((running - 1))
    fi
    ( timed "$name" noisy "$name" >"$dir/$name" 2>&1; echo $? >"$dir/$name.status" ) &
    running=$((running + 1))
  done
  wait
  for name in "$@"; do
    label "$name"
    verdict "$name" "$(cat "$dir/$name.status")" "$dir/$name"
  done
  rm -rf "$dir"
}

# Whether a failure means the rest should not run.
stop() {
  [ "${#FAILED[@]}" -eq 0 ] && return 1
  echo "  (stopping: the tree is one slot, and the rest would measure a build already known bad)"
}

# Runs one check, killed at `ENGINE_CHECK_TIMEOUT` with its whole process
# group.
#
# Every check but latency runs as noise, so another run's latency guard waits
# for it; latency is not noise, or it would wait for itself. Only when
# `CARD_OWNER` is set (engine.yml), since the lock registry lives on `crux`.
# The timeout runs inside the noise, so waiting for the card does not count.
noisy() { # name
  local status
  if [ -n "${CARD_OWNER:-}" ]; then
    "$ROOT/.github/scripts/engine-render-node-lock.sh" noisy "$CARD_OWNER" -- \
      timeout -k 30 "$ENGINE_CHECK_TIMEOUT" "$0" "$1"
  else
    timeout -k 30 "$ENGINE_CHECK_TIMEOUT" "$0" "$1"
  fi
  status=$?
  [ "$status" -ne 124 ] || echo "$1 ran past ${ENGINE_CHECK_TIMEOUT}s and was killed"
  return "$status"
}

main "$@"
