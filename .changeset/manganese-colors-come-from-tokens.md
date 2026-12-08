---
"@domicile-desktop/manganese-bar": patch
"@domicile-desktop/manganese-bar-module-agents": patch
"@domicile-desktop/manganese-bar-module-gmail": patch
"@domicile-desktop/manganese-bar-module-google-messages": patch
"@domicile-desktop/manganese-bar-module-idle-inhibitor": patch
"@domicile-desktop/manganese-bar-module-network": patch
"@domicile-desktop/manganese-bar-module-sharing": patch
"@domicile-desktop/manganese-bar-module-workspace-switcher": patch
"@domicile-desktop/manganese-browser": patch
"@domicile-desktop/manganese-clipboard": patch
"@domicile-desktop/manganese-lock": patch
"@domicile-desktop/manganese-notifications": patch
"@domicile-desktop/manganese-page-requests": patch
"@domicile-desktop/manganese-portal-dialog": patch
"@domicile-desktop/manganese-portal-dialog-screenshot": patch
---

Colors, sizes and strokes come from the preset's tokens in place of inline
values, so a theme that changes a token changes them. Near-duplicate fills are
unified on one token, so some shift slightly:

- Bar items that are on use `fillOverPhotoOn`, and the current workspace's
  number `onPhotoInverse`.
- Hover, selected and resting fills use `fillSubtle` (5%), `fill` (8%),
  `fillSelected` (10%) and `fillHover` (14%), drawn from the element's own text
  color.
- The lock screen's pane uses `glass`, `glassEdge` and `glassSheen`, so it is
  lighter in the light theme.
- Focus rings in the page dialogs and the profile chip are the preset's.
