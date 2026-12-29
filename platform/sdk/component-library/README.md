# @domicile-desktop/sdk-component-library

Shared React UI components for every Domicile app, plus the Panda CSS preset
the other packages extend.

- Components wrap [`@base-ui/react`](https://base-ui.com) where it has a
  primitive. base-ui handles focus, keyboard navigation, portals and
  validation. This package adds styling and a simpler API.
- Each component loads the prebuilt stylesheet (`styled-system/styles.css`,
  from `panda cssgen`), so a shell that renders one needs no Panda step. It
  resets and styles the whole page.
- Root your tree in `Provider`, with the desktop's theme:
  [in a shell](/docs/SHELL-DESKTOP-EVENTS.md#with-the-component-library),
  [in an app](/docs/BUILD-AN-APP.md#with-the-component-library).
- Apps use these components instead of raw HTML buttons, inputs or dialogs.
  If one is missing, add it here. See
  [/docs/guidelines/STYLING.md](../../../docs/guidelines/STYLING.md).

## Exports

Each export is `@domicile-desktop/sdk-component-library/<name>`.

| Name | What it is |
|---|---|
| `Accordion` | Stack of sections that open and close. `surface="filled"` draws each as a tile. |
| `Animated…Icon` | Phosphor icons that move, such as `AnimatedBellIcon`, on a change or while their control is pointed at. |
| `AppChooser` | Picks the application to open a file or address with. |
| `Autocomplete` | Text field with a suggestion list the caller supplies and ranks. |
| `Avatar` | Avatar with an initials or gradient fallback. |
| `Button` | Button or link, with variants and sizes. |
| `Card` | Raised surface with optional title and footer. |
| `ChoiceRow` | Rows of a pick list, with icon, name and detail, framed while picked: `RadioRow` in `ChoiceList` for one, `CheckboxRow` for several. Take the panel's white text in an `overPhoto` popover. |
| `CountBadge` | Unread count in an accent pill, pinned to the corner of its positioned parent, or `inline` beside text. Shows "9+" past nine. |
| `DetailList` | Terms and values in two columns, such as a connection's addresses. Long values wrap in their column. |
| `Drilldown` | View that slides a second `Panel` in from the side, with a back button. |
| `EmptyState` | A panel or section with nothing to show: an icon in a soft circle, what is missing, a hint on what would fill it, and a button that would if there is one. |
| `Field` | Label, control and validation message. |
| `FilePicker` | Keyboard-first file picker over its positioned parent. |
| `FluidItem` | Item that eases to its content's width as that changes. |
| `folders` | `desktopFolders`: what `FilePicker` does to folders, through the desktop's files. |
| `IconButton` | Round, quiet button that shows only an icon: a back arrow, a details arrow, a mute button. Drawn in `currentcolor`. |
| `file-request` | `FileRequest` and `ChooserMode`: what `FilePicker` asks for and how it answers. |
| `Input` | Text input with prefix icon, clear button and invalid state. |
| `Kbd` | Keyboard key cap. |
| `LevelToast` | Large toast showing a level, such as the volume, that fades after its last change. |
| `ListFilter` | Search box that filters the list below it and moves its highlight. |
| `list-walk` | Arrow-key movement of a highlight through a list while focus stays in an input. |
| `LeavingRow` | List item that slides in as it arrives and out as it leaves, then the rows below rise over it, all by transform. `useLeavingRows` keeps removed items until they have left, has at most four slide in at once, and gives each row its `motion`; `ListRow`'s `motion` takes it. |
| `ListRow` | Row of a panel's `List`: icon, label over a detail, and something at the end. One button, or a `filled` tile holding its own buttons. `disclosure` folds what goes under it behind a toggle. |
| `Loading` | What a panel waits for: a spinner over its words, what it searches for with rings spreading from it, or a spinner alone at a row's end. |
| `MenuBar` | An app's menu bar. |
| `ModalDialog` | Modal dialog with `title`, `footer` and `trigger` props. `screen` centers it on a display and dims only that one; `wide` dims and blocks every display. The same module's `PinnedDialog` around one keeps it on the display it opened on and leaves the others usable. |
| `useSpringFrom` | Hook: a ref for a popup that springs from an element, as `ModalDialog`'s does. |
| `Notice` | Pill that briefly shows a change, such as a zoom level or volume, with an optional level meter. Key it per change. |
| `ContextMenu` | Menu opened at a point, such as a right click's. Parts: `Item`, `CheckboxItem`, `RadioGroup` and `RadioItem`, `Submenu`, `Separator`. Items take an `icon` and a `mnemonic`, whose letter chooses them. |
| `Panel` | Titled panel: a `PanelHeader`, then its content a step apart. `PanelAction` puts the content's controls in the header. |
| `PanelFooter` | A panel's last line under a rule: a summary and an action. |
| `PanelHeader` | A panel's title, with a back button when one level in and controls at the end. |
| `PanelNote` | One line on how a panel stands beside its rows; `warning` says a refusal plainly, with the service's words in its tooltip. |
| `PanelSection` | A group in a panel under a small label, such as Inboxes or Paired. |
| `Popover` | Non-modal panel anchored to the control that opened it. `tone="overPhoto"` is a see-through panel for the bar, dark in either theme. |
| `PopupBoundary` | Keeps every popup inside it (tooltips, popovers, menus, lists) within a box, such as a window's frame, and closes them when the box moves. Outside one, popups stay on their `Screen`. `Popover` and `Tooltip` take `spansWindows` to leave it. |
| `PopupScene` | Closes every popup inside it, except a `persistent` popover, when its `scene` key changes. A shell keys it on what moves or covers its windows: an overview, a fullscreen window, a workspace switch. |
| `Provider` | Holds the theme and which way the page reads. `direction="rtl"` mirrors every component; left out, the document's `dir` stands. |
| `QuickTile` | Quick settings tile into the details of something nearly always on, such as Wi-Fi: one button with an arrow, or only its state without details. Its icon's circle is lit in the accent color while `lit`. |
| `QuickToggle` | Quick settings switch for something turned on and off often: an icon in a circle, in the accent color while on, over its label. |
| `ResultList` | Rows under a search box, with one highlight the keyboard and pointer move. `RowTile` frames a row's icon and `Marked` bolds what matched. |
| `Screen` | Renders its children once per selected display. |
| `DisplayProvider` | Supplies the host's displays to `Screen`. |
| `display-source` | `Display` and `DisplaySource` types for `DisplayProvider`. |
| `SearchField` | Search over the page or list it heads. Escape empties it, then leaves it; `hotkey` gives it `/` and Ctrl+F, for the one search a window has. |
| `Select` | Select / listbox. |
| `SlideOver` | Drawer anchored to a screen edge. |
| `SliderRow` | A slider with what it sets, its value and an optional button, lined up with the rows around it. |
| `Slider` | Single-value range slider drawn in `currentcolor`. |
| `Switch` | On/off switch with its label, which `hideLabel` keeps unseen beside a title that says it. |
| `Tabs` | Tab set built from a `tabs` array, with sizes. |
| `TabRail` | Vertical tab rail with brand slot, footer and collapse. |
| `Textarea` | Auto-sizing textarea with a resize handle. |
| `Toaster` | Stack of toasts in a corner. The caller renders each card. |
| `ToggleGroup` | Pressed buttons that pick one of a few options, as words or color swatches; pressing the pressed one clears it. |
| `Tooltip` | Short label shown while the pointer rests on its trigger. `TooltipGroup` around several, such as a strip's tabs, opens the next one at once while one is open. |
| `ThemeProvider` | Light/dark theme state. Sets `data-theme` on `<html>`. |
| `ThemeSwitch` | Button that flips the theme. |
| `useAppNames` | Hook: names and icons of applications by app id, from their desktop entries. |
| `usePictureUrl` | Hook: a URL an `<img>` can show for a file read through `domicile.files`. |
| `usePortalWallpaper` | Hook: the pictures applications set through the Wallpaper portal, as paths. |
| `theme-core`, `theme-source`, `standalone-theme-source`, `media-theme-source` | Theme types and sources. An app module uses `mediaThemeSource()`, which follows the desktop. Use the standalone source where there is no compositor, such as Storybook. |
| `appearance`, `font` | Apply the config's token overrides and font to a page. `fonts/inter.css` ships Inter. |
| `new-tab-click` | Click handlers that tell a click from a middle or Ctrl+click. |
| `control-sizes` | `Size` type and `SIZES` array for sized controls. |
| `spacing` | rem value of one spacing step, for runtime math. |
| `pandacss-preset` | `domicilePreset`, extended by every package's `panda.config.ts`. |

## Scripts

```sh
bun run start:dev        # Storybook on port 4000
bun run build:storybook  # build Storybook into storybook-static/
bun run start:prod       # serve that build on port 4000
bun run prepare          # Panda codegen and stylesheet into styled-system/
bun run test:unit        # bun:test + happy-dom
bun run test:types       # tsc --noEmit
```

## More

- [docs/AGENTS.md](./docs/AGENTS.md): rules for adding or changing a
  component.
