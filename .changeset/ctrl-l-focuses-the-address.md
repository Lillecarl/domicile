---
"@domicile-desktop/manganese-browser": major
"@domicile-desktop/manganese-window-management": minor
---

Ctrl+L and Alt+D give a browser window's address field the keyboard with its
text selected, as in Chrome; Escape there puts the address back and gives the
keyboard to the page.

- `BrowserCommand.FocusAddress` is the command; `BROWSER_KEYS` keeps both keys
  from extensions.
- Breaking: `AddressBar` requires `onLeave`, and takes a `ref` to its field.
