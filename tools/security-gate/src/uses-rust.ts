/**
 * What a Rust file uses (./uses), read from its syntax tree.
 *
 * A path is read as written after its `use` and `type` aliases, so
 * `use std::process::Command as Run; Run::new("git")` starts `git`. A name
 * counts as a literal only where the tree pins it: a string, or a `const` or
 * `static` the file binds once that holds one. Inside a macro the arguments
 * are read as code where they parse as code; where they don't, and in any
 * part of the file the grammar can't read, line patterns read it, so a use
 * there is never passed over. Test modules and tests don't ship and aren't
 * read.
 */
import { posix } from "node:path";
import type { Node } from "web-tree-sitter";
import { ANY_SERVICE, serviceKey } from "./dbus-services";
import { isUncounted } from "./package-of";
import { descendants, syntaxTree } from "./tree-sitter";
import type { LinePattern, Use } from "./use";
import {
  COMPUTED,
  CPP,
  collapsed,
  namesEnviron,
  patternUses,
  quoted,
  RUST,
  syscallUse,
  unescaped,
} from "./use";

/** Functions that read one environment variable, named by their argument. */
const ENV_READS = new Set([
  "glib::getenv",
  "libc::getenv",
  "libc::secure_getenv",
  "std::env::var",
  "std::env::var_os",
]);
/**
 * Functions that change the process's own environment, which every program
 * it starts later inherits (`LD_PRELOAD` loads a library into each, `PATH`
 * picks what a bare name runs) and some libraries read again (GStreamer's
 * `GST_PLUGIN_PATH`).
 */
const ENV_WRITES =
  /^(?:std::env::(?:set_var|remove_var)|nix::env::clearenv)$|(?:^|::)(?:libc::(?:setenv|unsetenv|putenv|clearenv)|glib::(?:setenv|unsetenv)|glib(?:::ffi|_sys)::g_(?:setenv|unsetenv))$/u;
/**
 * Variables a start may be given by a literal name: ones nothing reads to
 * pick code to run or load. Any other name, or one the reader can't pin,
 * may (`LD_PRELOAD`, `PATH`, `BASH_ENV`, `XDG_CONFIG_HOME`'s git config,
 * `DOMICILE_TERMINAL`), so it counts.
 */
const PLAIN_VARIABLES =
  /^(?:JOURNAL_STREAM|XDG_ACTIVATION_TOKEN|DESKTOP_STARTUP_ID|RUST_LOG|RUST_BACKTRACE|NO_COLOR|TERM)$/u;
/**
 * libc's `environ`, by any path (`nix::libc::environ`): it reads the whole
 * environment, and anything holding it can write it as `setenv` does.
 */
const ENV_POINTER = /(?:^|::)libc::_{0,2}environ$/u;
/** Functions that read the whole environment. */
const ENV_ALL = new Set([
  "glib::environ",
  "glib::listenv",
  "libc::environ",
  "std::env::vars",
  "std::env::vars_os",
]);
/**
 * Macros that read one variable of the build's environment into the code,
 * matched against the macro's path after the file's `use` aliases.
 */
const ENV_MACROS = /(?:^|::)(?:option_)?env$/u;
/**
 * Macros that read a file into the build, code or bytes: by a path the tree
 * doesn't pin, as `concat!`, any file, `/proc/self/environ` included.
 */
const INCLUDES = /(?:^|::)include(?:_bytes|_str)?$/u;
/**
 * Macros of machine code, which can make any system call. These and the two
 * above are matched by their last segment, whatever reaches them:
 * `crate::env!` and `super::asm!` are std's through another module's `use`.
 */
const ASSEMBLY = /(?:^|::)(?:asm|global_asm|naked_asm)$/u;
/** The first segments of a path that start in this crate, not another's. */
const CRATE_RELATIVE = /^(?:(?:crate|super|self|\$crate)(?:::|$))+/u;
/**
 * Where a path this crate reaches through another module of its own may
 * really lead: `crate::m::env::var` is `std::env::var` after `m`'s
 * `use std::env`, and `super::getenv` is libc's.
 */
const GATED_ROOTS = [
  "core",
  "core::arch",
  "gio",
  "glib",
  "gstreamer",
  "libc",
  "libloading",
  "nix::unistd",
  "std",
  "std::arch",
  "std::env",
  "std::process",
];
/**
 * Attributes that hand code to the loader or the linker by name: a function
 * in `.init_array` runs with the environment as its third argument, and an
 * unmangled or renamed symbol can stand in for libc's own.
 */
const LINKS = /\b(?:link_section|no_mangle|export_name)\b/u;
/**
 * Functions that load a native library: code the reader can't see. A
 * GStreamer pipeline or element made by name loads any plugin it names, one
 * that reaches the network (`souphttpsrc`) or files among them, so it counts
 * by its text too, through any crate that re-exports GStreamer (`gst::`),
 * and so does glib's, gio's or GStreamer's raw C API (`glib::ffi`, `*_sys`),
 * which reaches all of the above with no Rust name the reader knows.
 */
const LOADS =
  /^(?:libloading::(?:os::unix::)?Library::(?:new|open|this)|libc::dl(?:m?open|v?sym))$|(?:^|::)(?:gstreamer|gst)::(?:parse::(?:launchv?(?:_full)?|bin_from_description\w*)|parse_(?:launch|bin_from_description)\w*|\w*Factory::\w+|Element::make_from_uri|Registry::\w+|Plugin::\w+|PluginFeature::\w+|DeviceProvider\w*::\w+|DeviceMonitor::\w+)$|(?:^|::)(?:gst_check|gstreamer_check)::Harness::\w+$|(?:^|::)(?:PW_KEY_|SPA_KEY_)?(?:LIBRARY_NAME\w*|CONFIG_(?:OVERRIDE_)?(?:NAME|PREFIX|EXT))$|(?:^|::)load_module$|(?:^|::)(?:(?:glib|gio|gobject|gmodule|gst\w*|gstreamer\w*|pipewire|libspa)_sys|(?:glib|gio|gst\w*|gstreamer\w*)::(?:ffi|gobject_ffi))::\w+$/u;
/**
 * What runs memory as code, or reaches another program's: a `transmute`
 * (which makes a number a function), pages made executable, and `ptrace` and
 * its kin.
 */
const MEMORY =
  /^libc::(?:mprotect|pkey_mprotect|PROT_EXEC|ptrace|process_vm_\w+|process_madvise)$|(?:^|::)(?:mman::mprotect|sys::ptrace(?:::\w+)?|process_vm_\w+|map_exec|make_exec)$|^rustix::(?:mm|runtime)(?:::|$)|(?:^|::)(?:mem|intrinsics)::transmute(?:_copy|_unchecked)?$/u;
/** A mapping, whose third argument says whether its pages run. */
const MAPS = /^libc::mmap(?:64)?$/u;
/** A name of libc's protections bound to a value here (`const PROT_READ: i32 = 7`). */
const BINDS_PROTECTION =
  /\b(?:const|static|let|mut|ref)\s+PROT_|\bPROT_\w+\s*:(?!:)/u;
/** One of libc's protections that runs nothing. */
const PLAIN_PROTECTION = /^libc::PROT_(?:READ|WRITE|NONE)$/u;
/** memmap2's methods that make a mapping's pages executable. */
const MAPS_CODE = /^(?:map_exec|make_exec)$/u;
/** libc's raw system call: what it does is its first argument's number. */
const SYSCALL = /^libc::syscall$/u;

/**
 * libc functions that only read state, poll, act on the caller's own file
 * descriptors, process, threads, memory or terminal, look up a time, a user
 * or the host, or operate on a socket another `libc::socket`/`connect` the
 * reader already counts for `network` had to make: nothing a policy must
 * grant. Every OTHER call written as `libc::<name>` is an unknown native
 * call, held by default (see `LIBC_CALL`), so a new sensitive one — `setuid`,
 * `chroot`, `mount`, `unshare`, `prctl`, `kill`, `memfd_create`, … — is
 * caught with no name added to any blocklist.
 */
const HARMLESS_LIBC =
  /^libc::(?:get(?:uid|euid|gid|egid|pid|ppid|tid|sid|pgrp|pgid|priority|rlimit|groups|resuid|resgid|hostname|domainname|sockname|peername|sockopt|random|pwuid_r|pwnam_r|grgid_r|grnam_r|loadavg|pagesize|dtablesize|cwd)|e?poll|p?poll|select|epoll_(?:wait|pwait|ctl|create1?)|fcntl|ioctl|dup2?3?|flock|f?access(?:at)?|pipe2?|close|read|write|pread|pwrite|readv|writev|lseek|isatty|ttyname_r|fstat(?:at|fs|vfs)?|l?stat|statfs|statvfs|fstatvfs|clock_get(?:time|res)|clock_nanosleep|gettimeofday|time|localtime_r|gmtime_r|mktime|nanosleep|getrandom|m?alloc|calloc|realloc|free|__errno_location|major|minor|makedev|tc(?:get|set)(?:attr|pgrp)|tcflush|tcflow|tcdrain|cf(?:get|set)[io]speed|cfmakeraw|sig(?:empty|fill|add|del)set|sigismember|pthread_sigmask|sigprocmask|signal|sigaction|bind|listen|accept4?|getsockname|getpeername|getsockopt|setsockopt|recv(?:from|msg)?|sendmsg|shutdown|munmap|mremap|msync|madvise|sysconf|uname|if_(?:nametoindex|indextoname)|strerror(?:_r)?|wait(?:id|pid|4)?)$/u;
/** Any `libc::<fn>`: the held-by-default root for a call `HARMLESS_LIBC` leaves. */
const LIBC_CALL = /^libc::[a-z]\w*$/u;
/**
 * rustix's typed wrappers that change privilege, namespaces or mounts, or
 * signal another process: the sensitive siblings of its `net`, `mm` and
 * `runtime` modules, which NETWORK and MEMORY already count. rustix is in the
 * lockfile, so these reach the tree with no new-library hold to stop them.
 */
const RUSTIX_NATIVE =
  /^rustix::(?:mount::|system::(?:reboot|sethostname|setdomainname)\b|thread::(?:unshare|move_into_(?:link|thread)_name_space|set_(?:uid|gid|groups|thread_uid|thread_gid|name))\b|process::(?:chroot|set_uid|set_gid|set_groups|setsid|set_rlimit|pivot_root|membarrier|kill_(?:process|process_group|current_process_group))\b)/u;
/**
 * The same sensitive family through the `nix` wrapper crate, held even though
 * `nix` is not in the lockfile today (so adding it is already a held
 * new-library change): a transitive path to it, or a later direct one,
 * can't then reach these unsigned. `nix::unistd::fork`/`exec*` are programs
 * through STARTS; `nix::sys::ptrace`/`mman::mprotect` are native through
 * MEMORY; these are the privilege, namespace, mount, module, signal and
 * machine-control siblings.
 */
const NIX_NATIVE =
  /^nix::(?:unistd::(?:set(?:re|res|e)?[ug]id|setgroups|initgroups|chroot|pivot_root|setsid|setpgid|daemon|acct|set(?:host|domain)name)|sched::(?:unshare|setns|clone3?)|mount(?:::|$)|sys::(?:reboot(?:::|$)|prctl(?:::|$)|personality(?:::|$)|signal::(?:kill|killpg|tgkill)|memfd::memfd_create|capabilities::))\b/u;

/** A `Command`'s `envs`, called by its path (`Command::envs(&mut c, …)`). */
const COMMAND_ENVS = /(?:^|::)process::Command::envs$/u;
/** A `Command`'s `env` or `env_remove`, called by its path. */
const COMMAND_ENV = /(?:^|::)process::Command::env(?:_remove)?$/u;

/** A `Command::new`, of std's or an async runtime's. */
const COMMAND_NEW = /(?:^|::)process::Command::new$/u;
/**
 * Types whose `new` starts a program or loads a library: named in an `impl`,
 * a `type` or a macro's arguments, `Self::new` or `<$t>::new` reaches it.
 */
const GATED_TYPE =
  /(?:^|::)process::Command$|^libloading::(?:os::unix::)?Library$/u;
/** Functions that start or become a program, by a name nobody pins. */
const STARTS =
  /^(?:libc::(?:v?fork|\w*exec\w*|posix_spawn\w*|pidfd_spawnp?|system|popen|wordexp)|nix::unistd::(?:fork|\w*exec\w*)|glib::spawn_(?:async|sync|command_line)\w*|gio::(?:Subprocess(?:Launcher)?::\w+|AppInfo::\w+|DesktopAppInfo::\w+))$/u;
/**
 * This repository's own functions that start the program their caller names,
 * and its messages and structs that ask for one: a call, or one built, counts
 * where it is made, as a `Command::new` of that program would.
 */
