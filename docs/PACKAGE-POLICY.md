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
 or any of the lists below (`env`, `programs`, `eval`, `globals`,
`network`), or one whose terms or why changed, is a `sensitive-path` finding,
so it merges only with a signed approval of its short diff: those say what a
package may use, name and hold unreadable. An entry only removed narrows what
the package may do, so it needs no signature. So a pull request that adds a
call and the entry allowing it asks only for the
entry to be signed. Its layer, layer exceptions and cluster reasons only say how
code is laid out, which the checks enforce but the gate leaves alone, since it
holds only what could be a security problem. The rest of `package.json`, such as
a version bump, is not policy: the gate's other rules read it, as they always
have. See
[test/security](/test/security/README.md).

`approve` reads a policy change as sentences, one for each entry added, removed
or given a new why (`test/security/src/policy-changes.ts`). A new policy key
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

Written by hand and checked by [test/architecture](/test/architecture/README.md)
and [test/architecture-types](/test/architecture-types/README.md):

| Key | Meaning |
|---|---|
| `layer` | One of `test/architecture/layers.json`'s layers. The package may depend only on packages in the layers its own layer may use. |
| `layerExceptions` | A dependency the layer rules would refuse, by package name, with why this one is allowed. One that no longer breaks a rule fails the check. |
| `clusterReason` | Why the package is one package although its exports fall into groups that share no file. One that is one group now fails the check. |
| `typeClusterReasons` | For a Rust crate, a state type, by name, whose fields fall into groups no method reads together, with why it stays one type. |

## What code uses, and endpoints

Generated from the code, except for each entry's `why` and each address's
`kind`, which are written by hand. Two checks read it:

- **Before merge**, the security gate refuses a pull request whose code uses
  something its package's policy doesn't list (`new-env`, `new-program`,
  `new-eval`, `new-global`, `new-network`) or names an address it lacks
  (`new-endpoint`). No signature passes that: add the entry, and the entry is
  what gets signed.
- **At run time**, the engine's choke point allows the requests Domicile's own
  code makes only to the `fetched` addresses. It is report-only until the
  reports run clean.

### What code uses, by name

