---
"@domicile-desktop/engine": patch
"@domicile-desktop/sdk": patch
"domicile": patch
---

The engine's names for what a `<webview>` reports and takes (security levels,
crash reasons, page failures, file chooser modes, context menu actions,
permissions, prompts, pickers, sign-in steps, dialogs and more) are generated
from the SDK's lists, so the two can no longer disagree.
