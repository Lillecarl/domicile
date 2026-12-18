---
"domicile": patch
"@domicile-desktop/system-network": major
---

`watch_devices` for `net` also hears global addresses and the IPv4 default
route added or removed.
`watchAddresses` rereads on those instead of every 5 seconds, and no longer
takes an interval.
