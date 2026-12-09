---
"@domicile-desktop/engine": major
"@domicile-desktop/sdk": minor
"@domicile-desktop/manganese-window-management": patch
"domicile": minor
---

The browser decides each press and key for a shell page, in input order, so a key typed right after a click reaches the window the click focused. A press on the shell moves the focus only onto a text field, an editable region, an `<app>` or an element marked `domicile-focus="takes"`, and the engine sends a window's keys itself: the shell's page hears no `keydown` for them. `domicile-focus-release-requested` is no longer cancelable. A window's `alreadyOpen` says the page heard of it in the compositor's catch-up, as after a reload. Manganese asks for the keys inside the event that moves them.