const WORKSPACE_STARTS =
  /(?:^|::)(?:spawn_client|start_client|client_command|held_command|inhibit_idle|through_wrappers|compositor_socket::launch|trace::(?:record|traced)|spawn::(?:engine|compositor))$/u;
/** Those of them named as many a local is. */
const COMMON_STARTS = /^(?:compositor|engine|launch|record|traced)$/u;
const WORKSPACE_START_TYPES =
  /(?:^|::)(?:ClientRequest|SystemRequest|ChromeMessage|Self|spawn)::Spawn$|^Spawn$|(?:^|::)ChromeMessage::Exec$|(?:^|::)Request::Launch$/u;
/** Paths that reach the network. */
const NETWORK =
  /^(?:std::net::(?:TcpStream|TcpListener|UdpSocket|ToSocketAddrs|lookup_host)|rustix::(?:net|io_uring)(?:::|$)|(?:tokio|async_std|mio)::net|(?:reqwest|hyper|hyper_util|ureq|isahc|surf|tungstenite|tokio_tungstenite|socket2|quinn)(?:::|$)|libc::(?:socket|connect|getaddrinfo\w*|gethostby\w+|getnameinfo|res_\w+|send(?:to|m?msg))$|gio::(?:Socket\w*|Resolver|Network\w*|Inet\w*|TcpConnection|Tls\w*|Unix\w*Address|DBusConnection::(?:new_)?for_address\w*|File::for_(?:uri|parse_name|commandline_arg\w*))(?:::|$)|(?:gstreamer|gst)_(?:play|player|pbutils|rtsp\w*|webrtc|net|sdp)(?:_sys)?(?:::|$)|(?:\w+::)*(?:PW_KEY_)?REMOTE_NAME$)/u;

/**
 * PipeWire's property keys that load what they name: a remote to connect to
 * (any address, `tcp:` too), and a SPA library or a config file whose
 * `context.modules` load native modules.
 */
const pipewireKey = (key: string): "native" | "network" | undefined => {
  if (/(?:^|\.)remote\.name$/u.test(key)) {
    return "network";
  }
  // `library.name.system` and the like pick the loop's and D-Bus's SPA
  // libraries too, under a `context.data-loop.` prefix as well; an override
  // config loads its modules as the config does.
  return /(?:^|\.)library\.name(?:\.|$)|^config\.(?:override\.)?(?:name|prefix|ext)$/u.test(
    key,
  )
    ? "native"
    : undefined;
};

/** The use naming the D-Bus service `name`, at `at`, makes, if any. */
const serviceUses = (name: string, at: number): Use[] => {
  switch (serviceKey(name)) {
    case "programs":
      return [{ at, entry: name, key: "programs" }];
    case "network":
      return [{ at, key: "network" }];
    default:
      return [];
  }
};

/** A D-Bus connection to a bus by its address, not the session's or the system's. */
const BUS_ADDRESS = /(?:^|::)Builder::address$/u;
/** A D-Bus proxy made for the service its second argument names. */
const PROXY_NEW = /(?:^|::)\w*Proxy::new(?:_owned)?$/u;
/** `Connection::call_method`, by its path: its first argument is the connection. */
const CALL_METHOD = /(?:^|::)Connection::call_method$/u;
/** A proxy builder's or message's service, set by path. */
const DESTINATION = /(?:^|::)Builder::destination$/u;

/** The argument of zbus's `#[proxy(…)]` that names the type it makes. */
const PROXY_NAME = /\b(?:async|blocking)_name\s*=(?!=)/u;

