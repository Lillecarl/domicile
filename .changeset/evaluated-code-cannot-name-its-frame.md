---
"@domicile-desktop/sandbox": patch
"domicile": patch
---

Code a package evaluates (`eval`, `Function`, a compartment it makes) is named as the package's own in a stack, so a `//# sourceURL` can no longer pass its uses off as another module's or a file outside the graph.