| Key | Entry |
|---|---|
| `env` | An environment variable it reads: `process.env.HOME`, `std::env::var("HOME")`, `getenv("HOME")`. A string naming a process's `environ` (`/proc/self/environ`, `/proc/<pid>/environ`) reads every variable, as `{}`; a path built at run time can still reach it, so that check is best effort, and sending what it reads still needs `network` or `programs`. |
| `programs` | A program it starts, first in its argv: `Bun.spawn(["git", …])`, a desktop's `processes.run(["pactl", …])`, `Command::new("curl")`. `child_process` or `cluster` reached without binding a name, by `import()`, `require` or a re-export, is `{}`, and so is a desktop's `processes` reached by `Reflect`, and `process.execve`, which replaces the process with any program. |
| `eval` | Code it runs from a string, by the call itself: `eval(…)`, `Function(…)`, `executeJavaScript(…)`, a string to `setTimeout`, `import()` of a computed path. Code the reader can't see counts too: `bun:ffi`, `bun:sqlite`, `node:sqlite`, `node:inspector`, `node:vm`, `node:module` (other than its `builtinModules` and `isBuiltin`), `node:wasi`, any `bun:` module but `bun:test` (`bun:jsc` hands out the global object) and a `.node` addon, by each use of what a static import binds (or the import, when it binds nothing), a `Bun.plugin`, any function's `.constructor` (which is `Function`), also destructured, or named by `constructor` or `caller` anywhere but a class's own constructor, a member, a strict comparison (`===`, `!==`) or a `case` (a string, a key, an enum member, a function's name, a regex, JSX, with its character references decoded), `.caller` (CommonJS's wrapper, with its `require`), a prototype handed on or written (`X.prototype`, `Object.getPrototypeOf(x)` or a name bound to either, other than read from, compared, described or bound to a name that isn't exported, listed by the call it is handed to; `__proto__`, `setPrototypeOf`, `__defineGetter__`, `__defineSetter__`, `__lookupGetter__`, `__lookupSetter__`, and `prototype` or `getPrototypeOf` named any other way), since a getter on a prototype the global object inherits from gets the global object as `this`, V8's call sites (`prepareStackTrace`, `getFunction`, `getThis`), whose functions include CommonJS's wrapper, a `with` statement, a pragma comment (`jsx`, `jsxImportSource`, `bun`), an import whose attribute `type` is anything but `json`, `jsonc`, `toml`, `yaml`, `text` or `file` (which runs any file as code), a dynamic import whose options aren't written out, `arguments` outside any plain function in a CommonJS file (the wrapper's, with its `require`), `import.meta` or `import.meta.require` handed on, `process.dlopen` and `process.binding`, a module named by a URL or an absolute path, a loader reached other than by calling it (`require.call`, `module.constructor`), and `process` handed on whole (`const p = process`, a destructuring, an argument, or `node:process` loaded without binding a name). Bun handed on whole (also `bun` loaded without binding a name) is `programs` `{}`, `network` and `eval`, and any member of Bun no rule here reads (`Bun.FFI`, `Bun.fetch`, `Bun.WebView`, `Bun.cron`, `Bun.build`, `Bun.Transpiler`, which runs macros; not hashing, formats or timers) is `eval`, and so is a bundler plugin's hook (`build.onLoad`, `build.onResolve`, `build.onBeforeParse`), by the whole call, so what it returns is pinned, or by its name when it is taken off `build` any other way (`build.onLoad.call(…)`, a destructuring). A plugin given to `Bun.plugin` or `Bun.build` must be written out in that call (an object literal with no spread or built key, whose `setup` is a function), and `Bun.plugin` and `Bun.build` may only be called; anything else is refused, since the call is the entry and a plugin defined elsewhere could change under it. A plugin's `setup` is also `eval` by its whole text, since what it does with `build` (`build.module`, `build.config.footer`) becomes the bundle's code; there `build` may only call its own methods with the callback written out, any other use of it (or of `arguments`) is `eval`, and so is each name it reads from outside, by that name's declarations and every write to it, unless it is a global nothing in the file binds, or an import of a built-in module that is the name's only binding in the file. A write to what every file in a Bun process shares is `eval` too, by the write: a member of a built-in module (imported, `require`d or `import()`ed), or the language's, Bun's or Node's globals and their members (`JSON.parse = f`, `globalThis.RegExp = …`, `process.argv = …`, `Object.assign(require("node:fs"), …)`); a page's own globals are left to the DOM gap. So is a built-in module handed on by any name (bound, destructured into one of its own objects such as `promises`, passed, reached through `import(…).then`, or re-exported: `export * from "node:fs"`, `export { promises } from "node:fs"`, `export import fs = require("node:fs")`), as `process` handed on is, since a write through that name reads as an ordinary object's; `import fs = require("node:fs")` reads as `import fs from`, and an import-equals of anything but `require(…)` (`import p = fs.promises`) is `eval`; `import.meta.require` and `module.require` read as `require` there, and so does `getBuiltinModule` called off any object, while any other reference to `getBuiltinModule` (`globalThis.process.getBuiltinModule` taken as a value) is `eval` itself. A shared global handed on is `eval` the same way (`const A = Array`, `[JSON]`, an argument), other than `String`, `Number` or `Boolean` handed to a call, the right of `instanceof`, a class's `extends`, and plain functions nothing reads a member of (`encodeURIComponent`, `fetch`). A built-in module the reader has no list for is `eval`, so one a runtime upgrade adds is refused until it is reviewed. What returns its own object is read as that object: `.valueOf` on anything, `Symbol.species`, `await` of a module or shared global, and `process`'s listener methods (`on`, `once`, `off` and the like) anywhere but a call whose result is dropped (`process.on("exit", f);`), also imported by name, are `eval`, and `Intl` and `WebAssembly`'s members count as shared globals, also destructured, as does `species` destructured off `Symbol`. `process` is read by a fail-closed list: a member of it (on the global or a `node:process` import) that no rule reads and no review cleared, such as `loadEnvFile`, which sets variables from a file, `execArgv`, which every later `fork` runs with, or `chdir`, which every later program starts in, is `eval`. A string naming a process's memory (`/proc/self/mem`, `/proc/self/task/<tid>/mem`) is `eval`, since writing it patches the running code; a template or a `+` chain counts with each part read at run time as one path segment, and a path built any other way keeps the check best effort. `import.meta.require`, `module.require` and `process.getBuiltinModule` read as `require`. |
| `globals` | A global it reaches by a computed name, by the access itself: `globalThis[name]`, or any member whose name is built from parts, such as `d["proc" + "esses"]`. The global object handed on whole (`const g = globalThis`, an argument, a loose comparison or `instanceof`, which call its `valueOf` or `Symbol.hasInstance`, one of its own members naming it (`globalThis.self`, `window.top`, `window.opener`, `globalThis.valueOf()`), a new window from `open` or `document.open(url, name, features)` (any `.open` call with three arguments or more, or a spread), `documentPictureInPicture`, a document's `defaultView` or a frame's `contentWindow`, a receiver to `Reflect`, a member of it written with anything but a literal, an arrow function or a class (`globalThis.zz = function () { return this; }`), `this` in a plain function in any file (`setTimeout` and a window's listeners call it with the window), or `this` in a plain function of a file Bun runs sloppy: any but `.mjs`/`.mts` with no `export` and no import but one for its side effects alone (Bun drops an import whose names are unused or only types), and no `"use strict"`; an object literal's methods and accessors too) counts, by what it sits in. A declaration that emits nothing (`declare`, a type-only import, a namespace of only types), and a `var` in a namespace or a class's static block, doesn't hide the global it names. |
| `network` | Its uses of the network, as one entry: why, and the files using it; where to is `endpoints`. Importing a network module counts (`node:net`, `node:http`, `node:dns`, Node's internal `_http_client` and `_tls_wrap`, `undici`, `ws`, a path inside `ws`, `undici` or `next/dist/compiled`, and `node-fetch`, `isomorphic-fetch` and `@vercel/fetch`, which Bun answers with its own `fetch` when no package is installed). `Bun.file` and `Bun.write` count too (they fetch and upload an `s3://` URL), unless the path is a string with no scheme, or built from one by `path` (`join`, `resolve` or `normalize`, or another `path` function whose every argument is local), a template starting `/`, `./` or `../`, `import.meta.dir` or `new URL(…, import.meta.url)`. |

Each entry is `{ "files": …, "why": … }`: why the package needs it, and each
file using it, by its path from the package's root, with how many uses there
are. The code is read from its syntax tree
([test/security/src/uses.ts](/test/security/src/uses.ts): oxc for TS and JS,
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
code counts under `eval`. Tests and the website count only for `eval`, since CI
runs them; the rest counts in what a desktop ships. A name the reader can't pin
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
loopback, are left out, as are tests, the website and comments.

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
bun test/security/src/tree-capabilities.ts --write
```

A new entry comes out with an empty `why`, a new endpoint with an empty `kind`
and `why`, and
`test/security/tests/test-capabilities-match-the-tree.sh` fails until they are
filled in.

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
