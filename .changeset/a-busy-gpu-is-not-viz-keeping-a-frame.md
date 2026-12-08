---
"domicile": patch
---

A window's frame viz gave back is no longer reported as kept, or taken back from viz, while the GPU still reads it. The engine now says when viz gives a buffer back (`returned`), apart from when its GPU reads end (`released`), and a busy GPU took long enough between the two to look like viz keeping the frame.
