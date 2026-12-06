---
"@domicile-desktop/engine": minor
"@domicile-desktop/sdk": minor
"domicile": minor
---

`browser.block_lists` is, unless set, every list uBlock Origin turns on by default: EasyList, EasyPrivacy and uBlock Origin's filters as before, plus uBlock Origin's Privacy, Badware risks, Quick fixes and Unbreak, and Peter Lowe's list. More ad networks' popups and ads are blocked, and scam and malware sites with them.

A block list's address can end in `#hosts-only`, for a list trusted only to name hosts to block: the engine reads its `||host^` rules and nothing else, not its exceptions, element rules, scriptlets, `$redirect` or `$csp`. Peter Lowe's list, a hosts list, is read that way.

The engine no longer crashes on a list rule that names a uBlock Origin entity, such as `$to=amazon.*`, which uBlock Origin's Privacy and Badware risks lists hold: it asked Chromium's registry about `amazon.*` as though it were a host. Nor does it crash on one that names an IP address, as `$to=1.2.3.4` does.
