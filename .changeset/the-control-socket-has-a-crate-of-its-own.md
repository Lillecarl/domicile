---
"domicile": patch
---

The control socket's requests, responses and client move out of `domicile-launch` into a crate of their own, `domicile-control`, so the programs that ask a running desktop no longer depend on the code that answers it.
