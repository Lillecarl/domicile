---
"@domicile-desktop/engine": patch
"domicile": patch
---

`tabs.group` on a desk answers group ids from 1, as Chrome does: Claude in
Chrome took the first group's id, 0, as a failure.
