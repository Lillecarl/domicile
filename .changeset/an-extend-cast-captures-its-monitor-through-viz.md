---
"@domicile-desktop/sdk": minor
"@domicile-desktop/engine": minor
---

An Extend cast streams its own virtual monitor through viz instead of the ScreenCast portal, so its frames stay on the GPU. `engineCast` passes the monitor's output to `startCasting(id, silent, output)`, and a cast that names its output makes no portal claim. The engine waits up to 10 seconds for a new monitor to reach its screen, and a monitor that does not show in that time fails the cast with a reason.
