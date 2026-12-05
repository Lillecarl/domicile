---
---

The security gate reads `bun` or `process` imported whole under the global's own name (`import Bun from "bun"`) as the global, and reads `env` and `$` off `bun` imported under any name.
