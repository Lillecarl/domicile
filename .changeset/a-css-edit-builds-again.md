---
"@domicile-desktop/builder": patch
"domicile": patch
---

Editing a file a shell's or config's CSS names with `@import` or `url()` builds it again, a build that failed partway is never loaded from the cache, and builds leave no `domicile-config-*` directories in the temporary directory.
