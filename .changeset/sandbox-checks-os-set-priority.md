---
"domicile": patch
"@domicile-desktop/sandbox": patch
---

The runtime sandbox checks `os.setPriority` as `native`: it lowers any process the user owns. A getter or setter a package defines on a checked built-in is called on the checked object, never the raw one.
