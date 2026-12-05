---
"@domicile-desktop/engine": patch
"domicile": patch
---

An agent's `screenshot` blacks out all a `data-domicile-private` mark draws,
its descendants, shadows and outlines included, so a private tab's profile dot
no longer peeks out, and no longer blacks out a mark that isn't drawn, such as
a tooltip mounted unseen in the corner.
