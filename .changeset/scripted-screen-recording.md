---
"domicile": patch
"@domicile-desktop/sdk": major
"@domicile-desktop/manganese-portal-dialog-screen-cast": patch
---

`domicile screen-record --display`, `--window` and `--area` record with no picker, with `--no-sound`, `--microphone`, `--own-track` and `--seconds`, through the `screen_record` system call's `scripted`. The picker's answer takes `seconds` too: `PortalAnswer.ScreenCast(sources, { microphone, seconds })`.
