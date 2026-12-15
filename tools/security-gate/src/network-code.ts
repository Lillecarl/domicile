import { posix } from "node:path";

/**
 * Chromium's directories of code that talks to servers, from the source root:
 * its network stack, Google's APIs, and the sync, crash, metrics, update,
 * Safe Browsing, variations and sign-in code built on them, with the
 * browser's own wrappers (`chrome/browser/net`'s `SystemNetworkContextManager`
 * hands out a URL loader factory).
 */
const NETWORK_DIRECTORY_LIST = [
  "net",
  "google_apis",
  "services/network",
  "content/browser/loader",
  "content/browser/network",
  "components/sync",
  "components/crash",
  "components/metrics",
  "components/metrics_services_manager",
  "components/ukm",
  "components/update_client",
  "components/component_updater",
  "components/safe_browsing",
  "components/variations",
  "components/signin",
  "components/gcm_driver",
  "components/invalidation",
  "components/network_time",
  "components/image_fetcher",
  "chrome/browser/net",
  "chrome/browser/sync",
  "chrome/browser/metrics",
  "chrome/browser/updates",
  "chrome/browser/safe_browsing",
  "chrome/browser/signin",
] as const;

/** `NETWORK_DIRECTORY_LIST` as a regular expression's source, with no slash after it. */
const NETWORK_DIRECTORIES = `(?:${NETWORK_DIRECTORY_LIST.join("|")})`;

/** A file in one of `NETWORK_DIRECTORIES`, by its path from the source root. */
export const NETWORK_FILE = new RegExp(`^${NETWORK_DIRECTORIES}/`, "u");

/**
 * A header that reaches the network: any in `NETWORK_DIRECTORIES`, and the
 * content API's storage partitions, URL loaders and network service, which
 * hand out a URL loader factory or the network service itself, and QUIC's
 * library (`net/third_party/quiche/src`, included from its own root). And
 * the system's own network headers, past all of Chromium's: `netinet/`,
 * `arpa/inet.h`, `netdb.h`, `ifaddrs.h`, `resolv.h` and Linux's netlink,
 * packet and VM sockets. `sys/socket.h` serves Unix sockets too, so the
 * reader counts its `socket()` calls instead (`uses-cpp.ts`).
 */
const NETWORK_HEADER = new RegExp(
  `^(?:${NETWORK_DIRECTORIES}/|quiche/|quiche_platform_impl/|content/public/browser/(?:storage_partition|url_loader|network_service_instance)|netinet6?/|arpa/|netdb\\.h$|ifaddrs\\.h$|resolv\\.h$|linux/(?:netlink|rtnetlink|if_packet|vm_sockets)\\.h$)`,
  "u",
);

/** A directory in `NETWORK_DIRECTORIES`, or a file or directory in one. */
const NETWORK_DIRECTORY = new RegExp(`^${NETWORK_DIRECTORIES}(?:/|$)`, "u");

/**
 * Where a file of the repository's sits in Chromium's tree: the engine's
 * own sources are copied in from `platform/core/engine/src/`, and a patch's
 * target is already a Chromium path.
 */
const inChromium = (path: string): string =>
  path.replace(/^(?:.*\/)?platform\/core\/engine\/src\//u, "");

/**
 * `path` with its `.`, `..` and repeated slashes resolved, from Chromium's
 * root; `undefined` when a `..` climbs out of it.
 */
const resolved = (path: string): string | undefined => {
  const normal = posix.normalize(path).replace(/^\.\//u, "");
  return normal === ".." || normal.startsWith("../") || normal.startsWith("/")
    ? undefined
    : normal;
};

/**
 * Whether a C++ file at `file` reaches the network by including `header`
 * (`quoted` for `"…"`, else `<…>`). A quoted include is looked up beside the
 * file first, and both forms then from Chromium's root, so either reading
 * counts. A path with a `..` in it counts whatever it names: the compiler
 * tries it against every include directory (`third_party/abseil-cpp` and
 * kin), so `../../net/x.h` can land in `net/` from one of those, and no
 * include in the engine or its patches needs one.
 */
export const includesNetwork = (
  file: string,
  header: string,
  quoted: boolean,
): boolean => {
  if (header.split("/").includes("..")) {
    return true;
  }
  const readings = [
    header,
    ...(quoted ? [posix.join(posix.dirname(inChromium(file)), header)] : []),
  ].map(resolved);
  return readings.some((at) => at === undefined || NETWORK_HEADER.test(at));
};

/** The toolchains GN and Chromium's build config name, which no build file sets. */
const TOOLCHAINS: ReadonlySet<string> = new Set([
  "current_toolchain",
  "default_toolchain",
  "host_toolchain",
]);

/**
 * Whether `after`, a label's text from its first `:` or `(`, holds a
 * variable only as one of `TOOLCHAINS` the file doesn't set, as the whole
 * toolchain (`":x($host_toolchain)"`). Anywhere else (a target's name
 * included, which a variable can set to a path), a variable can hold a path
 * that climbs.
 */
const labelTail = (after: string, assigned: ReadonlySet<string>): boolean => {
  const toolchain =
    /^(?::[^/$()\\]*)?\(\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))\)$/u.exec(
      after,
    );
  const name = toolchain?.[1] ?? toolchain?.[2];
  return name !== undefined && TOOLCHAINS.has(name) && !assigned.has(name);
};

