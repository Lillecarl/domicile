---
"@domicile-desktop/sdk": patch
"@domicile-desktop/sdk-react": patch
"@domicile-desktop/sdk-vite": patch
"@domicile-desktop/system-audio": patch
"@domicile-desktop/system-backlight": patch
"@domicile-desktop/system-battery": patch
"@domicile-desktop/system-bluetooth": patch
"@domicile-desktop/system-media": patch
"@domicile-desktop/system-network": patch
---

The packages load in Node and type-check under TypeScript's `nodenext`: their
imports name each file in full, and `sdk-vite` ships JavaScript. Vite and Vitest
work under Node, not only Bun.
