# Runtime sandbox

The [package policy](../PACKAGE-POLICY.md) gate reads what code could do. The
runtime sandbox makes the running code match: each file of Domicile's own
packages, and each dependency, runs in its own
[SES](https://github.com/endojs/endo/tree/master/packages/ses) compartment,
which gets only what its policy lists.

## Where it runs

Bun processes the distro starts: the builder, and the Electron app host with
its file chooser, safe-storage and utility-process children.

- **Build time** (`distro/stage.sh`): `platform/core/sandbox/src/compile.ts`
  walks each entry's imports and writes `sandbox-graph.json` at the workspace
  root: every module, compiled (TypeScript by Bun's transpiler, then a
  `ModuleSource` or CommonJS wrapper), its package, and how each import
  resolves; and each package's grants.
- **Run time**: the distro wrappers start Bun with
  `--preload=…/platform/core/sandbox/src/loader.ts`, kept in `BUN_OPTIONS` so
  children inherit it. The loader locks down the intrinsics and runs the entry
  from the graph, in its compartments. Bun's own load of the entry is
  left empty.
- A process whose entry isn't in the graph (an Electron app's own Bun
  scripts, `bun -e`) runs as Bun runs it.

## Compartments

- Each file of the tree's own packages has its own, with what its package's
  [policy](../PACKAGE-POLICY.md) grants that file.
- Each dependency has one for all its files, with what the tree's packages
  grant it by name in their policies' `dependencies`, wherever it runs:
  those the entries reach through the tree's own files, never one only a
  dependency imports. Its
  name is the folder Bun's install put it in,
  `node_modules/.bun/<name>@<version>/node_modules/<name>`; a package anywhere
  else (one a dependency carries in its own `node_modules`, an npm alias, a
  hoisted install) gets no grants.

