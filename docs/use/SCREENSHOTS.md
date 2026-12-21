# Screenshots and recordings

## Screenshots

Press Print, or pick **Screenshot** in the launcher. Then choose a monitor, a
window, or drag out an area.

![Taking a screenshot](../media/tour-screenshots.png)

- The picture is saved in `Pictures/Screenshots`.
- Press Ctrl+C in the picker to copy it instead of saving it.
- **Mark up** draws on the pick before you save or copy it: pen,
  highlighter, arrows, boxes, circles, text, and a solid box to hide what's
  private. **Select on screen** shows the same tools beside your area, so
  you draw on it in place. Ctrl+Z undoes a mark.
- From a terminal: `domicile screenshot`. `domicile screenshot <file>` saves
  every monitor at once, without asking.

## Recordings

Pick **Screen Record** in the launcher, or run `domicile screen-record`. Choose
a monitor, a window or an area, and it records, with its sound.

- **Microphone**, under the list, records your voice too: the default
  microphone or one by name. It's mixed into the sound, or, with **Keep my
  voice on its own track**, written as a second track for editing; most
  players play only the first. The next recording starts with the same
  choice.
- A small toolbar pauses, resumes, stops or discards it. The toolbar is left
  out of the recording.
- The video is saved in `Videos/Screen recordings`.
- From a terminal, `domicile screen-record --display DP-1 --no-sound
  --seconds 30` records that monitor without the picker, without its sound,
  for 30 seconds. `--window` and `--area` record a window or an area.
  [The CLI](../CLI.md#domicile-screen-record-options) has the rest.

## Sharing your screen

When an app or a site asks to share your screen, you pick what to share in
the same picker. While it shares, a red pill in the [top bar](TOP-BAR.md)
says so; click it to stop.

Neither works while the screen is locked.
