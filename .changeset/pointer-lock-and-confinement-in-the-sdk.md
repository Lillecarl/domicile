---
"@domicile-desktop/sdk": minor
"@domicile-desktop/sdk-react": minor
"@domicile-desktop/manganese-window-management": major
"@domicile-desktop/manganese": patch
"@domicile-desktop/shell-simple": minor
---

Pointer lock and confinement come with the SDK. `followPointerLock`,
`lockFor` (`@domicile-desktop/sdk/pointer-lock`) and `confinementAsk`,
`confinementBoxes` (`@domicile-desktop/sdk/pointer-confinement`) grant them to
the window with the keyboard, whose client asked. `usePointerLock` and
`usePointerConfinement` are in `@domicile-desktop/sdk-react/pointer-lock` and
`@domicile-desktop/sdk-react/pointer-confinement`;
`@domicile-desktop/manganese-window-management/usePointerLock` is gone. The
simple shell locks and confines the pointer for games and VM viewers.
