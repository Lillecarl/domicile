# Release notes: the shader effects, in examples/shells/effects. The
# cube turns between workspaces, and windows close in smoke, cloth and a
# swarm, picked on the liquid glass bar. Driven with `send-shell`, as the
# manganese scenes are.

JQ="$(nix build --inputs-from "$ROOT" --no-link --print-out-paths 'nixpkgs#jq^bin')/bin/jq"

# Asks the window whose title matches `$1` to close, as Meta+Shift+Q does.
close_titled() { # title regex
  local id
  id="$("$DOMICILE_BIN" list-windows --json |
    "$JQ" -r --arg title "$1" -e 'first(.[] | select(.title | test($title; "i")) | .id)')"
  "$DOMICILE_BIN" close-window --window "$id"
}

# Waits until the shell hears `send-shell`. Until the shell is built, the desk
# shows the splash, and its progress.json says the build's step. The build runs
# `bun install` and vite, whose time is the network's and crux's, so it gets
# as long as its steps move, up to 15 minutes. The built shell then has 30s to
# bind its commands. Prints when each step began.
shell_listening() {
  local said splash state last="" steps="" since=0
  splash="$(dirname "$DOMICILE_ELECTRON_SOCK")/splash"
  # A build quicker than the splash's half second loads the shell at once,
  # and leaves progress.json at its last step.
  if ! grep -aq "domicile is up.*/splash/shell\.js" "$SCENE_TMP/domicile.log"; then
    splash=/nonexistent
  fi
  SECONDS=0
  while :; do
    if said="$("$DOMICILE_BIN" send-shell workspace 1 2>&1)"; then
      echo "the example shell heard send-shell after ${SECONDS}s"
      printf '%s' "$steps"
      return 0
    fi
    case "$said" in
      *"no page of this desktop listens"*) ;;
      *) echo "$said" >&2; exit 1 ;;
    esac
    state="$(cat "$splash/progress.json" 2>/dev/null || echo '{"state":"no splash"}')"
    [ -e "$splash/ended" ] && state="$state, ended"
    if [ "$state" != "$last" ]; then
      steps+="  ${SECONDS}s: $state"$'\n'
      last="$state"
    fi
    case "$state" in
      *'"failed"'*)
        echo "the example shell failed to build:" >&2
        printf '%s' "$steps" >&2
        exit 1
        ;;
      # Still building: the splash is moving.
      *'"starting"'* | *'"resolving"'* | *'"installing"'* | *'"bundling"'*)
        since=0
        [ "$SECONDS" -lt 900 ] || break
        ;;
      *) since=$((since + 1)) ;;
    esac
    [ "$since" -lt 60 ] || break
    sleep 0.5
  done
  echo "the example shell never heard send-shell: $said" >&2
  echo "the splash at $splash showed:" >&2
  printf '%s' "$steps" >&2
  exit 1
}

desktop "$ROOT/examples/shells/effects/src/index.ts"
shell_listening
game 1890x1100
"$DOMICILE_BIN" send-shell workspace 2
settle 2
movie
document
"$DOMICILE_BIN" send-shell workspace 1
# Long enough for the race to start, the film to play and the effects to
# register.
settle 10
# The poster: the race, the film and the document, before any closes.
shot release-effects
record_start release-effects
settle 1
caption "Meta+2 turns the cube"
"$DOMICILE_BIN" send-shell workspace 2
settle 2
caption "Meta+Shift+Q closes LibreOffice in smoke"
close_titled "trip"
settle 3
"$DOMICILE_BIN" send-shell close-effect cloth
settle 0.6
caption "The bar picks cloth for the film"
close_titled "Big Buck Bunny"
settle 3
caption "Meta+1 turns back"
"$DOMICILE_BIN" send-shell workspace 1
settle 1.6
"$DOMICILE_BIN" send-shell close-effect swarm
settle 0.6
caption "And a swarm for the race"
close_titled "SuperTuxKart"
settle 3.5
record_end
