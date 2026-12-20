---
"domicile": patch
"@domicile-desktop/sandbox": patch
---

The runtime sandbox checks a proxy variable (any scheme's `*_proxy`, `CURL_HOME`, `WGETRC` and the like) in a started program's environment as endpoint `{}`, as it does one set in `process.env`, and a package manager's settings (`npm_config_*`, `YARN_*`) as programs `{}`.
