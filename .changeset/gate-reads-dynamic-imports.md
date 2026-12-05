---
---

The security gate reads `child_process`, `cluster`, `process` and `bun` however they are reached (`import()`, `require`, a re-export, `Reflect`), code the reader cannot see (`bun:ffi`, `bun:sqlite`, `node:sqlite`, `node:inspector`, `node:vm`, `node:module`, `node:wasi`, `.node` addons, `Bun.plugin`, `Function` through any function's `.constructor`, import attributes that run a file as code, `import.meta.require`, `process.dlopen`, `process.binding`), `process.execve`, the global object handed on whole, and any member reached by a name built from parts.
