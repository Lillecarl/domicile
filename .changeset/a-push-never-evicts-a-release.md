---
---

A push to main no longer evicts a pending release or dry run of
publish-packages.yml, a push's alpha skips npm while a release is queued or
running, and a dry run's package build no longer evicts a release's.