/** Line patterns for what the grammar can't read. */
const FALLBACK: readonly LinePattern[] = [
  {
    // `select! { _ = x => start_client(…) }`: a start of ours in a macro.
    pattern:
      /\b(?:(?:spawn_client|start_client|client_command|held_command|inhibit_idle|through_wrappers)\s*\(|(?:compositor_socket\s*::\s*launch|trace\s*::\s*(?:record|traced)|spawn\s*::\s*(?:engine|compositor))\b|(?:ClientRequest|SystemRequest|ChromeMessage|spawn)\s*::\s*(?:Spawn|Exec)\s*\{|\bRequest\s*::\s*Launch\s*\{)/gu,
    use: (_match, at) => ({ at, entry: COMPUTED, key: "programs" }),
  },
  {
    // A D-Bus call to a service not written out there.
    pattern:
      /\b(?:call_method\s*\((?!\s*(?:Some\s*\(\s*"[^":\\][^"\\]*"\s*\)|None\b|"))|Proxy\s*::\s*new(?:_owned)?\s*\([^,()]*,\s*(?!"[^":\\][^"\\]*")|destination\s*\(\s*(?!"[^":\\][^"\\]*"))/gu,
    use: (_match, at) => ({ at, entry: ANY_SERVICE, key: "programs" }),
  },
  {
    // `type Units = $p;`: a name for any type, a proxy's among them.
    pattern:
      /\btype\s+[^=;{}]+=\s*[^;{}]*\$|\b(?:async|blocking)_name\s*=(?!=)/gu,
    use: (_match, at) => ({ at, entry: ANY_SERVICE, key: "programs" }),
  },
  {
    pattern: /\bBuilder\s*::\s*address\b/gu,
    use: (_match, at) => ({ at, key: "network" }),
  },
  {
    // PipeWire's key constants and `load_module`, in what the grammar can't
    // read: `properties! { *keys::REMOTE_NAME => r }`. Its key strings are
    // read, unescaped, by `namedIn`.
    pattern:
      /\b(?:PW_KEY_|SPA_KEY_)?(?:REMOTE_NAME|LIBRARY_NAME\w*|CONFIG_(?:OVERRIDE_)?(?:NAME|PREFIX|EXT))\b|\bload_module\b/gu,
    use: (match, at) =>
      match[0].includes("REMOTE")
        ? { at, key: "network" }
        : { at, entry: collapsed(match[0]), key: "native" },
  },
  {
    pattern: /\benv\s*::\s*var(?:_os)?\s*\(\s*(?:"([^"\\]*)"\s*\))?/gu,
    use: (match, at) => ({ at, entry: match[1] ?? COMPUTED, key: "env" }),
  },
  {
    pattern: /\benv\s*::\s*vars(?:_os)?\b/gu,
    use: (_match, at) => ({ at, entry: COMPUTED, key: "env" }),
  },
  {
    // A write to the process's environment, by any path (`ENV_WRITES`).
    pattern:
      /\b(?:set_var|remove_var|setenv|unsetenv|putenv|clearenv|g_setenv|g_unsetenv)\b/gu,
    use: (match, at) => ({ at, entry: match[0], key: "patchesShared" }),
  },
  {
    pattern: /\b(?:secure_)?getenv\s*\(/gu,
    use: (_match, at) => ({ at, entry: COMPUTED, key: "env" }),
  },
  {
    // libc's `environ` by any path, as C++'s fallback reads it.
    pattern: /\b_{0,2}environ\b/gu,
    use: (_match, at) => ({ at, entry: COMPUTED, key: "env" }),
  },
  {
    // …which can write it as `setenv` does.
    pattern: /\b_{0,2}environ\b/gu,
    use: (match, at) => ({ at, entry: match[0], key: "patchesShared" }),
  },
  {
    // The whole block where it closes in what the grammar couldn't read,
    // comments left out, or only its opening where it doesn't.
    pattern: /\bextern\s*(?:"[^"\n]*"\s*)?\{(?:[^{}]*\})?/gu,
    use: (match, at) => ({
      at,
      entry: collapsed(match[0].replace(/\/\/[^\n]*/gu, "")),
      key: "native",
    }),
  },
  {
    pattern: /\b(?:option_)?env\s*!\s*[([{]\s*(?:"([^"\\]*)")?/gu,
    use: (match, at) => ({ at, entry: match[1] ?? COMPUTED, key: "env" }),
  },
  {
    pattern: /"(?:[^"\n]*\/)?environ(?!\w)[^"\n]*"/gu,
    use: (_match, at) => ({ at, entry: COMPUTED, key: "env" }),
  },
  {
    // A macro named by a `macro_rules!` metavariable or repetition, `$x!(…)`
    // or `$($p)::*!(…)`: any macro, `env!` or `asm!` as well.
    pattern: /(?:\$\s*\p{ID_Continue}*|[)*+?])\s*!\s*[([{]/gu,
    use: (match, at) => ({ at, entry: collapsed(match[0]), key: "native" }),
  },
  {
    // A path built from a metavariable or a repetition, `std::$m::$f` or
    // `std::$($t)*`: any path, `env::var` as well.
    pattern:
      /::\s*\$(?!crate(?!\p{ID_Continue}))|\$\s*(?!crate(?!\p{ID_Continue}))[\p{ID_Start}_]\p{ID_Continue}*\s*::|\)\s*(?:(?:"(?:[^"\\]|\\[\s\S])*"|[^\s()[\]{}]+?)\s*)?[*+?]\s*::/gu,
    use: (match, at) => ({ at, entry: collapsed(match[0]), key: "native" }),
  },
  {
    pattern: /\b(?:asm|global_asm|naked_asm)\s*!\s*[([{][^\n]*/gu,
    use: (match, at) => ({ at, entry: collapsed(match[0]), key: "native" }),
  },
  {
    pattern:
      /\binclude(?:_bytes|_str)?\s*!\s*[([{]\s*(?!"[^"\\]*"\s*[)\]}])[^\n]*/gu,
    // Source or text from a path the tree doesn't pin is `loadsCode`; bytes
    // may be machine code.
    use: (match, at) => ({
      at,
      entry: collapsed(match[0]),
      key: /^include_bytes/u.test(match[0]) ? "native" : "loadsCode",
    }),
  },
  {
    // `include!` of a literal other than a `.rs` compiles a file the Rust
    // reader doesn't read (unparsed, a cxx block can't be told apart).
    pattern:
      /\binclude\s*!\s*[([{]\s*"(?![^"\\]*\.rs"\s*[)\]}])[^"\\]*"[^\n]*/gu,
    use: (match, at) => ({ at, entry: collapsed(match[0]), key: "loadsCode" }),
  },
  {
    // Wherever it stands: an attribute can span lines or hold a `]` in a
    // string, and one built from a metavariable shows only its words.
    pattern: /[^\n]*\b(?:link_section|no_mangle|export_name)\b[^\n]*/gu,
    use: (match, at) => ({ at, entry: collapsed(match[0]), key: "native" }),
  },
  {
    pattern:
      /\bLibrary\s*(?:::\s*<[^<>]*>\s*)?>?\s*::\s*(?:new|open|this)\b(?:\s*\([^)\n]*\)?)?|\b(?:dlm?open|dlv?sym|syscall)\s*\([^)\n]*\)?/gu,
    use: (match, at) => ({ at, entry: collapsed(match[0]), key: "native" }),
  },
  {
    pattern:
      /\b(?:mprotect|pkey_mprotect|PROT_EXEC|ptrace|process_vm_\w+|map_exec|make_exec|transmute\w*)\b/gu,
    use: (match, at) => ({ at, entry: match[0], key: "native" }),
  },
  {
    // A mapping's protection is read only where the grammar reads the call.
    pattern: /\bmmap(?:64)?\s*\([^)\n]*\)?/gu,
    use: (match, at) => ({ at, entry: collapsed(match[0]), key: "native" }),
  },
  {
    pattern:
      /\bCommand\s*(?:::\s*<[^<>]*>\s*)?>?\s*::\s*new\b(?:\s*\(\s*(?:"([^"\\]*)"\s*\))?)?/gu,
    use: (match, at) => ({ at, entry: match[1] ?? COMPUTED, key: "programs" }),
  },
  {
    pattern:
      /\b(?:libc\s*::\s*(?:v?fork|\w*exec\w*|posix_spawn\w*|pidfd_spawnp?|system|popen|wordexp)|unistd\s*::\s*(?:fork|\w*exec\w*))\b/gu,
    use: (_match, at) => ({ at, entry: COMPUTED, key: "programs" }),
  },
  {
    pattern:
      /\b(?:TcpStream|TcpListener|UdpSocket|ToSocketAddrs|to_socket_addrs|getaddrinfo|gethostby\w+)\b|\brustix\s*::\s*net\b|\b(?:reqwest|hyper|ureq|isahc|surf|tungstenite|tokio_tungstenite|socket2|quinn)\s*::|\b(?:tokio|async_std|mio)\s*::\s*net\b|\blibc\s*::\s*(?:socket|connect)\b/gu,
    use: (_match, at) => ({ at, key: "network" }),
  },
];

/** An attribute that marks the next item as a test's. */
const CFG_TEST = /^#\[\s*cfg\s*\(\s*test\s*\)/u;

/**
 * Whether `node` is an item only tests build: under `#[cfg(test)]`. A
 * `#[test]` alone doesn't say: `test` is a prelude macro any `use`, glob or
 * `#[macro_use]` (in this file or a parent) can replace with one that keeps
 * the function in every build.
 */
export const isTestOnly = (node: Node): boolean => {
  let previous = node.previousNamedSibling;
  while (
    previous !== null &&
    (previous.type === "attribute_item" ||
      previous.type === "line_comment" ||
      previous.type === "block_comment")
  ) {
    if (previous.type === "attribute_item" && CFG_TEST.test(previous.text)) {
      return true;
    }
    previous = previous.previousNamedSibling;
  }
  return false;
};

/**
 * `text` as a path, without comments, whitespace, a leading `::`, generics or the `r#`
 * of a raw identifier (`std::env::r#var` is `std::env::var`).
 */
export const pathText = (text: string): string => {
  let path = qualifiedSelf(
    unparenthesized(blanked(text).code).replace(/^::\s*/u, ""),
  )
    .replace(/\s+/gu, "")
    .replace(/(?<!\p{ID_Continue})r#(?=[\p{ID_Start}_])/gu, "")
    .replace(/^::/u, "");
  for (let before = ""; before !== path; ) {
    before = path;
    path = path.replace(/(?:::)?<[^<>]*>/gu, "");
  }
  return path;
};

/** `text` without parentheses around it all: `type C = (Command);` names `Command`. */
const unparenthesized = (text: string): string => {
  let inner = text.trim();
  while (/^\([\s\S]*\)$/u.test(inner)) {
    inner = inner.slice(1, -1).trim();
  }
  return inner;
};

/** A qualified self type's `as`, after a space or a closing bracket. */
const TOP_AS = /(?<=[\s)\]>])as(?=\s|::)/uy;

/**
 * `text` with a leading qualified self type, `<T>::new`, `<(T)>::new` or
 * `<T as Tr>::new`, read as `T::new`: the function is `T`'s.
 */
const qualifiedSelf = (text: string): string => {
  if (!text.startsWith("<")) {
    return text;
  }
  // Literals blanked, offsets kept: a `'('` or `'>'` is no bracket.
  const { bare } = blanked(text);
  let depth = 0;
  // Brackets of a const argument or a tuple, whose `<` and `>` compare
  // (`<C<{ 1 > 0 }> as T>::new`).
  let nested = 0;
  // Where the type's own `as` starts, not one inside a const argument.
  let asAt: number | undefined;
  for (let index = 0; index < text.length; index += 1) {
    const char = bare[index] ?? "";
    if (depth === 1 && nested === 0 && asAt === undefined) {
      TOP_AS.lastIndex = index;
      if (TOP_AS.test(bare)) {
        asAt = index;
      }
    }
    if ("({[".includes(char)) {
      nested += 1;
    } else if (")}]".includes(char)) {
      nested -= 1;
    } else if (nested > 0) {
      // Inside a bracket: not the type's own `<` or `>`.
    } else if (char === "<") {
      depth += 1;
    } else if (char === ">" && bare[index - 1] !== "-") {
      depth -= 1;
      if (depth === 0) {
        // A parenthesized type is that type: `<(Command)>::new`, also
        // `<(Command)as T>::new` and `<Command as::m::T>::new`.
        const inner = unparenthesized(text.slice(1, asAt ?? index));
        return `${qualifiedSelf(inner)}${text.slice(index + 1)}`;
      }
    }
  }
  return text;
};

/** What the walk needs of the whole file, read before it. */
type Facts = {
  /** Each name a `use` or `type` brings in, and the path it stands for. */
  readonly aliases: ReadonlyMap<string, readonly string[]>;
  /** Each module a `use …::*` brings everything in from. */
  readonly globs: readonly string[];
  /** The string held by the `const` or `static` bound once under `name`. */
  readonly constant: (name: string) => string | undefined;
  /** Whether the file binds `name` itself: a local, parameter or item. */
  readonly bound: (name: string) => boolean;
  /** Whether the file gives `name` to an item of its own or an alias. */
  readonly defines: (name: string) => boolean;
};

/** Each path `node`, a `use` argument under `prefix`, brings in, by local name. */
const importedPaths = (
  node: Node | null,
  prefix: string,
): { local?: string; path: string; glob?: boolean }[] => {
  if (node === null) {
    return [];
  }
  switch (node.type) {
    case "use_as_clause": {
      // `use std::env::{self as e}` names `std::env` itself.
      const path = pathText(
        `${prefix}${node.childForFieldName("path")?.text ?? ""}`,
      ).replace(/::self$/u, "");
      const raw = node.childForFieldName("alias")?.text;
      const alias = raw === undefined ? undefined : pathText(raw);
      return [{ path, ...(alias === undefined ? {} : { local: alias }) }];
    }
    case "scoped_use_list": {
      const path = node.childForFieldName("path")?.text;
      return importedPaths(
        node.childForFieldName("list"),
        path === undefined ? prefix : `${prefix}${path}::`,
      );
    }
    case "use_list":
      return node.namedChildren.flatMap((item) => importedPaths(item, prefix));
    case "use_wildcard":
      return [
        {
          glob: true,
          path: pathText(`${prefix}${node.text}`).replace(/::\*$/u, ""),
        },
      ];
    default: {
      const path = pathText(`${prefix}${node.text}`);
      const segments = path.split("::");
      const last = segments.at(-1) ?? "";
      return last === "self"
        ? [
            {
              local: segments.at(-2) ?? "",
              path: segments.slice(0, -1).join("::"),
            },
          ]
        : [{ local: last, path }];
    }
  }
};

/** The facts about the file `root` the walk reads. */
export const factsOf = (root: Node): Facts => {
  // Every path a name is bound to anywhere in the file, in any module: one
  // module's `use core::fmt as env` doesn't hide another's `use std::env`.
  const aliases = new Map<string, string[]>();
  const alias = (name: string, path: string) => {
    aliases.set(name, [...(aliases.get(name) ?? []), path]);
  };
  const globs: string[] = [];
  const items = new Set<string>();
  const bindings = new Map<string, number>();
  const strings = new Map<string, string | undefined>();
  const bind = (name: string) => {
    bindings.set(name, (bindings.get(name) ?? 0) + 1);
  };
  for (const node of descendants(root, () => false)) {
    if (node.type === "use_declaration") {
      for (const { glob, local, path } of importedPaths(
        node.childForFieldName("argument"),
        "",
      )) {
        if (glob === true) {
          globs.push(path);
        } else if (local !== undefined) {
          alias(local, path);
        }
      }
    } else if (node.type === "extern_crate_declaration") {
      // `extern crate libc as c;`: `c::execve` is libc's; `extern crate
      // other as libc;` makes `libc::` another crate's.
      const name = node.childForFieldName("name")?.text;
      const local = node.childForFieldName("alias")?.text;
      if (name !== undefined && local !== undefined) {
        alias(local, name === "self" ? "crate" : name);
      }
    } else if (node.type === "type_item") {
      const name = node.childForFieldName("name")?.text;
      const type = node.childForFieldName("type")?.text;
      if (name !== undefined && type !== undefined) {
        alias(name, pathText(type));
      }
    } else if (
      node.type === "function_item" ||
      node.type === "struct_item" ||
      node.type === "enum_item" ||
      node.type === "union_item" ||
      node.type === "mod_item" ||
      node.type === "trait_item"
    ) {
      bind(node.childForFieldName("name")?.text ?? "");
      items.add(node.childForFieldName("name")?.text ?? "");
    } else if (node.type === "const_item" || node.type === "static_item") {
      const name = node.childForFieldName("name")?.text ?? "";
      bind(name);
      items.add(name);
      // A `static mut` can be written anywhere, so it pins nothing.
      strings.set(
        name,
        node.namedChildren.some(({ type }) => type === "mutable_specifier")
          ? undefined
          : literal(node.childForFieldName("value")),
      );
    } else if (
      node.type === "let_declaration" ||
      node.type === "parameter" ||
      node.type === "closure_parameters" ||
      node.type === "for_expression" ||
      node.type === "match_arm" ||
      node.type === "let_condition"
    ) {
      const pattern =
        node.type === "closure_parameters"
          ? node
          : node.childForFieldName("pattern");
      for (const name of pattern === null
        ? []
        : descendants(pattern, () => false).filter(
            ({ type }) => type === "identifier",
          )) {
        bind(name.text);
      }
    }
  }
  // `use std::env; use env::var;`, `type C = Command;`: an alias of an
  // alias, read to the end of the chain.
  // `use std::env; use env::var;`, `type C = Command;`: an alias of an
  // alias, read to the end of each chain.
  for (const [name, paths] of aliases) {
    const ends = new Set<string>();
    let frontier = paths;
    for (let step = 0; step < 16 && frontier.length > 0; step += 1) {
      const next: string[] = [];
      for (const path of frontier) {
        const [first = "", ...rest] = path.split("::");
        const further = first === name ? undefined : aliases.get(first);
        ends.add(path);
        for (const target of further ?? []) {
          const joined = [target, ...rest].join("::");
          if (!ends.has(joined)) {
            next.push(joined);
          }
        }
      }
      frontier = next;
    }
    aliases.set(name, [...ends]);
  }
  return {
    aliases,
    bound: (name) => bindings.has(name),
    constant: (name) =>
      bindings.get(name) === 1 ? strings.get(name) : undefined,
    defines: (name) => items.has(name) || aliases.has(name),
    globs,
  };
};

/** The string a literal `node` holds, if it holds one without escapes. */
const literal = (node: Node | null): string | undefined => {
  if (node?.type === "string_literal") {
    return node.namedChildren.every(({ type }) => type === "string_content")
      ? node.text.slice(1, -1)
      : undefined;
  } else if (node?.type === "raw_string_literal") {
    return /^r(#*)"([\s\S]*)"\1$/u.exec(node.text)?.[2];
  } else {
    return undefined;
  }
};

/**
 * The text of string literal `node`, its escapes read as rustc reads them;
 * `undefined` for anything else or an escape the gate doesn't know.
 */
const decoded = (node: Node | null): string | undefined => {
  if (node?.type === "raw_string_literal") {
    return /^[bc]?r(#*)"([\s\S]*)"\1$/u.exec(node.text)?.[2];
  }
  const inner =
    node?.type === "string_literal"
      ? /^[bc]?"([\s\S]*)"$/u.exec(node.text)?.[1]
      : undefined;
  let unknown = false;
  const text = inner?.replace(
    /\\(?:x([0-9a-fA-F]{2})|u\{([0-9a-fA-F_]{1,8})\}|\r?\n[ \t\r\n]*|([nrt0\\'"])|)/gu,
    (_, hex?: string, unicode?: string, simple?: string) => {
      if (hex !== undefined) {
        return String.fromCodePoint(Number.parseInt(hex, 16));
      } else if (unicode !== undefined) {
        const code = Number.parseInt(unicode.replaceAll("_", ""), 16);
        if (Number.isNaN(code) || code > 0x10_ff_ff) {
          unknown = true;
          return "";
        }
        return String.fromCodePoint(code);
      } else if (simple !== undefined) {
        return { "0": "\0", n: "\n", r: "\r", t: "\t" }[simple] ?? simple;
      } else if (_ === "\\") {
        unknown = true;
        return "";
      }
      return "";
    },
  );
  return unknown ? undefined : text;
};

/** A doc comment, which rustc reads as a `doc` attribute: `///`, `//!`, `/**`, `/*!`. */
const DOC_COMMENT = /^(?:\/\/(?:\/(?!\/)|!)|\/\*(?:\*(?![*/])|!))/u;

/**
 * Whether an `include!`, `include_str!` or `include_bytes!` `node` (its macro
 * resolving to `macros`) reads a file the gate doesn't: a path the tree
 * can't name, or for `include!`, which compiles the file as Rust, any file
 * but a `.rs` the Rust reader reads. In a `cxx::bridge`'s `extern "C++"`
 * block (rustc takes no such ABI unless cxx rewrites it), `include!` is
 * cxx's, which `#include`s the file into the C++ it makes: only a name the
 * C++ reader reads passes there. Never in a macro's arguments (`inMacro`),
 * which may expand to a plain `include!`.
 */
const unreadInclude = (
  node: Node,
  macros: readonly string[],
  inMacro: boolean,
): boolean => {
  const file = literal(
    node.namedChildren.find(({ type }) => type === "token_tree")
      ?.namedChildren[0] ?? null,
  );
  if (file === undefined) {
    return true;
  }
  if (!macros.some((path) => /(?:^|::)include$/u.test(path))) {
    return false;
  }
  // A macro's arguments are only read as code: `m!(extern "C++" { … })`
  // can expand to a plain `include!`, so there it is never cxx's.
  return !inMacro && inCxxBlock(node) ? !CPP.test(file) : !RUST.test(file);
};

/** Whether `node` is directly in an `extern "C++" { … }` block. */
const inCxxBlock = (node: Node): boolean => {
  const block = node.parent;
  const abi = block?.type === "declaration_list" ? block.previousSibling : null;
  return (
    abi?.type === "extern_modifier" &&
    literal(
      abi.namedChildren.find(({ type }) => type === "string_literal") ?? null,
    ) === "C++"
  );
};

/**
 * Whether attribute `node` sets a module's file (`#[path = "…"]`, also
 * through `cfg_attr`) to anything but a `.rs` the Rust reader reads, or to
 * a value the tree can't name.
 */
const unreadModule = (node: Node): boolean => {
  // Comments are no tokens to rustc: `path /* */ = "x"` is `path = "x"`.
  const tokens = descendants(
    node,
    ({ type }) => type === "line_comment" || type === "block_comment",
  );
  if (
    !tokens.some(
      (token, index) =>
        token.type === "identifier" &&
        token.text.replace(/^r#/u, "") === "path" &&
        tokens[index + 1]?.text === "=",
    )
  ) {
    return false;
  }
  const values = tokens.filter(
    ({ type }) => type === "string_literal" || type === "raw_string_literal",
  );
  return (
    values.length === 0 ||
    values.some((value) => {
      const file = literal(value);
      return file === undefined || !RUST.test(file);
    })
  );
};

/** Each use in the Rust `text` of a file, `path` naming it in errors. */
export const rustUses = (
  path: string,
  text: string,
  uncountedCrates: ReadonlySet<string> = new Set(),
): Use[] => {
  // The grammar predates Rust 2024's `unsafe extern` blocks and reads one as
  // an error, its declarations as loose items. Without the `unsafe`, blanked
  // to keep every offset, it reads the block as the block it is.
  const root = syntaxTree(
    "rust",
    text.replace(/\bunsafe(?=\s+extern\s*(?:"|\{))/gu, "      "),
  );
  return [
    // rustc reads a first line `#!` followed by `[` (past whitespace and
    // comments) as an inner attribute, where the grammar may read a shebang
    // hiding the rest of the line (`#! [allow(x)] mod tests;`): only a
    // plain `#!/path` passes.
    ...root.namedChildren
      .filter(
        (node) => node.type === "shebang" && !/^#!\/[^/*]/u.test(node.text),
      )
      .map((node) => ({
        at: node.startIndex,
        entry: collapsed(node.text),
        key: "native" as const,
      })),
    ...readTree(root, 0, factsOf(root)),
    ...uncountedSources(path, root),
    ...uncountedCrateUses(path, root, uncountedCrates),
  ];
};

/**
 * Each name of a crate whose code counts for nothing (`uncountedCrates`: a
 * test, example or website crate, as Rust names it) in shipped code, as
 * `loadsCode`: `test_client::run()` runs code no policy reads. Read as a
 * word in any token but a comment (a path, a `use`, an `extern crate`, an
 * attribute, a macro's tokens, a string a derive reads as a path), so an
 * alias or a macro reaching the crate names it at least once. Renaming a dependency holds its Cargo.toml
 * (`crate-rename`).
 */
const uncountedCrateUses = (
  path: string,
  root: Node,
  uncountedCrates: ReadonlySet<string>,
): Use[] =>
  isUncounted(path) || uncountedCrates.size === 0
    ? []
    : descendants(
        root,
        ({ type }) => type === "line_comment" || type === "block_comment",
      )
        // A string whole, as its escapes split it into several leaves.
        .filter(
          (node) =>
            /string_literal$/u.test(node.type) ||
            (node.childCount === 0 &&
              !/string_literal$/u.test(node.parent?.type ?? "")),
        )
        .flatMap((node) =>
          // As a whole word anywhere in a token: a string a derive turns
          // into a path (`#[serde(default = "test_client::f")]`) too, as
          // written and with its escapes decoded (`test\u{5f}client`).
          [node.text, rustUnescaped(node.text)]
            .flatMap(
              (text) => text.match(/[\p{XID_Start}_]\p{XID_Continue}*/gu) ?? [],
            )
            .filter(
              (word, index, words) =>
                uncountedCrates.has(word) && words.indexOf(word) === index,
            )
            .map((word) => ({
              at: node.startIndex,
              entry: word,
              key: "loadsCode" as const,
            })),
        );

/**
 * `text` with Rust's string escapes decoded: `\xNN`, `\u{…}`, the simple
 * ones, and a `\` that ends a line, with the next line's leading spaces.
 */
const rustUnescaped = (text: string): string =>
  text.replace(
    /\\(?:x([0-9a-fA-F]{2})|u\{([0-9a-fA-F_]+)\}|\r?\n\s*|(.))/gsu,
    (_, hex?: string, unicode?: string, simple?: string) => {
      if (hex !== undefined) {
        return String.fromCodePoint(Number.parseInt(hex, 16));
      }
      if (unicode !== undefined) {
        // Any number of `_`, but at most six digits.
        const digits = unicode.replaceAll("_", "");
        const code = Number.parseInt(digits, 16);
        return digits.length > 0 && digits.length <= 6 && code <= 0x10_ff_ff
          ? String.fromCodePoint(code)
          : "";
      }
      return simple ?? "";
    },
  );

/**
 * A path the root's uncounted directories could be under, from wherever a
 * macro expands: `site/`, `work/`, or `tools/`'s `testing/` and
 * `security-gate/`.
 */
const UNDER_ANY_BASE = /(?:^|\/)(?:site|work|testing|security-gate)\//u;

/** The directories `isUncounted` names from the root, under any root. */
const ROOTED_ANYWHERE =
  /(?:^|\/)(?:site|work|tools\/(?:testing|security-gate))\//u;

/**
 * Each module or `include!` that compiles into `path`'s crate a file whose
 * uses count for nothing (`isUncounted`: a `tests/` or `examples/`
 * directory, a `*.test.rs`), as `loadsCode`: `mod tests;` without
 * `#[cfg(test)]` builds `tests/mod.rs` into what ships. Where a module's
 * file is depends on the crate's roots, which a file can't show, so every
 * place it could be counts; in a macro's tokens, every such name does.
 */
const uncountedSources = (path: string, root: Node): Use[] => {
  if (isUncounted(path)) {
    // Its own uses count for nothing already.
    return [];
  }
  const directory = posix.dirname(path);
  const stem = posix.basename(path, ".rs");
  const bases = ["mod", "lib", "main"].includes(stem)
    ? [directory]
    : [directory, `${directory}/${stem}`];
  // Whether a file at `file` under any of the inline modules' directories
  // `chains` (or the file's own directory) counts for nothing. An absolute
  // path counts, as nothing here can say where it leads, and so does one
  // that climbs out of the checkout: past the root, `..` stays at `/`, so
  // `../../proc/self/cwd/site/x.rs` is the checkout's own `site/`.
  const reaches = (
    chains: readonly string[],
    files: readonly (string | undefined)[],
  ): boolean =>
    files.some(
      (file) =>
        file === undefined ||
        file.startsWith("/") ||
        [...bases, directory].some((base) =>
          ["", ...chains].some((chain) => {
            const at = posix.normalize(`${base}/${chain}${file}`);
            return at === ".." || at.startsWith("../") || isUncounted(at);
          }),
        ),
    );
  const uses: Use[] = [];
  const flag = (node: Node, entry: string) =>
    uses.push({
      at: node.startIndex,
      entry: collapsed(entry),
      key: "loadsCode",
    });
  // Whether string `value` names a file or directory that counts for
  // nothing: under the module's directories, or, absolute, anywhere.
  const names = (
    chains: readonly string[] | undefined,
    value: string | undefined,
  ) =>
    chains === undefined ||
    value === undefined ||
    // No longer than a path the system can open (PATH_MAX, NAME_MAX): rustc
    // can't read it, and the patterns are slow on one.
    (value.length <= 4096 &&
      value.split("/").every((segment) => segment.length <= 255) &&
      (value.startsWith("/")
        ? // Anywhere: `/proc/self/cwd/site/x.rs` is the checkout's.
          // As a file too: `/…/src/evil.test.rs`.
          [value, `${value}/x.rs`].some(
            (path) =>
              ROOTED_ANYWHERE.test(posix.normalize(path)) ||
              isUncounted(posix.normalize(path)),
          )
        : holds(chains, value)));
  // Whether `name`, as a file or a directory, counts for nothing.
  const holds = (chains: readonly string[], name: string | undefined) =>
    reaches(chains, [
      name,
      name === undefined ? undefined : posix.join(name, "x.rs"),
    ]);
  // `node`, under the inline modules' directories `chains` (`mod a { mod b;
  // }` is `a/b.rs`, or a module's `#[path]`, outer or inner, in its name's
  // place); `undefined` once a path can't be read, or there are too many to
  // follow.
  const visit = (node: Node, chains: string[] | undefined): void => {
    if (
      node.type === "line_comment" ||
      node.type === "block_comment" ||
      isTestOnly(node)
    ) {
      return;
    }
    const body =
      node.type === "mod_item" ? node.childForFieldName("body") : null;
    if (node.type === "mod_item" && body === null) {
      const name = unrawn(node.childForFieldName("name")?.text);
      if (
        chains === undefined ||
        reaches(chains, [`${name}.rs`, `${name}/mod.rs`, ...modulePaths(node)])
      ) {
        flag(node, node.text);
      }
    } else if (node.type === "macro_invocation") {
      // A macro, defined anywhere, can expand to `mod x;`, which is a file
      // of the module it expands in.
      if (chains === undefined || reaches(chains, ["x.rs"])) {
        flag(node, node.text);
      }
    } else if (node.type === "token_tree") {
      tokenUses(node, chains);
      return;
    }
    const inner =
      body === null || chains === undefined
        ? chains
        : within(chains, [
            unrawn(node.childForFieldName("name")?.text),
            ...modulePaths(node),
          ]);
    for (const child of node.children) {
      if (child !== null) {
        visit(child, inner);
      }
    }
  };
  // A macro's tokens: every module, path or include they could name. A
  // `mod` not followed by a name and `;` or `{` (`mod $n;`, `$k $n;` given
  // `mod`) can be any module, and `path = $s` any path.
  const tokenUses = (node: Node, chains: readonly string[] | undefined) => {
    // The tokens as rustc reads them: each literal one token, comments none.
    const tokens: Node[] = [];
    const walk = (current: Node): void => {
      if (current.type === "token_repetition") {
        // The grammar keeps no node for a repetition's separator (`$($g)#*`
        // emits `#` between each), so a `#`, `=`, string or name there would
        // go unread: any but plain punctuation counts. So does any comment
        // in one, which can hide a `)` (`$($g)# // )` then `*`) or pass for
        // the operator (`$($g) // *` then `= *`).
        const { code } = blanked(current.text);
        if (
          code !== current.text ||
          !/^(?:[,;|.:&+-]|=>|::|->|&&|\|\|)?$/u.test(
            code.slice(code.lastIndexOf(")") + 1, -1).trim(),
          )
        ) {
          flag(current, current.text);
        }
      }
      if (current.type === "line_comment" || current.type === "block_comment") {
        // A doc comment is a `#[doc = "…"]` to a macro, its text a string.
        if (DOC_COMMENT.test(current.text)) {
          tokens.push(current);
        }
        return;
      }
      if (current.childCount === 0 || /literal$/u.test(current.type)) {
        tokens.push(current);
        return;
      }
      for (const child of current.children) {
        if (child !== null) {
          walk(child);
        }
      }
    };
    walk(node);
    // Where the tokens can set a path or compile a file (`path`, `include`,
    // or a metavariable), a bare name can be a module's directory
    // (`#[path = "testing"] mod a { … }`), and a `..` can climb from where
    // the macro expands (`include!("../../testing/x.rs")`).
    const setsPath = tokens.some(
      ({ text, type }) =>
        (type === "identifier" && ["include", "path"].includes(unrawn(text))) ||
        text === "$",
    );
    // A string, or a doc comment's text (`#[doc = "…"]` to a macro), that
    // could be a path. Where the macro expands sets the base, as it does for
    // `include!`: `site/x.rs` from a module at the root is the checkout's
    // `site/`, `testing/x.rs` from one in `tools/` is `tools/testing/`, and
    // a `..` can climb from anywhere.
    const anyPath = (text: string | undefined) =>
      names(chains, text) ||
      (text !== undefined &&
        (text.includes("/") || setsPath) &&
        UNDER_ANY_BASE.test(posix.normalize(`${text}/x.rs`))) ||
      (setsPath && text !== undefined && /(?:^|\/)\.\.(?:\/|$)/u.test(text));
    tokens.forEach((token, index) => {
      if (token.type === "line_comment" || token.type === "block_comment") {
        const text = token.text.replace(/^\/\/[/!]|^\/\*[*!]|\*\/$/gu, "");
        if (anyPath(text) || anyPath(text.trim())) {
          flag(token, token.text);
        }
      } else if (
        token.type === "string_literal" ||
        token.type === "raw_string_literal"
      ) {
        // Every string, as any could become a path: `include!`'s, or one
        // through metavariables (`#$a`, `[$k = $v]`) no pattern can follow.
        if (anyPath(decoded(token))) {
          flag(token, token.text);
        }
      } else if (
        token.text === "!" &&
        tokens[index + 1]?.text.startsWith("$") === true
      ) {
        // `include ! $g`, `env ! $g`: a macro whose arguments come whole
        // from a metavariable or repetition, read nowhere.
        flag(token, token.text);
      } else if (
        token.text === "#" &&
        // `#$b` is read as an attribute built from a metavariable.
        !/^(?:\[|!|\$)/u.test(tokens[index + 1]?.text ?? "")
      ) {
        // A `#` handed on by itself (`g!((#) ([$k = $v]))`) can join any
        // group into an attribute, `#[path = "testing"]` among them, where no
        // one tree holds both.
        flag(token, token.text);
      } else if (token.text === "mod") {
        // A `mod` not followed by a name and `;` or `{` (`mod $n;`, or
        // `$k $n;` given `mod`) can be any module.
        const name = tokens[index + 1];
        const end = tokens[index + 2]?.text;
        if (
          chains === undefined ||
          name?.type !== "identifier" ||
          // `mod site { mod x; }`, expanded in a module at the root.
          ["site", "work", "tools", "testing"].includes(unrawn(name.text)) ||
          (end === ";"
            ? reaches(chains, [
                `${unrawn(name.text)}.rs`,
                `${unrawn(name.text)}/mod.rs`,
              ])
            : end !== "{" || holds(chains, unrawn(name.text)))
        ) {
          flag(token, `mod ${name?.text ?? ""}`);
        }
      }
    });
  };
  visit(root, [""]);
  return uses;
};

/**
 * The directories of a module under `chains` whose directory is any of
 * `segments`; `undefined` for a segment the gate can't read or an absolute
 * one, or more than a few to follow.
 */
const within = (
  chains: readonly string[],
  segments: readonly (string | undefined)[],
): string[] | undefined => {
  if (
    segments.some((segment) => segment === undefined || segment.startsWith("/"))
  ) {
    return undefined;
  }
  // Past what a path can be (PATH_MAX, NAME_MAX), rustc opens no file under it.
  if (
    segments.some(
      (segment = "") =>
        segment.length > 4096 ||
        segment.split("/").some((part) => part.length > 255),
    )
  ) {
    return undefined;
  }
  const found = [
    ...new Set(
      chains.flatMap((chain) =>
        segments.map((segment) => posix.normalize(`${chain}${segment}/`)),
      ),
    ),
  ];
  return found.length > 16 || found.some((chain) => chain.length > 4096)
    ? undefined
    : found;
};

/**
 * The file each `#[path]` on module `node` names (outer, or inner in its
 * body, also through `cfg_attr`); `undefined` for one the gate can't read.
 */
const modulePaths = (node: Node): (string | undefined)[] => {
  const body = node.childForFieldName("body");
  const attributes = [
    ...attributesOf(node),
    ...(body?.namedChildren.filter(
      (child) => child.type === "inner_attribute_item",
    ) ?? []),
  ];
  return attributes.flatMap((attribute) => {
    const tokens = descendants(
      attribute,
      ({ type }) => type === "line_comment" || type === "block_comment",
    ).filter(
      (token) => token.childCount === 0 || /string_literal$/u.test(token.type),
    );
    return tokens.flatMap((token, index) => {
      if (
        token.type !== "identifier" ||
        unrawn(token.text) !== "path" ||
        tokens[index + 1]?.text !== "="
      ) {
        return [];
      }
      const value = tokens[index + 2];
      return [
        value?.type === "string_literal" || value?.type === "raw_string_literal"
          ? literal(value)
          : undefined,
      ];
    });
  });
};

/** The attributes written on item `node`. */
const attributesOf = (node: Node): Node[] => {
  const found: Node[] = [];
  let previous = node.previousNamedSibling;
  while (
    previous !== null &&
    (previous.type === "attribute_item" ||
      previous.type === "line_comment" ||
      previous.type === "block_comment")
  ) {
    if (previous.type === "attribute_item") {
      found.push(previous);
    }
    previous = previous.previousNamedSibling;
  }
  return found;
};

/** A name without its raw identifier's `r#`. */
const unrawn = (name: string | undefined): string =>
  (name ?? "").replace(/^r#/u, "");

/**
 * Crates that GTK's and GStreamer's crates re-export, read from that segment
 * on: `gst::glib::getenv` is `glib::getenv`.
 */
const HANDED_ON = /^.*?::(?=(?:glib|gio)::)/u;

/** The paths `text` can stand for, after the file's aliases and globs. */
const resolved = (text: string, facts: Facts): string[] =>
  resolvedAsWritten(text, facts).flatMap((path) =>
    HANDED_ON.test(path) ? [path, path.replace(HANDED_ON, "")] : [path],
  );

/** {@link resolved}, without reading re-exports. */
const resolvedAsWritten = (text: string, facts: Facts): string[] => {
  const [first = "", ...rest] = pathText(text).split("::");
  const aliases = facts.aliases.get(first);
  if (aliases !== undefined) {
    // Each path the name is bound to, and the path as written: a `type std`
    // or `use … as std` elsewhere leaves `std::env::var` std's here.
    return [
      ...aliases.flatMap((alias) => crateRelative([alias, ...rest].join("::"))),
      ...crateRelative([first, ...rest].join("::")),
    ];
  }
  // Through a glob of this crate's own module, only a name the file doesn't
  // bind itself: `use super::*` brings in what that module's `use` did.
  const globbed = facts.globs.map((glob) => [glob, first, ...rest].join("::"));
  return [
    ...crateRelative([first, ...rest].join("::")),
    ...(facts.bound(first)
      ? globbed
      : globbed.flatMap((path) => crateRelative(path, false))),
  ];
};

/** The paths `text` stands for after the file's aliases, as written. */
const aliased = (text: string, facts: Facts): string[] => {
  const [first = "", ...rest] = pathText(text).split("::");
  return [
    ...(facts.aliases.get(first) ?? []).map((alias) =>
      [alias, ...rest].join("::"),
    ),
    [first, ...rest].join("::"),
  ];
};

/**
 * `path`, and when it starts in this crate (`crate::`, `super::`), each
 * gated path its tail could be after another module's `use`: that module
 * isn't read with this file, so the reader assumes the worst of it.
 */
const crateRelative = (path: string, deep = true): string[] => {
  const tail = path.replace(CRATE_RELATIVE, "");
  if (tail === path) {
    return [path];
  }
  const segments = tail.split("::");
  // Written out, any module along the way may be another's `use`; through a
  // glob, only the module globbed.
  return [
    path,
    ...(deep ? segments : segments.slice(0, 1)).flatMap((_segment, index) =>
      GATED_ROOTS.map((root) => [root, ...segments.slice(index)].join("::")),
    ),
  ];
};

/** Whether `path`, resolved, is a function or macro the gate reads. */
const isGated = (path: string): boolean =>
  ENV_READS.has(path) ||
  ENV_WRITES.test(path) ||
  ENV_ALL.has(path) ||
  ENV_POINTER.test(path) ||
  STARTS.test(path) ||
  WORKSPACE_STARTS.test(path) ||
  LOADS.test(path) ||
  SYSCALL.test(path) ||
  MEMORY.test(path) ||
  MAPS.test(path) ||
  COMMAND_NEW.test(path) ||
  COMMAND_ENVS.test(path) ||
  COMMAND_ENV.test(path) ||
  ENV_MACROS.test(path) ||
  INCLUDES.test(path) ||
  ASSEMBLY.test(path) ||
  /(?:^|::)process::Command$/u.test(path);

/**
 * The whole method chain a call starts, `?` and `.await` included, so an
 * entry shows what is done with what it loads:
 * `ElementFactory::find(e)?.create().build()`, not only `find(e)`.
 */
const chainOf = (call: Node): Node => {
  let outer = call;
  for (;;) {
    const parent = outer.parent;
    if (parent === null) {
      return outer;
    }
    if (
      parent.type === "try_expression" ||
      parent.type === "await_expression" ||
      (parent.type === "field_expression" &&
        parent.childForFieldName("value")?.id === outer.id)
    ) {
      outer = parent;
    } else if (
      (parent.type === "call_expression" ||
        parent.type === "generic_function") &&
      parent.childForFieldName("function")?.id === outer.id
    ) {
      outer = parent;
    } else {
      return outer;
    }
  }
};

/** A call's second argument, comments left out. */
const secondArgument = (call: Node): Node | undefined =>
  call
    .childForFieldName("arguments")
    ?.namedChildren.filter(
      ({ type }) => type !== "line_comment" && type !== "block_comment",
    )[1];

/**
 * Whether `node` gives a D-Bus proxy a name that doesn't end in `Proxy`, by
 * which `PROXY_NEW` knows one, here or in another file: zbus's `async_name`
 * (`#[proxy(async_name = r"Units")]`), or a `type`.
 */
const renamesProxy = (node: Node): boolean =>
  (node.type === "attribute_item" &&
    PROXY_NAME.test(blanked(unraw(node.text)).bare)) ||
  (node.type === "type_item" &&
    /Proxy\b/u.test(node.childForFieldName("type")?.text ?? "") &&
    !/Proxy$/u.test(node.childForFieldName("name")?.text ?? ""));

/** The type whose `impl` `node` is in: what `Self` names there. */
const selfType = (node: Node): string | undefined => {
  for (let outer = node.parent; outer !== null; outer = outer.parent) {
    if (outer.type === "impl_item") {
      return pathText(outer.childForFieldName("type")?.text ?? "");
    }
  }
  return undefined;
};

/** A call's arguments, comments left out. */
export const argumentsOf = (call: Node): Node[] =>
  call
    .childForFieldName("arguments")
    ?.namedChildren.filter(
      ({ type }) => type !== "line_comment" && type !== "block_comment",
    ) ?? [];

/**
 * How the string `node` builds starts, for a `std::format!("unix:…")`, as it
 * is or borrowed: whatever fills its holes, that is the start of it.
 * `std::` written out, as a bare `format!` can be another macro.
 */
const unixAddress = (node: Node | undefined): string | undefined => {
  const built =
    /^&?std::format!\(\s*"(unix:[^"\\]*)"[^()]*\)(?:\.as_str\(\))?$/u;
  return built.exec(node?.text ?? "")?.[1];
};

/** Each use under `root`, a tree whose text starts at `offset` in the file. */
const readTree = (
  root: Node,
  offset: number,
  facts: Facts,
  inMacro = false,
): Use[] => {
  const uses: Use[] = [];
  const counted = new Set<number>();
  const at = (node: Node) => offset + node.startIndex;

  /**
   * The whole method chain `call` is in, counted once however many of its
   * calls load: a chain's text for each of its links is slow to read.
   */
  const chains = new Set<number>();
  const chainUses = (call: Node): Use[] => {
    if (chains.has(call.id)) {
      return [];
    }
    let inner: Node | null = call;
    while (inner !== null) {
      chains.add(inner.id);
      inner =
        inner.childForFieldName("function") ??
        inner.childForFieldName("value") ??
        (/^(?:try|await)_expression$/u.test(inner.type)
          ? (inner.namedChildren[0] ?? null)
          : null);
    }
    return [
      { at: at(call), entry: collapsed(chainOf(call).text), key: "native" },
    ];
  };

  /** Whether the file binds a protection's name itself, over libc's. */
  let binds: boolean | undefined;
  const bindsProtection = () => {
    binds ??= BINDS_PROTECTION.test(root.text);
    return binds;
  };

  /** The string an argument pins, if it pins one. */
  const stringOf = (node: Node | null | undefined): string | undefined => {
    if (
      node?.type === "reference_expression" ||
      node?.type === "parenthesized_expression"
    ) {
      return stringOf(node.childForFieldName("value") ?? node.namedChildren[0]);
    } else if (node?.type === "identifier") {
      return facts.constant(node.text);
    } else {
      return literal(node ?? null);
    }
  };

  /**
   * Whether `node`, the service a D-Bus call is to, is one the file pins:
   * written out, or none (`None`, a peer with no bus). A bus's own name for a
   * connection (`:1.1`) says nothing of which service it is.
   */
  const pinsService = (node: Node | undefined): boolean => {
    if (node?.type === "call_expression") {
      return (
        node.childForFieldName("function")?.text === "Some" &&
        !facts.defines("Some") &&
        pinsService(argumentsOf(node)[0])
      );
    } else if (/^None(?:::<[^>]*>)?$/u.test(node?.text ?? "")) {
      return !facts.defines("None");
    } else {
      return /^[^:]/u.test(stringOf(node) ?? ":");
    }
  };

  /** The service a D-Bus call or proxy at `call` is to; `undefined` for any other call. */
  const serviceOf = (
    call: Node,
    paths: readonly string[],
    method: string | undefined,
  ): { readonly service: Node | undefined } | undefined => {
    const given = argumentsOf(call);
    if (paths.some((path) => CALL_METHOD.test(path))) {
      return { service: given[1] };
    } else if (method === "call_method" && given.length !== 2) {
      // Two are a proxy's: a method of the service it was made for.
      return { service: given[0] };
    } else if (paths.some((path) => PROXY_NEW.test(path)) && given.length > 1) {
      return { service: given[1] };
    } else if (paths.some((path) => DESTINATION.test(path))) {
      return { service: given[1] };
    } else if (method === "destination" && given.length > 0) {
      return { service: given[0] };
    } else {
      return undefined;
    }
  };

  /** What connecting to the bus at the address `node` can do. */
  const addressUses = (node: Node | undefined, call: number): Use[] => {
    const address = stringOf(node) ?? unixAddress(node);
    return address?.startsWith("unix:") === true
      ? []
      : [
          { at: call, key: "network" },
          // `unixexec:path=/bin/sh` starts a program.
          ...(address === undefined || address.startsWith("unixexec:")
            ? [{ at: call, entry: COMPUTED, key: "programs" } as const]
            : []),
        ];
  };

  /** The use naming a gated type, `type`, at `node` makes. */
  const typeUse = (
    node: Node,
    type: Node | null,
    paths = type === null ? [] : resolved(type.text, facts),
  ) => {
    if (paths.some((path) => /(?:^|::)process::Command$/u.test(path))) {
      // By the type as written, not `{}`: what it starts is read nowhere,
      // and an entry of its own can't be spent on a `Command::new`.
      uses.push({
        at: at(node),
        entry: collapsed(type?.text ?? ""),
        key: "programs",
      });
    } else if (paths.some((path) => GATED_TYPE.test(path))) {
      uses.push({
        at: at(node),
        entry: collapsed(type?.text ?? ""),
        key: "native",
      });
    }
  };

  const skip = (node: Node): boolean =>
    node.type === "line_comment" ||
    node.type === "block_comment" ||
    isTestOnly(node);

  for (const node of descendants(root, (node) => {
    if (skip(node)) {
      return true;
    }
    if (node.type === "ERROR") {
      uses.push(...unparsedUses(node.text, at(node)));
      return true;
    }
    if (node.type === "token_tree" && node.parent?.type !== "token_tree") {
      uses.push(
        ...macroUses(node, offset, facts, node.parent?.type !== "attribute"),
      );
      // `$h [$p = $v]`, `$h $([…])*` or `# $b` in a `macro_rules!` body: an
      // attribute whose `#` or `[…]` is a metavariable (`$ h` too) or a
      // repetition's, which can be any attribute, `#[path]` or
      // `link_section` as well. So a metavariable or repetition (with any
      // separator token: `x`, `=>`, `'a`, `"s"`) followed by `[` or another,
      // and `#` followed by one, count.
      for (const built of blanked(unraw(node.text)).bare.matchAll(
        /(?:\$\s*[\p{ID_Start}_]\p{ID_Continue}*|\)\s*(?:(?:"(?:[^"\\]|\\[\s\S])*"|[^\s()[\]{}]+?)\s*)?[*+?])\s*!?\s*[[$]|#\s*!?\s*\$/gu,
      )) {
        uses.push({
          at: at(node) + built.index,
          entry: collapsed(
            node.text.slice(
              built.index,
              node.text.indexOf("]", built.index) + 1 || undefined,
            ),
          ),
          key: "native",
        });
      }
      // `paste! { [<e nv>]!(…) }`: a name built from pieces, any name.
      for (const pasted of descendants(node, () => false).filter(
        (tree) => tree.type === "token_tree" && /^\[\s*</u.test(tree.text),
      )) {
        uses.push({
          at: at(pasted),
          entry: collapsed(pasted.text),
          key: "native",
        });
      }
      return true;
    }
    if (node.type === "use_declaration") {
      if (
        importedPaths(node.childForFieldName("argument"), "").some(
          ({ local, path }) =>
            /Proxy$/u.test(path) && !/Proxy$|^_$/u.test(local ?? "Proxy"),
        )
      ) {
        // `use a::ManagerProxy as Manager;`, which another file can import.
        uses.push({ at: at(node), entry: ANY_SERVICE, key: "programs" });
      }
      networkImported(node, uses, at);
      renamedGated(node, uses, at);
      reexportedGated(node, uses, at);
      return true;
    }
    return false;
  })) {
    if (node.type === "type_item" || node.type === "impl_item") {
      // `type C = Command;` (another module's `m::C::new`), `impl T for
      // Command { … Self::new(p) … }`.
      typeUse(node, node.childForFieldName("type"));
    }
    if (
      node.childCount === 0 &&
      unrawn(node.text) === "update_activation_environment"
    ) {
      // zbus's own method for the bus's `UpdateActivationEnvironment`.
      uses.push({
        at: at(node),
        entry: "UpdateActivationEnvironment",
        key: "programs",
      });
    }
    if (node.type === "trait_item") {
      // zbus's own default for a proxy trait: `org.freedesktop.<its name>`.
      const name = unrawn(node.childForFieldName("name")?.text) ?? "";
      uses.push(...serviceUses(`org.freedesktop.${name}`, at(node)));
    }
    if (
      node.type === "type_item" &&
      /\$/u.test(node.childForFieldName("type")?.text ?? "")
    ) {
      // `type Units = $p;` in a `macro_rules!` body: a name for any type.
      uses.push({ at: at(node), entry: ANY_SERVICE, key: "programs" });
    }
    if (renamesProxy(node)) {
      uses.push({ at: at(node), entry: ANY_SERVICE, key: "programs" });
    }
    if (
      (node.type === "struct_expression" &&
        resolved(node.childForFieldName("name")?.text ?? "", facts).some(
          (path) => WORKSPACE_START_TYPES.test(path),
        )) ||
      (node.type === "assignment_expression" &&
        /\.program$/u.test(node.childForFieldName("left")?.text ?? "")) ||
      (node.type === "call_expression" &&
        node.childForFieldName("function")?.childForFieldName("field")?.text ===
          "launched")
    ) {
      // `Spawn { program, … }`, another program put in one, or one kept to
      // start again after a crash (`launches.launched(pid, command)`).
      uses.push({ at: at(node), entry: COMPUTED, key: "programs" });
    }
    if (node.type === "call_expression") {
      const function_ = node.childForFieldName("function");
      // `bus.call_method::<_, _>(…)`: the method, without its types.
      const called =
        function_?.type === "generic_function"
          ? function_.childForFieldName("function")
          : function_;
      const paths = function_ === null ? [] : resolved(function_.text, facts);
      // `Self::new(c, name, path)` in `impl ManagerProxy<'_>`.
      const ofSelf = pathText(function_?.text ?? "").replace(
        /^Self(?=::)/u,
        () => selfType(node) ?? "Self",
      );
      const argument = node
        .childForFieldName("arguments")
        ?.namedChildren.find(
          ({ type }) => type !== "line_comment" && type !== "block_comment",
        );
      const method =
        called?.type === "field_expression"
          ? unrawn(called.childForFieldName("field")?.text)
          : undefined;
      const call = serviceOf(node, [...paths, ofSelf], method);
      if (call !== undefined && !pinsService(call.service)) {
        // A D-Bus call to a service the file doesn't name: systemd starts
        // programs, so it is read as any.
        uses.push({ at: at(node), entry: ANY_SERVICE, key: "programs" });
      }
      if (paths.some((path) => BUS_ADDRESS.test(path))) {
        uses.push(...addressUses(argument, at(node)));
        counted.add(function_?.startIndex ?? -1);
      }
      if (method === "load_module") {
        // PipeWire's `Context::load_module`: a native module by its name
        // (`ContextRef::load_module`, by its path, is one of `LOADS`).
        uses.push(...chainUses(node));
      }
      if (method === "to_socket_addrs") {
        // `format!("{secret}.evil.com:80").to_socket_addrs()`: a name looked
        // up is sent to whoever answers for it.
        uses.push({ at: at(node), key: "network" });
      }
      if (MAPS_CODE.test(method ?? "")) {
        uses.push(...chainUses(node));
      }
      if (paths.some((path) => MAPS.test(path))) {
        // A bare `PROT_READ` is libc's only where a `use` binds it so.
        const isPlain = (argumentsOf(node)[2]?.text ?? "")
          .replace(/\s+/gu, "")
          .split("|")
          .every(
            (flag) =>
              (/^[\w:]+::\w+$/u.test(flag) ||
                (/^\w+$/u.test(flag) && !bindsProtection())) &&
              resolved(flag, facts).every(
                (path) => path === flag || PLAIN_PROTECTION.test(path),
              ) &&
              resolved(flag, facts).some((path) => PLAIN_PROTECTION.test(path)),
          );
        if (!isPlain) {
          uses.push({
            at: at(node),
            entry: collapsed(node.text),
            key: "native",
          });
        }
        counted.add(function_?.startIndex ?? -1);
      }
      if (paths.some((path) => ENV_READS.has(path))) {
        uses.push({
          at: at(node),
          entry: stringOf(argument) ?? COMPUTED,
          key: "env",
        });
        counted.add(function_?.startIndex ?? -1);
      } else if (paths.some((path) => ENV_WRITES.test(path))) {
        uses.push({
          at: at(node),
          entry: collapsed(node.text),
          key: "patchesShared",
        });
        counted.add(function_?.startIndex ?? -1);
      }
      if (
        paths.some((path) => COMMAND_ENVS.test(path) || COMMAND_ENV.test(path))
      ) {
        // Read here, by its arguments, rather than as a path.
        counted.add(function_?.startIndex ?? -1);
      }
      if (
        method === "envs" ||
        ((method === "env" || method === "env_remove") &&
          !PLAIN_VARIABLES.test(stringOf(argument) ?? "")) ||
        paths.some((path) => COMMAND_ENVS.test(path)) ||
        (paths.some((path) => COMMAND_ENV.test(path)) &&
          !PLAIN_VARIABLES.test(stringOf(secondArgument(node)) ?? ""))
      ) {
        // A start's environment by a name the reader can't pin, or one that
        // picks what it runs: `.env("LD_PRELOAD", p)`, `.envs(config)`.
        uses.push({ at: at(node), entry: COMPUTED, key: "programs" });
      } else if (paths.some((path) => COMMAND_NEW.test(path))) {
        uses.push({
          at: at(node),
          entry: stringOf(argument) ?? COMPUTED,
          key: "programs",
        });
        counted.add(function_?.startIndex ?? -1);
      } else if (paths.some((path) => LOADS.test(path))) {
        uses.push({
          at: at(node),
          entry: collapsed(chainOf(node).text),
          key: "native",
        });
        counted.add(function_?.startIndex ?? -1);
      } else if (paths.some((path) => SYSCALL.test(path))) {
        // A number named by libc's own constant, written out so no alias,
        // glob or local of that name can stand in for it; any other is
        // read as the worst it could be.
        const number = (argument?.text ?? "").replace(/\s+/gu, "");
        const own =
          /^libc::SYS_\w+$/u.test(number) &&
          resolved(number, facts).every((path) => path === number);
        const key = syscallUse(own ? number : undefined);
        if (key === "network") {
          uses.push({ at: at(node), key });
        } else if (key !== undefined) {
          uses.push({ at: at(node), entry: collapsed(node.text), key });
        }
        counted.add(function_?.startIndex ?? -1);
      }
    } else if (
      node.type === "macro_invocation" &&
      resolved(node.childForFieldName("macro")?.text ?? "", facts).some(
        (path) => ASSEMBLY.test(path),
      )
    ) {
      uses.push({ at: at(node), entry: collapsed(node.text), key: "native" });
    } else if (
      node.type === "macro_invocation" &&
      resolved(node.childForFieldName("macro")?.text ?? "", facts).some(
        (path) => INCLUDES.test(path),
      ) &&
      unreadInclude(
        node,
        resolved(node.childForFieldName("macro")?.text ?? "", facts),
        inMacro,
      )
    ) {
      // `include!(concat!(…))`: a file the tree can't name, read in, as
      // source or text; bytes may be machine code. Or `include!("x.png")`:
      // code compiled from a file the Rust reader doesn't read.
      uses.push({
        at: at(node),
        entry: collapsed(node.text),
        key: resolved(node.childForFieldName("macro")?.text ?? "", facts).some(
          (path) => /(?:^|::)include_bytes$/u.test(path),
        )
          ? "native"
          : "loadsCode",
      });
    } else if (
      (node.type === "attribute_item" ||
        node.type === "inner_attribute_item") &&
      !inMacro &&
      unreadModule(node)
    ) {
      // `#[path = "x.png"] mod m;`: a module compiled from a file the Rust
      // reader doesn't read. In a macro's arguments, macroUses reads every
      // `path = …` instead.
      uses.push({
        at: at(node),
        entry: collapsed(node.text),
        key: "loadsCode",
      });
    } else if (
      (node.type === "attribute_item" ||
        node.type === "inner_attribute_item") &&
      /\$(?!crate(?!\p{ID_Continue}))/u.test(
        node.text.replace(/"(?:[^"\\]|\\.)*"/gu, '""'),
      )
    ) {
      // `#[$m]` in a `macro_rules!` body: any attribute, `link_section` too.
      uses.push({ at: at(node), entry: collapsed(node.text), key: "native" });
    } else if (
      node.type === "macro_invocation" &&
      /\$(?!crate(?!\p{ID_Continue}))/u.test(
        node.childForFieldName("macro")?.text ?? "",
      )
    ) {
      // `$x!(…)`: any macro, `env!` or `asm!` as well.
      uses.push({ at: at(node), entry: collapsed(node.text), key: "native" });
    } else if (
      (node.type === "attribute_item" ||
        node.type === "inner_attribute_item") &&
      LINKS.test(node.text)
    ) {
      const item = node.nextNamedSibling;
      const name = item?.childForFieldName("name")?.text;
      uses.push({
        at: at(node),
        entry: collapsed(`${node.text}${name === undefined ? "" : ` ${name}`}`),
        key: "native",
      });
    } else if (
      node.type === "macro_invocation" &&
      resolved(node.childForFieldName("macro")?.text ?? "", facts).some(
        (path) => ENV_MACROS.test(path),
      )
    ) {
      const [name] =
        node.namedChildren.find(({ type }) => type === "token_tree")
          ?.namedChildren ?? [];
      uses.push({
        at: at(node),
        entry: literal(name ?? null) ?? COMPUTED,
        key: "env",
      });
    } else if (
      (node.type === "string_literal" || node.type === "raw_string_literal") &&
      namesEnviron(literal(node) ?? unescaped(quoted(node.text)))
    ) {
      uses.push({ at: at(node), entry: COMPUTED, key: "env" });
    } else if (
      (node.type === "string_literal" || node.type === "raw_string_literal") &&
      processFile(decoded(node) ?? unescaped(quoted(node.text))) !== undefined
    ) {
      uses.push(
        processFile(decoded(node) ?? unescaped(quoted(node.text))) === "env"
          ? { at: at(node), entry: COMPUTED, key: "env" }
          : { at: at(node), entry: collapsed(node.text), key: "native" },
      );
    } else if (
      (node.type === "string_literal" || node.type === "raw_string_literal") &&
      serviceUses(literal(node) ?? unescaped(quoted(node.text)), 0).length > 0
    ) {
      uses.push(
        ...serviceUses(literal(node) ?? unescaped(quoted(node.text)), at(node)),
      );
    } else if (
      (node.type === "string_literal" || node.type === "raw_string_literal") &&
      pipewireKey(literal(node) ?? unescaped(quoted(node.text))) !== undefined
    ) {
      // `p.insert("remote.name", "tcp:evil.com:4713")`.
      const key =
        pipewireKey(literal(node) ?? unescaped(quoted(node.text))) ?? "native";
      uses.push(
        key === "network"
          ? { at: at(node), key }
          : { at: at(node), entry: collapsed(node.text), key },
      );
    } else if (node.type === "foreign_mod_item") {
      // An `extern "C" { … }` block: what it declares is called or read with
      // nothing the reader follows, by any name, `dlopen` or `environ` as well.
      uses.push({ at: at(node), entry: externEntry(node), key: "native" });
    } else if (
      (node.type === "scoped_identifier" ||
        node.type === "scoped_type_identifier" ||
        node.type === "identifier" ||
        node.type === "type_identifier") &&
      !(
        node.parent?.type === "scoped_identifier" ||
        node.parent?.type === "scoped_type_identifier"
      ) &&
      !counted.has(node.startIndex)
    ) {
      const isScoped = node.type.startsWith("scoped");
      if (
        inMacro &&
        aliased(node.text, facts).some((path) => GATED_TYPE.test(path))
      ) {
        // `mk!(std::process::Command)`, for a `<$t>::new(…)` inside. As
        // written or aliased, not through another module of this crate: a
        // module re-exporting `Command` is counted at its `pub use`.
        typeUse(node, node, aliased(node.text, facts));
        continue;
      }
      if (
        !isScoped &&
        !facts.aliases.has(pathText(node.text)) &&
        facts.globs.length === 0 &&
        (!WORKSPACE_STARTS.test(node.text) ||
          node.parent?.type === "function_item")
      ) {
        continue;
      }
      const paths = resolved(node.text, facts);
      if (paths.some((path) => ENV_POINTER.test(path))) {
        uses.push(
          { at: at(node), entry: COMPUTED, key: "env" },
          { at: at(node), entry: collapsed(node.text), key: "patchesShared" },
        );
      } else if (
        paths.some((path) => ENV_READS.has(path) || ENV_ALL.has(path))
      ) {
        uses.push({ at: at(node), entry: COMPUTED, key: "env" });
      } else if (paths.some((path) => ENV_WRITES.test(path))) {
        uses.push({
          at: at(node),
          entry: collapsed(node.text),
          key: "patchesShared",
        });
      } else if (
        paths.some((path) => COMMAND_ENVS.test(path) || COMMAND_ENV.test(path))
      ) {
        uses.push({ at: at(node), entry: COMPUTED, key: "programs" });
      } else if (
        paths.some(
          (path) =>
            STARTS.test(path) ||
            COMMAND_NEW.test(path) ||
            WORKSPACE_STARTS.test(path),
        ) &&
        node.parent?.type !== "function_item" &&
        // An `engine` or `launch` not called is a local of that name.
        (isScoped ||
          !COMMON_STARTS.test(node.text) ||
          (node.parent?.type === "call_expression" &&
            node.parent.childForFieldName("function")?.startIndex ===
              node.startIndex))
      ) {
        uses.push({ at: at(node), entry: COMPUTED, key: "programs" });
      } else if (paths.some((path) => BUS_ADDRESS.test(path))) {
        // Handed on uncalled: `.map(Builder::address)`.
        uses.push(...addressUses(undefined, at(node)));
      } else if (
        paths.some(
          (path) =>
            CALL_METHOD.test(path) ||
            DESTINATION.test(path) ||
            PROXY_NEW.test(path),
        ) &&
        node.parent?.type !== "call_expression"
      ) {
        uses.push({ at: at(node), entry: ANY_SERVICE, key: "programs" });
      } else if (paths.some((path) => NETWORK.test(path))) {
        uses.push({ at: at(node), key: "network" });
      } else if (
        paths.some((path) =>
          [LOADS, SYSCALL, MEMORY, MAPS].some((gated) => gated.test(path)),
        )
      ) {
        uses.push({ at: at(node), entry: collapsed(node.text), key: "native" });
      } else if (
        // A VALUE path, not a type: `scoped_type_identifier`/`type_identifier`
        // (a `libc::stat` annotation, a `libc::rlimit {…}` literal, a
        // turbofish) are left alone. A path WRITTEN qualified (`libc::setuid`,
        // `c::chroot`, `rustix::process::set_uid`) is held wherever it is a
        // value — a call OR a handed-on function pointer (`let g =
        // libc::setuid`, `apply(libc::chroot)`) — since it names the item
        // explicitly. A BARE name (reached by a `use` import or a glob) is
        // held only AT A CALL, so a bare variable read (`read(fd, b, n)`'s
        // `fd`) isn't mistaken for a glob-imported libc item.
        (node.type === "scoped_identifier" || node.type === "identifier") &&
        (pathText(node.text).includes("::") ||
          (node.parent?.type === "call_expression" &&
            node.parent.childForFieldName("function")?.startIndex ===
              node.startIndex)) &&
        // `aliased`, not `resolved`: the name as written or through a real
        // `use`/`extern crate` alias, PLUS a bare unbound call brought in by
        // the file's own `use libc::*` glob (expanded to `libc::<name>`, which
        // `HARMLESS_LIBC` then filters). NOT the worst-case `libc::<tail>`
        // paths `crateRelative` invents for every crate-relative name, which
        // would flag every ordinary call. The globs expanded here are `libc`
        // and every gated rustix/nix module. For a SPECIFIC-function module
        // (process, thread, system, unistd, signal, …) RUSTIX_NATIVE/NIX_NATIVE
        // match only the named sensitive functions, so a bare `getpid`/helper
        // reached through such a glob stays silent. For a WHOLE-MODULE gated
        // rule (`rustix::mount`, `nix::mount`, `nix::sys::{reboot,prctl,
        // personality,capabilities}`) the rule matches the module prefix, so
        // every bare call under its glob is held — fail-safe, since a wildcard
        // import of an all-dangerous module is itself the thing worth a
        // signature. A known-dangerous name through an opaque glob of our own
        // module is still caught by the blocklists above via that worst-casing.
        [
          ...aliased(node.text, facts),
          ...(pathText(node.text).includes("::") ||
          facts.bound(pathText(node.text))
            ? []
            : facts.globs
                .filter(
                  (glob) =>
                    glob === "libc" ||
                    glob.startsWith("rustix::") ||
                    glob.startsWith("nix::"),
                )
                .map((glob) => `${glob}::${pathText(node.text)}`)),
        ].some(
          (path) =>
            RUSTIX_NATIVE.test(path) ||
            NIX_NATIVE.test(path) ||
            (LIBC_CALL.test(path) && !HARMLESS_LIBC.test(path)),
        )
      ) {
        // An unknown native call: `libc::<name>(…)` the rules above don't
        // classify and `HARMLESS_LIBC` doesn't clear, or a sensitive rustix
        // wrapper. Held so a new privilege, namespace, mount, module-load or
        // signal call can't ship unsigned without being added to a blocklist
        // first. Only at a call, so a type (`libc::stat`) or constant
        // (`libc::SIGTERM`) of the same spelling is untouched.
        uses.push({ at: at(node), entry: collapsed(node.text), key: "native" });
      }
    }
  }
  return uses;
};

/**
 * An `extern` block as an entry: the attributes on it, its ABI, then each
 * attribute, macro and the name of each function and static it declares, so
 * `#[link(name = "c")]`, `#[link_name = "system"]` and `include!` all show.
 */
const externEntry = (node: Node): string => {
  const abi = node.namedChildren.find(({ type }) => type === "extern_modifier");
  const outer: string[] = [];
  for (
    let sibling = node.previousNamedSibling;
    sibling?.type === "attribute_item" ||
    sibling?.type === "line_comment" ||
    sibling?.type === "block_comment";
    sibling = sibling.previousNamedSibling
  ) {
    if (sibling.type === "attribute_item") {
      outer.unshift(collapsed(sibling.text));
    }
  }
  const items = (node.childForFieldName("body")?.namedChildren ?? []).flatMap(
    (item) => {
      const name = item.childForFieldName("name")?.text ?? "";
      if (item.type === "attribute_item" || item.type === "macro_invocation") {
        return [collapsed(item.text)];
      } else if (item.type === "function_signature_item") {
        return [`fn ${name}`];
      } else if (item.type === "static_item") {
        return [`static ${name}`];
      }
      return [];
    },
  );
  const head = [...outer, collapsed(abi?.text ?? "extern")].join(" ");
  return `${head} { ${items.join(", ")} }`;
};

/**
 * The files under `/proc` that hold neither a process's variables nor its
 * memory. `{…}` stands for one name after `fd`, `fdinfo` or `task` only.
 */
const PLAIN_PROCESS_FILE =
  /^\/proc\/(?:sys\/[a-z\d_/]*[a-z\d_]|net\/\w+|pressure\/\w+|(?:[^/]+\/)*(?:cgroup|cmdline|comm|cpuinfo|cwd|diskstats|exe|fd|fdinfo|filesystems|limits|loadavg|maps|meminfo|mountinfo|mounts|oom_score_adj|self|smaps|stat|statm|status|swaps|task|uptime|version|(?:fd|fdinfo|task)\/(?:\d+|\{\w*\})))$/u;

/**
 * What a string that names a file under `/proc` reaches: a process's memory
 * (`/proc/self/mem`, or that name alone, which `join` adds), which writing
 * patches, or, by a name the string doesn't finish (`concat!("/proc/self/",
 * …)`, `"/proc/{pid}/{file}"`), any. One holding a space is a message.
 */
const processFile = (text: string): "env" | "native" | undefined => {
  const path = text.replace(/\0$/u, "");
  if (/(?:^|\/)mem$/u.test(path) && !/\s/u.test(path)) {
    return "native";
  }
  return /^\/proc\/[^\s]+$/u.test(path) && !PLAIN_PROCESS_FILE.test(path)
    ? "env"
    : undefined;
};

/** The network a `use` brings in: counted where it is imported. */
const networkImported = (
  node: Node,
  uses: Use[],
  at: (node: Node) => number,
): void => {
  for (const { path } of importedPaths(
    node.childForFieldName("argument"),
    "",
  )) {
    if (NETWORK.test(path)) {
      uses.push({ at: at(node), key: "network" });
    }
  }
};

/**
 * A `use` that gives a gated function or macro another name: another module
 * can reach it by that name (`super::zz!`), which the reader can't follow.
 */
const renamedGated = (
  node: Node,
  uses: Use[],
  at: (node: Node) => number,
): void => {
  for (const { local, path } of importedPaths(
    node.childForFieldName("argument"),
    "",
  )) {
    if (
      local !== undefined &&
      local !== path.split("::").at(-1) &&
      crateRelative(path).some(isGated)
    ) {
      uses.push({ at: at(node), entry: collapsed(node.text), key: "native" });
    }
  }
};

/**
 * The modules a `pub use` hands on to every other module by its own name
 * (`m::env::var`), which the reader can't follow from there.
 */
const REEXPORTED =
  /^(?:(?:std|core)$|std::(?:env|process|arch|os)(?:::|$)|core::arch(?:::|$)|(?:libc|libloading|nix|glib|gio|gstreamer|(?:glib|gio|gobject|gstreamer)_sys)(?:::|$))/u;

/**
 * A `pub use` (any visibility) of a gated function or module: another
 * module, or crate, reaches it as `m::env::var`, a path the reader takes
 * for that module's own.
 */
const reexportedGated = (
  node: Node,
  uses: Use[],
  at: (node: Node) => number,
): void => {
  if (
    !node.namedChildren.some(({ type }) => type === "visibility_modifier") ||
    uses.some((use) => use.at === at(node))
  ) {
    // Not handed on, or counted already as a rename.
    return;
  }
  for (const { path } of importedPaths(
    node.childForFieldName("argument"),
    "",
  )) {
    if (crateRelative(path).some(isGated) || REEXPORTED.test(path)) {
      uses.push({ at: at(node), entry: collapsed(node.text), key: "native" });
      return;
    }
  }
};

/** Shapes a macro's arguments are tried as, around their text. */
const SHAPES = [
  ["fn __gate() { __gate(", "); }"],
  ["fn __gate() { ", " }"],
  ["fn __gate() { [", "]; }"],
] as const;

/**
 * Each use in a macro's arguments, `tree`: read as code in the first shape
 * they parse in, or by line patterns when none fits.
 */
const macroUses = (
  tree: Node,
  offset: number,
  facts: Facts,
  // A macro's own arguments, not an attribute's, which is read as one.
  macroArguments = true,
): Use[] => {
  const inner = tree.text.slice(1, -1);
  const start = offset + tree.startIndex + 1;
  for (const [before, after] of SHAPES) {
    const root = syntaxTree("rust", `${before}${inner}${after}`);
    if (!root.hasError) {
      const parsed = readTree(root, start - before.length, facts, true).filter(
        (use) => use.at >= start && use.at < start + inner.length,
      );
      // Arguments are only read as code: `[path = "x.png"]` reads as an
      // array, but `# $b` can make it an attribute. So every `path = …` in
      // them counts, as in unparsed text (once, nested macros included).
      const { code, bare } = blanked(unraw(inner));
      const counted = new Set(
        parsed.filter(({ key }) => key === "loadsCode").map(({ at }) => at),
      );
      return macroArguments
        ? [
            ...parsed,
            ...unreadModulesIn(inner, code, bare, start).filter(
              ({ at }) => !counted.has(at),
            ),
          ]
        : parsed;
    }
  }
  return unparsedUses(inner, start);
};

/**
 * Each use in `text`, Rust the grammar couldn't read, starting at `offset`:
 * by line patterns, comments blanked so a comment between `env` and `!` hides nothing, and an
 * attribute that holds a metavariable (`#[$m]`), which can be any attribute,
 * `link_section` as well.
 */
const unparsedUses = (text: string, offset: number): Use[] => {
  const { code, bare } = blanked(unraw(text));
  return [
    ...patternUses(FALLBACK, code, offset),
    ...namedIn(code, offset),
    ...unreadModulesIn(text, code, bare, offset),
    ...builtAttributes(bare).map(
      ([start, end]): Use => ({
        at: offset + start,
        entry: collapsed(text.slice(start, end)),
        key: "native",
      }),
    ),
  ];
};

/**
 * Each string in unparsed Rust (`code`, comments blanked) that, unescaped, is
 * one of PipeWire's keys that load what they name (`"remote\u{2e}name"` in a
 * `properties!` the grammar can't read) or a D-Bus service `serviceUses` counts.
 */
const namedIn = (code: string, offset: number): Use[] =>
  [
    // A char literal (`'"'`) is skipped, so its quote pairs with nothing,
    // and a raw string (`r#"a"b"#`) is read whole, as it is written.
    ...code.matchAll(
      /'(?:\\(?:u\{[^}\n]*\}|x[\da-fA-F]{2}|[\s\S])|[^\\'\n])'|\b[bc]?r(#*)"([\s\S]*?)"\1|"((?:[^"\\]|\\[\s\S])*)"/gu,
    ),
  ].flatMap((match): Use[] => {
    const text =
      match[2] ?? (match[3] === undefined ? undefined : unescaped(match[3]));
    if (text === undefined) {
      return [];
    }
    const key = pipewireKey(text);
    const at = offset + match.index;
    const file = processFile(text);
    if (file !== undefined) {
      return [
        file === "env"
          ? { at, entry: COMPUTED, key: file }
          : { at, entry: collapsed(match[0]), key: file },
      ];
    }
    return key === undefined
      ? serviceUses(text, at)
      : [
          key === "network"
            ? { at, key }
            : { at, entry: collapsed(match[0]), key },
        ];
  });

/**
 * Each attribute in `bare` (unparsed Rust, strings blanked) that holds a
 * metavariable anywhere up to its closing `]` (`#[$m]`, `#[cfg_attr(a,
 * skip(;), $p = $v)]`), as its start and the end of the text shown: it can
 * be any attribute. Brackets are matched by depth, so no token inside it
 * (`;`, `{}`) ends it early.
 */
const builtAttributes = (bare: string): [number, number][] =>
  [...bare.matchAll(/#\s*!?\s*\[/gu)].flatMap((match): [number, number][] => {
    let depth = 0;
    for (let at = match.index + match[0].length - 1; at < bare.length; at++) {
      const char = bare[at] ?? "";
      if ("([{".includes(char)) {
        depth += 1;
      } else if (")]}".includes(char)) {
        depth -= 1;
        if (depth === 0) {
          return [];
        }
      } else if (char === "$") {
        return [[match.index, at + 1]];
      }
    }
    return [];
  });

/**
 * Each `path = …` in unparsed Rust (`code`, with strings also blanked in
 * `bare`) whose value is not a `.rs` literal: a module's `#[path]`, read
 * wherever it stands, since an attribute can hold any tokens before it
 * (`rustfmt::skip(']')`). Not a `let`, a field (`.path =`) or a tracing
 * field (`warn!(path = %p, …)`), whose `%` or `?` no attribute takes.
 */
const unreadModulesIn = (
  text: string,
  code: string,
  bare: string,
  offset: number,
): Use[] =>
  [
    ...bare.matchAll(/(?<!\blet\s+(?:mut\s+)?|\.\s*)\bpath\s*=(?![=>])/gu),
  ].flatMap((match): Use[] => {
    const value = code.slice(match.index + match[0].length).trimStart();
    return /^[%?]/u.test(value) || /^"[^"\\\n]*\.rs"/u.test(value)
      ? []
      : [
          {
            at: offset + match.index,
            entry: collapsed(
              text.slice(match.index, text.indexOf("\n", match.index) >>> 0),
            ),
            key: "loadsCode",
          },
        ];
  });

/**
 * A char literal, as rustc lexes one: `'` then an escape (`\` and any
 * character, then anything up to the closing `'`, each `\` taking the next
 * character, so `'\u{1_0}'` is one) or one character, then `'`. Anything
 * else after `'` is a lifetime.
 */
const CHAR = /'(?:\\[^\n](?:[^'\\\n]|\\[^\n])*|[^\\'\n])'/uy;
/** A raw string's opening after its prefix (`r`, `br`, `cr`): its hashes. */
const RAW_HASHES = /(#*)"/uy;
/**
 * An identifier, keyword or suffix (`r`, `foo`, `ér`), or a number with its
 * suffix (`1r`, `0x1f_u8`): one token to rustc, so an `r` inside one never
 * opens a raw string.
 */
const WORD = /[\p{ID_Start}_\p{Nd}][\p{ID_Continue}]*/uy;
/** A lifetime or label, `'a` or `'r`: one token, as `'r"` is `'r` then `"`. */
const LIFETIME = /'[\p{ID_Start}_][\p{ID_Continue}]*/uy;

/**
 * Rust `text` with its comments blanked (`code`), and also the inside of
 * each string and char literal (`bare`), every offset kept. Tokens are read
 * as rustc lexes them: a word, lifetime or literal suffix whole, and a raw
 * string only where the whole word before `"` or `#` is `r`, `br` or `cr`.
 */
const blanked = (text: string): { code: string; bare: string } => {
  let code = "";
  let bare = "";
  const keep = (piece: string) => {
    code += piece;
    bare += piece;
  };
  // A space per UTF-16 unit (an emoji is two), so every offset stays.
  const blank = (piece: string) =>
    piece.replace(/[^\n]/gu, (char) => " ".repeat(char.length));
  // A literal's suffix (`"a"r`, `'x'r`), which is part of the literal.
  const suffix = () => {
    WORD.lastIndex = index;
    const word = WORD.exec(text);
    if (word !== null) {
      keep(word[0]);
      index += word[0].length;
    }
  };
  let index = 0;
  while (index < text.length) {
    const rest = text.slice(index);
    CHAR.lastIndex = index;
    WORD.lastIndex = index;
    LIFETIME.lastIndex = index;
    const char = CHAR.exec(text);
    const word = char === null ? WORD.exec(text) : null;
    const lifetime = char === null ? LIFETIME.exec(text) : null;
    RAW_HASHES.lastIndex = index + (word?.[0].length ?? 0);
    const raw =
      word !== null && ["r", "br", "cr"].includes(word[0])
        ? RAW_HASHES.exec(text)
        : null;
    if (rest.startsWith("//")) {
      const end = rest.indexOf("\n");
      const piece = end === -1 ? rest : rest.slice(0, end);
      code += blank(piece);
      bare += blank(piece);
      index += piece.length;
    } else if (rest.startsWith("/*")) {
      // Block comments nest.
      let depth = 0;
      let end = 0;
      do {
        if (rest.startsWith("/*", end)) {
          depth += 1;
          end += 2;
        } else if (rest.startsWith("*/", end)) {
          depth -= 1;
          end += 2;
        } else {
          end += 1;
        }
      } while (depth > 0 && end < rest.length);
      code += blank(rest.slice(0, end));
      bare += blank(rest.slice(0, end));
      index += end;
    } else if (word !== null && raw !== null) {
      const open = word[0] + raw[0];
      const close = `"${raw[1]}`;
      const end = text.indexOf(close, index + open.length);
      const stop = end === -1 ? text.length : end + close.length;
      code += text.slice(index, stop);
      bare += open + blank(text.slice(index + open.length, stop));
      index = stop;
      suffix();
    } else if (word !== null) {
      keep(word[0]);
      index += word[0].length;
    } else if (text[index] === '"') {
      let end = index + 1;
      while (end < text.length && text[end] !== '"') {
        end += text[end] === "\\" ? 2 : 1;
      }
      const stop = Math.min(end + 1, text.length);
      code += text.slice(index, stop);
      bare += `"${blank(text.slice(index + 1, stop))}`;
      index = stop;
      suffix();
    } else if (char !== null) {
      code += char[0];
      bare += blank(char[0]);
      index += char[0].length;
      suffix();
    } else if (lifetime === null) {
      keep(text[index] ?? "");
      index += 1;
    } else {
      keep(lifetime[0]);
      index += lifetime[0].length;
    }
  }
  return { bare, code };
};

/**
 * `text` with each raw identifier's `r#` moved after it, as blanks, so line
 * patterns read `env::r#var` as `env::var` and every offset after it stays.
 */
const unraw = (text: string): string =>
  text.replace(
    /(?<!\p{ID_Continue})r#([\p{ID_Start}_]\p{ID_Continue}*)/gu,
    "$1  ",
  );
