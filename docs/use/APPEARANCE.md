# Appearance

## Light and dark

Switch **Dark mode** in [quick settings](TOP-BAR.md#quick-settings), or run
`domicile theme toggle`, to switch until you log out. To keep a theme:

<!-- tab: Settings app -->

Open **Settings**, then **Appearance**, and pick a **Theme**.

<!-- tab: Config file -->

```json
{ "theme": { "mode": "light" } }
```

<!-- /tabs -->

Apps that follow the system's theme switch with it.

## Color, contrast and motion

<!-- tab: Settings app -->

On **Appearance**:

- **Accent color**: the color of highlights, in the desktop and in apps that
  follow it.
- **Contrast**: **High** draws text and edges at full strength.
- **Reduce motion**: animations run once, at their shortest.
- **Icon theme**: the icons in the launcher, title bars and menus, such as
  `Papirus-Dark`.

<!-- tab: Config file -->

```json
{
  "theme": {
    "accent_color": "#3584e4",
    "contrast": "high",
    "reduced_motion": true,
    "icon_theme": "Papirus-Dark"
  }
}
```

<!-- /tabs -->

### Window effects

Windows blur a little as a workspace switch slides them, the overview throws
the wallpaper out of focus, the launcher's glass is frosted, and a theme change
wipes in behind a soft edge. They are on unless motion is reduced.

To turn them off, turn off **Window effects** on Settings' **Appearance** page, or:

```json
{ "shell_options": { "effects": { "windows": false } } }
```

## Your own colors

Set any of the desktop's colors, corners or spacing with the manganese shell's
`theme` option, such as a black desk with white text:

```json
{
  "shell_options": {
    "theme": {
      "colors": { "background": "#000000", "foreground": "#ffffff" }
    }
  }
}
```

- A color can be one value, or one for each look:
  `{ "base": "#000000", "_light": "#ffffff" }`. `base` is the dark theme,
  `_light` the light one, and `_contrastHigh` either with high contrast.
- Borders, cards and muted text are mixed from `foreground` and
  `background`, so they follow them.
- A name it doesn't know is skipped and logged, and the rest apply.
- The changes show as soon as you save, in Settings, History and Scanner too.
- **Accent color** above still sets the accent.
- Every name you can set, with its built-in value:
  [the token list](/shells/manganese/shell/docs/TOKENS.md).

In a [config module](CONFIGURE.md#a-config-module):

```tsx
import { runManganese } from "@domicile-desktop/manganese";

export const Shell = runManganese({
  theme: { colors: { background: "#000000", foreground: "#ffffff" } },
});
```

The config file's `theme` goes over the module's, color by color. Settings,
History and Scanner follow only the config file's.

## Pointer and fonts

In Settings, the pointer's theme and size are under **Touchpad & mouse**, and
the fonts under **Appearance**. The config file also takes a pointer theme for
each mode, and `cursor_hide_after_ms`:

```json
{
  "theme": {
    "cursor_theme": { "dark": "Bibata-Modern-Ice", "light": "Bibata-Modern-Classic" },
    "cursor_size": 24,
    "cursor_hide_after_ms": 3000,
    "cursor_hide_when_typing": true,
    "font_name": "Inter 11",
    "monospace_font_name": "Iosevka 12",
    "text_scale_percent": 125
  }
}
```

- A cursor theme can be one name, or one per theme as above.
- Install icon and cursor themes the usual way, so they are under an `icons`
  folder, such as `~/.local/share/icons`.
- Fonts and the text size apply to apps that follow the system's.
- `cursor_hide_after_ms` hides the pointer after that long without moving it,
  and `cursor_hide_when_typing: true` hides it while you type. Moving it shows
  it again.
- The desktop itself draws its text in Inter. Pick another installed face with
  **Desktop font** on Settings' **Appearance** page, or
  `{ "shell_options": { "font": "DejaVu Serif" } }`.

## Dark sites

Some sites, such as Gmail, have no dark look. List them, and the browser
darkens them while the desktop is dark:

```json
{ "theme": { "force_dark": ["mail.google.com"] } }
```

## Wallpaper

The wallpaper is a photograph that changes every minute: night scenes in the
dark theme, daylight ones in the light theme, in a random order that
reshuffles each time through. An app that sets a wallpaper, such as an image viewer's "Set as
wallpaper", replaces it.

To keep one photograph, turn off **Change the wallpaper every minute** on
Settings' **Appearance** page, or:

```json
{ "shell_options": { "wallpaper": { "rotate": false } } }
```

### Choose the photos

Set `wallpapers` in a [config module](CONFIGURE.md#a-config-module): a list
for each theme. Each entry is one of:

- a web address of an image;
- an image file, such as `~/Pictures/beach.jpg`;
- a folder: every image in it, by name.

A theme you leave out keeps the built-in photos.

```tsx
import { runManganese } from "@domicile-desktop/manganese";

export const Shell = runManganese({
  wallpapers: {
    dark: ["~/Pictures/Wallpapers/Dark"],
    light: ["~/Pictures/Wallpapers/Light", "https://example.com/beach.jpg"],
  },
});
```

- Paths start with `/` or `~/`. Photos you add to a folder join the rotation,
  and those you remove leave it.
- A web address, other than a Commons photo's, loads only from an origin the
  `package.json` beside your config names ([Network](../SHELL-PACKAGING.md#network)):

  ```jsonc
  { "domicile": { "origins": ["https://example.com"] } }
  ```

- To add to the built-in photos, start from `DEFAULT_WALLPAPERS`:
  `dark: [...DEFAULT_WALLPAPERS.dark, "~/Pictures/Night"]`.
- `commonsPhoto("File name.jpg")` gives the address of a
  [Wikimedia Commons](https://commons.wikimedia.org) file, at 4K.
- Both come from `@domicile-desktop/manganese`.
- Use photos at least as wide as your widest monitor. They are cropped to fill
  each monitor.

All the options, with defaults: [SHELL-CONFIG.md](../SHELL-CONFIG.md#theme).
