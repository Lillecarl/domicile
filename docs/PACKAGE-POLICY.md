# Package policy

Each package of Domicile's own code has a `policy` key in the `package.json` at
its root holding what the checks need to know about it: which layer it sits in
and why it may break that layer's rules, why it is one package when its exports
don't share files, and what its code may use: each environment variable,
program, call that runs code from a string and global reached by a computed
name, whether it uses the network, and every network address it names. Every package has one, `{}` for
a package that may use nothing; the tree test fails a package without one. A
Rust crate has a `package.json` too, for its policy and for dependencies across
languages. Every key is optional and a package lists only those it has. Since
the policy is in `package.json`, npm publishes it with the package, so anyone
can read what a package may do. The policy in
`shells/manganese/bar-modules/gmail/package.json`:

```json
{
  "policy": {
    "endpoints": {
      "https://oauth2.googleapis.com/token": {
        "kind": "fetched",
        "why": "The Gmail bar item: trades the sign-in code, and later the refresh token, for an access token."
      }
    },
    "layer": "manganese",
    "network": {
      "files": { "src/unread.ts": 2 },
      "why": "Calls Gmail's API and Google's token endpoint through the browser for the unread count and replies."
    }
  }
}
```

The security gate checks a pull request's code against the policy at its head.
Code that does what its package's policy does not allow fails the gate, and no
signature passes it. An entry added to a policy's `endpoints`, `files`,
`dependencies` or any of the lists below (`env`, `programs`, `eval`, `globals`,
`network`, and the code lists `exposesHost`, `loadsCode`, `native`,
`patchesShared` and `reflection`), or one whose terms changed, is a `sensitive-path` finding,
so it merges only with a signed approval of its short diff: those say what a
package may use, name and hold unreadable. An entry only removed narrows what
the package may do, and one whose `why` alone is reworded changes nothing it may
do, so neither needs a signature. So a pull request that adds a
call and the entry allowing it asks only for the
entry to be signed. Its layer, layer exceptions and cluster reasons only say how
code is laid out, which the checks enforce but the gate leaves alone, since it
holds only what could be a security problem. The rest of `package.json`, such as
a version bump, is not policy: the gate's other rules read it, as they always
have. See
[tools/security-gate](/tools/security-gate/README.md).

`approve` lists each entry added or changed by what it allows and the lines that
use it (`tools/security-gate/src/policy-changes.ts`). A new policy key
needs a describer there, or a note that it is no security matter: the types
won't build without one.

## Keep it narrow

Each entry is a capability the owner vouches for by signing it, so a policy
asks only for what the code genuinely needs:

- **Rewrite before you widen.** If the code can do the same job without the
  use, change the code instead of adding the entry. For example, call
  `console.error` by name rather than default a parameter to `console`, pass
  `argv` in rather than read `process.argv`, destructure `readFile` from
  `node:fs` rather than bind the module, write out a list rather than
  generate it with a token-pasting macro, and share one test helper rather
  than add an entry to every test that stubs a prototype.
- **Name the exact thing.** A program, variable, address or call by its
  name, never `{}` where the code could name it.
- **In the same pull request.** The rewrite goes in the pull request that
  would add the entry, so the entry is never signed in the meantime.
- **Without losing anything.** Never drop or weaken a feature to narrow a
  policy. A use the code truly needs gets its entry, with a why that says
  what it is for.

## Layers and clusters

Written by hand and checked by [tools/testing/architecture](/tools/testing/architecture/README.md)
and [tools/testing/architecture-types](/tools/testing/architecture-types/README.md):

| Key | Meaning |
|---|---|
| `layer` | One of `tools/testing/architecture/layers.json`'s layers. The package may depend only on packages in the layers its own layer may use. |
| `layerExceptions` | A dependency the layer rules would refuse, by package name, with why this one is allowed. One that no longer breaks a rule fails the check. |
| `clusterReason` | Why the package is one package although its exports fall into groups that share no file. One that is one group now fails the check. |
| `typeClusterReasons` | For a Rust crate, a state type, by name, whose fields fall into groups no method reads together, with why it stays one type. |

## What code uses, and endpoints

Generated from the code, except for each entry's `why` and each address's
`kind`, which are written by hand. Two checks read it:

- **Before merge**, the security gate refuses a pull request whose code uses
  something its package's policy doesn't list (`new-env`, `new-program`,
  `new-eval`, `new-code-load`, `new-host-exposure`, `new-native`,
  `new-reflection`, `new-shared-patch`, `new-global`, `new-network`) or names
  an address it lacks (`new-endpoint`). No signature passes that: add the entry, and the entry is
  what gets signed.
- **At run time**, the engine's choke point allows the requests Domicile's own
  code makes only to the `fetched` addresses. It is report-only until the
  reports run clean.

### What code uses, by name

