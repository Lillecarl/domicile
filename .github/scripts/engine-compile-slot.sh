#!/usr/bin/env bash
# One Chromium compile at a time on this machine.
#
#   .github/scripts/engine-compile-slot.sh take <owner>
#   .github/scripts/engine-compile-slot.sh drop <owner>
#   .github/scripts/engine-compile-slot.sh wanted <owner>
#   .github/scripts/engine-compile-slot.sh yield <owner>
#   .github/scripts/engine-compile-slot.sh warm <chromium/src>
#   .github/scripts/engine-compile-slot.sh built <chromium/src>
#
# `warm` writes `warm=true` to $GITHUB_OUTPUT only if `built` recorded this
# applied series and these build scripts. A tree can carry the series with a
# cold out/Release.
#
# `crux` has 62G and no swap (cprussin/dotfiles: config/machines/crux), and a
# cold Chromium link uses most of it. Two at once gets OOM-killed. Only runs
# that will compile take the slot, so warm runs never wait behind a repin.
#
# Rules:
# - `take` waits up to DOMICILE_COMPILE_SLOT_WAIT seconds (default 30 minutes),
#   then fails. engine.yml waits longer to outlast a cold repin
#   (tools/testing/ci-workflows/tests/test-the-engine-budget-holds-both-builds.sh).
# - Age never frees the slot: a cold build can take five hours. Death does: the
#   slot is a flock (crux-lock-lib.sh), so a job that dies, or a runner unit
#   that stops, lets go of it without anybody clearing anything.
# - The pull request runners run as a user of their own, and share the slot
#   with the trusted ones through crux-lock-lib.sh: each user writes notes
#   only in its own directory and reads the other's as untrusted text.
# - Waiters refresh a note beside the slot each poll. `wanted` reports fresh
#   notes from others, and `yield` drops the slot and waits until a waiter
#   takes it. The long production build uses this to let PR builds through.
#   Notes older than DOMICILE_COMPILE_SLOT_FRESH seconds are ignored, since a
#   killed waiter cannot remove its note.
# - DOMICILE_COMPILE_SLOT_RANK goes on the note, and `wanted` and `yield` count
#   only notes that outrank the holder, so two holders cannot pass the slot
#   back and forth. Unset ranks highest. engine-release.yml uses 0 and
#   engine.yml's cold builds use 1.
set -u

usage() {
  echo "usage: $(basename "$0") <take|drop|who|wanted|yield> [owner]" >&2
  echo "       $(basename "$0") <warm|built> <chromium/src>" >&2
  exit 2
}

action="${1:-}"
owner="${2:-}"
[ -n "$action" ] || usage

# A file root made, shared by both CI users (see crux-lock-lib.sh). Override
# for tests.
LOCK="${DOMICILE_COMPILE_SLOT:-/build/locks/compile-slot}"
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=crux-lock-lib.sh
. "$HERE/crux-lock-lib.sh"

built_stamp() { echo "${DOMICILE_BUILT_STAMP:-$(dirname "$owner")/.domicile-built}"; }
# The series stamp names the commit the apply made, so a re-apply whose build
# died is not warm.
build_identity() {
  { cat "${DOMICILE_SERIES_STAMP:-$(dirname "$owner")/.domicile-series-stamp}" 2>/dev/null
    sha256sum "$HERE/engine-build.sh" "$HERE/engine-release-build.sh" | cut -d' ' -f1
  } | sha256sum | cut -d' ' -f1
}

age() {
  local since now secs
  since="$(lock_since)"
  case "$since" in
    (*[!0-9]*|'') echo "unknown age (no readable timestamp)"; return ;;
  esac
  now="$(date +%s)"
  secs=$((now - since))
  [ "$secs" -ge 0 ] || { echo "unknown age (its timestamp is in the future)"; return; }
  if [ "$secs" -lt 3600 ]; then
    echo "held for $((secs / 60))m"
  else
    echo "held for $((secs / 3600))h $(((secs % 3600) / 60))m"
  fi
}

# A waiter's note, named by a hash because an owner name is free text.
note() { echo "$MINE/$LOCK_NAME.waiting.$(key "$1")"; }

# Print the owner of each fresh note, other than <owner>'s, that outranks this
# holder -- every user's notes, read as untrusted text. A note's second line is
# its rank. A note with no rank outranks every holder, and a holder with no
# rank counts every note. On the sandbox, any note of main's (another user's)
# outranks every holder whatever its rank: pull requests wait for main.
waiters() {
  local dir waiter rank who main
  while IFS= read -r dir; do
    # On the sandbox, main's waiters outrank every pull request's.
    main=""
    [ "$(stat -c %u "$dir")" = "${DOMICILE_LOCK_UID:-$(id -u)}" ] || main=1
    fresh_notes "$dir" "$LOCK_NAME.waiting" "${DOMICILE_COMPILE_SLOT_FRESH:-60}" |
      while IFS= read -r waiter; do
        [ "$waiter" != "$(note "$1")" ] || continue
        who="$(note_read "$waiter" 2)"
        rank="$(printf '%s\n' "$who" | sed -n 2p)"
        case "$rank" in (*[!0-9]*) rank="" ;; esac
        [ -n "$main" ] || [ -z "${DOMICILE_COMPILE_SLOT_RANK:-}" ] || [ -z "$rank" ] ||
          [ "$rank" -gt "$DOMICILE_COMPILE_SLOT_RANK" ] || continue
        printf '%s\n' "$who" | sed -n 1p
      done
  done < <(yield_dirs)
}

