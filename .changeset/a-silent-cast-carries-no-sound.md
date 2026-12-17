---
"@domicile-desktop/sdk": minor
"@domicile-desktop/engine": minor
"@domicile-desktop/manganese-portal-dialog-screen-cast": patch
"domicile": minor
---

A shell can cast silently: `casting(domicile).start(backend, target, mode, { silent: true })` sends the picture alone, for a room that hears the desk on a speaker of its own. The engine's Google Cast then mirrors the desktop without its sound (`startCasting(id, silent)`), and the ScreenCast portal names no sound node for the picture's stream (`PortalAnswer.ScreenCast`'s third argument). A silent cast's share picker answers silently too. A Miracast backend refuses a silent cast: its service always sends the speakers' monitor.
