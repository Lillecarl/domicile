---
"@domicile-desktop/compositor": patch
"@domicile-desktop/config": patch
"domicile": patch
---

A laptop panel turned off with `domicile configure-display eDP-1 disable` or `domicile sleep-displays eDP-1` lights again when it is the only monitor left: at once after `disable`, and on the next input after `sleep-displays`.
