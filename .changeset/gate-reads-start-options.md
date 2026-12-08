---
---

The security gate reads `{}` for a start that could run another file than the program it names: options with a second `cmd`, a spread or built key, an `env` that sets any variable (`PATH`, `LD_PRELOAD`), a `shell`, or a `cwd` for a program path that isn't absolute; an `exec` string or `Bun.$` command a shell would read more into than its words, or whose first word is a builtin that runs the rest (`eval`, `.`, `exec`); or a `Bun.$` command given settings, on the command or on `$` itself. A write to `import.meta.env` reads as code, like one to `process.env`.
