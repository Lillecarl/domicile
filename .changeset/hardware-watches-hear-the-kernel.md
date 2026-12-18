---
"domicile": minor
"@domicile-desktop/sdk": minor
"@domicile-desktop/sdk-react": major
"@domicile-desktop/system-network": major
"@domicile-desktop/system-audio": patch
"@domicile-desktop/system-battery": patch
"@domicile-desktop/system-bluetooth": patch
"@domicile-desktop/system-backlight": patch
---

`files.watchDevices(subsystems)` hears the kernel's device changes (netlink
uevents, and link changes for `net`). The hardware and network-interface
watches reread `/sys` only on a change instead of every 5-10 seconds.
`sdk-react`'s `watchPresence` is replaced by `followDevices`;
`watchInterfaces` no longer takes an interval.
