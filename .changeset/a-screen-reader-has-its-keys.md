---
"@domicile-desktop/engine": minor
"domicile": minor
"@domicile-desktop/sdk": patch
---

A screen reader's own commands, such as Orca's Insert+T, work in every window once `accessibility.screen_reader_keys` is on. It is off by default, because the reader then hears every key, passwords included. It hears nothing while the desktop is locked.
