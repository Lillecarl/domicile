---
"@domicile-desktop/test-security": patch
---

The security gate counts a C++ `#include` of a file it does not read as C++ (`#include "logo.png"`, a path a macro gives) as native code a policy must list.