| Key | Entry |
|---|---|
| `env` | An environment variable it reads: `process.env.HOME`, `std::env::var("HOME")`, `getenv("HOME")`, glib's `getenv` (`environ` and `listenv` read every variable; also through a crate re-exporting glib, `gst::glib::getenv`), or one cargo compiles in, `env!("CARGO_PKG_VERSION")`. A program started with no environment of its own inherits every variable, as `{}`: a `child_process` start or `Bun.spawn` whose options aren't an object literal with an `env` that is one (or `process.env`), with no spread or built key after it, every `Bun.$` command, `process.execve`, `Bun.openInEditor`, `cluster` and `worker_threads` (whose processes and threads start with a copy), and any of them handed on. (`exec` and `execSync` take no argv, so an array after the command is their options; `Bun.spawn` reads a second argument only after an argv array.) A path to a process's `environ` (`/proc/self/environ`, `/proc/<pid>/environ`, or one joined with `"environ"`) C's or libc's `environ`, `__environ` or `_environ`, and a C++ `main` that takes `envp` (or `...`), read every variable, as `{}`. In Rust, so does a `/proc/…` path that ends in `/`, or whose last name is built at run time or isn't one known to be harmless (one with a space is a message). A path built at run time (`concat!`, `format!`, `+`), `getauxval` or `/proc/self/mem` can still reach it in native code: that check is best effort, and sending what it reads still needs `network` or `programs`. |
| `programs` | A program it starts, first in its argv: `Bun.spawn(["git", …])`, a desktop's `processes.run(["pactl", …])`, `Command::new("curl")`. A call to one of the repository's own functions that start the program they are given, or a request for one built (`spawn_client`, `ClientRequest::Spawn`, `KeyAction.Exec`, `WindowAction.AppLaunched`), counts where it is made. `child_process` or `cluster` reached without binding a name, by `import()`, `require` or a re-export, is `{}`, and so is a desktop's `processes` reached by `Reflect`, and `process.execve`, which replaces the process with any program. In C++, `wordexp`, `execveat`, `pidfd_spawn` and Chromium's `GetAppOutput` count as starting one, as do libc's own names for any of them (`__libc_system`), any `*_spawn` (libuv's `uv_spawn`) and NSPR's `PR_CreateProcess`; in Rust, libc's `fexecve` and every other `exec*`, glib's `spawn_async`, `spawn_sync` and `spawn_command_line_*`, and gio's `Subprocess`, `AppInfo::create_from_commandline` and `DesktopAppInfo`. A Rust start's environment counts as `{}` when set by `.envs(…)` or by any variable but a few plain ones (`TERM`, `RUST_LOG` and the like), also written `Command::env(c, k, v)`, since a variable can pick what the program runs or loads (`PATH`, `LD_PRELOAD`, `BASH_ENV`, one of ours such as `DOMICILE_ENGINE`). A D-Bus service that starts programs for whoever asks (`org.freedesktop.systemd1`, `org.freedesktop.Flatpak` and the like), or `UpdateActivationEnvironment`, counts by its name wherever a Rust or TypeScript string spells it; a D-Bus call or proxy to a service the file doesn't pin (`call_method(Some(name), …)`, `Proxy::new(c, name, …)`, `destination: name`) is `D-Bus {}`. |
| `eval` | Code it runs from a string, by the call itself: `eval(…)`, `Function(…)`, `Compartment` (`ses`'s, whose `evaluate` and module sources run code; also `import "ses"` itself), `executeJavaScript(…)`, anything to `setTimeout` or `setInterval` but a surely-a-function value (one written out, a name bound once to one, the `.bind` of one written out or of a name bound once to an arrow, React's `useCallback` of one, a promise's `resolve`), or a timer handed on under another name (`setTimeout.bind(…)`, `const t = setTimeout`, or the global object handed on whole, a copy of which carries the timers), since a browser runs a string, or what an object's `toString` gives, as code, `node:vm` and `node:repl`, any function's `.constructor` (which is `Function`), also destructured or `constructor` named anywhere (see `reflection`), and a `with` statement. So does `eval`, `Function`, `Worker`, `SharedWorker` or a timer given anything but a function, off any object (`w.eval(c)`, `const { Function: F } = w`; `importScripts` is `loadsCode`), as `network`'s globals do, except `node:timers`'. So does code in HTML: HTML set or parsed (`innerHTML`, `srcdoc`, `document.write`, `insertAdjacentHTML`, `setHTMLUnsafe`, React's `srcDoc` and `dangerouslySetInnerHTML`) that the reader can't pin or that holds a `<script>`, an `on…` handler, a `javascript:` address or a value it can't decode (a `DOMParser`'s inert document only when written out with code; `setHTML` never), an `on…` attribute (`setAttribute`, by a name the reader can't pin unless its value is plain text, or an attribute node), a `javascript:` address written out, a `script` element (`createElement`, by a tag the reader can't pin, or JSX `<script>`), a method that sets HTML or an attribute handed on, destructured or taken off a page prototype (`el.insertAdjacentHTML.call(…)`, `Element.prototype.setAttribute`, `Reflect.get` of one, a page prototype's or document's member by a key the reader can't pin, a descriptor of `innerHTML` or of a page prototype by any key), `toggleAttribute` of an `on…` name, React's `dangerouslySetInnerHTML`, `__html` or `srcDoc` passed as any object's key, a `script` made by any element factory (`createElement`, `jsx`, `h`) or a JSX tag naming it, and a document's, prototype's or worklet's method by a key the reader can't pin. So does a worker or worklet (`addModule`) started on anything but a file of the package (`new Worker`, `SharedWorker`, `serviceWorker.register` or a worklet's `addModule` of a `data:`, `blob:` or remote address, or one built at run time; `register`, `addModule` or `createElement` handed on or destructured), and a `worker_threads` `Worker` that may set `eval`. A file of the package is a literal relative path or `import.meta.resolve("./w.js")` of one, never a `URL` object (any file can change how it turns into a string). |
| `exposesHost` | Host power handed to code the reader can't follow, by the hand-off: `process` handed on whole (`const p = process`, a destructuring, an argument, or `node:process` loaded without binding a name), Bun the same way (also `bun` loaded without binding a name, which is `programs` `{}` and `network` too), `import.meta` handed on, and a built-in module handed on by any name (bound, destructured into one of its own objects such as `promises`, passed, reached through `import(…).then`, or re-exported: `export * from "node:fs"`, `export { promises } from "node:fs"`, `export import fs = require("node:fs")`), since a write through that name reads as an ordinary object's. `import fs = require("node:fs")` reads as `import fs from`, and an import-equals of anything else (`import p = fs.promises`) counts. A shared global handed on counts the same way (`const A = Array`, `[JSON]`, an argument, `await` of one), other than `String`, `Number` or `Boolean` handed to a call, the right of `instanceof`, a class's `extends`, and plain functions nothing reads a member of (`encodeURIComponent`, `fetch`); `Intl` and `WebAssembly`'s members count as shared globals, also destructured. So do `process`'s listener methods (`on`, `once`, `off` and the like), which return `process`, anywhere but a call whose result is dropped (`process.on("exit", f);`), also imported by name. So does the global object handed on whole, aliased, spread or exported (`f(globalThis)`, `const g = self`, `{ ...globalThis }`, `export default globalThis`, `f(document.defaultView)` or `defaultView` destructured (also by a computed key the reader can't pin off a document or a frame), a window's bare names for itself such as `f(top)` where the file binds no `top` (`frames[0]` reads as `frames`), one of its own members naming it, another window (`iframe.contentWindow`, `el.ownerDocument["default" + "View"]` or by a key built with `join`, `concat` or `String.fromCharCode`, `Reflect.get(document, "defaultView")`, a descriptor of `defaultView`, either name as a whole string or in a dotted one (`["defaultView"]`, `get(d, "defaultView.x")`), `documentPictureInPicture.window`, what `open(…)` or `documentPictureInPicture.requestWindow()` returns, `open` taken as a value, a listener's event's `view` or `source`, and its `currentTarget`, `target` or `srcElement` on any window's own listener (a `<body>`'s window handlers such as `onresize` among them; added by any form: aliased, bound, destructured off the window, `call`, `apply`, `Reflect.apply`, `Reflect.set`, or `onmessage` assigned by a pattern or `for…of`), also destructured, as a React event's `nativeEvent`, or as the legacy `event`, and its `composedPath()` where the array or an element that may be the window leaves it (not `includes`, `indexOf`, `length` or an element listener's `[0]`; an element given to `some` or `for…of` is read as a window); a page element's listener, followed through the file (`useCallback`, spread props, `createElement`, a name assigned later, `handleEvent`), has the window as its event's `view`), whose members read as the global object's (`top.eval` is `eval`), a listener of the file the reader can't resolve to a function (`addEventListener("message", obj.h)`, one spread into its adder, a getter; a name resolves to its binding in scope, so a parameter is never the file's function of that name), a window's listener that reads its own `this` (`addEventListener("load", o.m)`, not one bound or a `handleEvent`), the window's `addEventListener` or `removeEventListener` (also off a window: `window.addEventListener`, `frames[0].addEventListener`) taken as a value other than called, bound to a name, or through `call`, `apply`, `bind` or `Reflect.apply`, a window's event handed on other than to a function of the file (`g(e)`, `` f`${e}` ``, `arguments`), an event's window getter taken off its prototype (`UIEvent.prototype`'s `view` described, by `getOwnPropertyDescriptors`, `__lookupGetter__`, or `Reflect.get` with an event as receiver) or `Event.prototype.composedPath`, a timer's callback that isn't a written function or a name bound to one (`setTimeout(o.m)`, a parameter), which runs with the window as `this`, `this` in a plain function or at the top of a script with no module syntax), or read by a name that is or may be the host's (`const { process: p } = globalThis`, `Reflect.get(globalThis, "Bun")`, `globalThis[k]`); not one destructured into plain globals by their own names (`const { fetch } = globalThis`), its names listed (`Object.keys(globalThis)`), written onto with the result dropped (`Object.assign(globalThis, …);`, bun:test's `spyOn(window, "x")`) or compared (an event's `source !== parent` too); `eval` taken off it is `eval` too. So does a loader handed on (`f(module)`, `f(require)`, `import.meta.require` or `process.getBuiltinModule` taken as a value, `process.mainModule`, `node:module` or a loader of it passed, spread or exported, also as a member, through any number of them or a bind (`f(M.createRequire)`, `f(Module.prototype.require)`, `f(require.main.require)`, `f(module.constructor._load)`, `f(require.bind(null))`), destructured, or made (`f(createRequire(u))`, `f(new Module(id))`), a re-export of `node:module`), and a built-in module's member by a key the reader can't pin (`f(fs[k])`), or one of its objects bound to a name (`const c = fs.constants`), which a write through that name then makes `patchesShared` too. The Electron host giving an app its `process`, `fs` and `Module`, and the sandbox reading the host's globals for its compartments' checked endowments, are the cases this list is for, and the only ones. Each lives in a file that does only that (`platform/app-runtimes/electron/src/host-hand-offs.ts`, `platform/core/sandbox/src/host-globals.ts`): the gate refuses any of these outside those two files, whatever a policy lists, and the tree check refuses an entry for any other file. Each takes nothing that changes what it hands on, and importing one counts here too, in any file but its fixed callers (`main.ts` and `utility-process-child.ts`; `run-graph.ts`): by any specifier that ends in its name, in any case. Changes to them, their callers and the files they hand host power to are held for a signature, as are the aliases that could name one by another path: a tsconfig or jsconfig, and any package.json's `imports`, `exports`, `main`, `module` and `browser` (other than `exports`, `main` or `module` pointed only at plain files under the package.json's own folder, `./` and a code, JSON or CSS extension with no `..`, `*` or `node_modules`, none named as a hand-off or a test, fixture, example or website file). |
| `loadsCode` | Code loaded from a place the reader can't follow: `import()` of a computed path or with options not written out, an import whose attribute `type` is anything but `json`, `jsonc`, `toml`, `yaml`, `text` or `file` (which runs any file as code), a module named by a URL or an absolute path, an import or `require` of a file named like Rust, C++ or GN without a data `type` (`require("./x.rs")`: Bun runs it as a script, the gate reads it only as its name says; a worker started on one counts as `eval`), a pragma comment (`jsx`, `jsxImportSource`, `bun`), `node:module` (other than its `builtinModules` and `isBuiltin`), `.caller` (also `caller` named anywhere, see `reflection`) and `arguments` outside any plain function in a CommonJS file (the wrapper's, with its `require`), a loader reached other than by calling it (`require.call`, `module.constructor`, `module`, `require` or `import.meta.require` handed on, `getBuiltinModule` taken as a value), a write to `import.meta`, `importScripts` of anything but a file of the package, a Vite glob import, a Rust `include!` or `include_str!` of a path the tree doesn't pin, an `include!` of any file but a `.rs` (it compiles the file as Rust; in a `cxx::bridge`'s `extern "C++"` block, where it `#include`s into C++, any file the C++ reader doesn't read), a module's `#[path]` (also through `cfg_attr`) to any file but a `.rs`, a Rust module or `include!` that builds a file whose uses count for nothing (under `tests/`, `examples/`, `fixtures/`, a `*.test.rs`) into shipped code (`mod tests;` without `#[cfg(test)]`; every place a module's file could be counts, in a macro's tokens every such name or string, and, where they can set a path or compile a file (`path`, `include` or a metavariable), every string that climbs with `..`, and every `site`, `work`, `tools` or `testing` module or path naming `site/`, `work/`, `testing/` or `security-gate/`, as a macro expands where it is called; a path out of the checkout, which lands back in it; only `#[cfg(test)]` keeps code out (a `#[test]` alone doesn't, as `test` can be rebound); and every macro called in such a module), and a built-in module the reader has no list for, so one a runtime upgrade adds is refused until it is reviewed. `import.meta.require`, `module.require` and `getBuiltinModule` called off any object read as `require`. Bun's bundler counts here: `Bun.plugin`, `Bun.build`, `Bun.Transpiler` (which runs macros) and a plugin's hook (`build.onLoad`, `build.onResolve`, `build.onBeforeParse`), by the whole call, so what it returns is pinned, or by its name when it is taken off `build` any other way (`build.onLoad.call(…)`, a destructuring). A plugin given to `Bun.plugin` or `Bun.build` must be written out in that call (an object literal with no spread or built key, whose `setup` is a function), and `Bun.plugin` and `Bun.build` may only be called; anything else is refused, since a plugin defined elsewhere could change under the entry. A plugin's `setup` counts by its whole text, since what it does with `build` (`build.module`, `build.config.footer`) becomes the bundle's code; there `build` may only call its own methods with the callback written out, any other use of it (or of `arguments`) counts, and so does each name it reads from outside, by that name's declarations and every write to it, unless it is a global nothing in the file binds, or an import of a built-in module that is the name's only binding in the file. |
| `native` | Native code or the raw process. `bun:ffi`, `bun:sqlite`, `node:sqlite`, `node:inspector`, `node:wasi`, any `bun:` module but `bun:test` (`bun:jsc` hands out the global object) and a `.node` addon count by each use of what a static import binds (or the import, when it binds nothing); so do `process.dlopen` and `process.binding`, and any member of Bun no rule here reads (`Bun.FFI`, `Bun.fetch`, `Bun.WebView`, `Bun.cron`; not hashing, formats or timers). `process` is read by a fail-closed list: a member of it (on the global or a `node:process` import) that no rule reads and no review cleared, such as `loadEnvFile`, which sets variables from a file, `execArgv`, which every later `fork` runs with, or `chdir`, which every later program starts in, counts. A string naming a process's memory (`/proc/self/mem`, `/proc/self/task/<tid>/mem`) counts, since writing it patches the running code; a template or a `+` chain counts with each part read at run time as one path segment, and a path built any other way keeps the check best effort. In Rust, a string ending in `mem` as a path's last name counts too (`/proc/self/mem`, or `"mem"` alone, which `join` adds), and so does memory made runnable: `mprotect`, `PROT_EXEC`, `rustix::mm` and `rustix::runtime`, `ptrace`, `process_vm_writev`, `transmute`, a crate's `map_exec` or `make_exec`, and `libc::mmap` whose protection isn't plainly libc's `PROT_READ`, `PROT_WRITE` or `PROT_NONE`. In Rust and C++, a native library loaded by the call itself: `libloading::Library::new(…)`, a GStreamer pipeline or element made by name (`gst::parse::launch(…)`, any `*Factory`, `Registry`, `Plugin`, `DeviceMonitor`, `Element::make_from_uri`, gstreamer-check's `Harness`), which loads any plugin it names, by the whole method chain it starts, and glib's, gio's or GStreamer's raw C API (`glib::ffi`, `gst::ffi`, any `*_sys`), `dlopen(…)`, `dlsym(…)`, `base::LoadNativeLibrary(…)`, or a Rust `extern` block (with an ABI or without, `unsafe` or not), and so does native code no load call shows: `asm!` and C++ `asm`, a raw system call (`libc::syscall`, C++ `syscall`) by a number that isn't plainly `execve`/`fork`/`clone` (`programs`), `socket` (`network`) or, in Rust only, libc's own harmless one (`libc::SYS_pidfd_open`, written so in a file that doesn't rebind `libc`), an `include_bytes!` of a path the tree doesn't pin, a macro named by a `macro_rules!` metavariable or repetition (`$x!`, `$($p)::*!`), an attribute built from one (`#[$m]`, or where `#` or the `[…]` group can be one: a metavariable or repetition followed by `[` or another, `# $b`), a Rust first line `#!` other than a plain `#!/path` shebang (rustc can read `#! [allow(x)] mod tests;` as an attribute and code), a Rust `link_section`, `no_mangle` or `export_name` attribute, a `use` that renames a gated function or macro (`use core::arch::asm as zz`), a `pub use` of one or of a gated module (`pub use std::env`), which other modules reach as their own (`m::env::var`), a name pasted from pieces (`paste!`'s `[<e nv>]`), any C++ attribute but a few that change no symbol (`nodiscard`, `maybe_unused`, `visibility` and the like; `constructor`, `section` and `weakref` count), a C++ macro whose body holds `##`, `asm` or `main`, a C++ line splice joining two tokens' characters (`get\⏎env`, or `*\⏎/`, which ends a comment only for the compiler), a C++ splice or comment between a directive's `#` and its name (`#/**/define`), a C++ digraph or trigraph (`%:define`, `<:<:gnu::constructor:>:>`), C++'s `_Pragma` (which can rename one function to another) , a C++ `#include`, `#include_next` or `#import` of a file the C++ reader doesn't read as C++ (`#include "logo.png"`, `<x.txt>`, a path a macro gives), since the preprocessor compiles whatever it names, or, from code whose uses count, of a file whose uses don't (a test's); `<name>` of a standard library header passes, and a file by such a name (`vector`) is read as C++, any `#embed`, what C reads otherwise than C++ in a file C may compile or include (a `.c`, `.m`, `.h` or `.inl`: a digit separator `1'000`, a raw string C could skip past, a macro named as a raw string's prefix, an include of a file only C++ compiles, such as a `.hpp`), `#pragma push_macro`/`pop_macro` (which bring back a macro's older definition) and a C++ `#define` or `#undef` of a reserved name (`__BITS_SOCKET_H`, a system header's guard) or of a keyword (`#define int …`), a C++ macro that leaves a scope, bracket or declaration open (`#define S(x) if (x) {`, `#define O(x) if (x)`, `#define H int u, *o = &`, `#define T extern char`, or a macro that looks its parameter up again, `#define Q(x) ::x(…)` or one declaring it, which the reader can't see through), a C++ file that leaves a bracket open or closes one it didn't open (in an engine patch, a hunk that changes which brackets are open around a line it keeps or at its end, read with its context, or moves a kept line to another namespace, class or function, or adds an include inside a block; a run that doesn't balance is held only with a word a rule reads), and an `#include` inside a namespace, class or function (whose names the reader can't follow), each string in a GN file that names such a file outside a `testonly` target, a string anywhere in a GN file that is a flag (`"-include"`) or a definition (`"G=getenv"`), which a variable can carry to one, each GN `defines`, `cflags*`, `ldflags`, `asmflags`, `libs` (and kin) assignment by its whole text, with the assignments and `foreach` loops of the file's variables it names, a GN `action`'s `script` and `args` (`gn_run_binary.py` runs any program), `aliased_deps`, `externs`, a `crate_root` outside the target's own directory, `exec_script`, `read_file(…, "scope")`, `getenv` (a build host's variable) and `write_file`, a target that writes or copies a file the build may compile (`generated_file`, `copy`, `target(…)`, `process_version`, `copy_ex`, or a `contents`, `template_file` or `renaming_*` given to a template), a `toolchain` or `tool` and its `command`, a `forward_variables_from` of anything but `invoker`, and every statement in a GN args file (any file under `build/args/`, or a `.gn` other than BUILD.gn, where `cc_wrapper` runs any command, an `if` can set it and an `import()` can bring it), a C++ function declared with C linkage (`extern "C" int __libc_system(const char*);`), which links to any symbol by its name, other than the engine's own `domicile_*` ABI, a Rust path built from a macro's metavariable (`std::$m::$f`), Chromium's `NativeLibrary` loaders, and `dlopen` or the like handed on (`&dlopen`, `c<dlopen>`). Raw identifiers read as the names they are (`r#var` is `var`), aliases are followed to the end of the chain (`use std::env; use env::var;`, `extern crate libc as c;`), a name bound more than once in a file (in different modules, or by a `type` item) counts as every path it is bound to, a qualified self type reads as the type (`<Command>::new`), and Rust's `process::Command` or `libloading::Library` named in an `impl` header, a `type` item or a macro's arguments counts as its `new` (`Self::new`, `<$t>::new`). A C++ function whose name holds `getenv` in any case (`__libc_secure_getenv`, libuv's `uv_os_getenv`, NSPR's `PR_GetEnv`) reads its variable, and one named `*_environ` (`uv_os_environ`) every variable. Chromium's `Environment::Create` and `GetXDG*Directory` read any variable, by their own text, and so does a `using`, `typedef` or `#define` naming `Environment` (`using E = base::Environment;`). Rust's `env!`, `asm!` and `include*!` count by their last segment (`crate::env!`), and a path through this crate's own modules (`crate::m::env::var`, `super::getenv`) counts as what another module's `use` could make it. |
| `patchesShared` | A write to what every file in a Bun process shares, by the write: a member of a built-in module (imported, `require`d or `import()`ed), or the language's, Bun's or Node's globals and their members (`JSON.parse = f`, `globalThis.RegExp = …`, `process.argv = …`, `Object.assign(require("node:fs"), …)`), and in Rust the process's own environment (`std::env::set_var`, `remove_var`, libc's `setenv`, `unsetenv`, `putenv` and `clearenv` and any use of its `environ`, which can write it, glib's `setenv`, also `g_setenv` through its `ffi`, by any path that re-exports them, such as `gstreamer::glib`), which every program it starts later inherits, a global replaced, a prototype written (`__proto__`, `setPrototypeOf`, `__defineGetter__`, `__defineSetter__`, also those names spelled as a string, a key or the like), what hands out its setter (`__lookupSetter__`, a descriptor of `__proto__`), and a prototype handed on any way past a plain read, since wherever it goes it can be written (`X.prototype`, `Object.getPrototypeOf(x)` or a name bound to either, handed to a call or `new`, spread, stored, destructured, returned, exported or put in a template; not read from, compared, described or bound to a name that isn't exported, and listed by the call it is handed to), since a getter on a prototype the global object inherits from gets the global object as `this`. A page's own globals are left to the DOM gap. |
| `reflection` | A read of a prototype, constructor or stack frame: `__lookupGetter__`, `__proto__` read as a member, and `prototype` or `getPrototypeOf` reached other than as a prototype handed on (see `patchesShared`), a trap's name (`prototype`, `getPrototypeOf`, `__lookupGetter__` and the like) named anywhere but a class's own constructor, a member, a strict comparison (`===`, `!==`) or a `case` (a string, a key, an enum member, a function's name, a regex, JSX, with its character references decoded, or a string worked out from literals (numbers, `null`, `undefined` and bigints read as JavaScript does, with their arithmetic) and constants naming them: a `+` chain of any length, a template, `.concat`, `.join` of a constant array only read (also its `split`, `slice`, `reverse`, `concat`, spreads and elements), `String(…)`, and pure string steps such as `.slice`, `.replace` or `.toLowerCase` with pinned counts, as `"__pro" + "to__"`; a key built so reads everywhere as the same key spelled, and one too long or deep to work out counts as any name), V8's call sites (`prepareStackTrace`, `getFunction`, `getThis`), whose functions include CommonJS's wrapper, and what returns its own object: `.valueOf` on anything, and `Symbol.species`, also `species` destructured off `Symbol`. Named that way, `constructor` is `eval`, `caller` `loadsCode`, and `setPrototypeOf`, `__defineGetter__`, `__defineSetter__`, `__lookupSetter__` or `__proto__` `patchesShared`; a regex or JSX text holding several names is filed under the most severe. |
| `globals` | A global it reaches by a computed name, by the access itself: `globalThis[name]`, or any member whose name is built from parts, such as `d["proc" + "esses"]`. The global object handed on whole (`const g = globalThis`, an argument, a loose comparison or `instanceof`, which call its `valueOf` or `Symbol.hasInstance`, one of its own members naming it (`globalThis.self`, `window.top`, `window.opener`, `globalThis.valueOf()`), a new window from `open` or `document.open(url, name, features)` (any `.open` call with three arguments or more, or a spread), `documentPictureInPicture`, a document's `defaultView` or a frame's `contentWindow`, a receiver to `Reflect`, a member of it written with anything but a literal, an arrow function or a class (`globalThis.zz = function () { return this; }`), `this` in a plain function in any file (`setTimeout` and a window's listeners call it with the window), or `this` in a plain function of a file Bun runs sloppy: any but `.mjs`/`.mts` with no `export` and no import but one for its side effects alone (Bun drops an import whose names are unused or only types), and no `"use strict"`; an object literal's methods and accessors too) counts, by what it sits in. A declaration that emits nothing (`declare`, a type-only import, a namespace of only types), and a `var` in a namespace or a class's static block, doesn't hide the global it names. |
| `network` | Its uses of the network, as one entry: why, and the files using it; where to is `endpoints`. The network's globals count (`fetch`, `fetchLater`, `XMLHttpRequest`, `WebSocket`, `WebSocketStream`, `WebTransport`, `EventSource`, `RTCPeerConnection`, `PresentationRequest`, `caches`, whose `add` fetches), off any object at all, since it may be a window the reader can't tell is one (`e.view.fetch(u)` in a listener another file adds, `const { WebSocket: W } = w`, `Reflect.get(w, "fetch")`), other than one written, tested, compared, a private `#fetch` or an object literal's in place. So does `open` on a window reached by an event's `view` or `source` or any object's `window`, and so do `sendBeacon`, `storageBuckets` (another `caches`) `backgroundFetch` and `paymentManager` (whose instruments' icons are fetched) off any object, and the host's `fetchWithCookies`. So do the browser's fetches of an address it is handed: `PaymentRequest`, federated sign-in (`IdentityCredential`, `IdentityProvider`, a navigator's `credentials` read, destructured or taken by `Reflect.get` or a descriptor, off `navigator`, any object's `navigator`, a `const` bound to one, `Navigator.prototype` or the window's taken by key (`Reflect.get(self, "navigator")`), and a navigator (`navigator` or `clientInformation`) handed on at all: bound, passed, destructured, `with`, `valueOf`, anything but a member read off it, a test or a `typeof`), a service worker's `clients` (`openWindow`, a page's `navigate`), and a notification (`new Notification`, `showNotification`) unless built right there with no options or with written-out plain options (no getters or methods) naming no address (only `body`, `data`, `dir`, `lang`, `renotify`, `requireInteraction`, `silent`, `tag`, `timestamp`, `vibrate`), or `Notification` read only for `permission`, `requestPermission` or `maxActions`. CSS counts at each address it loads off the page (`url(//evil.com/x)`, an `@import`, a string in `image-set()`, `src()` or `image()`), read by CSS's own tokenizer so escapes and comments read as the browser reads them (`u\72l(`, `https\3a //…`), and at each load it doesn't pin (an open or bad `url(`, a `var()` or `env()` in a loading function, an `attr()` typed as a URL): in a `.css` file, a `style` attribute or `<style>` element of HTML a script writes, and CSS in a script's string, template or JSX text, where an address a template builds from its start (`url("${frame}")`) is the choke point's to see, as any address built at run time is. Importing a network module counts (`node:net`, `node:http`, `node:dns`, Node's internal `_http_client` and `_tls_wrap`, `undici`, `ws`, a path inside `ws`, `undici` or `next/dist/compiled`, and `node-fetch`, `isomorphic-fetch` and `@vercel/fetch`, which Bun answers with its own `fetch` when no package is installed). `Bun.file` and `Bun.write` count too (they fetch and upload an `s3://` URL), unless the path is a string with no scheme, or built from one by `path` (`join`, `resolve` or `normalize`, or another `path` function whose every argument is local), a template starting `/`, `./` or `../`, `import.meta.dir` or `new URL(…, import.meta.url)`. Loading an address the reader can't pin to the page or the package counts too: setting `src`, `href`, `srcset`, `imageSrcset`, `action`, `poster`, `ping`, `data`, `background` (not `style.background`) or an SVG `href`'s `baseVal` (as a property, by `setAttribute` in any case, where SVG animation's `to`, `from`, `by` and `values` count too, through a destructuring, `for…of`, `Object.assign`, `Reflect.set` or `Object.defineProperty`, or by any key the reader can't pin, or any `Object.assign` source but an object literal, unless the key is a number by its form or the target is a plain value the file makes, such as an object literal or a typed array), any window's `location` (`top`, `opener`, a frame's `contentWindow`), `location.assign`/`replace`, `navigation.navigate`, a window's `open` (also `document.open` with three arguments or a spread, and `open` or `location` handed on), any document's `write` or `open` (`contentDocument`, `ownerDocument`), the SDK's `browser.open`, `openPrivate` and `openApp` (and any object's `browser` handed on or destructured, other than only tested, also the SDK's `browser` imported under any name, a global one or a `const` bound to either, handed on any way past a member read), the host's `openBrowserWindow`, `openAppWindow` and `openPrivateBrowserWindow`, `new Audio(…)`, a loading method handed on rather than called (`img.setAttribute.call(…)`, `const f = host.openAppWindow`), and HTML from a string it can't pin (`innerHTML`, `outerHTML`, `srcdoc`, `insertAdjacentHTML`, `document.write`, `setHTML`, `setHTMLUnsafe`, `parseFromString`, `createContextualFragment`, `Document.parseHTML`), or a pinned string with an `http-equiv`, an attribute whose value doesn't stay (all but `style`, `class`, `id`, `title`, `alt`, `role`, `lang`, `dir`, `aria-*`, `data-*` and `xmlns`, each with its character references decoded; a named one other than `&amp;`, `&lt;`, `&gt;`, `&quot;` and `&apos;` counts), or a `srcdoc` that does either. So do a method that loads destructured from anything (`setAttribute`, `write`, `insertAdjacentHTML`, `openBrowserWindow`, `execCommand`, by any key it can't pin unless that binding is never read), `write` or `open` read off a prototype, a method by a key it can't pin (`host[k]`) called directly or through parentheses, a sequence, `?:`, `||`, `&&`, `??` or `await`, handed to `.call`, `.apply`, `.bind` or `Reflect.apply`, or bound to a name the file calls (as `Reflect.get(o, k)` too), unless the object is a plain value the file makes or the key a symbol or number; off the host, a document, a window or the global object, a location, the navigation, the SDK's browser or a prototype (or a `const` bound to one, `const d = document`), any use of it at all counts; stored on any object's member by name (`img.go = img[k]`), exported, or returned by a function that takes the object and the key (`const pick = (o, n) => o[n]`) counts too. Any function called with a `this` of the caller's choosing counts (`f.call(img, "src", u)` with an argument, `f.bind(x)`, `Reflect.apply`, `[h].forEach(f, d)`, any `from` (`Array.from(a, f, d)`, `Uint8Array.from`, `from` taken off `Array`), and `call`, `apply` or an iteration method itself called another way, under any name: `const fe = [].forEach; fe.call([h], f, d)`) unless the `this` is none, a literal or a value the file makes, or the function is one the file declares and never writes, a built-in's member (`Object.prototype.hasOwnProperty`, or `Reflect.get` off one), a descriptor's `get` or `set`, or a method called on its own object when that object is `this` or a name bound once and never written (`o.f.bind(o)`), since a method that loads checks its `this` is a host object; so does storing anything but a plain value or a function the reader knows onto a named member the file calls as a method (`img.go = pick(img, k); img.go("src", u)`), or onto any object another file can reach, since that file can call it there (an export, an import, a parameter, a global, what a call returns), unless the object is a plain value, a React ref, a function or class the file makes as a `const`, a prototype or `process` (each counted under `patchesShared` when written) or the `this` of a class that extends nothing, a plain global or `EventEmitter`; a private member (`this.#go`) counts only when the file calls it, and a member put back where it was read (`o.q = o.q || new Set()`) not at all. A plain value there is a literal, an asset imported from the package, a global's `new` (not `Proxy`, `Object` or `Function`, which can make a function) or a class of the file's own with a plain base whose constructor returns nothing, `structuredClone`, and data made by `JSON`, `Math`, `Date`, `Number`, `String`, `Object`, `Array` or `performance`, or by copying a literal array or string; an element's attribute nodes count (`createAttribute`, `getAttributeNode`, `setAttributeNode`, `getNamedItem`, `setNamedItem` and their `NS` forms, unless by a name that loads nothing, and `attributes` read other than its `length` or a call of what a `NamedNodeMap` lacks), a descriptor of a member that loads or by a key it can't pin, and every descriptor of anything but a plain value, setting an address's `protocol`, `host`, `hostname` or `port` (also `location`'s) or a `meta`'s `httpEquiv` (`http-equiv`), `execCommand` with a command it can't pin or `insertHTML`, `insertImage` or `createLink` with a value it can't, and `Audio` reached any other way (`new window.Audio(u)`, `Reflect.construct(Audio, …)`). An address that resolves on the page's own host, a `blob:` or `about:` one, a `data:` one of plain text, JSON, bytes, an image (not SVG), a sound, a video or a font (any other scheme counts, since `https:evil.com` leaves a `domicile:` page), or an image, sound, video or font imported from the package under a name bound once doesn't, if each run of it between spaces or commas (a `srcset` or `ping` list's addresses) and between `;` (SVG animation `values`) stays too; `+=` always counts. PipeWire's `remote.name` key (as a string or `pw::keys::REMOTE_NAME`) counts, since a remote can be any address (`tcp:`). In C++, libc's `socket` of any family but a Unix one (`socket(AF_UNIX, …)`, by that name, after `#include <sys/socket.h>`) counts, called, handed on (`&socket`, `::socket`) or in a macro, as do name lookups (`getaddrinfo`, `gethostbyname`, `res_query` and kin) and the BSD remote shells (`rcmd`, `rresvport`, `rexec`), redefining `AF_UNIX`, a variable of one of these names whose symbol is that name, which links to libc's function (`extern char socket[];`, one in `extern "C"`, or a global neither `static` nor `const`), and including `netinet/`, `arpa/`, `netdb.h`, `ifaddrs.h`, `resolv.h` or Linux's netlink and packet headers. In Rust, so do name lookups, which carry data out in the name (`ToSocketAddrs`, `to_socket_addrs`, `lookup_host`, libc's `getaddrinfo` and kin), `rustix::net` and `rustix::io_uring`. So does a D-Bus connection by an address (`connection::Builder::address`) that isn't plainly a unix socket, a string naming `org.freedesktop.resolve1` or `import1`, and an import of `@domicile-desktop/system-apps/curl`, which fetches for its importer. |

Each entry is `{ "files": …, "why": … }`: why the package needs it, and each
file using it, by its path from the package's root, with how many uses there
are. The code is read from its syntax tree
([tools/security-gate/src/uses.ts](/tools/security-gate/src/uses.ts): oxc for TS and JS,
tree-sitter for Rust and C++), so a name is found through a constant holding
it, an alias it was imported under or a line break, and quoted text, comments
and types are not uses. Any file but what bun and vite load as data (JSON,
TOML, YAML, CSS, HTML, text, XML) is read as TS, JS and CommonJS too, since an
import or a loader can run it as a script whatever its name. What the parser
recovers is read even from text it reports errors in, and when no dialect
parses cleanly, so is what bun's own transpiler (macros refused) makes of it,
since bun runs some text oxc rejects; a macro call in such text fails the gate,
since bun runs it as it loads the file and the gate can't read past it. An
import whose `with { type }` could run its file as
code counts under `loadsCode`. Tests and the websites (`site/`, `work/`) count only for the code lists, since CI
runs them; the rest counts in what a desktop ships. Shipped code importing a
test, example or website file, or such a package by its name or any alias
bun.lock installs it under (`"innocent": "workspace:@d/test-x@*"`), counts
under `loadsCode`; a `bun.lock` entry that newly installs one under a name
code already loads (an alias, an override, a name that installed something
else) is held as `uncounted-install`, since that code isn't read again. In Rust, shipped code naming a test,
example or website crate (`test_client::run()`, `use`, `extern crate`, an
attribute, a macro's tokens or a string a derive reads as a path) counts under
`loadsCode` too. A name the reader can't pin
to a literal, one built at run time or a desktop's `processes` handed on, is
the entry `{}`. A use in a file an entry doesn't count, or one more in a file
it does, is refused until the policy says so, so listing `curl` for one file
lets no other file start it. Keep `{}` for what is really chosen at run time, such
as a program the user picks: write the name where the program starts rather
than in a constant another file holds.

The repository's own `package.json` is the policy of the files outside every
package, such as CI's scripts.

A shell script's `eval` has no reader, so it is a `dynamic-code` finding held
for a signature instead.

In Rust, never hand a helper `|name| std::env::var(name)`: the gate sees one
read named at run time and none of the variables the helper asks for. Give it
a `process_env` that matches each name it hands out to `std::env::var("NAME")`
and panics on any other, as `domicile_xdg::base_dirs::process_env` does.

```json
{
  "policy": {
    "env": {
      "HOME": {
        "files": { "src/config.ts": 1 },
        "why": "Finds the user's config file."
      }
    },
    "programs": {
      "udevadm": {
        "files": { "src/brightness.ts": 1 },
        "why": "Hears brightness changes."
      },
      "{}": {
        "files": { "src/bind-keys.ts": 1 },
        "why": "Launches the program the user's key binding names."
      }
    },
    "network": {
      "files": { "src/icon.ts": 1 },
      "why": "Fetches a web app's page to find its icon."
    }
  }
}
```

A new entry comes out of `--write` with an empty `why`, and the tree test fails
until it is written.

### Endpoints

An endpoint is a URL with its query and fragment dropped and each
interpolation written `{}`. Hosts reserved for tests and documentation, and
loopback, are left out, as are tests, the website and comments. An address with no
scheme after a quote, `(`, `=` or `,` (`fetch("//a.org/x")`) is read as
`https:`, and a style sheet's addresses are read with CSS escapes decoded.

| `kind` | Meaning |
|---|---|
| `fetched` | The desktop sends a request to it on its own: the only kind the choke point allows. |
| `opened` | Only ever handed to Domicile's open path (`browser.open`, `openPrivate`, `domicile open`), which loads it as a page in a window: a link the user presses, a search they type, an app they start, a window that loads hidden like Messages. Domicile's code never requests it any other way. |
| `not-fetched` | Text that only looks like a URL, which nothing requests: an XML namespace, a schema id, an OAuth scope name, help text, an address printed for the user. |
| `build-only` | Fetched only by a build or maintenance script, never by a desktop. |

`why` says what reaches the endpoint and what it carries.

An endpoint whose host is built at run time, such as `https://{}` for an
address the user typed, stands for any host. It also carries a generated
`files`: each file of the package that names it, by its path from the package's
root, and how many lines there do. A use in any other file is a `new-endpoint`
finding, and one more in a listed file changes its count there, which is a
`sensitive-path` finding. It may never be `fetched`.

Addresses built entirely at run time, from a variable with no literal (a site's
favicon), can't be listed here; the choke point is what sees those.

### Regenerating

After a code change:

```sh
bun tools/security-gate/src/tree-capabilities.ts --write
```

A new entry comes out with an empty `why`, a new endpoint with an empty `kind`
and `why`, and
`tools/security-gate/tests/test-capabilities-match-the-tree.sh` fails until they are
filled in.

## Dependencies

No review reads a dependency's code, so at run time it gets only what the
packages whose processes load it grant it, by its name, in `dependencies`,
written by hand. The sandbox unions what every package of a process grants
one dependency. Its own policy counts for nothing.

```json
{
  "policy": {
    "dependencies": {
      "dbus-next": {
        "network": { "why": "Connects to the session bus over its Unix socket." }
      }
    }
  }
}
```

Each may hold `env` and `programs` (names, `{}` for any, each with why), and
`network` and `eval` (each a why). Before granting one, change the code so the
dependency needs less: hand it what it reads, or set its options so it does
without, as `zod-without-eval.ts` turns off zod's compiled parsers. A
dependency's name is its folder in Bun's store,
`node_modules/.bun/<name>@<version>/node_modules/<name>`, which Bun names from
the lockfile. A package anywhere else (carried in another's `node_modules`, an
npm alias, a hoisted install) gets nothing, so it can't take another's grants.
`eval` grants the whole process's authority: grant it only for a native
addon or code run by design.

## Unreadable files

Written by hand. The gate refuses a file nobody can read in review: a binary
other than an image, video or font, a long base64 or hex run, a minified line,
`atob` or `\x` escapes, or a symlink. A package that really needs one pins it in
`files`, by its path in the package, with the sha256 of its contents (of its
target, for a symlink) and why it has to be that way:

```json
{
  "policy": {
    "files": {
      "tests/fixtures/icon.ico": {
        "sha256": "3a7bd3e2360a3d29eea436fcfb7e44c735d117c42d1c1835420b6b9942dd4f1b",
        "why": "A real Windows icon, to test the icon decoder against."
      }
    }
  }
}
```

A new version of the file has a new hash, so it is a policy change too. The tree
test fails on a pin that names no file, the wrong hash or no reason.

## At run time

`@domicile-desktop/sdk-vite`'s `shellBuild` writes `policies.json` beside a
shell or app module, for the runtime loader:

```json
{
  "generated": ["\u0000rolldown/runtime.js"],
  "packages": {
    "@domicile-desktop/sdk@3.0.0": {
      "modules": ["dist/desktop/effects.js", "…"],
      "policy": { "network": { "files": { "src/desktop/effects.ts": 1 }, "why": "…" } }
    },
    "react@19.3.1": { "modules": ["index.js"], "policy": {} }
  }
}
```

- A file under `node_modules` belongs to its dependency, which gets nothing,
  whatever its own policy says.
- The build is the nearest `package.json` at or above the real path of the
  build's root.
- Every `package.json` is a package's, whether it names one or not, so a
  dependency can't leave its name out to pass as the package above it.
- A file in the build belongs to the nearest `package.json` above it. The
  build's own files, keyed by its name or `.`, get its policy without the
  layout keys. Another package's get its policy only if a trusted workspace
  (below) lists it, else nothing: it could be a dependency a package manager
  links in from a cache in the build. One that names no package is keyed by
  its path, as `./cache/x`.
- A file a link under the build leads to, as home-manager or stow links a
  desk config, is the build's as the link is: a linked file is `.`, and a
  file in a linked directory belongs to the nearest package in it, as in the
  build, or
  `.`. No package above a link's target is read.
- Any other file belongs to the nearest named package above it only if a
  trusted workspace lists that package: the `workspaces` of a `package.json`
  at or above the build, as a monorepo's, or of the Domicile install the
  builder builds with, hidden directories left out as bun leaves them. A
  module's own path never adds a workspace, so anything else, such as a
  dependency bun's symlink backend links in from its cache, fails the build.
- The build fails on a file no package owns.
- `generated` lists the modules that are no file: the bundler's own, and those
  a plugin makes up. They get nothing.
- Nothing reads it yet. The page loader will give each package only these
  grants.

The Bun processes a Domicile install starts already run each file of its own
packages, and each dependency, with only its grants: see
[RUNTIME-SANDBOX.md](architecture/RUNTIME-SANDBOX.md).
