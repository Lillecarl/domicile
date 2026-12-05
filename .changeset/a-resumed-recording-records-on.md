---
"domicile": patch
---

A screen recording that is paused and resumed keeps what is recorded after the resume, and stopping it finishes the file. A pause now leaves what is captured until the resume out of the file instead of pausing the pipeline, whose PipeWire frames kept their own timestamps and so waited out the pause after every resume.
