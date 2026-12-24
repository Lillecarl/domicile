# Passwords

Fill in logins from your password manager's Chrome extension, in web pages and
in apps.

## Fill in a login

![The login panel over an app](../media/tour-passwords.png)

Click a login field and press your password manager's own keys, such as
Ctrl+Shift+L for Bitwarden. They do the same in apps as in web pages.

- **One login matches:** it's filled in right away. Check it, then sign in.
- **Several match, or none:** a panel opens. Pick one from your password
  manager's menu, or type it, and choose **Fill in**.
- **Your password manager is locked:** unlock it from the panel.

Press Escape to close the panel. Your password manager's keys work in it too.

It works in browser windows, and in GTK, Qt and Electron apps, also those
installed with Flatpak. Apps that don't share their form with the desktop say
"No login fields here". The first time in a Qt app, restart the app if it says
so.

## Save a login for an app

An app has no web address, so its logins are saved under one of its own:

- When the panel opens, its address is the app's id with hyphens, such as
  `https://org-gnome-geary.domicile-app/`.
- Add a login there from your password manager's menu, or add that address to
  a login you have.
- An app that shows a real site's sign-in page, as many Electron apps do, uses
  your login for that site.

## Set up a password manager

Add its extension from the Chrome Web Store, as in
[Extensions](BROWSER.md#extensions).

| Password manager | Keys, unless you change them | In an app |
|---|---|---|
| Bitwarden | Ctrl+Shift+L | Fills one match right away. Needs its badge counter on, as it is by default. |
| KeePassXC | Alt+Shift+U | Opens the panel. |
| Browserpass | Ctrl+Shift+F | Opens the panel. |
| 1Password, Proton Pass | Ctrl+Shift+X | Opens the panel. |
| Dashlane | Ctrl+Shift+L | Opens the panel. |
| Enpass | Ctrl+Shift+. | Opens the panel. |
| Keeper | Alt+K | Opens the panel. |

Bitwarden and KeePassXC are the ones checked here.

- **Change the keys** in **Settings**, under
  [**Extensions**](BROWSER.md#extensions). Apps follow.
- **An app that uses the same keys** no longer gets them. Visual Studio Code has
  its own Ctrl+Shift+L, for one.
- **A password manager with no keys**, such as LastPass, needs a key of your
  own for the shell's `fill-login` command.

KeePassXC's extension also needs to find KeePassXC. In KeePassXC's settings,
turn on **Browser Integration** for Chromium, then run:

```sh
mkdir -p ~/.local/state/domicile/profile/NativeMessagingHosts
cp ~/.config/chromium/NativeMessagingHosts/org.keepassxc.keepassxc_browser.json \
  ~/.local/state/domicile/profile/NativeMessagingHosts/
```

Then start the desktop again.
