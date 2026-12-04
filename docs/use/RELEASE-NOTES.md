# Release notes

What's new in manganese, the desktop, in each release. What's new for people
building shells is in [Domicile's release notes](../RELEASE-NOTES.md).

## 1.4.0

_Unreleased_

### Before you update from the apt, dnf, zypper or pacman repositories

The repositories are signed with a new key. Download it again before updating, or your package manager refuses the update:

- Debian and Ubuntu: `sudo curl -fsSL -o /etc/apt/keyrings/domicile.asc https://packages.domicile-desktop.com/domicile.asc`
- Fedora and openSUSE: `sudo rpm --import https://packages.domicile-desktop.com/domicile.asc`
- Arch: `curl -fsSL -o domicile.asc https://packages.domicile-desktop.com/domicile.asc`, then `sudo pacman-key --add domicile.asc` and `sudo pacman-key --lsign-key "$(gpg --show-keys --with-colons domicile.asc | awk -F: '/^fpr/ {print $10; exit}')"`

Installs through Nix need nothing.

[Install](INSTALL.md)

### Ads and trackers blocked

Browser windows now block ads and the trackers that follow you from site to site, with the same lists uBlock Origin uses, built into the browser, so pages load faster and nothing has to be installed. The empty boxes ads leave, and the ads a site serves itself that the lists name, are hidden too, and so are the pop-ups asking you to accept cookies, without accepting anything, or by answering them as uBlock Origin does where hiding isn't enough. The fixes uBlock Origin runs in a page come too, so a site that won't show itself or scroll until its ads or cookie banner ran works anyway. Ads the lists can only find by their text are hidden too. Trackers a site hides behind an address of its own are found and blocked too, and so are the tracking parameters the lists name. Links from one site to another lose the click ids that tell the next site where you came from, and sites read your graphics, audio and processor details slightly off, so they can't recognize you by them. Standard blocks what other sites put on a page; Strict also blocks a site's own, and private windows use it. Popups are blocked too: a window a site opens without your click, and the ad windows and sneaky redirects the lists name even when you clicked. "Popup blocked" beside the shield opens any of them after all, or allows a site's popups from then on. Each profile also blocks cookies from other sites, asks sites not to sell or share your data, and hides your local network address from video calls. All of it is on by default. When a site doesn't work, the shield at the end of the address field shows what was blocked and turns protections off for this window only, or always on that site, all of them or just the one in the way. Choose how much each profile blocks, and undo what you changed for a site, in Settings, under Privacy, which the shield's Privacy settings opens.

[Privacy](BROWSER.md#privacy)

### Your own colors

Set the desktop's colors, corners and spacing with the `theme` option, such as a black desk with white text: `{ "shell_options": { "theme": { "colors": { "background": "#000000", "foreground": "#ffffff" } } } }`. Changes show as soon as you save. The window chrome follows it too: the focused window's glow, the tabs' hover, edges and wells, the drop box, the overview's rings and an agent's paused pointer each have a token of their own. Selected windows and a window dragged in the overview now share one accent wash.

[Your own colors](APPEARANCE.md#your-own-colors)

### Window effects and smoother motion

![A workspace switch, the overview, a theme change and a window closing, with manganese's window effects](../media/release-window-effects.png)

Workspace switches blur as they slide, the overview blurs your wallpaper, and windows, panels and toasts move on springs that turn back midway when you change your mind. Turn the effects off with Window effects in Settings.

[Window effects](APPEARANCE.md#window-effects)

### Agents work beside you

![Claude opening a page in its own window and searching there with its own pointer while you type in yours, then you taking its window over and giving it back](../media/release-agents.png)

An agent now has its own pointer, keyboard and clipboard, so it can work in any app or browser window while you keep working in yours, without ever taking your typing. A page it opens gets its own window beside yours. A ring shows every window it's using, from its first click or keystroke there until it leaves: click, touch or type in one to take it over, and give it back from the banner. Moving the pointer over one, scrolling it, or switching windows past it with the keyboard leaves it with the agent. An idle agent leaves after two minutes. Agents work on a workspace you aren't on unless the task is better done in front of you, and keep working there while you can't see it; a violet dot on a workspace in the bar shows an agent is working there. Every window an agent opens opens on a workspace of its own, never under where you're working, unless it's showing you something.

An agent that needs a window you're using asks for it on the window, saying why: **Hand over** lets it work there until you click or type in it again, and **Not now** turns it away.

[Agents](AGENTS.md)

### Also new

- Choose the buttons on tabs and tab rails in your config: `tab` and `tabRail` replace the float, maximize, close and **+** buttons with your own, and `NewTabButton`'s `run` makes **+**, or a button beside it, run a `domicile` command, such as opening a start page or a terminal, instead of opening the launcher. [Windows](WINDOWS.md#change-a-tabs-buttons)
- Meta+Shift+T brings back the window you closed last, where it was: a browser window with its history and profile, an app's window by starting the app again. Meta+T opens the launcher. [Browsing](BROWSER.md#open-a-site) · [Keys](KEYS.md)
- `domicile trace --category <c>` records another trace category beside the usual ones, such as `disabled-by-default-devtools.timeline.invalidationTracking` for what made styles recalculate. [The CLI](../CLI.md)
- Screen recordings of a monitor up to 5K are recorded at its own size when your graphics card encodes video, so small text stays sharp. Recordings encoded on the processor stay at most 4K.
- Type a profile's tag in the launcher, `!` and its id such as `!work`, to open a site or search in that profile, with a preview signed in as it is. `!private` is the same as `!p`, and private rows show the Private profile's chip. [The launcher](LAUNCHER.md)
- A site or search in the launcher has a row for each of your profiles, not just Private, each with its chip. [The launcher](LAUNCHER.md)
- Screenshots and screen casts of a browser window on another workspace work, as they already did for a tab behind another, and so do an agent's screenshots of a window you can't see.
- Closing a window or a tab is a short, quiet fade, and closing one tab of a group looks the same as closing the whole group.
- Closing tabs one after another, including a tab that holds a group of windows, keeps the rest the same width until the pointer leaves the tab strip, so the next tab's close button comes under the pointer, as in Chrome.
- Extensions are switched on per profile, each with its own data. Installing one asks which profiles to turn it on in, the tray's menu switches it in the profile you're on, and its site and file access apply in every profile even while it's off. A config you can't write switches until the desktop restarts. [Extensions](BROWSER.md#extensions)
- Settings changes a config file it can't write, such as home-manager's, until the desktop restarts or the file changes that setting. Each change says "Changed from your config", with Reset. [Configure](CONFIGURE.md)
- Extensions' keyboard shortcuts work in browser windows, such as Bitwarden's Ctrl+Shift+L, including extensions you installed before. The desk's and the browser's own shortcuts come first. [Extensions](BROWSER.md#extensions)
- Extensions' items show in a page's right-click menu, above Inspect, and right-clicking an extension's icon in the bar, or its row in the tray's menu, shows its own, without a submenu named after it. [Extensions](BROWSER.md#extensions)
- Bar panels no longer scroll sideways, as the tray's menu did.
- The tray's menu lists icons by where they are: in the tray, hidden, and turned off, folded away. A row's pin and ⋯ show under the pointer, ⋯ turns an extension on or off, and the profile it switches in shows at the top, in its color.
- The browser no longer downloads parts of Chrome it doesn't use, such as its on-device AI models, asks Google for the time or about AI Mode, or connects to your search engine before you search. Left alone, it only fetches certificate, video and hyphenation updates.
- Codex on your desktop can add it as a local server, which answers in about a tenth of a second where a ChatGPT connector takes about 4. [Agents](AGENTS.md#codex)
- Screen Record can record your voice: pick a microphone in "Record your screen", or the default one. It's mixed into the recording's sound, or kept on its own track for editing, and the next recording starts with the same choice. A Bluetooth headset such as AirPods switches to its microphone as it would for a call. [Screenshots and recordings](SCREENSHOTS.md#recordings)
- When memory runs low, pages you can't see, like background tabs and windows on other workspaces, unload as in Chrome, and load again where you left off when you switch to them.
- Ctrl+L and Alt+D put the keyboard in a browser window's address field with its text selected, as in Chrome, and Escape gives it back to the page. [Keys](KEYS.md#in-a-browser-window)
- `domicile open domicile://settings/privacy` opens Settings on its Privacy page, and `domicile open domicile://history` opens History. [The CLI](../CLI.md)
- The bar, launcher, lock screen, notifications, clipboard history, page dialogs and browser draw every color from the desktop's theme colors, so a theme can change them. A few shades shift slightly: some hover and selected fills, the launcher's list and preview backgrounds, and the lock screen's glass pane, which is lighter in the light theme.
- Electron apps start faster: the browser reads their pages' files itself, so VSCodium's window draws about a quarter of a second sooner.
- Resting the pointer on a background tab shows a picture of its page or window under its name, and the card opens sooner on a narrow tab, as in Chrome. Moving to the next tab shows its card at once. A page unloaded to save memory shows its name only, and stays unloaded. **Show a picture of a hidden tab** turns the pictures off. [Windows and workspaces](WINDOWS.md)
- Resting the pointer on a workspace's number in the bar lists the names of its windows, up to five, then four and how many more. [Windows and workspaces](WINDOWS.md)

### Fixes

- Ctrl+Shift+I and Ctrl+Shift+P work in a browser window with Caps Lock on. Before, they did nothing, and Ctrl+I and Ctrl+P opened developer tools and printed instead. [Keys](KEYS.md#in-a-browser-window)
- VSCodium and other Electron apps on the engine find your login shell, and with it your shell's environment, when your session doesn't set `SHELL`. Before, VSCodium ran without it.
- A window a page opens, such as a link that opens in a new window, starts in the page's profile. Before, it opened in your default profile unless its site had a profile of its own.
- Files you download from Claude and other Electron apps keep their own names. Before, Claude saved them under a random name.
- Notifications from a site, an Electron app such as Slack, or a Gmail inbox clear when you switch to its window, as an app's always did. Before, they stayed until you cleared them yourself.
- A program the desktop starts, an agent's command among them, can no longer freeze the desktop by asking for a password on the console, as `git` does. Before, the desktop and everything it started stopped until you rebooted; now the program fails, saying it has no terminal.
- Meta+drag moves a window and Meta+right-drag resizes it even when you press the button together with Meta or just after it, and over a browser window that has the keyboard. Before, such a drag often went to the window instead.
- Google Chrome and other apps that wait for every buffer back before drawing again no longer freeze when a new frame of theirs can't be shown, such as one whose buffer the desktop can't use. Before, the window stayed frozen until you reopened it. [#2458](https://github.com/cprussin/domicile/issues/2458)
- Two-finger scrolling a page, Settings among them, goes as far as in Chrome, and a flick glides at the speed your fingers lifted at. Before, a page moved less than half as far and flicks died early.
- Holding Meta over the part of a floating window that hangs onto another monitor no longer moves focus to the window under it, so Meta+drag moves the float and Meta+right-drag resizes it there too.
- The launcher's preview of a site or search is signed in with your default profile, so it shows the page you'll get. Private rows still preview privately.
- The launcher's preview of a site or search loads again in a row's profile when you move to it, through its `!` tag or the row beside a site that names the profile. Before, it stayed signed in as the row you came from.
- Sharing a window from a call while it is a background tab keeps its frame rate. Before, the share dropped to a frame a second, and could freeze after you showed the window and hid it again.
- The launcher finds a file you just downloaded or saved while other apps keep changing files in your home. Before, it could miss new files until everything went quiet for a moment.
- Sharing your screen again no longer hangs every desktop dialog and share for good when the app closes its last share at the moment the share ends. Before, the next share never started.
- A background-tab window you share draws at 60 frames a second, not as fast as it can. Before, it drew hundreds a second for the share, which loaded the computer.
- Settings sits centered under the rule at the bottom of the tray's menu, Quick settings and Wi-Fi.
- Your password at the lock screen goes only to the lock screen. Before, a browser window's page that had the keyboard when the desk locked could get what you typed first, and a click on it behind the lock screen gave it the keyboard back.
- Clicking the lock screen's background or a button keeps your typing in the password field.
- Clicking a window while a browser window has the focus gives that window the focus. Before, the browser window's page could take the focus back from the click, and then no window had it.
- Clicking a browser window's Reload or Back button, or another shell button that leaves the focus where it is, keeps the focus in its page. Before, the click took the focus from the page, and then no window had it.
- Clicking a taskbar entry and then, at once, the window you meant leaves your typing in the window you clicked last. Before, a busy desktop could give the keyboard to the taskbar entry's window after your second click.
- Sharing an Electron app's window, such as Claude's, from a call in Slack or a browser window shows the whole window. Before, the share showed only its frame, without the chat.
- An agent opens its windows on a workspace of its own even when its app shows it the desktop's instructions late or not at all, as ChatGPT's doesn't, instead of on the one you're using. Asking for a workspace manganese doesn't have says they are 1 to 10.
- An app's tray menu entry that shows its window, such as "Show Slack", always brings the window forward. Before, the app could hear the click before the desktop let it raise a window.
- A screen recording you pause and resume keeps everything after the resume, and stopping it finishes the file. Before, it ended at the pause and the file could not be played to its end.
- Agents can no longer see your private windows in their screenshots: each one is blacked out, with its title, tab icon, address, history and menus. Reading the desktop's bars, they see "hidden" in place of a private window's title.
- Choosing a spelling suggestion from the right-click menu in Slack, Claude and other Electron apps replaces the misspelled word, and Cut, Copy and Paste in those menus and in an app's Edit menu work too.
- Coming back to Claude, or another Electron app whose page is in a view, puts the keyboard back where you were typing, so you no longer click its prompt again.
- Picking another tab in Claude's tab group, or another window, keeps it in front. Before, Claude often took its tab back a moment later, because Electron apps never heard when their window had the keyboard.
- Slack and Claude hear the computer sleep, wake and shut down again, so they reconnect after a suspend.
- An Electron app's keyboard shortcuts, such as Claude's Ctrl+F, follow your keyboard layout. Before, on Dvorak and other layouts they went by where the key sits on a US keyboard, so Ctrl+, in Claude closed its window.
- Claude's find bar searches, closes with its X, and shows without a black box around it, and zooming Claude from its menu or with Ctrl+Plus and Ctrl+Minus works.
- A bar panel easing to a new height, such as when notifications arrive or are cleared, no longer fills the desktop's log with errors.
- Electron apps that start as you log in, such as Slack and Element, find their saved data even before the desktop has finished loading.
- Electron apps that start as you log in open their window even when the desktop is slow to come up. Before, an app that started before the desktop had loaded could quit without showing anything.
- Claude desktop 18.19841.1 and later open again. Before, their window never appeared.
- The desktop's log no longer shows an error each time the network drops or changes, a site probes for a video-call server that doesn't exist, or a touchpad reports a glitch it already ignored.
- A headset's play button, such as squeezing an AirPod, now plays and pauses, as the keyboard's play/pause key does.
- The clipboard history's Remove button has a trash icon, so it reads as a button, as Forget does on saved Wi-Fi networks. [Clipboard](CLIPBOARD.md)
- A Wi-Fi network's sign-in page, as at a hotel or an airport, now opens even when the network is slow to answer at first.
- Switching tabs no longer slides the new tab past the edge of its group.
- `domicile logs` and `domicile export-logs` include casting's lines and those of `domicile` commands run from a binding.
- An extension's page, such as Claude in Chrome's side panel, shows its icon, and no longer logs an error each time it opens.
- The desktop's log no longer shows a frame stall error for a window that is still opening.
- A tab or window drag that the system cancels, such as a touch taken over by a gesture, no longer drops it, and a tab moved along its strip goes back where it was.
- Element no longer says it is open in another window after you log out and quickly in again.
- Text files no app claims by type, such as a `.pem` key, open in your text editor instead of saying no app can open them.
- Tabs and windows you can't see turn with the theme, so they no longer flash the old theme the first time you show them.
- Pausing or resuming notifications no longer moves the notifications panel. Its title sits centered, and slides up to make room for when notifications resume.
- Bar panels such as notifications, agents, downloads, quick settings and the tray menu stay on their screen, below the bar, and take at most 60% of its height, scrolling the rest, even on a small screen beside a taller one. Panels and dialogs grow and shrink smoothly as what's in them changes, such as when a notification arrives or you clear them, and clearing downloads no longer scrolls the panel sideways.
- Moving the pointer into an embedded frame, such as an artifact on claude.ai, no longer shows the frame's label far away from the pointer.
- Workspace switches stay smooth with busy pages open: a sliding page no longer redraws on every frame of the slide.
- Switching tabs or windows with the keyboard no longer moves the pointer off the top bar.
- The agents panel's Take over button stays on one line next to a long window title.
- On a computer with no sound server running, the desktop checks for one less and less often, rather than every five seconds, so it uses less CPU while you aren't doing anything.
- Forget on saved Wi-Fi networks no longer sits against the edge of its tile.
- History shows pages you visit while it is open even if you scroll to the end of the list as it updates. Before, the new pages could be left out until you searched or opened it again.
- Each extension on the Extensions page in Settings has room between its profiles, site access and file access, with no lines between them.
- An app's popups and other parts drawn over its window, such as a video's controls, no longer show a frame ahead of the window while the computer is busy.
- A window no longer briefly shows parts of two frames at once. Before, it could while the computer was busy, and on some graphics drivers at any time.
- Dragging an area on the preview when sharing your screen or taking a screenshot ends when you let go, even past the preview's edge. Before, the drag kept going after you let go.
- Google Chrome's address bar suggestions, and other app popups that change size on their own, show at their new size as you type. Before, they could stay stretched or squeezed until they next redrew.
- Merging two tab groups side by side, such as with Meta+W, keeps their tab strip solid as the tabs slide together. Before, part of the strip went see-through until the tabs settled.
- The lock screen's passphrase field always has focus, unless a panel such as quick settings is open. Before, it could lose focus, such as after a panel closed or when a browser window took the keyboard.
- Switching workspaces right after you log in sticks. Before, the desktop could jump back to the first window's workspace a moment later.
- Screen recordings keep up with the screen on a computer whose graphics card encodes video, without a hitch every second. Before, a 5K monitor recorded at about 3 frames a second.
- Dragging an image from a browser window into another window, such as an image search, Google Messages or Claude, drops the image itself. Before, it dropped only the image's link, or nothing.

## 1.3.0

_November 24, 2026_

### Electron apps on the desktop's browser

![Element on the desktop's browser, with its menu bar under its tab](../media/release-electron.png)

Slack, Element, Claude and other Electron apps run on the desktop's browser, with menus and dialogs in the desktop's style.

[How to turn it on](ELECTRON-APPS.md) · [#2091](https://github.com/cprussin/domicile/pull/2091) · [#2162](https://github.com/cprussin/domicile/pull/2162) · [#2173](https://github.com/cprussin/domicile/pull/2173) · [#2243](https://github.com/cprussin/domicile/pull/2243) · [#2256](https://github.com/cprussin/domicile/pull/2256) · [#2283](https://github.com/cprussin/domicile/pull/2283) · [#2302](https://github.com/cprussin/domicile/pull/2302) · [#2316](https://github.com/cprussin/domicile/pull/2316)

### Let agents use your desktop

Claude Code, claude.ai, ChatGPT and other agents can use your desktop, all of it or only the windows you pick. One pill in the bar lists every agent at work, and you can stop any of them at any time. An agent can also leave on its own when it's done.

[How to set it up](AGENTS.md)

### Browser profiles

![The profile menu, open from the address bar](../media/release-profiles.png)
![Settings' Profiles page](../media/release-profiles-settings.png)

Keep work and personal apart: each profile has its own sign-ins and extensions, and opens the sites you give it.

[Profiles](BROWSER.md#profiles) · [#2212](https://github.com/cprussin/domicile/pull/2212) · [#2231](https://github.com/cprussin/domicile/pull/2231) · [#2234](https://github.com/cprussin/domicile/pull/2234) · [#2236](https://github.com/cprussin/domicile/pull/2236) · [#2259](https://github.com/cprussin/domicile/pull/2259)

### Also new

- Email links, in apps and on web pages, ask which Gmail inbox or alias to write from, then open a new message in that inbox. Each Gmail account signs in once more, for its aliases. [Notifications](NOTIFICATIONS.md#inboxes)
- Remove a copy from the clipboard history with its Remove button or the Delete key. Removing what is on your clipboard empties it. [Clipboard](CLIPBOARD.md)
- Spell checking in every text field: right-click a misspelled word for suggestions, or add it to your dictionary. [Spelling](BROWSER.md#spelling)
- Drag text, a link or an image onto a group's tabs to open it in a new tab there. [The browser](BROWSER.md)
- Pop a video out of its page to float it over everything. [#2077](https://github.com/cprussin/domicile/pull/2077) · [#2116](https://github.com/cprussin/domicile/pull/2116) · [#2177](https://github.com/cprussin/domicile/pull/2177)
- HDR per monitor in Settings, and 10-bit color without banding. [Monitors](MONITORS.md) · [#1974](https://github.com/cprussin/domicile/issues/1974)
- Press and hold Back or Forward to jump to any page before or after. [The address bar](BROWSER.md#the-address-bar) · [#2251](https://github.com/cprussin/domicile/pull/2251)
- Ctrl+click Back, Forward, a page in their menus or a profile to open it in a new window, as a middle click does. [The address bar](BROWSER.md#the-address-bar)
- Put your browser profiles in any order and give them any color, in Settings. [Profiles](BROWSER.md#profiles) · [#2263](https://github.com/cprussin/domicile/pull/2263)
- See your saved Wi-Fi networks in quick settings, in range or not: turn joining automatically on or off, or forget one. [The top bar](TOP-BAR.md) · [#2334](https://github.com/cprussin/domicile/pull/2334)
- Panels with nothing to show, or that couldn't read something, say so with a picture and what to do next, instead of a line of text. Saved Wi-Fi networks open from a button beside the Wi-Fi switch.
- Quick settings lights Wi-Fi, Wired and Bluetooth while connected. [The top bar](TOP-BAR.md) · [#2266](https://github.com/cprussin/domicile/pull/2266)
- The tray's menu pins icons and switches extensions. [#2137](https://github.com/cprussin/domicile/pull/2137)
- Tap Super, or swipe up with four fingers, for the overview. [Overview](WINDOWS.md#overview) · [#2065](https://github.com/cprussin/domicile/pull/2065) · [#2148](https://github.com/cprussin/domicile/pull/2148)
- Keep one wallpaper instead of a new one every minute: Settings › Shell. [Wallpaper](APPEARANCE.md#wallpaper)
- The night light fades in and out. [Night light](MONITORS.md#night-light) · [#2181](https://github.com/cprussin/domicile/pull/2181)
- Meta+W merges side-by-side windows into tabs. [Layout](KEYS.md#layout) · [#2093](https://github.com/cprussin/domicile/pull/2093)
- Extensions can run in private windows. [Extensions](BROWSER.md#extensions) · [#2060](https://github.com/cprussin/domicile/pull/2060)
- "Sign in with Google" works. [#2086](https://github.com/cprussin/domicile/pull/2086)
- Games can lock the pointer. [#2057](https://github.com/cprussin/domicile/pull/2057) · [#2123](https://github.com/cprussin/domicile/pull/2123)
- Input methods such as fcitx5 and IBus. [#2059](https://github.com/cprussin/domicile/pull/2059) · [#2062](https://github.com/cprussin/domicile/pull/2062)
- Type `!g` in the launcher to search Google straight away, without other matches. [Launcher](LAUNCHER.md)
- Terminal apps in the launcher. [#2069](https://github.com/cprussin/domicile/pull/2069)
- Per-monitor mode, refresh rate and adaptive sync. [Monitors](MONITORS.md) · [#2031](https://github.com/cprussin/domicile/pull/2031) · [#2048](https://github.com/cprussin/domicile/pull/2048)
- Key repeat settings. [#2024](https://github.com/cprussin/domicile/pull/2024)
- Firefox animates with the desktop. [#2087](https://github.com/cprussin/domicile/pull/2087) · [#2089](https://github.com/cprussin/domicile/pull/2089)
- Windows no longer freeze at their old size after you move or resize them on monitors of different sharpness.
- Settings has a Troubleshooting page: turn on detailed logging, and save the logs to attach to a bug report.
- Detailed logging says what each window, workspace, overview and scratchpad action did, so saved logs show how the desk got where it is.
- Chromium 160. [#2023](https://github.com/cprussin/domicile/pull/2023)

### Fixes

- The night light warms the pointer on a DisplayLink monitor too, instead of leaving it looking blue.
- A download that waits on a picker nobody answers, such as a Slack download from a hidden window, no longer stops every later download in the browser from asking where to save. "Save video as…" asks again.
- Speakers behind sound correction show as muted when the hardware behind them is muted, and unmuting them unmutes it. The hardware itself is no longer offered as a separate choice.
- Switching workspaces keeps a floating window that hangs off the screen on its own workspace, instead of sliding its off-screen part into view.
- The screen stays black from the boot screen until the desktop draws, instead of flashing white. [#2467](https://github.com/cprussin/domicile/issues/2467)
- Menus, tooltips and dialogs show over a fullscreen window, such as Claude's menu button in fullscreen.
- Menus, panels and tooltips close when the overview, a fullscreen window or the scratchpad moves or covers what they belong to, instead of floating out of place.
- The pointer keeps your cursor theme and size after you undock.
- GTK3 apps and Firefox no longer burn CPU and stutter while they draw their windows. [#2466](https://github.com/cprussin/domicile/issues/2466)
- In a virtual machine (VMware, VirtualBox, QEMU), the pointer's tip is where your clicks land. [#2432](https://github.com/cprussin/domicile/issues/2432)
- Logging out, restarting or shutting down no longer counts as a browser crash, so the browser saves your profile on the way out.
- Slack's notifications show their Reply button instead of an empty row.
- Downloading a file in Slack saves it, instead of leaving a hidden temporary file. Other Electron apps' downloads go where the app says too.
- Switching workspaces and tabs is smoother on battery: a window you come back to draws what it kept instead of drawing its whole page again.
- Wi-Fi's Disconnect and a saved network's Forget are red, and a row's folded details sit tighter around their buttons.
- You can drag text, images and links within and between pages.
- A nested tab group's last window drags out past the group when the group is the first or last tab.
- The open tab's outline is unbroken around its close button.
- The lock screen's passphrase field always looks focused while you type into it.
- A launcher tag typed after the words, as in `kate bush !yt`, searches on Enter instead of filling in the tag again.
- The desktop takes about 35 MB less memory at rest: the browser keeps one process ready for a new page instead of two.
- The desktop takes about 35 MB less memory at rest: the browser starts its audio service only when something plays sound or asks for a microphone or camera.
- Ctrl+C and Escape work when you select an area on screen for a screenshot or a share. [Screenshots](SCREENSHOTS.md)
- Selecting an area on screen works while the launcher is open. [Screenshots](SCREENSHOTS.md)
- Print takes a screenshot while the launcher is open, with the launcher dimmed behind the picker, and pressing it again in the screenshot picker no longer opens a second picker once you close the first. [Screenshots](SCREENSHOTS.md)
- The wallpaper takes less memory on screens smaller than 4K: it downloads each photo only as large as your screens show it.
- Screenshot, share and other dialogs fade out when you answer them, instead of vanishing.
- Sharing your screen or a window in Google Meet asks once, not twice.
- A site's notifications show the site's icon instead of the browser's.
- "Open Slack" and other buttons that open an app from a page work again.
- A key bound to a program that isn't installed says so in a notification instead of doing nothing.
- Logging out closes the apps you started from the desk, and what they left running in the background, instead of leaving them running into your next login.
- Logging out ends Miracast casting, instead of leaving it running into your next session.
- Logging out of a desk started from a text console (tty) ends its programs, such as Miracast casting, instead of leaving them running into your next login.
- Agents can start programs, drag on pages, and press Enter by typing a new line.
- The tray's menu of every icon opens after you drag icons around. A right click anywhere on an app's row opens its menu, and long extension names are cut short instead of pushing their buttons out.
- Extensions stay on and keep their sign-ins and settings when the desktop restarts, instead of starting over or switching off. [#2481](https://github.com/cprussin/domicile/issues/2481)
- A Gmail notification opens its mail beside your inbox, once Gmail has synced it. [Inboxes](NOTIFICATIONS.md#inboxes) · [#2284](https://github.com/cprussin/domicile/pull/2284)
- Zooming a PDF zooms the document once, and the viewer's toolbar keeps its size. [#2437](https://github.com/cprussin/domicile/pull/2437)
- PDFs stay sharp and no longer go blank. [#2038](https://github.com/cprussin/domicile/pull/2038) · [#2080](https://github.com/cprussin/domicile/pull/2080) · [#2100](https://github.com/cprussin/domicile/pull/2100)
- Smoother windows on heavy pages, adaptive sync monitors and the overview. [#2227](https://github.com/cprussin/domicile/pull/2227) · [#2094](https://github.com/cprussin/domicile/pull/2094) · [#2041](https://github.com/cprussin/domicile/pull/2041)
- Less battery use while idle. [#2143](https://github.com/cprussin/domicile/pull/2143) · [#2138](https://github.com/cprussin/domicile/pull/2138)
- DisplayLink docks no longer freeze the desktop. [#2043](https://github.com/cprussin/domicile/pull/2043) · [#2045](https://github.com/cprussin/domicile/pull/2045)
- The lock screen always gets your typing. [Locking and sleep](LOCK-AND-IDLE.md) · [#2039](https://github.com/cprussin/domicile/pull/2039) · [#2140](https://github.com/cprussin/domicile/pull/2140)
- A notification says so when the desktop can't use your graphics card. [Graphics problems](TROUBLESHOOTING.md#graphics-problems) · [#2071](https://github.com/cprussin/domicile/pull/2071)

Special thanks to: [ploug](https://github.com/ploug), [mecattaf](https://github.com/mecattaf) & [yanbab](https://github.com/yanbab)

## 1.2.0

_November 10, 2026_

### The overview

![Every workspace at once](../media/release-overview.png)

Every workspace on a monitor at once. Meta+O, a four-finger pinch, or the button in the bar.

[#1931](https://github.com/cprussin/domicile/pull/1931) · [#1940](https://github.com/cprussin/domicile/pull/1940) · [#1946](https://github.com/cprussin/domicile/pull/1946)

### Gestures

Four-finger swipes change workspace, swipes in from a touchscreen's edge, and a pinch zooms like on a Mac.

[#1913](https://github.com/cprussin/domicile/pull/1913) · [#1925](https://github.com/cprussin/domicile/pull/1925) · [#1929](https://github.com/cprussin/domicile/pull/1929) · [#1996](https://github.com/cprussin/domicile/pull/1996)

### The desktop's own dialogs

Sign-in, permission and "Open Zoom?" prompts, pickers, tooltips and error pages, in the desktop's style.

[#1893](https://github.com/cprussin/domicile/pull/1893) · [#1895](https://github.com/cprussin/domicile/pull/1895) · [#1898](https://github.com/cprussin/domicile/pull/1898) · [#1901](https://github.com/cprussin/domicile/pull/1901)

### Also new

- Pause notifications for a while. [#2001](https://github.com/cprussin/domicile/pull/2001)
- Night light apps such as gammastep. [#1921](https://github.com/cprussin/domicile/pull/1921)
- Hide the pointer while typing. [#1945](https://github.com/cprussin/domicile/pull/1945)
- Touchpad and mouse settings. [#1884](https://github.com/cprussin/domicile/pull/1884)
- Touchscreens work in apps. [#1924](https://github.com/cprussin/domicile/pull/1924)

## 1.1.1

_November 4, 2026_

- Window and screen shares carry sound. [#1849](https://github.com/cprussin/domicile/pull/1849)
- Middle-click Back or Forward to open it in a new window. [#1848](https://github.com/cprussin/domicile/pull/1848)
- App windows show in VMs without 3D. [#1854](https://github.com/cprussin/domicile/pull/1854) · [#1856](https://github.com/cprussin/domicile/pull/1856)

## 1.0.0

_November 3, 2026_

![Manganese](../media/manganese-hero.png)

The first release: a tiling desktop that feels like Sway, where websites tile and tab alongside your apps.

- Sway's layouts and keys, with websites tiling beside your apps.
- Chrome extensions, the launcher, quick settings, notifications and inboxes.
- Clipboard history, screenshots, screen recording and casting to a TV.
- Night light and automatic brightness.
- Settings and History apps.
- Packages for Debian, Ubuntu, Fedora, openSUSE, Arch and NixOS.

[Install](INSTALL.md)
