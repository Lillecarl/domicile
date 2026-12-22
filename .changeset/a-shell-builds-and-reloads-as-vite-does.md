---
"@domicile-desktop/builder": patch
"@domicile-desktop/sdk-component-library": patch
"@domicile-desktop/sdk-react": patch
"@domicile-desktop/sdk-vite": patch
---

`domicile dev` keeps updating a page left open past 30 seconds, after an edit
to its `vite.config`, and once an edit that broke its entry is fixed. A built shell finds
the images and fonts its CSS names, loads modules with their own CSS late, and
has a source map with the right lines. The builder takes packages from every
dependency group, follows the imports Vite does, and rebuilds when a file a
stylesheet or worker URL names changes.

`Field`'s error no longer takes focus from its control, a disabled or
read-only `Input` and `Textarea` can't be cleared, `Menu` takes mnemonics,
`Switch` labels the `id` it is given, and `Autocomplete` takes a
`defaultValue`.
