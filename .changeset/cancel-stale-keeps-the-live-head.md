---
"@domicile-desktop/test-ci-workflows": patch
---

Tests that engine-cancel-stale.yml keeps the runs for the branch's head as it is now, not the push event's head, so two quick pushes never cancel the newest engine build.
