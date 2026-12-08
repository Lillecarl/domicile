---
"domicile": patch
"@domicile-desktop/app-host-electron": patch
---

An Electron app can send both ends of one `MessageChannelMain` away, one to a window and the other to a utility process, and the host relays between them, as VSCodium does to start its extension host. Before, the second end threw "a MessagePortMain goes elsewhere once".
