---
---

The security gate judges a pull request as merging it would land it: its head merged onto main's current tip. A branch made before main dropped or narrowed a policy entry is held to main's policy as it is now, not to the older copy it carries. A pull request that doesn't merge cleanly into main fails until main is merged into it. `approve` shows the same merge.
