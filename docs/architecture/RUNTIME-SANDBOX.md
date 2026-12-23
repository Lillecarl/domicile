# Runtime sandbox

The [package policy](../PACKAGE-POLICY.md) gate reads what code could do. The
runtime sandbox makes the running code match: each file of Domicile's own
packages, and each dependency, runs in its own
[SES](https://github.com/endojs/endo/tree/master/packages/ses) compartment,
which gets only what its policy lists.

## Where it runs

Processes the distro starts: the builder, on Bun, and the Electron app host,
on Node, with its file chooser, safe-storage and utility-process children.

- **Build time** (`distro/stage.sh`): `platform/core/sandbox/src/compile.ts`
  walks each entry's imports and writes its graph to
  `sandbox-graphs/<entry>.json` at the workspace root: every module the entry
  reaches, compiled (TypeScript by Bun's transpiler, then a `ModuleSource` or
  CommonJS wrapper), its package, and how each import resolves; and each
  package's grants. A graph per entry keeps each process to its own modules:
  an Electron app's processes don't hold the builder's Vite.
- **Run time**: the builder's wrapper starts Bun with
  `--preload=…/platform/core/sandbox/src/loader.ts`, kept in `BUN_OPTIONS` so
  children inherit it. The loader locks down the intrinsics and runs the entry
  from its graph, in its compartments. Bun's own load of the entry is
  left empty.
- Under Node (the Electron host), the loader is
  `node --import=…/platform/core/sandbox/dist/loader.js` instead, and a
  `node:module` load hook leaves the entry empty. The build writes the loader
  and the files it imports as JavaScript (`compile-runtime.ts`): a `.ts` file
  would load Node's TypeScript stripper, about 11 MiB per process. It runs on
  the main thread only. Nothing carries it to a child: the host starts its
  own with the Node options it copied at start
  (`platform/app-runtimes/electron/src/host-node-args.ts`), since the app
  may change `process.execArgv`. A child started without them runs
  unsandboxed.
- A process whose entry has no graph (an Electron app's own scripts,
  `bun -e`) runs as Bun runs it.

## Native programs

Compartments hold JavaScript only. A native program that doesn't need the
network, or to start programs, drops them with
`domicile_drop_privileges::drop_privileges` once it has loaded its drivers and
plugins. It installs a system call filter (seccomp) on every thread, which
nothing takes off.

- **Refused**, with `EPERM`: sockets other than Unix and netlink ones, running
  a program, and the calls that reach either another way (`ptrace` and its
  like, io_uring, another architecture's call numbers). A program that only
  answers drops `connect` too, so it can't point a connection it holds at a new
  address.
- **Not limited**: files and Unix sockets, which are enough to have something
  else start a program, such as the session bus. Nor `/proc/<pid>/mem` of the
  user's other processes, where the kernel would allow `ptrace`.
- **Not the compositor**: it starts the user's apps, which would inherit the
  filter.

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
  hoisted install) gets no grants. A dependency that loads one of the tree's
  own files (`../../../app/helper.ts`, a `createRequire` from one) uses
  `loadsCode` named for that file; finding one or reading its JSON doesn't.

### The membrane

Every host object (a global past the language's, a built-in module, what
their members and calls give) reaches a compartment wrapped, and every
compartment object reaches the host wrapped, both ways through one membrane
all compartments share, so identity and `instanceof` hold across files.

- A host object reachable from the host's own (a global, a module, what is
  read from one, any prototype) is shared: a write to it is `patchesShared`, for the
  innermost sandboxed module on the stack, since every compartment calling it
  would run what was written. So is a language method that changes one's
  data (`Map.prototype.set` on a shared map), a write to one as another's
  receiver, a module's or a class's own setter (`defaultMaxListeners`)
  whatever it's set on, and `util.inherits` and `util._extend` on one or on
  what they read off what they're given (`ctor.prototype`), which run on the
  compartment's view of it. An object a call
  made is the caller's to change.
  - A class, a class's prototype and a data member a prototype holds are
    shared however they're reached (`new URL(…).constructor`); so are a
    shared object's members, before a call's result can reach them.
- The language's intrinsics, as lockdown froze them, pass as they are, but
  a function (and `Reflect`, `Atomics`) a compartment hands the host is a
  stand-in, so what the host calls it with reaches its checks. One read
  from a host object runs on what the compartment gave it, as it is, unless
  it's a method of the host object it's called on (`map.set`), and reaches
  the host back as a stand-in.
