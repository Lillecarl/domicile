---
"@domicile-desktop/sdk": minor
"@domicile-desktop/engine": patch
"@domicile-desktop/manganese-window-management": minor
"@domicile-desktop/test-harness-e2e": patch
"domicile": minor
---

A shell command an agent sends names the agent's seat (`onCommand(args, window, agent)`), and `ShellCommandHelp.agent` marks a command an agent runs on its own desk. In manganese, an agent's `workspace <name>` makes that workspace the agent's own: every window it opens opens there, and no screen changes.
