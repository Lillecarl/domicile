# The top bar

A clear bar across the top of each monitor.

![The top bar](../media/tour-bar.png)

From left to right:

- **Launcher button**: opens [the launcher](LAUNCHER.md).
- **Tray**: icons from running apps and from browser
  [extensions](BROWSER.md#extensions). Drag them to reorder. Right-click an
  app's for its menu.
- **Workspaces** on this monitor that have windows, and the one shown. Click
  one to go there. The button before them opens
  [the overview](WINDOWS.md#overview).
- **Clock**, in the middle.
- **Sharing**: a red pill while an app records or shares your screen. Click
  it to see who, and stop them.
- **Agents**: while an [agent](AGENTS.md) is using the desktop.
- **Eye**: while something keeps the screens on. Click it to see what.
- **Cast**: while a TV is nearby. See [Casting](MONITORS.md#cast-to-a-tv).
- **Downloads**: while there are any.
- **Keymap**: with more than one keyboard layout. Click to pick one.
- **Quick settings**: network, Bluetooth, sound and battery icons in one
  button. See [below](#quick-settings).
- **Bell**: [notifications](NOTIFICATIONS.md).

## Quick settings

Click the button for the panel. Scroll over it to step the volume;
middle-click to mute.

- **Wi-Fi** and **Wired**: networks to join, each connection's details, and
  your saved networks to forget or join automatically. Joining a network with
  a sign-in page shows that page.
- **Bluetooth**: switch it, and connect, pair or forget devices.
- **Keep awake**: keeps the screens on and the desktop unlocked.
- **Night light**: see [Night light](MONITORS.md#night-light).
- **Dark mode**: switches light and dark.
- **Brightness** and **volume** sliders. The arrow beside the volume opens the
  mixer: outputs, inputs, each app's sound and each card's profile.
- **Battery**: the level and the time left, red at 10%.
- **Settings**: opens [the Settings app](CONFIGURE.md#the-settings-app).

What your computer doesn't have, such as a battery or Bluetooth, doesn't
show.

## The clock

<!-- tab: Settings app -->

Open **Settings**, then **Appearance** and **Desktop options**. Pick a 12- or 24-hour clock, and whether
it shows seconds.

<!-- tab: Config file -->

```json
{ "shell_options": { "clock": { "format": "12h", "seconds": false } } }
```

<!-- /tabs -->

## Change what it shows

The bar's items are set in a [config module](CONFIGURE.md#a-config-module),
in three columns: `left`, `center` and `right`.

To keep the default items and add one, start from `DEFAULT_BAR`. This puts
a battery item, with its percentage, at the start of the right column:

```tsx
import { DEFAULT_BAR, runManganese } from "@domicile-desktop/manganese";
import { Battery } from "@domicile-desktop/manganese-bar-module-battery";

export const Shell = runManganese({
  bar: {
    ...DEFAULT_BAR,
    right: [<Battery key="battery" />, ...DEFAULT_BAR.right],
  },
});
```

To choose every item yourself, list them all:

```tsx
import { runManganese } from "@domicile-desktop/manganese";
import { Clock } from "@domicile-desktop/manganese-bar-module-clock";
import { Tray } from "@domicile-desktop/manganese-bar-module-tray";
import { WorkspaceSwitcher } from "@domicile-desktop/manganese-bar-module-workspace-switcher";

export const Shell = runManganese({
  bar: {
    left: [<Tray key="tray" />, <WorkspaceSwitcher key="workspaces" />],
    center: [<Clock key="clock" />],
    right: [],
  },
});
```

There are also items for a Gmail inbox and Google Messages, and you can write
your own in React. Gmail and Google Messages can go in the bell's panel
instead ([Inboxes](NOTIFICATIONS.md#inboxes)). The full list:
[TOP-BAR.md](../../shells/manganese/shell/docs/TOP-BAR.md).
