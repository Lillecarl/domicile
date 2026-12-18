---
"@domicile-desktop/engine": patch
"domicile": patch
---

Sound and video start at once while a cast to a TV captures the desk's sound. The engine's audio thread waited for PulseAudio to wake it after listing the sinks to mute, which could take minutes, and every page's playback waited behind it.