/** GN's built-in output directories, where only generated files land. */
const OUTPUT_DIRECTORIES: ReadonlySet<string> = new Set([
  "root_build_dir",
  "root_gen_dir",
  "root_out_dir",
  "target_gen_dir",
  "target_out_dir",
]);

/**
 * Whether the GN string `label`, in the build file at `file`, names a target
 * or file in network code: `//net`, `//net/dns:x`, `//net:x($toolchain)`, or
 * a label relative to the file's directory (`../net` beside
 * `chrome/browser/x`). GN's `$0xNN` escapes are decoded first. A directory
 * with a variable in it (`"//n$x"`, `"//base/$x/net"`) counts, since the
 * variable can hold any path, and one that climbs out of the tree counts
 * too; only GN's output directories and a target's own name pass.
 * `outputs` names the file's own variables that hold an output directory
 * (see `gnOutputVariables`), read like GN's own.
 */
export const labelsNetwork = (
  file: string,
  label: string,
  outputs: ReadonlySet<string> = new Set(),
  assigned: ReadonlySet<string> = new Set(),
): boolean => {
  const secondary = /^build\/secondary\/(.+)$/u.exec(inChromium(file))?.[1];
  // GN reads a build file under `build/secondary/` (Chromium's secondary
  // source) for the directory it mirrors, and resolves its relative labels
  // from there, so it is read from both.
  return (
    labelsNetworkFrom(file, label, outputs, assigned) ||
    (secondary !== undefined &&
      labelsNetworkFrom(secondary, label, outputs, assigned))
  );
};

const labelsNetworkFrom = (
  file: string,
  label: string,
  outputs: ReadonlySet<string>,
  assigned: ReadonlySet<string>,
): boolean => {
  const decoded = label.replace(
    /\$0x([\da-fA-F]{2})/gu,
    (_whole, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)),
  );
  if (/\\(?!["$])/u.test(label) || decoded.includes("\\")) {
    // A backslash, which GN may read as a path separator.
    return true;
  }
  const cut = /[(:]/u.exec(decoded);
  const after = cut === null ? "" : decoded.slice(cut.index);
  if (
    after.split("/").includes("..") ||
    (after.includes("$") && !labelTail(after, assigned))
  ) {
    // In a file list `:` and `(` are no separators but part of a name, so a
    // climb after one (`"//chrome(/../net/x.cc"`) or a variable there, which
    // can hold one, can reach any directory.
    return true;
  }
  const toolchain = /\(([^()]*)\)$/u.exec(after)?.[1];
  if (
    toolchain !== undefined &&
    !toolchain.startsWith("$") &&
    labelsNetworkFrom(file, toolchain, outputs, assigned)
  ) {
    // A label's toolchain is a label too, which `get_label_info(…,
    // "toolchain")` hands back as one (`":x(//net:net)"`).
    return true;
  }
  const directory = decoded.slice(0, cut?.index ?? decoded.length);
  const variable = /^\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))(?=\/|$)/u.exec(
    directory,
  );
  const name = variable?.[1] ?? variable?.[2];
  const output =
    name !== undefined && (OUTPUT_DIRECTORIES.has(name) || outputs.has(name))
      ? variable
      : null;
  if (output !== null) {
    const rest = directory.slice(output[0].length);
    // GN's output directories, never source: generated files land there,
    // unless a `..` climbs back out (the build directory is inside the
    // source tree) or another variable follows.
    return rest.split("/").includes("..") || rest.includes("$");
  }
  if (directory.startsWith("$") && directory.split("/").includes("..")) {
    // A variable's directory, which the reader doesn't know, then a climb.
    return true;
  }
  if (directory.startsWith("$")) {
    // A variable first: its value can be `"//"` or a piece of a network
    // directory's name, which no string read alone names (`"${root}net"`).
    // Only a target's own name, which its invocation spells whole, and a
    // file extension after it pass.
    return (
      assigned.has("target_name") ||
      !/^\$(?:target_name|\{target_name\})(?:\.\w+)?$/u.test(directory)
    );
  }
  const known = directory;
  if (known.startsWith("/") && !known.startsWith("//")) {
    // A path on the build host's disk, which can name the checkout's own
    // network code by where it is.
    return true;
  }
  if (known.includes("$")) {
    // A variable inside the directory: its value can be any path, a climb
    // included (`"//base/$up/net"` with `up = ".."`), so the directory is
    // known nowhere.
    return true;
  }
  if (posix.basename(file) !== "BUILD.gn" && !known.startsWith("//")) {
    // Any GN file but a BUILD.gn is read by `import()`, whatever its name
    // (a template's `.gni`, a `.gn`, an args file), and its relative labels
    // resolve against whichever build file imports or invokes it. So one
    // counts if it climbs, or if it could reach a network directory from
    // some directory (`"sync"`, `"browser/net:x"`).
    const segments = known
      .split("/")
      .filter((part) => part !== "." && part !== "");
    if (segments.includes("..")) {
      return true;
    }
    const target = segments.join("/");
    if (target === "") {
      return false;
    }
    return NETWORK_DIRECTORY_LIST.some((network) => {
      const parts = network.split("/");
      return parts.some((_part, start) => {
        const tail = parts.slice(start).join("/");
        return target === tail || target.startsWith(`${tail}/`);
      });
    });
  }
  const joined = known.startsWith("//")
    ? known.slice(2)
    : posix.join(posix.dirname(inChromium(file)), known);
  const at = resolved(joined);
  return at === undefined || NETWORK_DIRECTORY.test(at);
};
