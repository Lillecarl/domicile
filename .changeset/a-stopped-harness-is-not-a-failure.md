---
"@domicile-desktop/test-harness-stories": patch
"@domicile-desktop/test-harness-popovers": patch
---

A Storybook harness stopped by SIGINT, SIGTERM or SIGHUP, as turbo stops its other tasks once one fails, dies of the signal rather than failing as though its page had closed.
