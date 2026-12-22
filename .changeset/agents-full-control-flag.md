---
"domicile": patch
"@domicile-desktop/sdk": patch
"@domicile-desktop/manganese-bar-module-agents": patch
---

`domicile --agents-full-control` lets every agent that asks in with full
control, with no dialog, for a desk nobody can answer it on. Only the command
line that starts the desk sets it. The launcher warns, the compositor logs each
agent it lets in this way, the SDK reads it as `portals.agentsFullControl`, and
manganese's bar shows an outlined "Agents: full control" pill the whole time.
Stopping any agent ends it until the desktop restarts.
