# @domicile-desktop/test-security

The security gate. Security, like code quality, is enforced by checks; the
security checks are backed by a policy, and only a change to that policy needs a
person's approval. So the gate does two things:

- It **refuses** code that does what its package's policy does not allow, or
  what no policy may. No signature passes it: fix the code, or change the policy.
- It **holds** a change to the policy, or to what enforces it, until a person
  signs an approval of the pull request's head.

Code is checked against the policy at the pull request's head, so a pull request
that adds a call and the policy entry allowing it asks only for a signature of
the policy change.

```sh
bun run turbo test --filter=@domicile-desktop/test-security
```

## How it runs

- `.github/workflows/security-gate.yml` runs `src/main.ts` from main's checkout
  on each push to a pull request someone is landing or signing: one labeled
  `ready to land`, `full tests` or `ready to sign`, or with auto-merge on. It
  also runs when one gets that label or auto-merge, is edited or reopened, and
  on each new comment that holds an armored PGP signature (no other comment
  can change the verdict). A push
  reaches it as `workflow_run` of `security-gate-trigger.yml`, a pull request
  run with no secrets, so `pull_request_target` stays blocked (GitHub's
  default on public repositories). From that run it trusts only
  its name saying nobody is landing the pull request, which can only leave one
  without a verdict, or on the head's older pass until the next sweep.
- It reads the pull request as data: `git diff` against main and its comments.
  A pull request into any other branch fails: a status belongs to a commit,
  so a head judged against another base would pass into main too.
  It never installs, builds or runs anything from the pull request.
- The `domicile-gate` GitHub App posts the `security-gate` commit status. Main's
  ruleset requires it from that app, with no bypass. The app's key is in the
  `gate` environment, which only main may use.
- The job that parses the pull request's code has no key, so a parser
  exploited can't take it, and its status can only be that pull request's at
  its head. A second job, with the key and nothing from the checkout but
  [scripts/post.sh](scripts/post.sh), posts the verdict only if the head is
  still the pull request's and the verdict is just a state and a short plain
  description. The parsing job still runs on
  main's ref, with what any such job can reach, such as main's Actions cache:
  nothing that publishes may restore from it.