A compartment gets the real `Date` and `Math`, behind frozen intrinsics, and
the host's globals Bun adds: those that reach nothing a policy names as they
are, and any other checked as `eval` when used (`ShadowRealm`, `postMessage`,
one a Bun upgrade adds). `global` and `self` are its own global object, and
`addEventListener` and `dispatchEvent` work on an object of its own. A
checked class's prototype (a host global's, `Bun`'s, or a built-in module's
that a policy names) has no `constructor` to reach it by, a `process`
listener's `this` is the compartment's `process`, and a member the sandbox
checks can't be replaced. A checked object's symbol-keyed members (but the
language's own, `Symbol.iterator` say) are checked as the object is. What the checks themselves call (`Bun.which`,
`URL`'s getters, stderr) is taken before any package runs. Each use
of what a policy names is checked against its grants:

- `env`: a variable read, tested for, described, set or deleted. Listing them
  lists only granted ones, unless `{}` is granted. `process.env` shows nothing
  else when inspected; `process.report`, `process.loadEnvFile`, and Bun's
  clients that read their own (`Bun.sql`, `Bun.redis`, `Bun.s3`) count as
  `{}`.
- `programs`: what `Bun.spawn`, `Bun.$` and `child_process` start.
  - A name is pinned to its file on `PATH` as the sandbox started, so neither
    a `PATH` nor a working directory set later can swap it; the program sees
    the name it was started by. A path, or a name not on that `PATH`, is
    `{}`.
  - A shell command (`exec`, `shell: true`, `Bun.$`) starts its first word
    only when it is words alone on one line, and `Bun.$`'s values strings, numbers or
    lists of them; anything else (`&&`, quotes, `$`, a raw value, a shell of
    the caller's own) is `{}`. So is an environment for the child that sets
    `LD_*`, `DYLD_*` or `GCONV_PATH`.
  - Arguments are copied before they are checked, so what was checked runs.
- `network`: `fetch`, `WebSocket`, Bun's sockets, servers, SQL, Redis and S3,
  and a network module's members, when used.
  - `fetch` (`Bun.fetch`, `fetch.preconnect`), `WebSocket` and `http`/`https`
    requests reach only this machine (loopback, a Unix socket) and the
    `fetched` endpoints of the file, checked on the copy they send: the URL,
    a proxy, `unix`, `socketPath`. A URL is checked as the URL parser reads it.
    `fetch` follows redirects itself, to http and https only, checking each
    address first. An S3 URL or `s3` option (and `Bun.file`'s) is `{}`, and
    reads `env` `{}`. An `http` request with no agent gets the
    module's default agent as it was at startup, and its port is set to the
    one checked. One whose agent, lookup, connection or default port the
    caller picks is `{}`. A `{}` in an endpoint stands for one host label or
    path segment.
  - Sockets and other clients (`net`, `tls`, `dgram`, `dns`, `http2`,
    `_http_client`, `ws`, `undici`, `Bun.connect`, SQL, Redis, S3), and raw
    bytes written to a checked request's connection (`_writeRaw`),
    reach any address: endpoints don't bind them. The kernel backstop's
    per-process egress allowlist does.
- `eval`: the compartment's `eval`, `Function` and `Compartment`, `Worker`,
  Bun's members no rule clears, any other built-in module's members (`vm`,
  `bun:ffi`, `module`), a native addon, and a module outside the graph (a file, or code a
  `data:` or `blob:` specifier holds), which Bun loads outside every
  compartment. Each of these but the compartment's
  own evaluators runs code outside every check, so an `eval` grant holds the
  whole process's authority.

`module`'s `createRequire` gives the compartment's own `require`, and the build
follows what such a `require` loads by a written-out name, so a bundle's
`require` shim loads through the graph too.

### Report mode

For now a use its grants don't cover still happens, and is reported once per
compartment: on stderr, `domicile-sandbox: report: <who> uses <kind> <name>`,
and as a JSON line in the file `DOMICILE_SANDBOX_REPORT` names. An `env` report
goes only to that file, since refuse mode will read the variable as unset.
Reports go to the file first and never throw into the code that made the
use. Stderr is the sandbox's own descriptor where it can reopen it (a pipe,
terminal or file), else descriptor 2. A package can close either (files
aren't covered), which loses only the stderr line, and none is written once
the descriptor is another file.
The Electron host's and the builder's integration tests fail on any report.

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

Not covered here:

- Files. Policies don't name them, so `fs` and `Bun.file` reach any file
  the process can, `/proc/self/environ` (every variable) and
  `/proc/self/mem` (native code) among them. The kernel backstop denies
  those two.
- Objects the compartments share: the host's globals past the language's
  (`Buffer`, `URL`) and built-in modules' members aren't frozen, since
  libraries patch them, so one compartment can change what another calls;
  and a harmless module's class can lead to a checked one (`tty.ReadStream`
  extends `net.Socket`). Refuse mode needs that closed.
- What a started program does, and the environment it inherits.
- Variables the harmless built-ins read themselves: `os.homedir()` (`HOME`),
  `os.tmpdir()` (`TMPDIR`) and `Bun.which` (`PATH`).

Known differences from plain Bun, besides frozen built-ins:

- Each file of the tree's own packages has its own global object, and each
  dependency one for all its files. The global object's event listeners
  are its own too.
- A started program's first argument is its full path (`argv0` keeps the
  name where the call takes it).
- CommonJS runs in strict mode.
- `require` of an ES module in an import cycle throws.
- A compiled module's function text is Babel's printing of it (spacing may
  differ), with `import.meta` and `import(` as written.
- `Error.prepareStackTrace` and `Error.stackTraceLimit` do nothing.
- No `import.meta.env` or `require.cache`.
- `structuredClone(process.env)` throws; spread it instead.
- A child process starts once (`ChildProcess#spawn` again throws), and an
  `http` request's `path` can't change once it is made; a request head set
  as `_header` for another path or host, or a `Host` header that names
  another host than the URL's, is `{}`.

## Testing a sandboxed entry

`sandboxedEnv(root, entries)` (`@domicile-desktop/sandbox/sandboxed-env`)
compiles a graph for a test and returns the `BUN_OPTIONS` that run a spawned
Bun process in it.
