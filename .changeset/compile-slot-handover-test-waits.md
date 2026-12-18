---
"@domicile-desktop/test-ci-workflows": patch
---

The compile-slot handover test waits for the waiter to log each holder instead of sleeping, so a slow runner no longer fails it.
