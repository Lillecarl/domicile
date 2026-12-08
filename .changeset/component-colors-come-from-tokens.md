---
"@domicile-desktop/sdk-component-library": minor
---

The preset adds the color tokens `accentTint`, `fillSelected`, `fillSubtle`,
`fillOverPhotoOn`, `glass`, `glassEdge`, `glassSheen` and `onPhotoInverse`,
and the font sizes `overline`, which `panelOverline` uses, and `badge`.
Components draw these and the other tokens in place of inline values, so a
theme that changes a token changes them. Near-duplicate values are unified on
one token, so some fills shift slightly:

- Hover and selection fills use `fillSubtle` (5%), `fill` (8%), `fillHover`
  (14%) and `fillSelected` (10%), drawn from the element's own text color, so
  a muted row's fill is muted too.
- Selected accent washes in `ChoiceRow` and `LevelToast` use `accentTint`
  (16%).
- `Toaster` and `LevelToast` borders use `glassEdge` (16%), and `FilePicker`'s
  panel uses `glass`.
- Soft text in `ChoiceRow` and `Accordion` uses `textSoft` in place of
  `opacity: 0.75`.
