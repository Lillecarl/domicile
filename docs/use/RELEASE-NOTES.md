# Release notes

What's new in manganese, the desktop, in each release. What's new for people
building shells is in [Domicile's release notes](../RELEASE-NOTES.md).

## 1.4.0

_January 2, 2027_

### Before you update

The repositories are signed with a new key. Get it before you update, or your package manager refuses the update:

- Debian and Ubuntu: `sudo curl -fsSL -o /etc/apt/keyrings/domicile.asc https://packages.domicile-desktop.com/domicile.asc`
- Fedora: `sudo rpm --import https://packages.domicile-desktop.com/domicile.asc`, then answer yes when `sudo dnf upgrade` asks to import it
- openSUSE: `sudo rpm --import https://packages.domicile-desktop.com/domicile.asc`
- Arch: `curl -fsSL -o domicile.asc https://packages.domicile-desktop.com/domicile.asc`, then `sudo pacman-key --add domicile.asc` and `sudo pacman-key --lsign-key "$(gpg --show-keys --with-colons domicile.asc | awk -F: '/^fpr/ {print $10; exit}')"`
- Nix: `packages.domicile-desktop.com-2:+TorPPTN/N/cgo1D2/+67rXvOw9VcJXx0Uw3kWaIAqo=`. On NixOS, put it in `nix.settings.trusted-public-keys` in place of the key ending `-1`, and run `sudo nixos-rebuild switch`, then update. Without it, your computer compiles Domicile itself.

[Install](INSTALL.md)

### If you may go back to 1.3

Before you update, [copy your browser profile and settings](INSTALL.md#before-you-update). An older version empties the databases websites saved in a newer one, such as Element's encryption keys, and doesn't start with settings only the newer one has.

### Update

- Debian and Ubuntu: `sudo apt update && sudo apt install domicile`. `sudo apt-get upgrade` leaves you on 1.3, because 1.4.0 recommends new packages.
- Fedora: `sudo dnf upgrade --refresh domicile`
- openSUSE: `sudo zypper modifyrepo --refresh domicile && sudo zypper refresh domicile && sudo zypper update domicile`. The steps you installed 1.3 with left the refresh off, so zypper finds no update without this.
- Arch: `sudo pacman -Syu`

Then log out and back in. The desktop runs 1.3 until you do.

### After you update

Once `domicile --version` says 1.4.0, remove the old key. Your computer trusts it until you do:

- Fedora and openSUSE: `sudo rpm -e "$(rpm -qa gpg-pubkey | grep 9124bf64)"`
- Arch: `sudo pacman-key --delete 8345E644B941AB344CF8A291562DB04A9124BF64`. If you use Domicile's repository rather than the AUR, have pacman check its package list too: `sudo sed -i '/^\[domicile\]$/a SigLevel = Required' /etc/pacman.conf`

### If you have your own config or scripts

- **Keys:** Meta+C, Meta+M, Meta+T, Meta+Shift+C and Meta+Shift+T now do something, and so do Ctrl+L, Alt+D, Ctrl+Shift+A and Ctrl+Shift+C in browser windows. [Keys](KEYS.md)
- **Password manager keys:** apps that use the same keys no longer get them, such as Ctrl+Shift+L in Visual Studio Code. [Passwords](PASSWORDS.md#set-up-a-password-manager)
- **ChatGPT:** take it out of `electron.apps`, or it doesn't open. It no longer falls back to its own Chromium.
- **Wallpapers:** a wallpaper from a web address, other than a Commons photo, needs its site named in the `package.json` beside your config. [Wallpaper](APPEARANCE.md#wallpaper)
- **Scripts:** `domicile close-window` and `kill-window` take `--window <id>` instead of the id alone.
- **Your own bar in `domicile.tsx`:** import `Agents` from `@domicile-desktop/manganese-bar-module-agents`. In items you wrote, `@domicile-desktop/react` is now `@domicile-desktop/sdk-react`, and `@domicile-desktop/component-library` is `@domicile-desktop/sdk-component-library`.
- **Your own shell:** the same packages are renamed, and more changed. The desktop starts on manganese until yours builds. [Breaking changes](../RELEASE-NOTES.md#breaking-changes)
- **Agents on the web:** one you told the desktop to remember asks once more.

### Window effects and smoother motion

![A workspace switch, the overview, a theme change and a window closing, with manganese's window effects](../media/release-window-effects.png)

Workspaces blur as they slide, the overview blurs your wallpaper, and windows and panels move on springs that turn back if you change your mind. Turn the blur off with **Window effects** in Settings, or cut all motion short with **Reduce motion**.

[Window effects](APPEARANCE.md#window-effects)

### Agents work beside you

![Claude opening a page in its own window and searching there with its own pointer while you type in yours, then you taking its window over and giving it back](../media/release-agents.png)

Keep working while an AI agent uses your desktop. Each agent gets its own pointer, keyboard and clipboard, and usually works on a workspace you aren't on. A ring marks each window it's using, with buttons to take the window over or stop the agent. Click or type in one to take it over too, and hand it back from the banner when you're done. Several agents can work at once without interrupting each other or you, and an agent asks before using a window you're in.

[Agents](AGENTS.md)

### Privacy and ad blocking

Browser windows now block ads, trackers, cookie banners and unwanted popups out of the box, using uBlock Origin's lists, so pages load faster and nothing needs installing. Sites also can't follow you with other sites' cookies, tracking links or the details of your device. When a site breaks, the shield in the address field shows what was blocked and turns blocking off for that site. Choose how strict each profile is in Settings, under Privacy.

![A site's protections, open from the address bar](../media/release-privacy.png)

[Privacy](BROWSER.md#privacy)

### Your own colors

Set the desktop's colors, corners and spacing in your config file, with `theme` under `shell_options`. The bar, panels, launcher, lock screen and window chrome all follow it, and changes show as soon as you save.

![The desktop in its own colors](../media/release-colors.png)

[Your own colors](APPEARANCE.md#your-own-colors)

### Scan documents and photos

The new Scanner app finds each page or photo on the glass, straightens it and shrinks it into a small PDF you can search. Drag pages to reorder them or split them into documents. Every option your scanner has is there, down to its driver's own. For a feeder that reads one side, it asks you to turn the stack over and puts the pages in order. It turns pages by their text, and scans when you press the scanner's own button. Its colors can follow your scanner's ICC profile, and it makes that profile from an IT8 color card. Save a film's tint and tones once, and use them for every roll. All of it works from the keyboard, cropping too. It needs a driver for your scanner, and Tesseract to read text.

![The Scanner app finding a crooked letter](../media/release-scanner.png)

[Scanning](../SCANNING.md)

### Faster and lighter

- When memory runs low, tabs and windows you can't see unload, and reload where you left off when you return.
- The desktop starts faster and takes less memory.
- A desktop with only browser windows open takes about 15 MB less memory: the compositor loads the graphics driver when a native window or a screen capture first needs it.
- Switching workspaces stays smooth with busy pages open, and does less work the more browser windows you have.
- A virtual monitor, such as one you extend onto a TV, draws at its own refresh rate instead of 60 frames a second.
- Electron apps on the desktop's browser start faster.
- An Electron app stops for a moment, not for seconds, to read a large screenshot you paste.
- A USB webcam that sends MJPEG decodes on your graphics card where it supports VA-API, instead of taking most of a CPU core.
- The browser no longer downloads or runs parts of Chrome it doesn't use, such as its on-device AI models.
- The wallpaper stops changing after a minute away from the desk, so an idle desktop uses less power.
- The top bar no longer checks your hardware and network every few seconds; it waits for the kernel to report a change.

### Safer code

Every change to Domicile passes an automatic security gate that refuses code reaching further than its package is allowed to. At run time, the part of Domicile that runs Electron apps holds its own packages to the same rules. It doesn't sandbox the apps.

[Package policy](../PACKAGE-POLICY.md)

- Your desktop's own page loads only from the sites it names.
- With Mesa graphics drivers, such as AMD's, the process that draws the desktop now runs in its full sandbox. NVIDIA's own driver is not covered yet.

### Also new

<details>
<summary>Smaller features</summary>

#### Browser

- Browser windows run Chromium 162, up from 160.
- Spotify, Netflix and other DRM-protected media now play. The browser downloads Google's Widevine for them by itself.
- Meta+Shift+T reopens the last window you closed, where it was and with its history. Meta+T opens the launcher. [Keys](KEYS.md)
- Meta+C labels every link and button you can see, so you can press one by typing its letters, with no extension. Meta+Shift+C opens a link in a new window. [Browsing](BROWSER.md#press-links-from-the-keyboard)
- Ctrl+L and Alt+D jump to the address field, as in Chrome. [Keys](KEYS.md#in-a-browser-window)
- Show a web app's address bar, or hide a browser window's, without reloading the page: bind a key to `address-bar toggle`. A window you reopen keeps its bar as it was. [Keys](KEYS.md) · [Web apps](BROWSER.md#web-apps)
- The launcher finds your open windows and switches to them. Ctrl+Shift+A in a browser window lists your open pages. [The launcher](LAUNCHER.md#your-open-pages)
- Point at parts of a page for an AI agent: press Ctrl+Shift+C, click them, add a note, and copy it all as text or as a numbered picture. [Browsing](BROWSER.md#point-at-parts-of-a-page)
- Hide a part of a site for good: right-click it and choose **Hide this…**. Settings › Privacy lists what you hid and brings it back. [Browsing](BROWSER.md#hide-a-part-of-a-site)
- Type a profile's tag, such as `!work`, in the launcher to open a site in that profile. [The launcher](LAUNCHER.md)
- An extension you install asks which profiles to turn it on in. Extensions' keyboard shortcuts and right-click menu items work. [Extensions](BROWSER.md#extensions)
- Extensions such as Vimium and Detach Tab can move a tab into a window of its own, which opens as a tab group beside the one it left. [Extensions](BROWSER.md#extensions)
- History imports the last 90 days of history from Chrome, Chromium, Brave, Edge and Vivaldi, and can take it out again. [History](BROWSER.md#history-and-site-data)
- Change or clear an extension's keyboard shortcuts in Settings › Extensions. [Extensions](BROWSER.md#extensions)
- A finished download leaves the downloads list once you move, rename or delete its file. [Browsing](BROWSER.md)
- The launcher offers each site and search in every profile, not only Private. [The launcher](LAUNCHER.md)

#### Screen recording

- Mark up a screenshot before saving or copying it: draw, highlight, add arrows, boxes, circles and text, or cover what's private. On screen, the tools sit beside your area. [Screenshots and recordings](SCREENSHOTS.md#screenshots)
- Select an area on screen from the keyboard: Enter starts one, and the arrow keys move and size it. [Screenshots](SCREENSHOTS.md#screenshots)
- Recordings can include your microphone, mixed in or on a separate track. [Screenshots and recordings](SCREENSHOTS.md#recordings)
- Monitors up to 5K record at full size and full frame rate when your graphics card encodes video.
- A window you share on a call has a red outline and a **Shared** tag with a **Stop** button. Its tab and workspace number are marked while you can't see it. [Sharing your screen](SCREENSHOTS.md#sharing-your-screen)
- You can screenshot or share a window on another workspace.
- `domicile screen-record` records a monitor, a window or an area without the picker. [Screenshots and recordings](SCREENSHOTS.md#recordings)

#### Desktop

- Your password manager extension's own keys, such as Ctrl+Shift+L for Bitwarden, work in GTK, Qt and Electron apps too: they fill in the login, or open a panel to pick one. [Passwords](PASSWORDS.md)
- Hold Meta+M and talk to type into any window. Your voice becomes text on your own computer and is never sent anywhere. It understands English, and offers to download what it needs the first time, 661 MB. [Dictation](DICTATION.md)
- Dictate through a speech-to-text program you pick, such as one for your language, in Settings › Apps. [Dictation](DICTATION.md#use-another-speech-program)
- A one-minute tour shows you around: open two windows, put them side by side, and move between workspaces, with the keys for each. Start it with `domicile send-shell tour`. [First steps](FIRST-STEPS.md)
- Resting the pointer on a background tab shows a picture of its page, and on a workspace number in the bar, the names of its windows. [Windows and workspaces](WINDOWS.md)
- Choose your own buttons on tabs and tab rails in your config, such as a **+** that opens a terminal. [Windows](WINDOWS.md#change-a-tabs-buttons)
- A fresh install logs in to manganese without a config file. [Install](INSTALL.md)
- The desktop and its lock screen start on the keyboard layout your computer was set up with, instead of US. [Keyboard](CONFIGURE.md#keyboard-layout)
- On a new install, your first login opens a short setup: your keyboard, dark or light, your history from another browser, and when to lock. Run it any time from Settings › Advanced. [First steps](FIRST-STEPS.md)
- Settings has fewer pages, in groups, and a search: press / and type what you want to change. [Configure](CONFIGURE.md)
- Settings has a Touchpad & mouse page: speed, scrolling, clicks and the pointer. [Touchpad and mouse](CONFIGURE.md#touchpad-and-mouse)
- Turn Chromium's flags on and off in Settings › Advanced. If one stops the browser from starting, the desktop starts without your flags. [Chromium flags](CONFIGURE.md#chromium-flags) · [#3338](https://github.com/cprussin/domicile/issues/3338)
- Settings lists the icon and pointer themes you have installed, and sets the fonts apps follow. [Appearance](APPEARANCE.md)
- Settings shows the clock, wallpaper and window effects under Appearance, and the night light and automatic brightness under Displays, instead of on a page of their own. [Configure](CONFIGURE.md)
- Drag your monitors into place in Settings, or move them with the arrow keys. [Monitors](MONITORS.md)
- Settings › Keyboard lists every shortcut: the desktop's, your extensions' and your apps'. Search by name or keys, and see when two things want the same ones. [Keys](KEYS.md)
- Settings can change a config file it can't write, such as home-manager's, until the desktop restarts. [Configure](CONFIGURE.md)
- Settings and History use your accent color, high contrast and reduced motion, and change as soon as you do. [Appearance](APPEARANCE.md#color-contrast-and-motion)
- Settings and History take your own colors, corners and spacing from `theme` under `shell_options` in your config file. [Appearance](APPEARANCE.md#your-own-colors)
- The tray's menu groups icons into shown, hidden and turned off.
- Enter in the launcher on a file no app opens asks which of your apps to open it with. [The launcher](LAUNCHER.md)
- History has a calendar to go to a day, and a list of sites to see one at a time. [Browser](BROWSER.md#history-and-site-data)
- **Import** and **Clear browsing data** are at the foot of History's sidebar, in reach however far you scroll. [Browser](BROWSER.md#history-and-site-data)
- Closing tabs one after another keeps the next close button under the pointer, as in Chrome.
- Codex can connect as a local server, which answers about 40 times faster than a ChatGPT connector. [Agents](AGENTS.md#codex)
- Agents' window lists and screenshots leave out your private windows. An agent with Full control can still run any program, so give it only to agents you trust. [Agents](AGENTS.md)
- The screens stay on, and don't lock by themselves, while an agent is using your desktop. [Agents](AGENTS.md)
- Giving an agent the entire desktop is now called Full control, and warns you first. [Agents](AGENTS.md)
- Save how your windows are arranged and load it back from a script: `domicile send-shell set-tree` takes what `get-tree` printed. It arranges windows that are still open, so it can't bring them back after a restart. [Keys](../../shells/manganese/window-management/docs/KEYS.md#commands)
- `domicile send-shell` commands can name a window, such as `kill --window <id>`. [Keys](../../shells/manganese/window-management/docs/KEYS.md#commands)
- On a remote machine you can't answer the dialog on, `domicile --agents-full-control` lets agents in without asking, and the bar says so the whole time. [Agents](AGENTS.md)
- `domicile` commands complete with Tab in bash, zsh, fish, nushell, elvish and PowerShell. [How to turn it on](../CLI.md#domicile-completions-bashzshfishnushellelvishpowershell)
- If your mouse moves by itself and keeps the screens on, set `idle.ignore_pointer_motion`. [Locking and sleep](LOCK-AND-IDLE.md)

</details>

### Fixes

<details>
<summary>Every fix</summary>

#### Electron apps

For apps you [run on the desktop's browser](ELECTRON-APPS.md#turn-it-on):

- An app the desktop's browser can't run doesn't open, and a notification says why, instead of quietly starting on its own Chromium. A crash says so too.
- Claude, Slack and other apps put the keyboard back where you were typing, and their shortcuts follow your keyboard layout, including Ctrl++ and Ctrl+Shift+7 on a German one.
- After you use an app's menu bar, what you type goes to the app again, instead of nowhere until you click in it.
- Spelling suggestions, Cut, Copy and Paste, and find work.
- Pasting works in apps that look for a picture or formatted text first, instead of failing when you copied something else.
- Find next goes to the next match, instead of staying on the first.
- Downloads keep their file names, and sharing an app's window in a call shows its content.
- Moving a file to the trash from an app never replaces one of the same name already there.
- Apps reconnect after suspend, and apps that start at login open their window reliably.
- Signing in works in apps whose sign-in goes through a redirect.
- An app's open menu shows its new choice when the app switches between options, such as light and dark.
- An app's menu shows one choice checked, not two, after the app switches between them itself.
- Buttons in an app's message box show no stray underscores, such as "Do_n't Save".
- Clicking a notification from an app that has a window open no longer starts the app a second time.
- An app's tray icon comes back after the session bus restarts, and the app's notifications and file dialogs work again.
- An app's tray icon uses its high-resolution picture when it has one.
- Claude desktop 18.19841.1 and later open again.
- Extensions run in editors built on an older VS Code, such as Antigravity, instead of never starting, and their pages and previews open.
- Antigravity's AI sidebar loads, instead of staying blank.
- WebTorrent's download and play buttons work.
- An app that keeps sign-ins in your keyring, such as one started with `--password-store=gnome-libsecret`, asks you to make a keyring when you have none, instead of forgetting them at every start.
- Apps that play protected media open, such as TIDAL Hi-Fi.
- Apps that keep a translation per language, not per country, start in your language instead of English.
- An app you listed, started from a terminal, such as `slack`, runs on the desktop's browser too, instead of as a second copy.
- Apps that open maximized show their window, an app coming to the front no longer shows its hidden windows, and Reload works in more apps.
- An app's hidden menu bar stays hidden after Shift+Alt, or a shortcut of the desktop's with Alt in it.
- A video that goes fullscreen in a page an app shows inside its window fills the screen, instead of only its own box.
- An app's Zoom In, Zoom Out, Developer Tools and About menu items work.
- Print in an app's menu opens the desktop's print dialog. It closed the app before, and what you hadn't saved was gone.
- Vencord and Vesktop no longer hit an error when a page opens a frame inside it.
- An app's second shortcut for a menu item, such as Ctrl+= to zoom in, works, and so do Ctrl++ and Ctrl+? on a US keyboard.
- Ctrl+R and Alt+Left no longer reload an app or take it back a page, which lost what you hadn't saved. They do what the app's own menu says.
- Quitting an app, or logging out, closes its windows first, so it saves your work or asks about it.
- Editors that ask before they close, such as draw.io, get their answer, so closing one no longer loses your work.
- Electron apps that request a page with `agent: false`, as some do to see whether their own server has started, no longer fail.
- Ctrl+= and Ctrl+- zoom VS Code and VSCodium. They did nothing.
- Apps that load their own files with a request, such as one to `app://`, get them, instead of an error.
- More apps open, such as VSCodium, Signal, Joplin, Teams for Linux, Zulip, Wire, Session, WebCord, Headlamp, WebTorrent and r2modman.
- Signal, Joplin, Ente, Legcord and other popular apps open on their first run, without a restart of the desktop.
- Obsidian, AFFiNE, Rambox and OpenCode open.
- Pages some older apps build themselves show as pages, with their accents, instead of as their source.
- After a download from Claude, the next Save dialog opens in the folder you last saved to.
- Claude no longer shows "This page crashed" over its window about a minute after it opens.
- Claude loads its skills and the features turned on for your account. claude.ai refused it as a bot, because Electron apps' own requests didn't say which app sent them.
- Claude still fits its window when you resize it more than a minute after it opens.
- Tray icons come back after the desktop recovers from a crash.
- Apps still notice the screen locking, and monitors coming and going, after the desktop recovers from a crash.
- KopiaUI and other Electron apps open though a script of theirs is missing, and Camunda Modeler opens.
- Electron apps that make their own kind of window, such as Aonsoku, open.
- An Electron app whose icon can't be read, such as Antares, opens without it, as on other desktops.
- VS Code and VSCodium show their Markdown preview and their extensions' panels. Restart the desktop once after you first open VS Code.
- Apps that show a site from the web and talk to a server on your computer, such as Stremio Enhanced, reach it.
- An app's window no longer grows a strip with a web address under its menu bar when the app goes to its own website.
- An app's background workers run in more apps, such as those that ship packed in one file.
- An app hears why one of its pages stopped, such as running out of memory, and `domicile logs` says so too.
- Bruno creates and saves requests, and other apps that hand what a window sends to a background worker no longer fail.
- Quitting an Electron app leaves nothing of it running. A small helper stayed behind each time.
- A page in an app no longer ends the desktop by loading from a server that sends text in an old encoding, such as a download's name.

#### Browser

- Two-finger scrolling and flicks move as far as in Chrome.
- A window opened by a page uses that page's profile.
- A link opened in a new window loads as the page's, as in Chrome, not as if you had typed its address.
- The profile menu stays open when you pin a site.
- Alt+Left and Ctrl+R leave a page alone while its file picker or dialog is open, so a filled-in form isn't lost.
- Holding one of a browser window's shortcuts runs it once, as in Chrome: Alt+Left goes back one page, and Ctrl+Shift+I opens one window. Zoom goes on while you hold it.
- After you enter an address, Space and the arrow keys scroll the page.
- Holding down one of the desktop's shortcuts no longer types its letter into the page or Electron app over and over.
- A page's alert, sign-in or failed load no longer takes the keyboard out of the launcher or the address you're typing.
- A site's question about your camera, location or notifications stays until you answer it, and no longer takes the keyboard while you type.
- Enter held down as a dialog opens, such as a page's alert or an app asking to record your screen, no longer answers it.
- A page's question, such as whether it may open an app or edit a file, starts with no button selected, so a key you were typing doesn't answer it. Press Tab to reach the buttons, or Escape to say no.
- A pinned site's sign-in on another of its addresses, such as DocuSign's, stays in the site's profile.
- Dragging an image into another window drops the image, not its link.
- Images, links and text drag from a page into native apps, such as ChatGPT's.
- Text, links and files drag from one native app to another.
- Something you drag with a finger in a native app is no longer dropped when the screen locks or you touch another window.
- Ctrl+Shift+I and Ctrl+Shift+P work with Caps Lock on.
- **Print…** is in a page's right-click menu.
- A page's right-click menu no longer offers to search for nothing when only blank space is selected.
- Typing `@prussin.net` or `what is example.com` in the launcher or an address bar searches for it, instead of opening a site.
- Password managers such as Bitwarden offer a site's logins as soon as you click its login field.
- History's list is up to date after clearing or importing history fails partway, and a search of only spaces lists every page.
- A site's sign-in form starts empty for each server that asks.
- Hidden tabs no longer flash the old theme when you show them.
- History keeps showing the pages you visit after you scroll to the end of the list.
- History keeps answering while it clears browsing data.
- Wi-Fi sign-in pages, as at a hotel, open even on slow networks.
- The Wi-Fi sign-in page opens when you rejoin a network while the desktop is locked, with NetworkManager.
- A network that blocks the sign-in check, as some offices' do, no longer opens a sign-in page each time you join it.
- The Wi-Fi sign-in page opens privately, without your browser's cookies. A network that remembered your sign-in may ask again.
- A web app or extension window asks before a site uses your camera, microphone or location, instead of leaving the page waiting forever.
- Allow on a site's question allows it. While you were typing in the page, the press closed the question instead, and the site was refused.
- A site's question waits while you look at another tab, workspace or the launcher, and is there when you come back. The site was refused before, and blocked after three times. Escape in the address bar no longer answers it either.
- Escape cancels a site's question about a USB, HID or serial device, and Tab reaches its devices and buttons without a click. Escape also closes a permission question in a window with no address bar, once the keyboard is in it.
- A page's alert is no longer hidden behind the site's question. The question comes back once you close the alert.
- A site's alert in a tab or workspace you aren't looking at marks its tab with a bell and its workspace's number with an amber dot, until you open it. The page used to stop with nothing to show why.
- A site's question shows its buttons in a very small window.
- A page's alert shows whole in a very small window, and so do its other dialogs, such as a sign-in.
- After you answer a page's alert in a very small window, your keys go to that page, not to another window's address bar.
- Tab stays in a page's or an app's dialog, so Escape still closes it. Past the last button, it went on to the window's title bar.
- The first paste with a site's own Paste button works once you allow it, instead of failing until you press the button again.
- Sites that notify often, such as Google Messages, keep their permission to show notifications.
- Agents can press a page's buttons and checkboxes with Space.
- Agents can fill in a page's date and time fields.
- PDFs no longer show Chromium's **Save to Google Drive** button. It doesn't work here, and pressing it closed every browser window.
- A page that downloads several files at once asks where to save each, one after the other. Only the last was saved before.
- A video you play fullscreen stays fullscreen when you go to another workspace and come back.
- When a page's downloads are blocked, **Downloads blocked** in the address bar says why and lets you allow them. The page's download links did nothing before. In a narrow window it is an icon.
- A fullscreen video or window stays fullscreen when you move it to another workspace.
- Apps and games hear every mouse button, so you can aim with one and fire with another, and a button no longer sticks.
- Clicking while you compose Japanese, Chinese or Korean no longer types the same text again.
- Text you copy from a web page keeps its links, tables and formatting when you paste it into another page.
- The keyboard's Play/Pause, Stop, Next and Previous keys control what is playing, in a web page or an app, on the lock screen too.
- Holding Shift and then Alt with the address bar or the launcher in use no longer covers your windows as if you were holding Meta.
- Num Lock works in web pages and the desktop's own text fields when you log in to Domicile directly, so the number pad types digits.
- Downloads from `http://` sites, such as your router's, finish. Domicile asks before it saves one, since someone could have changed it on the way.
- Allowing a site to edit a folder or file you open works: it used to be refused half of what you allowed.
- IP addresses, such as `192.168.1.1`, open from the launcher and the address bar.
- A window another page opens shows `about:blank` in its address bar until its own page loads.
- A "Sign in with" popup, or another window a page opens at a size, shows its whole page. It was about 70 pixels short before, so some pages had to be scrolled.
- A small window, such as a "Sign in with" popup, has room for its site in the address bar.
- A "Sign in with" popup, or another window a page opens, no longer crashes the browser when it is dark or goes fullscreen right away. [#4250](https://github.com/cprussin/domicile/issues/4250)
- Typing in a site's prompt replaces the text it starts with.
- The time picker counts hours the way the site's field does, and no longer scrolls sideways.
- Your password manager's own keys fill in the login of a Flatpak app too. [Passwords](PASSWORDS.md)
- Bitwarden's menu still opens after it fills in an app's login.
- A site's Open and Save pickers start in your home folder, not the one above it.
- Fill in a login on sites that build their sign-in form from web components.
- Filling in a login on a page that asks only for your password no longer types your username in the site's search box.
- An agent that copies a link from a page's menu leaves your clipboard alone.
- A page's menu no longer offers **Print…** to an agent. The print dialog took the keyboard from you.
- Printing a page names only the page, instead of saying "An application" prints it.
- An extension's popup shows at its full height on a small screen, so Bitwarden's **Log in** no longer sits below the edge.
- An extension's popup takes the keyboard as it opens, so you can type into it without clicking it first. Escape closes it, even after a click in it.
- Buttons in an extension's popup that open or save a file work, as do its date and color fields. A right click on a field, link or picture there opens its menu.
- A permission question from an extension, such as Vimium's for the clipboard, gives the extension's name instead of its ID.
- Ctrl+F5 reloads the page, as Ctrl+R does.
- Clicking the address bar selects the whole address, so what you type replaces it. It was added to the end before.
- Enter in the address bar goes to the address with no suggestions showing. After Ctrl+L, or a click back into an address you had typed, it did nothing.
- A link or text you drop on the address bar replaces the address, ready for Enter, instead of landing in the middle of it.
- Extensions that open a tab in a chosen place, such as GoFullPage, OneTab, Tampermonkey and Vimium, open it, instead of doing nothing.
- AdGuard's settings open in front of the page you were on, not behind it.
- An extension that needs another permission asks you for it by name, instead of failing. It gets none until you choose **Allow**. [Extensions](BROWSER.md#extensions)
- A question that opens under your pointer, such as an extension's for more permissions, isn't answered by the second half of a double-click.
- An extension's popup that closes while one of its drop-down lists is open no longer restarts the desktop's browser engine, which took every page down for a moment.
- Right-click the address bar to cut, copy, paste, or paste and go. It showed no menu before. [The address bar](BROWSER.md#the-address-bar)
- Alt+Enter in the address bar opens the address or search in a new tab. It did nothing before. [Keys](KEYS.md#in-a-browser-window)
- Double-clicking the address bar selects the word you clicked. It selected the whole address before.
- Switching off, removing or reloading an extension closes its windows, which stayed open and did nothing.
- Every email, phone or Zoom link you click opens its app. After the first, the rest did nothing until you clicked something of the desktop's.
- Extensions that block pop-ups or group tabs by where they came from hear which page opened a window.
- A link to a file on a site that opens in another browser profile no longer blanks the page you were on. The page loads again once the download starts.
- A download, or a link for another app, that opens in a new window asks where to save or whether to open it, and leaves no empty window behind. From a fast site it was lost.
- A site whose best icon is missing or broken shows its next best one instead of none.
- A web call shows the right zoom for a browser window you share zoomed.
- After the desktop recovers from a crash, sites know their old notifications are gone.
- History keeps the pages from the last seconds before you log out or shut down.
- Websites take a file or text you drop on them even if you stop moving first.
- Picking an address from the suggestions of an email field that takes several adds it, instead of replacing the ones there.
- An extension that closes tabs no longer hangs when there are none to close.
- An extension allowed in private windows can close the ones it opened, and open its popup over a private page.
- Extensions that follow which window you are in, such as time trackers, hear you change windows.
- An extension hears a window it opened open and close once, not twice.
- An extension that opens its own settings page opens it as a browser window, not out of sight.
- An extension's sign-in, such as with your Google account, opens in a window of the desktop, so you can finish it. It opened out of sight.
- Clicking a web app's notification opens its page in a window of the desktop, not out of sight.
- Extensions that list your tabs show each page's icon and which are playing sound as they change.
- Trackers a page reports to in the background, as you click or leave, are blocked as the lists say.
- What a site sends as you leave it follows that site's ad blocking setting, not the next site's.
- Ads are blocked as soon as a new computer gets online. If you joined Wi-Fi after you logged in, blocking could stay off for an hour.
- A blocked ad's picture or frame no longer leaves an empty box on the page.
- A site you give a browser profile in your configuration opens there even if you write it with capitals (`GitHub.com`) or accents (`example.com/café`).
- A floating video shows the right time after you unlock, instead of the time it was locked at.
- A site you let see your monitors no longer counts the one it is on twice, so "present on another screen" is offered only when there is another.
- Clearing the address bar lists the pages you visited in that window, instead of nothing until you press Down.
- Clicking a browser window's Reload or Back button keeps the focus in its page, instead of leaving no window with the focus.

#### Windows

- Meta+drag and Meta+right-drag move and resize windows reliably, including floating windows that hang onto another monitor.
- Shift and other keys no longer stay held in an app after an input method opens.
- With an input method running, the first Enter you press in an app you just opened from the launcher works.
- With an input method running, a page hears a shortcut key such as `/` come up after it opened a text field.
- A tooltip or menu of a native app takes the pointer only where it is. While one showed, the rest of the window heard no clicks or scrolling, and clicking a window an agent had a menu open in didn't take it over.
- Google Chrome and similar apps no longer freeze. [#2458](https://github.com/cprussin/domicile/issues/2458)
- Windows no longer tear or show their popups a frame early.
- After a graphics crash, app windows and every screen come back instead of staying blank.
- Logging in after a crash or power cut no longer sometimes waits 20 seconds, then kills a Chrome you had open.
- A video player in a huge window no longer uses all your memory on a computer with no graphics card.
- The desktop no longer restarts when a page changes site as its window moves to another monitor.
- Clicking an app window at the moment it closes no longer restarts the desktop.
- Closing many windows at once, such as a group of tabs, no longer freezes the desktop.
- Many ways for a misbehaving web page, app or extension to crash or freeze the desktop are fixed.
- `domicile open --profile private` works right after the desktop starts.
- A window that draws faster than your screen, such as a game, no longer keeps stale patches where it skipped a frame.
- App popups that resize, such as Chrome's address bar suggestions, no longer look stretched.
- An app's menu that opens upward shows over its window's title bar, instead of under it.
- The pointer over a game or Wine app is the right size on a screen with a scale such as 1.5, and clicks where its tip is.
- After a graphics crash, app windows come back on the next reload if the desktop could not reach the new browser at first.
- After a graphics crash, a window that had opened a menu no longer shows late.
- An app that starts fullscreen, such as `foot --fullscreen`, opens fullscreen instead of as an ordinary window.
- A tiled app that changes its own window size, such as a Slack huddle, no longer stays stretched after you switch to another window and back.
- Right-click a web page's tab to reload, duplicate or close it, close the other tabs or the ones to its right, or reopen the last one you closed. A right click no longer switches to the tab. [Windows](WINDOWS.md#title-bars-and-tabs)
- Press Escape while dragging a tab or tiled window to put it back. A tab drag the system cancels goes back too, and tab groups stay solid while merging.
- Resizing a floating window past its smallest size, on a monitor scaled to 125% for example, no longer slides it along.
- A tiled window's edge you drag past its limit waits there until the pointer comes back, instead of moving as soon as you turn around.
- On a touchscreen, a finger drags windows, tabs, borders and floating videos all the way, and a second finger no longer takes the drag over.
- Dragging a group of one tab by its tab rail moves just the tab, so dropping it in another group adds a tab rather than a group inside a tab.
- Windows stay put when you connect or disconnect a monitor, or start or end an Extend desktop cast, instead of sliding around. Picture-in-picture videos keep their place too.
- A program asking for a password on the console can no longer freeze the desktop.
- Shift, Ctrl and other modifiers you hold while switching to an app count there, and so does Caps Lock.
- What you type right after a shortcut that switches windows goes to the new window.
- What you type on an empty workspace no longer goes to the app window you left.
- Closing the last tiled window puts the keyboard in the floating window in front, instead of in none.
- Moving the last tiled window to the next monitor puts the keyboard in the floating window left behind.
- Meta+Minus puts the scratchpad away after another window opens under it, and brings it over from another workspace, instead of doing nothing.
- Pressing a notification, or opening an app that is already running, shows its window when it is hidden in the scratchpad, instead of doing nothing.
- A dialog or a small window an app opens while it's fullscreen shows over it, and so does the scratchpad, instead of opening out of sight behind it with your keyboard.
- A see-through window you make fullscreen, such as a terminal, is over black. The bar, the tabs and the wallpaper showed through it before.
- Going to a window from the launcher, the overview or a notification shows it when a fullscreen window covers it, instead of typing into it unseen.
- Closing a dialog puts the keyboard back in the window it was for, instead of in another floating window.
- Hiding the scratchpad over a fullscreen window puts the keyboard back in that window, instead of in a floating one hidden behind it.
- Meta+Tab in a fullscreen window goes to a dialog over it and back, instead of to a floating window hidden behind it.
- Apps that draw their window in parts, such as Firefox, stay sharp when you change a monitor's scale or move them to another monitor.
- App windows stay on their workspaces when the browser restarts, instead of all going to workspace 1.
- A floating window you reopen floats again when it closed on another workspace.
- A dialog bigger than your screen opens small enough to fit it, so its buttons are in reach.
- Dialogs are sharp: they open at the size their app drew, not two pixels narrower.
- A floating window takes the size its app draws, such as a dialog that grows or a video that keeps its shape. It was stretched, and clicks landed beside where you pressed.
- Dialogs have an even edge and round corners on every side.
- Pressing the number of the workspace you're on goes back to the last one you were on, also when that's on another monitor and you left it with the pointer. [Windows and workspaces](WINDOWS.md#workspaces)
- `focus` stays among the windows you can see: within a fullscreen group, and with a lone window on each screen.
- A floating window comes back in view when you move to a smaller screen, and stays floating after its app was fullscreen.
- A floating window stays in view when you swap its workspace onto a smaller monitor in the overview, instead of ending up past its edge.
- A window that can't resize, such as a small dialog, keeps its size in the middle of its tile instead of being stretched over it.
- The pointer no longer jumps as you drag onto a video or preview inside a native app's window.
- Drag a window by its app's own title bar with a finger.
- A video that leaves fullscreen in a fullscreen tab group leaves the group fullscreen.
- Clicking a taskbar entry and then, at once, another window leaves your typing in the window you clicked last, even on a busy desktop.

#### Sharing and recording

- Sound and video start at once while casting to a TV, instead of waiting up to minutes.
- A tall picture-in-picture video, such as one a phone recorded, opens inside its screen instead of over the bar.
- Screenshots and recordings taken after you change time zone are named for the new one, without logging out first.
- Casting to a TV from Intel Haswell graphics, such as a Surface Pro 3, shows video instead of a blank screen.
- A Miracast cast waits for the TV you picked when another device connects first, instead of failing.
- Sharing an app's window or a monitor in a browser call no longer adds a "Screen cast sound" microphone, which the call could switch to and mute you.
- With several monitors, a recording or screen share draws the pointer where it is, instead of a monitor's width to the right.
- Starting a new share no longer hangs every dialog.
- Sharing a window or a screen that's playing sound starts on Ubuntu 24.04, and so does recording one, instead of hanging.
- Sharing or recording part of a window keeps showing the part you picked when the window moves to a monitor with another scale.
- Closing a browser window while you pick what to share or screenshot no longer picks a different window.
- Sharing part of a window shares the part you picked.
- Picking one window to share with an app that takes several no longer shares the whole desk too.
- A screenshot taken while a monitor changes size no longer crashes the desktop.
- Sharing a background tab keeps a steady 60 frames a second without loading the computer.
- Sharing a monitor sends no more frames a second than the monitor refreshes.
- Sharing a screen on a computer without graphics acceleration no longer slows down the desktop.
- Paused recordings keep everything after you resume, and the file plays to the end.
- A recording of a window you close ends with a finished file, also on Ubuntu 24.04.
- A recording keeps a file that plays to the end when the sound server stops.
- Closing a browser window you're recording ends the recording, instead of recording its last picture until you press Stop.
- A recording keeps going when its window or monitor changes size. The video keeps the size it started with.
- A screenshot or a recording that can't be saved, such as on a full disk, says so, also when you start it from the launcher.
- Recording the screen with a microphone starts on Ubuntu 24.04.
- Unplugging the microphone or losing the headset while recording the screen no longer ends the recording. The rest records without it.
- Casting to a Miracast TV starts on Debian, Ubuntu, Fedora, openSUSE and Arch, whose packages left out the file that starts it.
- Sound on a Miracast TV no longer breaks up while the picture is still, and a change after a pause shows at once instead of up to a second later.
- On NixOS, the browser decodes video on your graphics card, and can encode casts there where the card's driver supports it.
- Remote desktop apps can share the clipboard when you allow it.
- After you copy something too big for the clipboard history, the copy before it can be picked again, and removing it no longer empties the clipboard.
- What you copied on the far side of a remote desktop app still pastes in native apps after you disconnect.
- Keyboard and mouse sharing apps, such as Input Leap, can cross the right and bottom edges of your screen, and a key or button held as you cross no longer sticks.
- Dragging something to a screen edge shared with another computer no longer drops it on the window there.
- When an app shares several windows and one closes, the bar stops listing the closed one.
- A shared part of a screen stays on its monitor when you plug in another, and a shared part of a window stays the part you picked.
- Remote control apps type capitals and symbols.

#### Agents on the web

- Your desktop stays reachable when it restarts while its certificate is due renewal, and Settings says so if the certificate runs out.
- Try again in Settings reconnects right away when Domicile's server can't be reached, and a certificate problem stays on show after the server comes back.
- If Domicile's server stops answering, your desktop reconnects by itself instead of staying unreachable until it restarts.
- An agent you sign out stays signed out when another one connects.
- An agent on the web stays signed in when your connection drops as it renews its sign-in.
- Agents' broken connections close, instead of piling up as you move between networks.
- Settings lists an agent only while it's signed in, not after 30 days unused.
- Agents read forms and editors that a page shows in a frame of its own site.
- With a private window open, an agent's screenshot, and `domicile screenshot --hide-private`, hide only that window. They also blacked out everything from the screen's top left corner to its address bar.

#### Desktop

- Text in apps such as Brave and Firefox is sharper on a screen with a scale such as 1.5.
- Meta+two-finger scroll zooms the screen smoothly, instead of springing back as you go.
- Scrolling in apps such as Brave and Firefox follows your fingers with less delay.
- An agent already using your desktop can't do anything on it while it's locked. It could still list your windows, change the theme and open pages. [Agents](AGENTS.md)
- The screens of a locked desktop go dark while an agent is still in a page.
- An agent you shared some windows with can ask for Full control. The desktop asks you again, and refusing keeps the windows you shared. It was told you had already let it in.
- An agent's click outside its last screenshot is refused, instead of landing where its pointer already was.
- `domicile agent` on a locked desktop says it's locked, instead of that the desktop isn't answering.
- A `domicile` command piped into one that stops reading, such as `domicile logs | head -1`, ends quietly instead of with a crash message.
- `domicile status` names the agents using your desktop, instead of leaving a blank.
- `domicile type --window` and `key --window` type into an app's window while a page has the keyboard, instead of losing the text.
- `domicile inhibit-idle` stops its command when it's stopped, instead of leaving the command running.
- Intel Haswell graphics, such as a Surface Pro 3, show the desk instead of a black screen.
- A laptop with an NVIDIA card beside its Intel or AMD one draws the desktop and its apps on the card its monitors are on, instead of on the CPU with blank app windows. Its graphics no longer crash about two minutes after it starts.
- A key bound to a command that was not called, such as `nightLight` for `nightLight()`, no longer turns off `domicile send-shell`. The log names it, and any option `runManganese` doesn't have.
- Notifications clear when you switch to the window they came from, Claude Desktop's included.
- Pressing a new-mail notification shows Gmail, also when it's already on your inbox behind other windows.
- Escape in a notification's reply closes the reply and keeps what you wrote, instead of closing the notification.
- Programs you installed with Wine start from the launcher.
- Games and other apps whose launcher names a folder to start in start there, so they find their files.
- The launcher shows the title and cover of more songs: MP3s with only the older kind of tags, tags as old versions of iTunes wrote them, and covers up to 8 MB.
- Running out of memory closes a page, not the whole desktop.
- Many notifications waiting, or coming at once, no longer freeze the desktop.
- Notifications that come while the desktop starts show once it's up, instead of only waiting under the bell.
- Notifications you paused for a while come back on time after the computer sleeps.
- A full disk no longer empties your config, or makes the desktop forget the agents and apps you allowed.
- Settings says when the desktop started without your config module because of a mistake in it, instead of showing the last working copy as if it were yours.
- Apps that open at startup run once when you log in. They no longer run again, one more copy each time, when the desktop recovers from a crash.
- Save to PDF no longer names a file `Bill.pdf.pdf`.
- Printing a scan prints the page, instead of Scanner's own window.
- Scanning paper as white as the scanner's lid keeps its title and margins, instead of cutting the page down to its block of text. Dust on the glass no longer stops Scanner from finding a page.
- Adding files to Scanner adds every one it can read, and names those it can't, instead of adding none.
- Reading a scan's text takes seconds while your computer is busy, instead of minutes.
- Scanner turns a page you laid upside down or sideways the right way up by itself when you scan a document or a receipt.
- Deleting the only page in Scanner can be undone with Ctrl+Z, and the keyboard stays usable after an Undo. The "Drop here for a new document" box no longer stays lit after you drag past it.
- Settings names the lock's password check in plain words, instead of "PAM service".
- The Wi-Fi and Bluetooth icons show at full strength when their service has failed, instead of faded.
- Picking another printer in the Print dialog keeps the pages and copies you typed, instead of printing everything.
- Printing 3 copies from an app prints 3, instead of 9.
- Choosing a file in a short window, or on a small monitor beside a tall one, no longer hides Open and Cancel.
- A laptop's cellular modem no longer shows as a wired connection in quick settings.
- The Wi-Fi panel keeps the password you're typing when the network changes, and joins WPA3-only networks.
- A Wi-Fi password the network refuses is asked for again, instead of being saved and tried each time.
- A computer without Bluetooth no longer shows a Bluetooth warning in the bar.
- Flipping the Wi-Fi or Bluetooth switch twice quickly no longer leaves an error on screen from the first flip.
- The Wi-Fi panel loads while you're connected through iwd with a Wi-Fi card that doesn't report its speed.
- A phone sharing its connection over USB shows as connected, instead of "No cable".
- A Bluetooth device you're pairing appears once in the Bluetooth panel, instead of under both Connected and Nearby.
- Clearing the last downloads closes the downloads panel smoothly instead of blinking it away.
- A long file name in the downloads panel keeps its ending, such as `.pdf`, so you can see its type.
- Playing a song or scrolling a PDF in the launcher's preview, or removing a copy from the clipboard history, leaves you typing in the search box.
- The lock screen's passphrase field keeps focus, also after you close the lid, switch monitors or click a window as it locks.
- You can type a key an app holds as a shortcut, such as push-to-talk on a plain letter, on the lock screen.
- What you type at the lock screen goes only to the lock screen, never to a browser window's page behind it, and clicking its background or a button keeps your typing in the passphrase field.
- A locked desktop that crashes comes back locked, and with your own wallpaper once you unlock.
- If the system's login service fails or restarts, the desktop still locks before your computer sleeps.
- Locking while you hold a mouse button lets go of it, so nothing goes on being dragged, a window by its title bar included.
- The launcher or a file dialog left open while the desktop was locked has the keyboard once you unlock, without a click.
- The volume keys, mute and the bar's volume follow the sound on Ubuntu 24.04, instead of stepping from the volume you logged in with.
- Turning the wheel quickly over the volume icon counts every notch.
- Escape and the arrow keys go on working in the overview after you drag a workspace's only window to another workspace.
- File pickers and other dialogs no longer stop until your next login if the screen locks just as an app, such as a video player, asks to keep it awake.
- The screen still locks when `lock.pam_service` names a service this computer lacks. [Locking and sleep](LOCK-AND-IDLE.md)
- Switching workspaces right after login sticks.
- Opening the launcher over the clipboard history gives it the keyboard, instead of leaving it in the history.
- An app that opens dialogs without end no longer stalls the desktop. Past 16 waiting, its next ones are refused.
- The overview opens without a hitch the first time, also with an empty bar.
- The bar's highlight stays on the workspace you're on when moving a window empties an earlier one.
- One `domicile send-shell` command that breaks no longer stops every later one, such as sending `idle-inhibitor` twice quickly.
- The launcher finds an app you just installed the first time you open it.
- Ctrl+N and Ctrl+P move through the launcher and other lists with Caps Lock on.
- The launcher's "matched" count includes the apps and bookmarks it lists. It said "0 matched" above a list of apps.
- The launcher no longer lists a bookmark for text hidden in its link, such as the account in `?authuser=me@home.example`. Typing `@home.example` finds only what shows it, such as a folder with that name.
- An app's tray "Show" item always raises its window, and a headset's play button plays and pauses.
- An app that describes its tray icon wrongly no longer stops the whole tray.
- A native app that registers its tray icon again after the session bus restarts gets it back.
- Restarting your session's D-Bus daemon no longer ends the desktop, with every window in it.
- `domicile-settings <page>` opens every page by its name, such as `power-and-lock`. Some names opened Appearance instead.
- Settings keeps your changes on a desktop with no config file: the first one creates it. [Configure](CONFIGURE.md#the-settings-app)
- Opening a file the launcher can't read, such as a mistyped path, says so instead of doing nothing.
- Choosing a file from a folder of thousands no longer freezes the desktop.
- The launcher finds files you just saved, and previews sites signed in to the row's profile.
- The volume and brightness keys, your layout switch shortcut and Meta+Shift+Enter to lock work while the launcher is open.
- A network drive that stops answering no longer holds up the launcher's other files.
- Photos you add to a wallpaper folder show without logging in again.
- Bar panels stay on their own screen and resize smoothly.
- The launcher's preview of a folder with more than 200 files counts them all.
- A network drive or sshfs folder you unmount and mount again is back in the launcher's file search.
- After you press something in the top bar, typing goes to your window again without clicking it first.
- `domicile send-shell keymap <name>` fails and lists your keymaps when none has that name, instead of doing nothing.
- Small gray text in the bar's panels is brighter, so it reads over a bright wallpaper or page.
- In the dark theme, small gray text in the launcher and other frosted panels is brighter, and so are red buttons such as Remove.
- After you unplug a monitor you changed with `domicile configure-display`, the monitors you plug in next work again.
- Undocking a laptop whose own screen you turned off with `domicile configure-display` turns that screen back on.
- The launcher, clipboard and dialogs stay on the monitor they opened on, instead of jumping between monitors with your pointer, and your other monitors stay usable. The screenshot picker covers every monitor. [Windows](WINDOWS.md#tiling)
- A bar panel you open right after clicking in a browser window no longer shuts as it opens.
- A panel or menu you open from the bar over an app such as a terminal takes the keyboard, so Escape closes it instead of going to the app.
- An app you aren't using can't take the keyboard by opening a menu, so what you type stays in your window.
- A key pressed just after closing the launcher or another panel goes to your window. Meta+Enter opens only a terminal, not also the launcher's first entry.
- With a keyboard, focus follows you into a panel's details and back out, and a notification you can open shows when it has focus.
- Screen readers and agents hear each bar panel's name, which window a title bar's buttons belong to, and which download or notification a button acts on.
- Shift+Tab leaves the filter box when you pick several files.
- Text files no app claims open in your text editor.
- A very long copy from a native app, such as a big log, pastes in browser windows and Electron apps, instead of what you copied before it.
- Meta+Shift+Space opens a long address you copied, such as a sign-in link, whole. It cut one off after 480 characters.
- Printing some of an app's pages prints those pages, instead of the wrong ones or none, and a document with a very long title prints.
- What an app asks for while the desktop is locked waits for you to unlock, so its name, icon and choices are all there.
- Offline, the screenshot and screen sharing pickers show a plain icon for a site whose icon can't load, instead of a broken image.
- A file dialog still opens your file when another app asks for something, or a screen share starts or ends, while it is up.
- File dialogs keep an app's "All files (*.*)" filter, start its options at their first choice, and save files whose names aren't UTF-8 under their own names.
- An area you select for a screenshot stays on the desktop, also when a monitor joins meanwhile, so Save always saves it. Unplugging a monitor meanwhile no longer squeezes the picture you select on.
- Sandboxed apps' notifications show formatted text instead of an empty body, and can carry their own icons.
- The file picker keeps the file you clicked when the folder changes, as while a download finishes, or when you show hidden files. It could open another file.
- Double-clicking a file to upload, after clicking another, uploads the one you double-clicked too. It uploaded only the first.
- Double-clicking a folder in a file picker opens the folder. It could go on to upload or open the first file inside. In a Save dialog, the name keeps the keyboard, so Enter saves.
- A file picker in a narrow window shows the files' names. Your folders move above the list.
- Ctrl+A in a file picker for several files picks every file listed.
- Typing in a Save dialog that asks to replace a file changes the name, and never replaces a file. Letters were lost, and a space pressed Replace.
- Saving several files at once keeps the Save button in the dialog however long their names are, and Enter saves instead of going up a folder.
- Changing the name in a Save dialog that asks to replace a file never replaces another file you type past. A space could press Replace for it.
- Typing a name with an accent in a file dialog finds files that came from a Mac.
- Saving works in an app that suggests a file name without a folder, which used to save nothing.
- Pressing Enter in a Save dialog before a slow folder has loaded no longer replaces a file of that name without asking.
- An app that saves several files at once no longer replaces ones already in the folder: a new `image.png` is saved as `image(1).png`.
- The screen blanks and locks again after the desktop portal service restarts while an app, such as a video player, kept it awake.
- When the times for blanking and locking are far apart, both come on time after you use the desktop again, instead of minutes late.
- Plugging in a monitor while the screens are off no longer keeps your computer busy until they wake.
- A window squeezed to a few pixels, as on a monitor that shrinks, no longer freezes the desktop as it grows back.
- An app like mpv no longer crashes when a monitor connects and disconnects quickly, as on a loose cable.
- The desktop keeps running when an app asks about a monitor that has gone.
- Dialogs, screen shares, remote control and app shortcuts end when the desktop portal service stops, instead of staying up until you log out.
- A monitor you plug in again gets back the workspaces it had, and a new one starts on an empty workspace. [Windows and workspaces](WINDOWS.md)
- One printer that doesn't answer no longer empties the print dialog's list.
- Typing a name on your own network, such as `homeassistant.local:8123` or `app.localhost:3000`, opens it instead of searching for it.
- The launcher stays on the row you moved to while it is still finding files. Enter could open another one.
- Enter in the launcher opens what the box says. Typed quickly, it could open a match for the words before.
- A path in a hidden folder, such as `.config/domicile/domicile.json`, opens from the launcher instead of searching the web.
- Pages typed out of order in the print dialog, such as `5, 1-3`, print. The printer could refuse them.
- A site whose web app has no name, as many do, is refused or takes its short name, instead of being installed as a blank row in the launcher.
- A sandboxed app, such as a Flatpak browser installing a web app, can add a launcher to your apps. It failed after you agreed.
- Settings stays quick when your config's `shell` is a built `shell.js`, as in the NixOS example. Each change took up to half a second and ever more memory.
- An app's print, account or shortcuts dialog no longer appears or stays up after the app gave up on it.
- Push-to-talk held as the shell reloads ends, instead of leaving your microphone open.
- Locking the desktop, or reloading the shell, while another computer has your keyboard and mouse no longer leaves Meta or Shift held down on it.
- A remote desktop app you allowed before asks again when it wants more, such as the clipboard, instead of being refused without a word.
- An app can change your wallpaper after the last picture's copy was deleted.
- A startup command you type in Settings keeps its backslashes inside double quotes, such as `sh -c "printf 'done\n'"`.
- Settings saves a color as you close its picker, and changing a setting no longer reorders your config file.
- Settings keeps every change when you make several quickly, and puts back a field whose change the desktop refused.
- Settings says what a number needs when it refuses one, such as "Type a number above 0".
- The desktop and Settings pick up edits to a config that is a link, as in a dotfiles folder, whether it is JSON or a module such as `domicile.tsx`. Settings also keeps working while its folder picker is open or logs are being saved.
- In a narrow Settings window, / and Ctrl+F open the search from any page. Each page opens at its top, not where you had scrolled the last one.
- The notification about a mistake in your config goes away once you fix it, also when it came up as you logged in.
- Files open when `XDG_DATA_DIRS` names a folder you may not read, instead of saying they may have been moved or deleted.
- Search in Settings finds every setting, such as Print, Play sound and Remove tracking from links.
- Settings says so when you have no extensions, instead of showing an empty box.
- Settings lists the pointer themes in the folders `XCURSOR_PATH` names.
- Adding `localhost:3000` in Settings, under Site permissions, adds it as http.
- Enter adds the site you typed in Settings, under Site permissions. Only the button did before.
- A site you add in Settings, under Profiles, opens in the profile you picked when its address has capitals, such as `github.com/Acme`, or after you change the default profile.
- Settings names a site served over `http` by its whole address, under Site permissions, so it reads apart from the `https` one.
- Settings lists the sites you allowed and the cameras you plugged in since you opened it, once you come back to its window.
- Settings left open while you change to another shell shows the new shell's options, instead of the old one's, which it couldn't save.
- A night light you switched on by hand goes off at sunrise once you set a schedule, instead of staying on for good.
- A display profile you add in Settings works with two monitors of the same model that report no serial number.
- Changing Layout on the Keyboard page in Settings works with a variant set, instead of leaving you on the old layout.
- After you rename a monitor profile or a keymap in Settings, Tab goes to the next field and your next click counts.
- Removing a site in Settings, under Site permissions, also removes what you allowed it while the page was open.
- The code editor in Settings keeps what you type while it saves and while you visit other pages, and still warns that the file changed elsewhere after you switch tabs.
- In Settings, a second display you describe yourself lands beside the first, instead of being refused.
- The cast panel lists your TVs again after the Miracast service restarts.
- Stop ends a Miracast cast within two seconds when the TV doesn't answer, instead of sending your screen for up to 15 more.
- The cast panel still shows a running cast, with its Stop button, after the desktop reloads.
- The cast panel still says why a cast failed after the share picker closes it, and starts one cast at a time.
- The desktop uses less CPU when no sound server is running.
- A volume slider you moved shows the right volume after the volume keys put it back where it was, or another output plays at that volume.
- The sound panel's level meters move again after the sound server restarts, without reopening the panel.
- Wi-Fi shows as connected once it is, instead of while it's still connecting.
- The Bluetooth panel no longer says "Couldn't pair" about headphones that paired, or are connected.
- A device you pair in the Bluetooth panel stays paired after it disconnects or you restart, instead of having to be paired again.
- Locking with the Bluetooth panel open no longer leaves your computer looking for devices after you unlock.
- Speakers, headphones, songs and apps with an accent, a curly quote, an emoji or another alphabet in their name show it in the sound panel, instead of "(null)".
- Opening the volume panel with a Bluetooth headset connected no longer turns its music to call quality.
- In light mode, warnings in the bar, such as Bluetooth being unavailable, are easy to see.
- A native app that waits for its next frame without drawing one no longer keeps a processor core busy.
- The battery and Bluetooth appear in the bar when their system services start after you log in.
- After an update from your package manager, a desktop with its own config runs the new manganese at the next start, instead of keeping the old one until you edit the config.
- On NixOS, the desktop starts manganese when your config names its `shell.js` as the install docs do. The file was missing, so the session ended at the login screen. [Install](INSTALL.md)
- A `stable` package you downloaded stays until a newer release comes. A routine upgrade replaced it with the older release, which empties the databases websites saved. If you already run one, download it again before you upgrade. [The newest build](INSTALL.md#the-newest-build)
- Domicile installed with Nix on another distribution no longer locks the screen where your password could never unlock it. Two files turn the lock on. [LOCK.md](../LOCK.md#verifiers)
- After you edit a stylesheet, font or image that your config's CSS names, the desktop runs your change at the next start, instead of keeping the old build.
- The default profile's name is easier to read, and the buttons at the end of a tab strip are easier to press.
- A crashed page still says so when you come back to its workspace, instead of turning blank.
- If the browser crashes as the desktop starts, the desktop comes back instead of staying black.
- If the desktop freezes for about 30 seconds, it restarts the part that froze by itself, instead of staying frozen.
- A `domicile.ts` config with settings and no `Shell` starts on manganese, instead of on an error page.
- Logging back in right after logging out no longer leaves the desktop without file dialogs, screen sharing and the apps you start at login.
- With a mistake in your config, the desktop starts on the last settings that worked instead of not starting, at login and after a crash. If its shell or `domicile.tsx` does not build, the desktop starts on its own shell. A notification says what to fix. [Configure](CONFIGURE.md#the-config-file)
- After you rename `domicile.json` to `domicile.tsx`, Settings no longer writes a second config beside it. With two configs, the desktop starts on the last settings that worked, instead of not starting, and a notification names the files. [Configure](CONFIGURE.md#a-config-module)
- A keyboard layout that doesn't exist, such as a typo in Settings, says so in a notification instead of doing nothing until your next login, which then left out every setting you changed since.
- A config can list keyboard layouts to switch between and also set how held keys repeat, instead of being refused.
- The desktop's shortcuts, such as Meta+D, work on Russian, Greek, Hebrew, Arabic and other keyboard layouts without Latin letters.
- In browser windows, Ctrl+L, Ctrl+F, Ctrl+R and the rest work on those layouts too, and Ctrl+0 works without Shift on a French or Czech one. So do shortcuts in History, Settings, Scanner, the launcher and the screenshot dialog.
- Alt and a letter that isn't Latin opens an Electron app's menu, such as Alt+Ф for Файл.
- With home-manager, the desktop starts on your computer's keyboard layout unless you set one, and monitors you give no position sit side by side instead of on top of each other.
- If the browser crashes and its restart fails too, the desktop starts the browser again instead of restarting itself and closing your apps.
- After you pick a date or time on a page, typing goes to the page again.
- A browser window you open while the desktop is busy can be typed in at once, instead of leaving the keyboard in no window until you click.
- An editor inside a frame, such as TinyMCE, keeps your place when you use the address bar, find or the launcher and come back, instead of losing what you type until you click in it.
- Pressing close again while a page asks whether to leave keeps the question up, instead of closing the window and losing your unsaved work.
- In a page's time picker, the arrow keys, Home and End change the hour and minute, and Tab goes straight to the next column.
- Screen readers hear how many matches a page search has, and a locked desktop's wait once instead of every second.
- Ads, players and other parts of a page that come from another site flash white less often as they change or close.
- `domicile logs` no longer fills with harmless messages, such as those from video calls and resumes, a canceled screenshot or a computer without Wi-Fi Direct, and `domicile set-log-level debug` no longer adds Chromium's own debug lines.
- The lock screen's clock follows the 12-hour clock you pick in Settings.
- Caps Lock works in browser windows when the desktop runs without another one underneath, and its light comes on.
- With automatic brightness on, pressing brightness up on a screen that is already full, as in the sun, no longer makes it dimmer in every other room.
- Automatic brightness eases from the level another program set, such as `brightnessctl`, instead of jumping.
- Right-clicking a tray icon whose app names a menu it doesn't have, such as Steam under Wine, opens the app's own menu instead of "Menu unavailable".
- With Input Leap or Deskflow, what you type while the pointer is on the other computer goes there, instead of into the window here.
- After the shell reloads or the browser restarts, a game holds the pointer again, the window under the pointer gets its own cursor back, and a mouse button you held doesn't stay down.
- What you type in a window as the shell reloads no longer goes to a page on another workspace, and you stay on the workspace you were on.
- The tray menu's warning about an extension is gone the next time you open the menu.
- With `keymap.hideDefault`, the keymap list no longer opens by itself when you switch keymaps.
- Asking for another file's apps from the launcher shows that file's apps, not the last one's.
- Escape in the launcher stops a file that was about to open.
- The brightness keys work on screens with ten steps or fewer.
- The launcher's hint no longer has its letters cut off at the bottom.
- Notifications show over the overview, and you can press them there.
- A long label on a notification's button is cut short instead of running over the next one.
- Settings says so when you open a page it doesn't have, such as `domicile-settings nope`. [Settings](../SETTINGS.md)
- `domicile inhibit-idle`, and Electron apps that keep the screens on, still do after the desktop recovers from a crash.
- The night light and **Keep awake** still hold after the desktop recovers from a crash.
- A Gmail notification still opens its mail, and still clears once you read it, after the desktop's shell reloads. [Inboxes](NOTIFICATIONS.md#inboxes)
- The network icon works when iwd or wpa_supplicant starts after you log in, instead of saying the network is unavailable until you lock the screen.
- The desktop goes on working while the screens sleep, so `domicile` commands are still answered then. [Locking and sleep](LOCK-AND-IDLE.md)
- Adaptive sync stays on after the computer sleeps while you are on another console.
- A Playwright script driving your browser windows can copy and paste.
- A page an agent worked in knows it is out of focus once the agent leaves, so a chat no longer marks new messages read.
- A search you were typing in the launcher as the desktop recovered from a crash still finds files.
- Clicks work while the theme changes. They used to do nothing until the change finished, about a second and a half.
- What you copied still pastes after the app you copied it from closes. [Clipboard](CLIPBOARD.md)
- When an app clears the clipboard, browser windows stop pasting what was on it too, and the clipboard history lets you pick it again. [Clipboard](CLIPBOARD.md)
- A password stays out of the clipboard history when the app you copied it from marks it as one. [Clipboard](CLIPBOARD.md)
- Middle click in a browser window no longer pastes what an app cleared, or a password after the app you copied it from closes. [Clipboard](CLIPBOARD.md)
- While Caps Lock is on, remote control apps that send only the letter, without Shift, type the right case.
- The wheel over the volume or brightness icon moves it one step a notch, and a touchpad moves it as far as you scroll.
- Apps that offer only a menu, such as some VPN clients, open it from the tray menu.
- The launcher finds a file again after an editor saves it.
- After you copy a file, the clipboard history no longer marks the copy before it as the current one.
- GTK apps start with your icon theme and font.
- A sandboxed editor can save the file it opened.
- In Scanner, what the scanner's button scans stays set when you choose a preset, and Split facing pages works for a book lying sideways.
- `domicile virtual-monitor add` is refused when no workspace is left for it, instead of ending the desktop.

</details>

Special thanks to: [ploug](https://github.com/ploug), [mecattaf](https://github.com/mecattaf), [Lillecarl](https://github.com/Lillecarl), [yanbab](https://github.com/yanbab) & [gettbitgirl](https://github.com/gettbitgirl)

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

<details>
<summary>Smaller features</summary>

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
- Keep one wallpaper instead of a new one every minute: Settings › Appearance. [Wallpaper](APPEARANCE.md#wallpaper)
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
- Settings › Advanced turns on detailed logging and saves the logs to attach to a bug report.
- Detailed logging says what each window, workspace, overview and scratchpad action did, so saved logs show how the desk got where it is.
- Chromium 160. [#2023](https://github.com/cprussin/domicile/pull/2023)

</details>

### Fixes

<details>
<summary>Every fix</summary>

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

</details>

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
