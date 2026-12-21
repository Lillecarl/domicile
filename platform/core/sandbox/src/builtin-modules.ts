// Node's built-in modules (and `process`'s members) by what they reach, as both the
// security gate (tools/security-gate) and the runtime sandbox read them, so
// the two can't drift apart. The gate imports this file by its path, so it
// imports nothing at run time, and the gate holds every change to it.

/**
 * Built-in modules reviewed as reaching none of the capabilities a policy
 * names: their imports need no entry. One on no list here is `eval`, so one a
 * runtime upgrade adds is refused until it is reviewed.
 */
export const HARMLESS_BUILTINS: readonly string[] = [
  "_stream_duplex",
  "_stream_passthrough",
  "_stream_readable",
  "_stream_transform",
  "_stream_wrap",
  "_stream_writable",
  "assert",
  "assert/strict",
  "async_hooks",
  "buffer",
  "console",
  "constants",
  "crypto",
  "diagnostics_channel",
  "domain",
  "events",
  "fs",
  "fs/promises",
  "os",
  "path",
  "path/posix",
  "path/win32",
  "perf_hooks",
  "punycode",
  "querystring",
  "readline",
  "readline/promises",
  "stream",
  "stream/consumers",
  "stream/promises",
  "stream/web",
  "string_decoder",
  "sys",
  "timers",
  "timers/promises",
  "trace_events",
  "tty",
  "url",
  "util",
  "util/types",
  "zlib",
];

/** Built-in modules that reach the network. */
export const NETWORK_BUILTINS: readonly string[] = [
  "_http_agent",
  "_http_client",
  "_http_common",
  "_http_incoming",
  "_http_outgoing",
  "_http_server",
  "_tls_common",
  "_tls_wrap",
  "dgram",
  "dns",
  "dns/promises",
  "http",
  "http2",
  "https",
  "net",
  "tls",
  // Bun's own, which an import of the npm packages reaches in their place.
  "undici",
  "ws",
];

/**
 * `process`'s `EventEmitter` methods: they return `process` itself.
 */
export const PROCESS_EMITTER_METHODS: readonly string[] = [
  "addListener",
  "off",
  "on",
  "once",
  "prependListener",
  "prependOnceListener",
  "removeAllListeners",
  "removeListener",
  "setMaxListeners",
];

/**
 * `process` members reviewed as reaching no capability, or read by a rule
 * of their own (`env`). Any other is `native`, so one a runtime upgrade adds
 * (or an internal one: `_kill`, `_debugProcess`) is refused until it is
 * reviewed. Electron's own (`type`, `resourcesPath`, `parentPort`) are data
 * or its message port.
 */
export const HARMLESS_PROCESS_MEMBERS: readonly string[] = [
  "abort",
  "arch",
  "argv",
  "argv0",
  "contextIsolated",
  "cpuUsage",
  "cwd",
  "emit",
  "emitWarning",
  "env",
  "execPath",
  "exit",
  "exitCode",
  "getegid",
  "geteuid",
  "getgid",
  "getuid",
  "hrtime",
  "isMainFrame",
  "listenerCount",
  "memoryUsage",
  "nextTick",
  "parentPort",
  "pid",
  "platform",
  "ppid",
  "resourcesPath",
  "send",
  "stderr",
  "stdin",
  "stdout",
  "title",
  "type",
  "uptime",
  "version",
  "versions",
];

/**
 * The code list a native module's use is filed under: what runs a string
 * (`ses`'s `Compartment`, `vm`, `repl`) is `eval`, `module`'s loaders are
 * `loadsCode`, and the rest (`bun:ffi`, sqlite, the inspector, `v8`, WASI, an
 * addon, any other `bun:` module) is `native`.
 */
export const builtinCodeList = (
  module: string,
): "eval" | "loadsCode" | "native" => {
  const name = module.replace(/^node:/u, "");
  if (
    name === "ses" ||
    name.startsWith("ses/") ||
    name === "vm" ||
    name === "repl"
  ) {
    return "eval";
  }
  return name === "module" ? "loadsCode" : "native";
};

/**
 * The code list a member of Bun no rule reads is filed under: what bundles
 * or transpiles code is `loadsCode`; anything else (`FFI`, `WebView`,
 * `cron`) is the raw runtime, `native`.
 */
export const bunMemberCodeList = (
  name: string | undefined,
): "loadsCode" | "native" =>
  name === "build" || name === "plugin" || name === "Transpiler"
    ? "loadsCode"
    : "native";
