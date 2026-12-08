---
"@domicile-desktop/test-ci-workflows": patch
---

Checks that every workflow line installing Playwright's apt packages runs right after `apt-sources.sh`, which writes the Ubuntu source some runners boot without.
