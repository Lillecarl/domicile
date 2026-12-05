---
"@domicile-desktop/app-history": patch
"@domicile-desktop/app-settings": patch
"@domicile-desktop/builder": patch
"@domicile-desktop/sdk-component-library": major
"@domicile-desktop/dev-shell": patch
"@domicile-desktop/manganese": patch
"@domicile-desktop/shell-simple": patch
"@domicile-desktop/shell-splash": patch
"@domicile-desktop/sdk-vite": major
---

`shellBuild` moved from `@domicile-desktop/component-library/vite-shell` to the
new `@domicile-desktop/sdk-vite` package, so the component library holds only
UI. The shells, apps and builder import it from there, and `shell-simple` uses
it instead of its own copy of the CSS plugin.
