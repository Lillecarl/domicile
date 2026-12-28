---
"@domicile-desktop/engine": patch
"domicile": patch
---

An agent's screenshot and `domicile screenshot --hide-private` black out only the private window, not everything from the screen's top left corner to its address bar. What an element marked `data-domicile-private` hides with `clip-path: inset(50%)`, as component libraries hide a form's input, covers nothing.
