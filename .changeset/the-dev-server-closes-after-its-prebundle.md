---
"@domicile-desktop/builder": patch
---

Stopping the dev server while Vite is prebundling waits for the prebundle to finish, so it no longer fails with "Failed to write file".
