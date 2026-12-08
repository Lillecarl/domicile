---
"@domicile-desktop/test-ci-workflows": patch
---

Tests that a heartbeat `touch` still running when a `noisy` command ends cannot recreate its registration, so a measurement never waits on noise that has stopped.
