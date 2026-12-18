---
"domicile": patch
"@domicile-desktop/system-backlight": major
---

The brightness watch hears the kernel's backlight uevents through
`files.watchDevices` instead of running `udevadm monitor`, so a locked desktop
no longer runs `udevadm`. `WatchHost` needs `files.watchDevices` instead of
`processes.spawn`.
