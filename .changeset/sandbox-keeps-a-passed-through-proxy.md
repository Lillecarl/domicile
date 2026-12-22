---
"domicile": patch
"@domicile-desktop/sandbox": patch
---

The runtime sandbox no longer counts a proxy variable a child inherits unchanged from the host's own environment as reaching any address: the proxy the user set, which the host already uses, adds no reach when it's passed through. An Electron app's utility process (as VSCodium starts one) no longer dies when `HTTPS_PROXY` is set. A proxy the host doesn't hold, a changed value, or one carried in the variable's key is still counted.
