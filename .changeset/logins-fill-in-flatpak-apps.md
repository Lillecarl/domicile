---
"domicile": patch
"@domicile-desktop/agents": patch
"@domicile-desktop/atspi": patch
"@domicile-desktop/compositor": patch
---

Filling in a login finds the fields of Flatpak apps, and `domicile accessibility` reads their windows. A Flatpak app is on the accessibility bus by its sandbox's proxy, so its window is matched by the running sandbox both are in.
