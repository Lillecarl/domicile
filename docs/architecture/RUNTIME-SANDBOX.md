# Runtime sandbox

The [package policy](../PACKAGE-POLICY.md) gate reads what code could do. The
runtime sandbox makes the running code match: each package runs in its own
[SES](https://github.com/endojs/endo/tree/master/packages/ses) compartment, so
a later step can hand each one only what its policy lists.

## Where it runs

Bun processes the distro starts: the builder, and the Electron app host with
its file chooser, safe-storage and utility-process children.

- **Build time** (`distro/stage.sh`): `platform/core/sandbox/src/compile.ts`
  walks each entry's imports and writes `sandbox-graph.json` at the workspace
  root: every module, compiled (TypeScript by Bun's transpiler, then a
  `ModuleSource` or CommonJS wrapper), its package, and how each import
  resolves.
- **Run time**: the distro wrappers start Bun with
  `--preload=…/platform/core/sandbox/src/loader.ts`, kept in `BUN_OPTIONS` so
  children inherit it. The loader locks down the intrinsics and runs the entry
  from the graph, one compartment per package. Bun's own load of the entry is
  left empty.
- A process whose entry isn't in the graph (an Electron app's own Bun
  scripts, `bun -e`) runs as Bun runs it.

## What a compartment gets

For now, all of the host's globals (`process`, `Bun`, `fetch`, …) plus the
real `Date` and `Math`: the same powers as before, behind frozen intrinsics.
Report mode, then refuse mode, narrow these to each package's policy.

Not loaded through a compartment: built-in modules, native addons, and
modules missing from the graph (Bun's own `import`/`require`).

## Limits

SES can't run some code, so the build refuses it:

- Top-level `await` in a sandboxed module. Entries end with `.catch(…)`
  instead.
- Import attributes (`with { type: … }`), which can change a file's loader.
- A file that is neither code (`.js`, `.ts` and the like) nor data Bun parses
  (`.json`, `.jsonc`, `.toml`, `.yaml`, `.txt`). Data never runs as code, as
  the security gate, which doesn't read those files, counts on.
- `import(`, `import.`, `eval(` and HTML comments anywhere in the text. The
  build escapes them in strings, regexes and templates, and blanks comments.

Known differences from plain Bun, besides frozen built-ins:

- CommonJS runs in strict mode.
- `require` of an ES module in an import cycle throws.
- A compiled module's function text is Babel's printing of it (spacing may
  differ), with `import.meta` and `import(` as written.
- `Error.prepareStackTrace` and `Error.stackTraceLimit` do nothing.
- No `import.meta.env` or `require.cache`.

## Testing a sandboxed entry

`sandboxedEnv(root, entries)` (`@domicile-desktop/sandbox/sandboxed-env`)
compiles a graph for a test and returns the `BUN_OPTIONS` that run a spawned
Bun process in it.
