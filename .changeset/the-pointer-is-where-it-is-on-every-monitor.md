---
"@domicile-desktop/engine": patch
"domicile": patch
---

On a desk whose page is on a monitor other than the first, the engine knows where the pointer is. It was off by the monitor's place, which drew it in the wrong place in casts and recordings, and misled `pointerPosition` and `watchPointer`, pointer warps, and an agent's check for the window you are using.
