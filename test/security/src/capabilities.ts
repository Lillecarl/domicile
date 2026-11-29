/**
 * What a package's shipped code can do beyond computing: reach the network,
 * start processes, read the environment, or reach a global by a computed name
 * (which hides the other three). capabilities.json gives each package the ones
 * it may use; the gate holds a change that uses one its package lacks.
 */
export const CAPABILITIES = [
  "network",
  "process",
  "environment",
  "dynamic-global",
] as const;

export type Capability = (typeof CAPABILITIES)[number];

const SCRIPT = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/u;
const RUST = /\.rs$/u;
const CPP = /\.(?:cc|cpp|h|mm)$/u;
const GN = /(?:^|\/)BUILD\.gn$|\.gni$/u;

/** Tests, stories, fixtures and benchmarks: run by CI, not shipped. */
const NOT_SHIPPED =
  /(?:\.(?:test|spec|stories|fixture|bench)\.[a-z]+$|(?:^|\/)(?:tests?|__tests__|benches|fixtures|examples)\/|(?:^|\/)[a-z_]*unittest[a-z_]*\.cc$|_browsertest\.cc$)/u;

/** A line that is only a comment: `//`, `#` in GN, or a block comment's `/*` or `*`. */
const COMMENT = /^\s*(?:\/\/|\/\*|\*|#(?!include))/u;

const PATTERNS: Readonly<
  Record<"cpp" | "gn" | "rust" | "script", Readonly<Record<Capability, RegExp>>>
> = {
  cpp: {
    "dynamic-global": /(?!)/u,
    environment: /\bgetenv\s*\(|base::Environment/u,
    network:
      /#include\s+"(?:net\/|services\/network\/|content\/public\/browser\/(?:storage_partition|url_loader)|google_apis\/)/u,
    process: /base::LaunchProcess|\bexecv?p?e?\s*\(|\bposix_spawn/u,
  },
  gn: {
    "dynamic-global": /(?!)/u,
    environment: /(?!)/u,
    network: /"\/\/(?:net|services\/network|google_apis)[:/"]/u,
    process: /(?!)/u,
  },
  rust: {
    "dynamic-global": /(?!)/u,
    environment: /\benv::var(?:_os)?\b|\benv::vars\b/u,
    network:
      /\b(?:TcpStream|TcpListener|UdpSocket)\b|\b(?:reqwest|hyper|ureq|isahc|surf|tungstenite|tokio_tungstenite|socket2)::|\blibc::(?:socket|connect)\b/u,
    process:
      /\bCommand::new\b|\bprocess::(?:\{[^}]*\b)?Command\b|\blibc::(?:fork|exec\w*|posix_spawn\w*)\b/u,
  },
  script: {
    "dynamic-global":
      /\b(?:globalThis|window|self|global)\s*\[|Reflect\.get\s*\(\s*(?:globalThis|window|self)/u,
    environment:
      /\bprocess\.env\b|\bBun\.env\b|\bimport\.meta\.env\b|["']node:process["']/u,
    network:
      /(?<![\w$.])fetch\b|\b(?:globalThis|window|self)\.fetch\b|\bWebSocket\b|\bXMLHttpRequest\b|\bEventSource\b|\bsendBeacon\b|\bRTCPeerConnection\b|["'](?:node:)?(?:net|http|https|http2|dgram|tls|undici|ws)["']|\bBun\.(?:connect|listen|serve|udpSocket)\b/u,
    process:
      /["'](?:node:)?child_process["']|\bBun\.spawn(?:Sync)?\b|\bBun\.\$|import\s*\{[^}]*\$[^}]*\}\s*from\s*["']bun["']|["'](?:node:)?worker_threads["']/u,
  },
};

/** The capabilities a line of a shipped file uses, in `CAPABILITIES` order. */
export const capabilitiesOf = (path: string, line: string): Capability[] => {
  const patterns = patternsFor(path);
  return patterns === undefined || NOT_SHIPPED.test(path) || COMMENT.test(line)
    ? []
    : CAPABILITIES.filter((capability) => patterns[capability].test(line));
};

/** The package a file belongs to: the nearest of `roots` above it, or `.` for none. */
export const packageOf = (path: string, roots: readonly string[]): string =>
  roots
    .filter((root) => path.startsWith(`${root}/`))
    .reduce(
      (nearest, root) => (root.length > nearest.length ? root : nearest),
      ".",
    );

const patternsFor = (
  path: string,
): Readonly<Record<Capability, RegExp>> | undefined => {
  if (SCRIPT.test(path)) {
    return PATTERNS.script;
  } else if (RUST.test(path)) {
    return PATTERNS.rust;
  } else if (CPP.test(path)) {
    return PATTERNS.cpp;
  } else if (GN.test(path)) {
    return PATTERNS.gn;
  } else {
    return undefined;
  }
};
