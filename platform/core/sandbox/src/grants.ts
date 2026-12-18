// What one compartment's code may use: its package's grants, narrowed to the
// file it runs when the package is one of the tree's own. See
// docs/PACKAGE-POLICY.md.

import type { Grants, GraphPackage } from "./graph.ts";

/** What a compartment's code uses, as a policy names it. */
export type Use =
  | { readonly kind: "env"; readonly name: string }
  | { readonly kind: "programs"; readonly name: string }
  | { readonly kind: "network"; readonly name: string }
  | { readonly kind: "endpoint"; readonly name: string }
  | { readonly kind: CodeList; readonly name: string };

/**
 * The policy lists whose entries are code, as the gate files a use under
 * them (docs/PACKAGE-POLICY.md): a use the sandbox checks is filed under the
 * one the gate files the same use under.
 */
export const CODE_LISTS = [
  "eval",
  "exposesHost",
  "loadsCode",
  "native",
  "patchesShared",
  "reflection",
] as const;

/** A policy list whose entries are code. */
export type CodeList = (typeof CODE_LISTS)[number];

/** A name built at run time, which a policy's `{}` entry covers. */
export const COMPUTED = "{}";

/** Whether a compartment's grants cover `use`. */
export type Allows = (use: Use) => boolean;

/**
 * What the code of `file`, a path in `graphPackage`, may use: each entry
 * that lists the file, and each endpoint the package fetches. A dependency's
 * code, which no review read, may use what the tree's packages grant it by
 * name, and reach no address but this machine's.
 */
export const allowsOf = (graphPackage: GraphPackage, file: string): Allows => {
  const { code, env, network, programs, endpoints } = graphPackage.dependency
    ? {
        // A dependency's one code grant, `eval`, covers each code list.
        code: new Set<string>(graphPackage.grants.eval ? CODE_LISTS : []),
        endpoints: [],
        env: new Set(graphPackage.grants.env),
        network: graphPackage.grants.network,
        programs: new Set(graphPackage.grants.programs),
      }
    : ownUses(graphPackage.grants, file);
  return (use) => {
    switch (use.kind) {
      case "env":
        return env.has(use.name) || env.has(COMPUTED);
      case "programs":
        return programs.has(use.name) || programs.has(COMPUTED);
      case "network":
        return network;
      case "endpoint":
        return (
          network &&
          (isLoopback(use.name) || matchesEndpoint(endpoints, use.name))
        );
      default:
        return code.has(use.kind);
    }
  };
};

/** Whether `url` is one of `endpoints`. */
const matchesEndpoint = (endpoints: readonly RegExp[], url: string) => {
  const written = normalized(url);
  return (
    written !== undefined && endpoints.some((pattern) => pattern.test(written))
  );
};

/** What one of the tree's own packages' policy grants its file `file`. */
const ownUses = (grants: Grants, file: string) => {
  const lists = (entry: { readonly files: Record<string, number> }) =>
    Object.hasOwn(entry.files, file);
  const names = (list: Grants["env"]) =>
    new Set(
      Object.entries(list ?? {}).flatMap(([name, entry]) =>
        lists(entry) ? [name] : [],
      ),
    );
  return {
    // Each code list that lists the file.
    code: new Set<string>(
      CODE_LISTS.filter((list) => names(grants[list]).size > 0),
    ),
    endpoints: Object.entries(grants.endpoints ?? {}).flatMap(
      ([endpoint, { files, kind }]) =>
        kind === "fetched" &&
        (files === undefined || Object.hasOwn(files, file))
          ? [endpointPattern(endpoint)]
          : [],
    ),
    env: names(grants.env),
    network: grants.network !== undefined && lists(grants.network),
    programs: names(grants.programs),
  };
};

/**
 * An endpoint as a pattern over a URL as `normalized` gives it. A `{}` stands
 * for one host label's text in the host, and one path segment's in the path,
 * so it can't carry a request to another host.
 */
const endpointPattern = (endpoint: string) => {
  const pathStart = endpoint.indexOf("/", endpoint.indexOf("//") + 2);
  let at = 0;
  let source = "^";
  for (const [index, piece] of endpoint.split(COMPUTED).entries()) {
    if (index > 0) {
      source += pathStart === -1 || at < pathStart ? "[a-z0-9-]*" : "[^/?#]*";
      at += COMPUTED.length;
    }
    source += escapeRegExp(piece);
    at += piece.length;
  }
  return new RegExp(`${source}$`, "u");
};

/**
 * `text`, matched as itself in a regular expression. Not `RegExp.escape`,
 * which lockdown removes.
 */
const escapeRegExp = (text: string) =>
  text.replace(/[\\^$.*+?()[\]{}|/]/gu, "\\$&");

/**
 * The URL parts an endpoint is read from, by the getters `URL` had before
 * any package ran: its prototype is shared, and a package could replace them.
 */
const urlPart = (name: string) => {
  const get = Object.getOwnPropertyDescriptor(URL.prototype, name)?.get;
  if (get === undefined) {
    throw new Error(`sandbox: URL has no ${name}`);
  }
  return (url: URL) => String(Reflect.apply(get, url, []));
};
const HOST = urlPart("host");
const HOSTNAME = urlPart("hostname");
const HREF = urlPart("href");
const ORIGIN = urlPart("origin");
const PASSWORD = urlPart("password");
const PATHNAME = urlPart("pathname");
const PROTOCOL = urlPart("protocol");
const SEARCH = urlPart("search");
const USERNAME = urlPart("username");

/**
 * `text` as the URL parser reads it (`href`, `origin`, `protocol`), by the
 * getters taken at startup; `undefined` for text that isn't a URL.
 */
export const parseUrl = (text: string, base?: string) => {
  try {
    const parsed = new URL(text, base);
    return {
      host: HOST(parsed),
      href: HREF(parsed),
      origin: ORIGIN(parsed),
      path: `${PATHNAME(parsed)}${SEARCH(parsed)}`,
      protocol: PROTOCOL(parsed),
    };
  } catch {
    return undefined;
  }
};

/** The schemes whose host is the address a request reaches. */
const WEB_PROTOCOLS = new Set(["http:", "https:", "ws:", "wss:"]);

/**
 * `url` as an endpoint is written: scheme, host and path, as the URL parser
 * reads them, without query or fragment; `undefined` for one with a user or
 * password, or none that parses.
 */
const normalized = (url: string) => {
  try {
    const parsed = new URL(url);
    return USERNAME(parsed) === "" && PASSWORD(parsed) === ""
      ? `${PROTOCOL(parsed)}//${HOST(parsed)}${PATHNAME(parsed)}`
      : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Whether `url` is on this machine, which a policy leaves out of its
 * endpoints: a loopback address, or a Unix socket (`unix:<path>`).
 */
const isLoopback = (url: string) => {
  if (url.startsWith("unix:")) {
    return true;
  }
  try {
    const parsed = new URL(url);
    if (
      USERNAME(parsed) !== "" ||
      PASSWORD(parsed) !== "" ||
      !WEB_PROTOCOLS.has(PROTOCOL(parsed))
    ) {
      return false;
    }
    const hostname = HOSTNAME(parsed);
    return (
      hostname === "localhost" ||
      hostname === "[::1]" ||
      /^127\.\d+\.\d+\.\d+$/u.test(hostname)
    );
  } catch {
    return false;
  }
};
