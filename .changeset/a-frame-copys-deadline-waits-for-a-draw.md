---
"domicile": patch
---

The compositor reports a copy of a window's frame that viz keeps only once the display has drawn after viz took a newer frame. Before, a machine under load could log "viz kept a copy of this window's frame past the deadline" for a frame the display still showed.
