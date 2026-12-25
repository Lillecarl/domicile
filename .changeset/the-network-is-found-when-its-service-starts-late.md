---
"@domicile-desktop/system-network": patch
"domicile": patch
---

`watchNetwork` looks again when NetworkManager, iwd or wpa_supplicant starts. With none running yet, as at login, it waited for NetworkManager only.