# Whether main (another user's notes, so only ever seen on the sandbox) is
# waiting: a pull request then leaves a free slot to it.
main_waiting() {
  local dir
  while IFS= read -r dir; do
    [ "$(stat -c %u "$dir")" != "${DOMICILE_LOCK_UID:-$(id -u)}" ] || continue
    [ -z "$(fresh_notes "$dir" "$LOCK_NAME.waiting" "${DOMICILE_COMPILE_SLOT_FRESH:-60}")" ] || return 0
  done < <(yield_dirs)
  return 1
}

# Whether somebody has taken the slot since <epoch>: holds the flock and has
# written its holder note. A taker holds the flock a moment before its note is
# written, and a yield that returned in that moment would leave the slot held
# by nobody anyone can name.
taken_since() { # epoch
  local since
  lock_held || return 1
  since="$(lock_since)"
  case "$since" in (*[!0-9]*|'') return 1 ;; esac
  [ "$since" -ge "$1" ]
}

case "$action" in
  take)
    [ -n "$owner" ] || usage
    lock_ready || exit 1
    wait_for="${DOMICILE_COMPILE_SLOT_WAIT:-1800}"
    started="$(date +%s)"
    took=""
    asked=0
    waiting="$(note "$owner")"
    trap 'rm -f "$waiting" "$waiting.tmp"' EXIT
    while :; do
      # A run whose commit was replaced stops waiting. Exit 1 means no longer
      # wanted; anything else is a failed check, and the run carries on.
      if [ -n "${DOMICILE_COMPILE_SLOT_STILL_WANTED:-}" ] &&
         [ $(($(date +%s) - asked)) -ge "${DOMICILE_COMPILE_SLOT_RECHECK:-60}" ]; then
        asked="$(date +%s)"
        why="$(sh -c "$DOMICILE_COMPILE_SLOT_STILL_WANTED" 2>&1)"
        case $? in
          0) ;;
          1)
            echo "::error::no longer waiting for the compile slot: $why" >&2
            [ -z "${GITHUB_OUTPUT:-}" ] || echo "superseded=true" >>"$GITHUB_OUTPUT"
            exit 1
            ;;
          *) echo "could not ask whether this run is still wanted, so it carries on: $why" ;;
        esac
      fi
      if ! main_waiting && lock_try "$owner"; then took=1; break; fi
      [ $(($(date +%s) - started)) -lt "$wait_for" ] || break
      printf '%s\n' "$owner" ${DOMICILE_COMPILE_SLOT_RANK:+"$DOMICILE_COMPILE_SLOT_RANK"} >"$waiting.tmp"
      mv "$waiting.tmp" "$waiting"
      now_held="$(lock_holder)"
      [ "$now_held" = "${announced:-}" ] || {
        echo "waiting up to ${wait_for}s for '$now_held' to finish compiling"
        announced="$now_held"
      }
      sleep "${DOMICILE_COMPILE_SLOT_POLL:-10}"
    done
    if [ -n "$took" ]; then
      echo "took the compile slot as '$owner'"
      exit 0
    fi
    {
      echo "::error::'$(lock_holder)' is still compiling Chromium here ($(age)); waited ${wait_for}s, so this run will not start a second one"
      echo
      echo "This machine has 62G and no swap. Two cold Chromium builds in it is"
      echo "an OOM kill, and this machine is also the house's DNS."
      echo
      echo "Once that build is done, re-run this job. The slot frees itself when"
      echo "its holder's job ends, however it ends."
    } >&2
    exit 1
    ;;
  drop)
    [ -n "$owner" ] || usage
    if lock_release "$owner"; then
      echo "dropped the compile slot"
    else
      if [ -e "$LOCK" ] && lock_held; then
        echo "left the compile slot alone: it belongs to '$(lock_holder)', not to '$owner'"
      else
        echo "no compile slot to drop"
      fi
    fi
    ;;
  wanted)
    [ -n "$owner" ] || usage
    others="$(waiters "$owner")"
    [ -n "$others" ] || { echo "nobody is waiting for the compile slot"; exit 1; }
    printf '%s\n' "$others" | sed "s/.*/waiting for the compile slot: '&'/"
    ;;
  yield)
    [ -n "$owner" ] || usage
    if ! lock_mine "$owner"; then
      echo "::error::'$owner' cannot yield a compile slot it does not hold" >&2
      exit 1
    fi
    released="$(date +%s)"
    lock_release "$owner"
    # Wait until a waiter takes it, or nobody wants it any more.
    while ! taken_since "$released" && [ -n "$(waiters "$owner")" ]; do
      sleep "${DOMICILE_COMPILE_SLOT_POLL:-10}"
    done
    echo "yielded the compile slot"
    ;;
  who)
    if [ -e "$LOCK" ] && lock_held; then
      echo "Chromium is being compiled here by '$(lock_holder)' ($(age))"
    else
      echo "nobody is compiling here"
    fi
    ;;
  warm)
    [ -n "$owner" ] || usage
    warm=false
    [ -f "$owner/${OUT_RELEASE:-out/Release}/args.gn" ] &&
      [ "$(cat "$(built_stamp)" 2>/dev/null)" = "$(build_identity)" ] && warm=true
    echo "warm=$warm" >>"${GITHUB_OUTPUT:-/dev/stdout}"
    ;;
  built)
    [ -n "$owner" ] || usage
    build_identity >"$(built_stamp)"
    ;;
  *) usage ;;
esac
