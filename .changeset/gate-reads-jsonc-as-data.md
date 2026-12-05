---
---

The security gate reads `Bun.JSONC` as the parser it is, like `Bun.TOML` and `Bun.YAML`, and reads any of Bun's harmless members handed on (`const J = Bun.JSONC`) as code, since every file shares it.