- `Buffer` is hardened. Binary data with the language's or `Buffer`'s own
  prototype reaches the other side as a new view of the same bytes that
  can't gain members, and an array buffer as it is, made unable to gain
  any. Other binary data is wrapped, as any object. A compartment's `RegExp`
  or `Date` reaches the host as a copy. Each comes back as itself.
- A promise becomes the other side's own, made by the language's `Promise`,
  of the result wrapped.
- Arrays, and for native code plain objects too, reach the host as copies
  (functions and the like in them wrapped): native code reads them without a
  proxy's traps. A getter or setter keeps an object from being copied.
- What structured-clones its first argument (`structuredClone`, `postMessage`,
  `v8.serialize`, a child's `send`) gets it as the data a clone reads, made
  again, with wrappers and stand-ins in it as what they stand for: a clone
  refuses a proxy.
- What only formats what it's given (the console, `util.inspect`,
  `util.format`, `Bun.inspect`) gets a compartment's objects as they are, so
  it shows them; `util.inspect` and what it and Bun's formatter hand an object's
  own inspector are hardened, and the options a compartment gives one are
  copied, primitives alone.
- `async_hooks`' `createHook` and `executionAsyncResource`, and subscribing to
  a diagnostics channel (Bun publishes each `http` request on its own) or
  making one (`new Channel` takes its name's place), are `eval`: they hand a
  listener every compartment's objects. A channel is a shared host object.
- Setting `Buffer.poolSize`, which lockdown would freeze (VSCodium's main sets
  it), is `patchesShared`: every compartment shares it. A file run outside
  the graph, its loading already `loadsCode`, sets it unreported with its
  own code, not through native code that could be running a compartment's
  function. That file's own function runs with its authority even when a
  package calls it (`.then(main.setPool)`). The `fs` packages get is
  checked even there: such a file loads the real one.
- A use the stack names no module for runs as whoever's code is innermost: a
  function with no frame of its own (native code, a proxy, the sandbox's
  traps, lockdown's setters) bound (`Reflect.set.bind(…)`) as the file that
  bound it, or handed to the host (a listener, a timer's) as the file that
  handed it (so the host holds one function for each file handing it:
  a native remover (`EventTarget`'s, `process`'s own) removes each, whichever
  file removes it, so one call removes each file's copy where plain Bun
  removes one; a JavaScript one (an emitter's, a stream's, a port's) removes
  only the remover's own, since it hands what it removes on, where another
  file's would run as that file; `process.listeners()` lists each as added),
  and a module's frames by its path
  (never one only awaiting what runs), read from the engine's call sites,
  never a stack's text. Tail calls keep their callers' frames
  (`BUN_JSC_useTailCalls=0`, set by the wrappers): the loader refuses to
  start without it.
- Code a compartment evaluates (`eval`, `Function`, and what any
  compartment it makes evaluates or loads as a module) is named as one of
  that compartment's files: a transform appends the file's `//# sourceURL`,
  and a stack takes the last one, so code can't name itself as another
  module. `evaluate`'s `__moduleShimLexicals__`, with which SES skips the
  transforms, is refused, and a CommonJS module runs only in its own
  compartment, never one another names it in (`{ source: file }`).

A compartment gets the real `Date` and `Math`, behind frozen intrinsics, and
the host's globals Bun adds: those that reach nothing a policy names as they
are, and any other checked as `eval` when used (`ShadowRealm`, `postMessage`,
one a Bun upgrade adds), each made the first time its code reads or sets it (until then an accessor on its global object, so `Object.seal(globalThis)` leaves an unread one read-only). `global` and `self` are its own global object, and
`addEventListener` and `dispatchEvent` work on an object of its own. A
checked class's prototype (a host global's, `Bun`'s, or a built-in module's
that a policy names) has no `constructor` to reach it by (Node's HTTP client
alone can make an `Agent` by its own, for `agent: false`), a `process`
listener's `this` is the compartment's `process`, and a member the sandbox
checks can't be replaced. A checked object's symbol-keyed members (but the
language's own, `Symbol.iterator` say) are checked as the object is. What the checks themselves call (the `PATH`
lookup's file checks, `URL`'s getters, stderr) is taken before any package runs. Each use
of what a policy names is checked against its grants:

- `env`: a variable read, tested for, described, set or deleted. Listing them
  lists only granted ones, unless `{}` is granted. `process.env` shows nothing
  else when inspected (which counts as listing them); a key no variable has
  that an ordinary object answers (`hasOwnProperty`, `then`, `toJSON`) is
  unchecked; `process.report`, `process.loadEnvFile`, and Bun's
  clients that read their own (`Bun.sql`, `Bun.redis`, `Bun.s3`) count as
  `{}`.
- `programs`: what `Bun.spawn`, `Bun.$` and `child_process` start.
  - A name is pinned to its file on `PATH` as the sandbox started, so neither
    a `PATH` nor a working directory set later can swap it; the program sees
    the name it was started by. A path, or a name not on that `PATH`, is
    `{}`. A relative folder on that `PATH` is skipped, since it names another
    folder in each working directory.
  - A shell command (`exec`, `shell: true`, `Bun.$`) starts its first word
    only when it is words alone on one line, and `Bun.$`'s values strings, numbers or
    lists of them; anything else (`&&`, quotes, `$`, a raw value, a shell of
    the caller's own) is `{}`. So is an environment for the child, or a
    change to `env`, that sets a variable that runs code: the loader's
    (`LD_*`, `DYLD_*`, `GCONV_PATH`), a shell's (`BASH_FUNC_*`, `SHELLOPTS`,
    `PS4`, `BASH_ENV`, `ENV`), a runtime's or tool's (`BUN_*`, `NODE_*`,
    `PERL*`, `PYTHON*`, `JAVA_TOOL_OPTIONS`, `GIT_*`, `LESSOPEN`, `EDITOR`,
    `SSH_ASKPASS`; `LOADER_VARIABLE` in `endowments.ts`), a build tool's
    or package index's (`CARGO_*`, `RUSTC_WRAPPER`, `GOFLAGS`, `GOPROXY`,
    `PIP_*`, `UV_*`), a package manager's settings (`npm_config_*`,
    `YARN_*`, any case), and
    `process.loadEnvFile`.
  - An environment for the child that sets a proxy (any scheme's `*_proxy`,
    `SOCKS_SERVER`, `GLOBAL_AGENT_*`, curl's and wget's config file:
    `CURL_HOME`, `WGETRC`; `PROXY_VARIABLE`) reads endpoint `{}`, as setting
    one in `env` does: the child sends its requests through it.
  - A start that may hand the child every variable reads `env` `{}`: no
    `env` (or a falsy one: `child_process` takes `env || process.env`),
    `fork`, `cluster`, `process.execve`, `Bun.openInEditor`, a `Worker`, and
    every `Bun.$` command (its environment is set after it is made) and
    `$.Shell`. Give a started program an explicit `env`.
  - Arguments are copied before they are checked, so what was checked runs.
- `network`: `fetch`, `WebSocket`, Bun's sockets, servers, SQL, Redis and S3,
  and a network module's members, when used.
  - `fetch` (`Bun.fetch`, `fetch.preconnect`), `WebSocket` and `http`/`https`
    requests reach only this machine (loopback, a Unix socket) and the
    `fetched` endpoints of the file, checked on the copy they send: the URL,
    a proxy, `unix`, `socketPath`. A URL is checked as the URL parser reads it.
    `fetch` follows redirects itself, to http and https only, checking each
    address first. An `EventSource` follows them unchecked, so it is `{}`,
    which no grant covers. An S3 URL or `s3` option (and `Bun.file`'s) is
    `{}`, and reads `env` `{}`. An `http` request with no agent gets the
    module's default agent as it was at startup, and its port is set to the
    one checked. One whose agent, lookup, connection or default port the
    caller picks is `{}`. A `{}` in an endpoint stands for one host label or
    path segment.
  - An Electron app's own requests aren't the host's: they go out with the
    app's realm's `fetch` and `WebSocket`, unchecked, as the app could send
    them itself (`host-hand-offs.ts`).
  - Sockets and other clients (`net`, `tls`, `dgram`, `dns`, `http2`,
    `_http_client`, `ws`, `undici`, `Bun.connect`, SQL, Redis, S3), and raw
    bytes written to a checked request's connection (`_writeRaw`),
    reach any address: endpoints don't bind them. The kernel backstop's
    per-process egress allowlist does.
- The code lists, each use filed under the one the gate files the same use
  under (one file's entry in a list grants it only that list's uses; a
  dependency's `eval` grants all of them):
  - `eval`: the compartment's `eval`, `Function` and `Compartment`, `vm`,
    `repl`, an async hook, a diagnostics channel subscribed to or made (see
    the membrane), and a host global no rule clears (`ShadowRealm`).
  - `loadsCode`: a module outside the graph (a file, or code a `data:` or
    `blob:` specifier holds), which Bun loads outside every compartment,
    `module`'s loaders, Bun's bundler (`build`, `plugin`, `Transpiler`), and a
    tree file a dependency loads.
    Once loaded, such a module holds whole authority, as does, on Node (the
    Electron host's), each module it loads natively; on Bun, one of those is
    checked as from outside the graph. So does every file of the package it is
    in (the closest directory above it with a `package.json`, unless that
    holds the workspace or is in it), which an app may load past the resolver.
  - `native`: a native addon, `bun:ffi` and the other native modules,
    `process.dlopen` and `binding`, `process.kill` (which signals any
    process the user owns), and Bun's and `process`'s members no rule
    clears.
    - A process file `fs` or `fs/promises` reads or writes by name: one
      under `/proc` (any process filesystem), which holds every variable
      (`environ`) and the process's memory (`mem`).
      - Each file a member opens by name is checked once opened, by the
        filesystem it's on, then the call is given a path to that very file
        (`/proc/self/fd/<n>`, which an error then names), so no link or
        rename swapped in after the check reaches it. A new file is made in
        its checked folder, never through a link by its name.
      - Its name is checked too, every link resolved: one into
        `/proc/self/fd/<n>` reopens a file the host holds (a pipe, a deleted
        file). Once opened, a file its own name doesn't reach, and a pipe,
        socket or anonymous file, is refused: only such a link reaches one.
        So `/dev/stdin` on a pipe is refused; `readFileSync(0)` isn't. A
        file its name stops reaching is opened again a few times first,
        since another program may just have replaced it.
      - Through a link to a missing file, a write makes the file it names.
      - A file handle (`fs/promises`) is given as its descriptor.
      - Every compartment gets one checked `fs`, also wherever it would
        reach the real one (a stream holds it): its streams open through it,
        whatever path they're later given. A stream opening on its own (once
        made) is checked as a file outside the graph's.
      - Members that reach no file's content by name (`stat`, `rename`) are
        as they are; those that take a descriptor refuse one a pin holds,
        as a `FileHandle`'s methods do (`close` closes whatever its own
        `kFd` says, so one that isn't plainly its own is refused too, none
        takes another's, and its class makes none). Closed, a pin's number could go to a file
        opened next. A package's handle is held until its own `close`
        unregisters Bun's finalizer, which closes a collected one's number,
        a pin's by then perhaps (`kUnref` leaves it registered).
        `tty`'s streams, which close their number whatever holds it by
        then, are `native`, as are `cp` (it follows links in the tree it
        writes) and any member not reviewed. A Buffer path must be UTF-8.
    - `os.setPriority`, which lowers any process the user owns, is
      `native`.
    - `Bun.file` and `Bun.write` of a local file by name (not S3, not a
      descriptor): a Bun file opens its name only when read or written, so
      no check made first holds then, and a `Response` keeps it with
      nothing to say when the file could be let go. A descriptor a pin
      holds is refused.
  - `exposesHost`: `process.mainModule`.
  - `patchesShared`: a write to a shared host object (see the membrane).

  Each of these but the compartment's own evaluators runs code outside every
  check, so any code list's grant holds the whole process's authority.
- `programs` `{}`: `child_process`'s, `cluster`'s and `worker_threads`'
  members no other rule reads. A `Worker` is `eval` too, whatever file it
  starts: a worker runs outside the sandbox.

`module`'s `createRequire` gives the compartment's own `require`, and the build
follows what such a `require` loads by a written-out name, so a bundle's
`require` shim loads through the graph too.

### Refuse mode

The default. A use its grants don't cover is reported (below), then refused
where the code makes it:

- A check throws `domicile-sandbox: refused: <who> uses <kind> <name>`, before
  the call, the start or the write it guards: a write to a shared host object
  doesn't land.
- A variable not granted reads as unset: `undefined`, not `in`, not listed.
  Deleting one does nothing, and `process.report`, which holds them all, is
  unset. Setting one throws, and so does any other use that reads variables
  (`Bun.SQL`, `$.env`, a child started with no `env`). `/proc/self/environ` still holds them (see Limits).
- A request refused for its head is destroyed unsent.

### Report mode

With `DOMICILE_SANDBOX_REPORT_ONLY=1` (read once, before any package runs), a
use its grants don't cover still happens and is only reported, for tests and
for finding what a policy lacks. A package can't hand it to a program it
starts without `programs {}` (see `LOADER_VARIABLE` in endowments.ts).

Either mode reports each such use once per compartment: on stderr,
`domicile-sandbox: report: <who> uses <kind> <name>` (`refused` in place of
`report` when refusing), and as a JSON line in the file
`DOMICILE_SANDBOX_REPORT` names. An `env` report goes only to that file.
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

- Files. Policies don't name them, so `fs` reaches any file the process
  can but those under `/proc` (see `native`). A program a compartment
  starts reads whatever it likes.
- A harmless module's class can lead to a checked one (`tty.ReadStream`
  extends `net.Socket`).
- An object a call made and one compartment hands another: the second can
  change it, as the first chose to share it.
- What a host function writes to what it's given, but `util.inherits` and
  `util._extend`, its `this` included (`EventEmitter.call(sharedObject)`);
  calling a shared object's own methods (`process.on`).
- A host object first reached through a call's result, deeper than a
  shared object's members.
- A language function a proxy's trap holds (`{ get: Reflect.set }`), which
  runs as whoever triggers the trap.
- A bound function with no frame of its own runs as whoever bound it, so a
  helper that binds for others (`call-bind`) makes their uses its own; one
  handed to another package's code runs as that package (one handed to the
  host, a listener or a timer's, runs as who handed it).
- What a formatter's `showProxy` shows under a shared host object's proxy
  a package can change for every package: how a formatter shows that
  object (its own inspector runs, as itself), or make its members throw.
  Its members never answer another's.
- A native function a promise runs as its reaction
  (`.then(Reflect.set)`), which runs with no package on the stack: its use
  is reported as from outside the graph.
- What a module exports for others to call runs with its own grants: a
  dependency with a grant that loads what it's told (`rolldown`'s native
  `import()`) lends it to its callers, whether or not they depend on it
  (one dependency can load another's files by path).
- A variable that leads a program to a config file that runs code (`HOME`,
  `XDG_CONFIG_HOME`), which needs a file written too.
- A granted program's arguments, which can name a proxy too (`curl -x`,
  `git -c http.proxy=`): `programs` grants a program, not its arguments.
- The bytes of a host's binary data a compartment reaches.
- A shared pattern's `lastIndex`, which its methods change.
- What a started program does.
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
- Under Node:
  - `domain` and `repl` can't load (SES refuses to lock down once domains
    are on).
  - A JSON import needs `with { type: "json" }`, as Node's own does.
  - Graphs still resolve as Bun does (its `bun` export condition).
- `structuredClone(process.env)` throws; spread it instead.
- Through the membrane:
  - A plain object or array handed to native code (or an array to any host
    function) is a copy: what either side changes in it later, the other
    doesn't see.
  - `Buffer` and `util.inspect` are frozen; `Object.freeze` of a host
    object throws.
  - A language method read from a host object is a wrapper of it
    (`hostMap.get !== Map.prototype.get`), and a language function a
    compartment hands the host is a stand-in for it.
  - Binary data handed across, and an array buffer, can't gain members; a
    `RegExp` or `Date` handed to the host is a copy of its value then.
  - A host object inside a compartment's object that the console shows is
    shown empty (an error or a date as itself), and so are `process` and
    `Bun`. `Bun.inspect` leaves out the class name of a host-made object
    whose class a compartment made (a subclass of `EventEmitter`).
  - What a compartment's own code throws through `util.inspect`,
    `util._extend` or `util.inherits` (an inspector of its own, a getter)
    reaches it as an error: a copy of its built-in class (an `Error` for
    anything else), with its message alone.
  - An `unhandledRejection` or `rejectionHandled` listener gets a reason or
    promise the membrane doesn't know (a compartment's own, never handed
    across) as a copy: an error of its message, a promise rejected with one.
- A child process starts once (`ChildProcess#spawn` again throws), and an
  `http` request's `path` can't change once it is made; a request head set
  as `_header` for another path or host, or a `Host` header that names
  another host than the URL's, is `{}`.

## Testing a sandboxed entry

`sandboxedEnv(root, entries)` (`@domicile-desktop/sandbox/sandboxed-env`)
compiles a graph for a test and returns the `BUN_OPTIONS` that run a spawned
Bun process in it; `sandboxedNodeArgs(root, entries)` returns the arguments
that run a Node process in it.
