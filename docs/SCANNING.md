# Scanning

Every desktop has a Scanner app. **Scanner** in the launcher, or `domicile open
domicile://scanner`, opens it. It is an app module
([APP-MODULES.md](architecture/APP-MODULES.md)).

- Scans from any scanner SANE has a driver for, over USB or the network, on the
  glass or through a feeder.
- Finds each page and photo on the glass, straightens it and cuts it out.
- Turns pages of text upright in the **Document** and **Receipt** presets, with
  Tesseract. **Turn pages**, under **Size and pages**, changes that.
- Arranges pages into documents: drag, turn, split, join, add files or blank
  pages.
- Saves PDF, TIFF, PostScript, JPEG, PNG, WebP, PNM or plain text. Documents
  are always shrunk and searchable unless **File options** says otherwise.
- Prints, mails, faxes and copies without saving first.
- Works from the keyboard. On the glass and in **Crop**, arrow keys move a box,
  with Ctrl they size it, and with Shift they go further.
- Source and design: [`apps/scanner`](/apps/scanner/README.md).

## What it needs

| For | Program |
|---|---|
| Scanners | SANE (`libsane.so.1`) and a driver. Most network scanners work with `sane-airscan`. |
| Text in documents | Tesseract, and its data for each language |
| Adding PDFs | Poppler's `pdftoppm` |
| Faxes | A fax program, `sendfax` unless you name another |

- Domicile's packages recommend all but the last. The Nix package brings them
  with English; a Tesseract on your `PATH` comes first, with its languages.
- On NixOS, `hardware.sane.enable` and
  `hardware.sane.extraBackends = [ pkgs.sane-airscan ]` install the drivers.
- `scanimage -L` lists what SANE finds. A network scanner it misses can be
  added by its address in the app.

## How it works

```
Scanner page ─ spawn, stdio ─▶ domicile-scanner ─▶ SANE ─▶ the scanner
 (app module)  └ spawn, stdio ─▶ domicile-scanner ─▶ Tesseract, pdftoppm
```

- The app runs two `domicile-scanner` processes: one scans, one makes pictures
  and files, so a page is ready to save while the next one scans.
- Each message is a 4-byte little-endian length and UTF-8 JSON. Protocol:
  `platform/media/scanner/wire/scanner.schema.json`.
- The service loads SANE when it starts. Without it, it lists no scanners and
  still makes files.

### Pages on disk

`$XDG_STATE_HOME/domicile/scanner/`, readable by you alone:

| Folder | Holds |
|---|---|
| `pages/` | Each page as scanned, a PNG. Edits are settings over it, so nothing is lost until it is saved. |
| `sent/` | Files made to mail, open, fax or copy. |
| `profiles/` | Color profiles made from color cards. Kept until you delete them. |

- Unsaved pages come back when the app opens again, with a scanner or without.
  **Automation** turns that off, whatever the preset.
- Anything older than three days that no unsaved document uses is deleted when
  the app opens.
- A second window neither shows nor replaces the first window's unsaved pages.

### Small, searchable PDFs

- A page is split in two: its text, sharp and in one bit per dot (JBIG2), over
  its colors and photos, a small JPEG.
- Tesseract's words go under the picture as invisible text.
- **Without loss**, in **File options**, keeps every dot instead.

### Color cards

**Match with a color card**, under **Advanced**, makes the scanner's ICC
profile from a scan of an IT8.7 card and the data file its maker gives.

- The card is found by its colors, however it lies; you can move its corners.
- The profile is a curve for each of red, green and blue, and a matrix.
- The difference shown is CIEDE2000: under 2 is hard to see.

### Film stocks

**Add a film…**, under **Film stock**, keeps a film's tint and tones for the
next roll.

- Click a clear part of the film: a negative's black, or a slide's white.
  From the keyboard, arrow keys move a cross and Enter picks under it.
- The other end comes from the selected frame, less its few most extreme tones.

## Key decisions

- **A service over calling `scanimage`.** The app shows and sets every option a
  driver has, live, and one process keeps the scanner open between scans.
- **Own PDF and JBIG2 writers.** Small files need no other program.
- **Mail and file dialogs through Domicile's portals.** The app needs no
  toolkit of its own.
