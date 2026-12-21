---
"domicile": minor
"@domicile-desktop/sdk": minor
"@domicile-desktop/sdk-component-library": minor
"@domicile-desktop/manganese-portal-dialog": minor
"@domicile-desktop/manganese-portal-dialog-screenshot": minor
---

A screenshot can be marked up before it's saved or copied: pen, highlighter,
arrows, boxes, circles, text and hiding (a solid box). **Mark up** in the picker draws on the
pick; **Select on screen** shows the tools beside the area. The shell answers
`PortalAnswer.ScreenshotMarkedUp(png, copy)` with the picture it drew.
`ToggleGroup` picks one of a few options. `RegionPicker` takes `markup`, a
layer drawn in the area and tools beside it.
