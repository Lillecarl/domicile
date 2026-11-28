---
"@domicile-desktop/sdk": patch
---

`shell-wire-enums.ts` exports `pointerConstraintSchema`, the pointer constraints a client can ask for, generated from the protocol. It is a file of its own so the engine's layer, which bundles `wire-enums.ts`, does not change.
