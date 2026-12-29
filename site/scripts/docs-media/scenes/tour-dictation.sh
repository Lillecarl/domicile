# The dictation page: Meta+M held over a note, a sentence spoken, and its
# words typed. The microphone is a recording of a synthetic voice; the words
# are what Domicile's own speech model heard in it.

PATH="$(nix build --inputs-from "$ROOT" --no-link --print-out-paths \
  'nixpkgs#flite^bin' 'nixpkgs#gnome-text-editor^out' | sed 's#$#/bin#' | paste -sd:):$PATH"
flite -voice slt -o "$SCENE_TMP/voice.wav" \
  -t "Don't forget to bring an umbrella on Sunday. It might rain in Sintra."
# `parec`, what the desktop records with, playing it at its own speed and then
# staying on, silent, as a microphone does.
mkdir -p "$SCENE_TMP/bin"
cat >"$SCENE_TMP/bin/parec" <<PAREC_EOF
#!$BASH
exec ffmpeg -loglevel error -i "$SCENE_TMP/voice.wav" -af apad,arealtime -f f32le -ar 16000 -ac 1 -
PAREC_EOF
chmod +x "$SCENE_TMP/bin/parec"
export PATH="$SCENE_TMP/bin:$PATH"
# The model, 661 MB, where the desktop keeps it. It stops when its stdin ends.
exec 9< <(exec sleep 86400)
STARTED+=($!)
XDG_STATE_HOME="$SCENE_TMP/state" "$(dirname "$DOMICILE_BIN")/domicile-speech-models" <&9 >"$SCENE_TMP/model.log"

desktop @domicile-desktop/manganese
cat >"$SCENE_TMP/home/Documents/lisbon.md" <<'NOTE_EOF'
# Trip to Lisbon

- Train leaves on Saturday at 9
- Sam has the tickets
- Alex brings the camera

NOTE_EOF
native gnome-text-editor "$SCENE_TMP/home/Documents/lisbon.md"
settle 4
# Below the note, which puts the cursor on its last, empty line.
click 960 900
record_start tour-dictation
settle 1
caption "Hold Meta+M and talk"
"$DOMICILE_BIN" send-shell dictation start
settle 3
# From the nested sway: the pill is kept out of the desktop's own screenshots.
grim -o HEADLESS-1 "$MEDIA/tour-dictation.png"
settle 2
caption "Let go, and it's typed"
"$DOMICILE_BIN" send-shell dictation stop
for _ in $(seq 1 60); do
  # In a subshell, which it ends when the pill is gone.
  (shell_spot StaticText Writing) >/dev/null 2>&1 || break
  sleep 0.5
done
settle 2.5
record_end
