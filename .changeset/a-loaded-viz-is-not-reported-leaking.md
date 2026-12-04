---
"domicile": patch
---

The compositor reports a copy of a window's frame that viz keeps only once viz has taken a newer frame and still holds it past the deadline, and reads the engine's pending events before judging any hold late. Before, a machine under load logged "viz kept a copy of this window's frame past the deadline" for frames viz had not yet replaced on screen, and a compositor that fell behind could take back client buffers viz had already released.