- A verdict holds only against the main it was judged on: its policies and
  the merge base decide it. Each push to main marks every open pull request
  pending. Those labeled `ready to land`, `full tests` or `ready to sign`,
  or with auto-merge on, are judged again in one job without the key. Any
  other stays pending until it is one of those, or is edited, reopened or
  signed, so the runners aren't filled for pull requests nobody is landing. If
  main moves under that run, it needs the label. A
  verdict is posted only if main is still where it was judged. That job's
  failures are posted, but each pass is judged again in a run of its own
  before it is: one pull request that broke the shared job could have
  written any other's verdict. A run still waiting to judge it does that,
  keeping its place in line. Nor is a failure from that job once a
  signature came after the comments it was judged on: that signature's own
  run posts, and a queued runner must not let the older failure land over
  it. The pull request stays pending meanwhile, never on an older pass.
  A schedule rechecks a tip of main no recheck
  marked (a dropped event, a recheck cut short), and once it is marked,
  judges again a landing pull request left pending with no gate run coming, up to
  three times ([scripts/recheck.sh](scripts/recheck.sh)). A pull request whose
  commits, title or body skip CI fails. A pass can still merge before its
  pending lands ([KNOWN-GAPS.md](/docs/KNOWN-GAPS.md#security-gate)).
- The workflow's own jobs pass whenever the gate ran: the verdict is only in
  the status. A job that shares the status's name would hold a stale failure,
  since a comment's run reports its check on main, not on the pull request.

## Findings

### Held for a signature

A file moved to a path other rules read, and any moved `package.json`, counts as
removed and added (`src/same-kind.ts`): what it held before was never judged as
what it now is.

| Rule | Flags |
|---|---|
| `sensitive-path` | A change to `.github/` (CI, its scripts and secrets' users), to `platform/core/engine/build/`, `node/`, `deps/` or `crates/` (what crux's trusted runners and the release jobs run from the engine, or build from where they name, which the gate doesn't read; its guards and tests run only on the sandbox runners), the test runner's shell (`test/runner/**/*.sh`, `tools/testing/runner/**/*.sh`), any `package.json`'s `scripts`, `bin` or `directories` and the engine's dependencies (what CI runs on crux, and the programs it finds on `PATH`), any `package.json` with a key twice (bun reads the first, the gate the last), or `.cargo/` anywhere (cargo's wrapper, linker, runner and env), to `test/security/` or `tools/security-gate/` (the gate, other than its Markdown, which nothing runs), to a Python file in the engine's tree (`platform/core/engine/src/**/*.py`, which the build runs or imports beside a script it runs), to any other file in the engine's tree that no reader parses (anything but C-family (not `.inc` or `.def`), Rust, GN and script sources, `.idl`, `.mojom`, Markdown, `README.chromium` and `LICENSE`: a generator's template, a grit or siso file, assembly, an object file), to any file in it outside the directories the engine adds to (`ENGINE_OWN` in `src/sensitive-paths.ts`: it would replace Chromium's own, or stand in for libc's header, as `bits/socket.h` would), to `distro/` (what builds, signs, uploads and installs Domicile's packages, or ships in them, other than its docs, icons, tests, `package.json` and the hashes in `nix/workspace.nix`), the relay's image and deployment (`Dockerfile`, `fly.toml`, `package.nix`) and the command's shell completions, to who reaches an engine interface or which sandbox its service gets (the `Exposed`, `SecureContext`, `RuntimeEnabled`, `ServiceSandbox` and like attributes of an `.idl` or `.mojom` in the engine's tree), to the few engine files that decide which pages and programs may use the desktop's power (`shell_origin.cc`, `site_permissions.cc`, `domicile_electron_page.cc` and the like: no reader can tell whether a check still holds), or an engine line naming a switch that turns off a protection or lets another program drive the browser (`OPENING_SWITCHES`) or a call that runs a script in a page or opens an address (`PAGE_DRIVERS`), reaches the network by a way no policy lists (`REACHERS`), asks another program to act (`STARTERS_ELSEWHERE`), writes a file (`FILE_WRITERS`), or grants a page a permission reads cookies or passwords (`USERS_OWN`), or adds a switch the line doesn't name (`BUILT_SWITCHES`), to `tools/auth/` (the logins `approve` and the npm tools run), the dev shell's commands (`tools/dev-shell/bin/`) and what an agent or editor runs in a checkout (`.claude/`, `.mcp.json`, `.vscode/` and the like), to the screen recorder's code (`platform/media/recorder/src/`, which runs GStreamer pipelines from text: an element named there can reach the network or files unread), an origin added to any `package.json`'s `domicile.origins` (what a shell's page may load from and send to), an entry added to, or changed in, a package's `package.json` `policy`'s `endpoints`, `files`, `env`, `programs`, `eval`, `globals` or `network` (what a package may use, name or hold unreadable; an entry only removed goes through), to what configures what CI runs, installs or updates (any `turbo.json` or `turbo.jsonc`, any `bunfig.toml`, `renovate.json`, any `.gitattributes` (a filter or `working-tree-encoding` changes the bytes CI checks out), `.gitmodules`, `.npmrc`, `.env` files, which can point `bun install` at another registry), to the tools you run with your GPG key or npm login and what builds them (`flake.nix`, which also names the binary caches `nix run` trusts, `distro/nix/bun.nix`, `tools/npm-claim/`), to what picks and unpacks the engine `stable` ships (`distro/nix/engine.nix`, `platform/core/engine/engine-pin.nix`), to the files that hand host power on (`host-hand-offs.ts`, `host-globals.ts`), their callers and the files they hand it to, or to what could alias an import of one (any `tsconfig*.json` or `jsconfig*.json`, any `package.json`'s `imports`, `exports`, `main`, `module` and `browser`, other than `exports`, `main` or `module` pointed only at plain files of its own, none a hand-off or a test, fixture, example or website file). Code-quality settings, such as lint rules, layers, cluster reasons or the clone baseline, are not security policy and change freely. |
| `engine-footprint` | An engine patch that edits a Chromium directory not in `engine-footprint.json`. |
| `engine-patch-code` | What a changed engine patch newly adds to a Chromium file, read from the diff `git am` decodes from the mail (`git mailsplit` + `git mailinfo`), hunk by hunk: a use the file's reader finds (or code it can't parse; a GN run is also read joined to the lines its hunk shows above it, and a run line inside a list or call, or outside any shown opener without starting a statement, is held unless it names a source file or label), any line in a file no reader reads (Python, `DEPS`, …) or in the root `.gn`, a newly removed line some patch adds that opens or closes a comment or a string running on over lines, or ends in a splice (code an earlier patch wrapped in one would compile unread), a removed C++ line a splice above it joins on to, any line removed from the root `.gn` (and a patch that stops adding a line has its code read again), a mode, rename, copy or binary header, or a file named two ways without a rename or named in quotes (git decodes their escapes, so `\000` ends a name); a section without `diff --git`, a `diff --git` header line git doesn't read, any `\ No newline` line, a hunk with no context after line 1, a side that isn't UTF-8, a `Files … differ` line, a control character other than a tab, or a file of more than one message. Also anything under `patches/` that is not a top-level `.patch` file (`git am` reads a `.patch` directory as a Maildir). |
| `engine-pin` | A change to `CHROMIUM_PIN` that doesn't raise `CHROMIUM_VERSION` (or leaves either version unreadable): a pin back to an older Chromium. Also a pin added, removed, or not written as `#` comment lines and then one lowercase commit id, which every reader of it reads alike. CI builds only a pin on Chromium's `main` (`engine-reset.sh`) and checks the version is the pin's, so a version that rises is a forward roll. |
| `engine-network` | An engine patch that edits Chromium's network, sync, crash, metrics, update or sign-in code. |
| `dynamic-code` | An added `eval(`, `new Function(` or shell `eval` in a file no syntax reader parses, such as a shell script. Also a grit `<if` tag in the engine's tree (grit runs its `expr` as Python at build time). In TypeScript, JavaScript, Rust and C++ the policy's `eval` list covers it instead. |
| `new-dependency` | A package new to `bun.lock`, a `bun.lock` package that comes from anywhere but npm at a plain version (a tarball URL, git, GitHub, a file or link, another registry), a package installed under another's name, a removed `bun.lock` (bun then resolves afresh), or a crate new to `Cargo.lock` or, there, from anywhere but crates.io (each new git commit too). Names come from the parsed lockfile, and a workspace package is only one whose `workspace:` path is one of the lockfile's `workspaces`. A new version passes. |
| `uncounted-install` | A `bun.lock` entry the change makes install a test, example or website package (or the repository's own, `root:`) under a name code already loads: an alias (`"innocent": "workspace:@d/test-x@*"`), an override, a name that installed something else before, or a name a dependency's manifest loads (an optional peer, which bun links to a workspace package of that name). Code loading that name unchanged, or inside a dependency, isn't read again, so it would run that code unread. A new test package installed by its own name, and one moved between such places, pass. |
| `install-script` | A change to `trustedDependencies`, which lets a dependency run scripts on install, or to `patchedDependencies` (in a `package.json` or `bun.lock`) or a patch file it names, which `bun install` applies to a dependency's code (its path read as git spells it; one named by an absolute path or one outside the repository is held on every pull request). Also a `bun.lock` or `package.json` with the same key twice in one object, since bun reads the first and the gate the last, or with anything outside its strings that JSON doesn't have, such as a comment or a single quote, which bun never writes. |
| `build-script` | A new or changed `build.rs` (what it writes, such as code the crate `include!`s from `OUT_DIR`, no reader sees) or other Rust file outside a crate's `src/`, `tests/`, `benches/` and `examples/` (a build script by another name, or a module one reads), or a change to a crate's `build`, its `[lib]` table (`proc-macro` in either spelling, or a `proc-macro` crate type) or its old-style `[project]` table. Also a `[[bin]]` built from a test, example or website file (`path = "tests/bin/x.rs"`, or one outside the crate or not a plain string), added or changed: a binary that shipped from there would run code no policy reads. |
| `crate-rename` | A `Cargo.toml` dependency renamed or un-renamed (`harmless = { package = "libc" }`), in any dependency table: the Rust reader would read `harmless::getenv` as that name's, not libc's. Also a change to `[patch]` or `[replace]`, which builds other code (a path, a git repository) as a crate wherever it's used. |
| `new-library` | A library new to a shipped package's `package.json` or a crate's `Cargo.toml`, though the lockfile installs it already for another: the policy doesn't count what code does through one. A new version, the workspace's own packages, and a short list read to reach neither the network nor a program (`HARMLESS_PACKAGES`, `HARMLESS_CRATES`) pass. So is a dependency, catalog entry, override or resolution that gives a name another package or place (`npm:`, a URL, git). |
| `file-write` | A place in the Rust or TypeScript a desktop runs (`apps/`, `platform/`, `shells/`; not tests, `codegen/`, the engine's `scripts/` or `#[cfg(test)]` code) that writes, copies, moves or links a file and wasn't there before the change, or a string naming a file the session runs at its start (`.bashrc`, `autostart/`, `systemd/user`). A call is told from another by the path it is given, a function handed on by its name. No policy says which files a package writes. A write already there may go elsewhere through a variable or a helper with nobody asked. |
| `flake-input` | A `flake.lock` input that is new, whose origin changed, or that is locked to another source or revision: GitHub serves a fork's commits through its parent, so a new revision is held. |
| `nix-fetch` | In a `.nix` file: a URL to a new place (host and first two path segments), a change to the repository, revision or package named (`owner`, `repo`, `rev`, `tag`, `pname`, `crateName`) in a file with a fetcher, another fetcher, or a fixed-output derivation that is new or whose `outputHash` changes. |

### Refused

| Rule | Flags |
|---|---|
| `new-env` | Shipped code that reads an environment variable its package's `package.json` policy doesn't list in `env` for that file, or more often than it counts there ([docs/PACKAGE-POLICY.md](/docs/PACKAGE-POLICY.md)). A name built at run time is `{}`, and so is a program started without an `env` of its own, which inherits every variable. |
| `new-program` | Shipped code that starts a program its package's policy doesn't list in `programs` for that file, or more often than it counts there. A name built at run time is `{}`. |
| `new-eval` | Code, shipped or not, that runs code from a string (`eval`, `Function`, `Compartment` or `import "ses"`, `executeJavaScript`, a string to `setTimeout`, `node:vm`, `node:repl`, a function's `.constructor` or `constructor` named, `with`), or starts a worker on code that isn't a file of its package, where its package's policy doesn't list that exact call for that file in `eval`. |
| `new-code-load` | Code that loads code from a place the reader can't follow (a computed or URL `import()`, an import attribute `type` that runs a file as code, a JSX or `@bun` pragma, `node:module`, the CommonJS wrapper's `arguments` or `.caller`, a loader handed on, a write to `import.meta`, `importScripts`, `Bun.plugin`, `Bun.build`, `Bun.Transpiler`, a bundler plugin's `setup` or hook, a Rust `include!` or `include_str!` of a path the tree doesn't pin, `caller` named, or a built-in module on no reviewed list), where its package's policy doesn't list that exact use for that file in `loadsCode`. |
| `new-host-exposure` | Code that hands host power to code the reader can't follow (`process`, Bun, `import.meta`, the global object, a loader, a built-in module or a shared global handed on whole, a built-in module re-exported, `process`'s listener methods kept), anywhere but the Electron host's `host-hand-offs.ts` and the sandbox's `host-globals.ts`, whatever the policy says, and there where its package's policy doesn't list that exact use for that file in `exposesHost`. |
| `new-native` | Code that uses native code or the raw process (`bun:ffi`, `bun:sqlite`, `node:sqlite`, `node:inspector`, `node:wasi`, a `.node` addon, `process.dlopen`, `process.binding`, a `process` or Bun member no rule reads, `/proc/self/mem`, and every Rust, C++ and GN use that loads or builds native code the reader can't see, such as a C++ include of a file not read as C++), where its package's policy doesn't list that exact use for that file in `native`. |
| `new-reflection` | Code that reads a prototype, constructor or stack frame (`prototype` or another trap's name spelled, V8's call sites, `.valueOf`, `Symbol.species`), where its package's policy doesn't list that exact use for that file in `reflection`. |
| `new-shared-patch` | Code that changes what every file shares (a write to a built-in module or a shared global, a global replaced, a prototype written or handed on, `setPrototypeOf`, `__defineGetter__`, `__defineSetter__`, `__lookupSetter__` or `__proto__` named), where its package's policy doesn't list that exact use for that file in `patchesShared`. |
| `new-global` | Shipped code that reaches a global by a computed name, hands the global object on whole, or reaches any member by a name built from parts, where its package's policy doesn't list that exact access for that file in `globals`. |
| `new-network` | Shipped code that uses the network, or loads an address or HTML it can't pin (by `src`, `href`, any window's `location`, `open`, `navigation.navigate`, the SDK's `browser.open`, `innerHTML` and its kin), in a file its package's policy `network` doesn't list, or more often than it counts there. |
| `new-endpoint` | Shipped desktop code that names a URL its package lacks in its policy, where each endpoint also says its kind and why it is reached (a test fails on one that doesn't). Query and fragment are dropped and interpolations read `{}`; reserved test hosts and loopback are not endpoints. |
| `binary-file` | A binary file, other than an image, video or font, that its package's policy does not pin in `files`. |
| `encoded-text` | In JS or TS: `String.fromCharCode`, `atob(` or a `\x` escape, in a file its package's policy does not pin. |
| `encoded-blob` | A base64 run of 200 characters or a hex run of 128, in a file its package's policy does not pin. |
| `minified` | In JS or TS: an added line over 1000 characters, in a file its package's policy does not pin. |
| `symlink` | A symlink its package's policy does not pin. |
| `submodule` | A submodule. |
| `hidden-text` | A character Unicode lets a renderer show as nothing (a bidi control, zero-width character, soft hyphen, filler, variation selector, tag character), an interlinear annotation, or a line end besides a newline: a carriage return (C and C++ end a line at a lone one), U+2028, U+2029 or U+0085. |
| `lookalike-url` | A URL whose host holds a character outside ASCII. |
| `unusual-name` | A file name with a control character, or bytes that aren't UTF-8, in it. |
| `generated-mismatch` | A generated file that is not what the gate itself makes from its source at the head (`src/generated.ts`), or one the gate could not make. Today that is the engine's `domicile_layer.js`, which the gate bundles from the SDK's `src/desktop/layer.ts` with main's copy of its generator (`platform/sdk/core/codegen/generate-engine-layer.ts`, which the gate holds) with only the packages `BUNDLED` names, at the versions `bun.lock` pins, checked against their integrity: a change to the SDK's sources, to `bun.lock` or to the file itself makes it again. |

A file pinned in its package's policy `files` is pinned by the sha256 of its
contents (of its target, for a symlink), by its path in the package, with why it
has to be that way. Changing the file changes its hash, so a new version is a
policy change too. The tree test fails on a pin that names no file, the wrong
hash or no reason.

Generated files (`isGenerated` in `src/generated.ts`) are not read for the line,
capability or endpoint rules: the gate makes each one from its source with its
own code, never the pull request's, and refuses it unless it matches
(`generated-mismatch`). Docs (`*.md`) are not read for the line rules.

## Approving

```sh
nix run github:cprussin/domicile#approve -- <pull request>...
# or, from a checkout after `bun install`:
tools/security-gate/scripts/approve.sh <pull request>...
```

- Given several pull requests, it goes through them in order, each exactly as
  if approved alone (its own report, diff, prompt and signature), then lists
  which it signed. It fails unless it signed them all.
- Findings you signed in the last two hours, or that the gate passed since,
  aren't asked about again, unless it failed them: it says so, and the gate
  checks the signature on its own. Signing
  takes the `ready to sign` label off the pull request.
- Shows, in order (`src/approve-view.ts`): the pull request's title and
  author, and its description, marked as the author's unverified words, each
  line folded to 72 columns behind a gutter it can't draw, blank runs as one
  and at most 60 rows,
  then a rule the gate draws where its own text starts; what
  fails whatever is signed, if anything, by rule and file; each permission
  you're signing for (`src/signing-items.ts`): what it is, the package that
  has it, whether it is new, and its changed lines, each at its line number.
  Then each refused file, with how to fix it and its diff; then the full diff,
  files held for a signature first.
  - The list names what a signature covers and never says a change is safe. It
    leaves lines that hold only a comment, by the file's syntax tree, and past
    40 lines those that name nothing telling (a secret, a request, a pipeline's
    element) to the full diff, with how many. It lists every changed line of
    code of the gate, the engine's access checks, host power, your signing
    tools and a package.json.
  - A package goes by its name on main. A new one, or one with a name another
    has, has its path after it.
  - A permission of a policy shows each place the package's code uses it at the
    head, read from its syntax tree by `src/uses.ts`; one whose code or files
    changed shows only those. One whose why alone is reworded isn't listed: it
    needs no signature.
- The description is labeled as
  unverified since it is where a prompt injection or a false "this is safe"
  would be. Every policy key has a describer (`src/policy-changes.ts`) or is
  marked as no security matter, which the types require, and a key the schema
  doesn't know stops the report rather than go unshown. Text from the pull
  request is shown with its control, bidi and zero-width characters as text.
  While anything is refused it offers nothing to sign, since no signature
  passes it, nor while the pull request doesn't merge cleanly into main,
  since merging main in makes a new head. Otherwise it signs `domicile-gate approve`, the repository, the pull request and
  the findings' fingerprint with your GPG key, and posts the signature as a
  comment.
- It finds them itself, without waiting on the gate's run: it fetches the pull
  request's commits into a throwaway shallow clone (main's tip, the head and
  the commits back to their merge base: commits and trees, and only the file
  contents the checks read, all at once: `src/fetch-judged.ts`), and runs
  `src/findings.ts`, the gate's own checks, against them with the policy of
  the flake it was run from: main, for `github:cprussin/domicile#approve`, or
  of the checkout `scripts/approve.sh` is in. If
  it can't, it says why and shows GitHub's diff alone. On a terminal it says
  which of these it is doing, and for how long.
- It lasts as long as what the findings judged (`src/held-fingerprint.ts`):
  each finding's rule and path, and its subject, which is exactly what it
  judged, such as the new dependency names or a package's policy keys before
  and after, or else the file's change as it would land: from main's tip to
  the head merged onto it, a diff with three lines of context but no line
  numbers, each hunk with as much more context as makes its old lines unique in
  main (a binary file: its contents on both sides; a head that
  conflicts: that, by its head), read as bytes. Main changing the same file
  elsewhere, with or without a rebase, fixing a conflict elsewhere, refreshing a
  hash or changing code that no finding is about keeps it. A change to anything
  a finding judged ends it, as does main changing lines within three of the
  change, or the edit landing on another identical block. The fingerprint
  names neither the head nor the base, but the signature names the pull request, so it can't be reused on
  another. A signature of a head, as approvals were signed before, still
  approves that head, or a write-back on it: see below.
- `approvers.txt` lists the primary key fingerprints that may approve. Their
  public keys are downloaded on each run, so an extended or new subkey needs no
  change here.

## Write-backs

Some pull request runs commit something they computed, such as the engine
repin after a build. [Write back](/.github/workflows/writeback.yml) pushes that
one commit and stamps it with a `domicile-writeback` status from the
`domicile-gate` app, then runs the gate again. An approval of the commit under
it carries over when the write-back:

- has the stamp, which no pull request's own workflow can post, since the app's
  key is only in the `gate` environment;
- sits on the commit the run ran, which `writeback-apply.sh` checks against
  GitHub's record of the run, so only approved code made it; and
- needs no approval itself: one parent, and no finding between that parent
  and it.

A write-back on top of a write-back carries over the same way. Anything else
on top, including a write-back that has a finding of its own, needs a new
approval of the head (`src/writeback-chain.ts`).

## Setup

- A GitHub App `domicile-gate`, installed on this repository, with only
  "Commit statuses: write". Its client ID is the `GATE_APP_CLIENT_ID` variable
  and its private key the `GATE_APP_PRIVATE_KEY` secret, both in the `gate`
  environment.
- The `gate` environment's deployment branches: `main` only.
- A ruleset on main: require the `security-gate` status from `domicile-gate`,
  with an empty bypass list.
