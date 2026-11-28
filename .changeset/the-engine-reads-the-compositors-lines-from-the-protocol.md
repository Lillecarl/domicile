---
"@domicile-desktop/sdk": patch
"@domicile-desktop/engine": patch
"domicile": patch
---

The engine reads the compositor's lines with a reader generated from the compositor's protocol, so the two cannot disagree on a line's shape. A malformed line is now dropped whole and logged, where one bad entry in a list used to be skipped quietly.
