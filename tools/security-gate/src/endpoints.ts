/**
 * The network addresses shipped code names. Each package's package.json policy
 * lists every one it names, what it does with it and why; the gate holds a change that
 * names one the list lacks, so each new destination is a short policy diff to
 * approve. The engine's choke point enforces the same file's `fetched` entries
 * at run time.
 *
 * An endpoint is a URL with its query and fragment dropped and each
 * interpolation (`${…}`, `{…}`, `%NAME%`) written `{}`. Hosts reserved for
 * tests and documentation (RFC 2606, RFC 6761) and loopback are not
 * endpoints: nothing leaves the machine for them.
 */

import type { KINDS } from "../../../platform/sdk/core/src/policy-schema.ts";
import type { AddedLine } from "./added-line";
import { cssLoads, HOLE } from "./css-loads";
import type { Finding } from "./finding";
import { isGenerated } from "./generated";
import {
  COMMENT,
  inPackage,
  NOT_DESKTOP,
  NOT_SHIPPED,
  packageOf,
} from "./package-of";
import { CPP } from "./use";

/** The files read: code, and the markup and styles a page loads. */
export const READ = new RegExp(
  `${CPP.source}|\\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|rs|css|html|json)$`,
  "iu",
);

const URL_LITERAL = /\b(?:https?|wss?):\/\/[^\s"'`<>()\\,]+/giu;
/**
 * An address with no scheme (`"//evil.com/x"`, `src=//cdn.net/a.js`), which
 * takes the page's: read as `https:`. Only after a quote, `(`, `=` or `,`, so
 * a comment (`x; //a.b`) isn't one.
 */
const SCHEMELESS = /(?<=["'`(=,][\t ]*)(?:(?:\\?\/){2,}|\/\\+)[^\s"'`<>()]+/gu;
/** Where a page's relative address is read from, to tell where one leads. */
const PAGE = "https://pinned.invalid/a/";

/**
 * Where `address`, read on a page, leads: an `http`/`ws` address off the
 * page, written as such, or `undefined`. The URL parser decides, so a host
 * with a port, userinfo, a `%2e` or a backslash (`/\\evil.com`) reads as the
 * browser reads it.
 */
const offPage = (address: string): string | undefined => {
  if (/\$\{|\{[^}]*\}/u.test(address)) {
    // An interpolation: written `{}` by endpointOf.
    return address.startsWith("//") ? `https:${address}` : address;
  }
  try {
    const url = new URL(address.replaceAll(HOLE, ""), PAGE);
    // `evil.com.` is `evil.com`.
    url.hostname = url.hostname.replace(/\.$/u, "");
    // A host as one: a name with a dot, or an address (`[::1]`).
    return /^(?:https?|wss?):$/u.test(url.protocol) &&
      /^(?:[\w-]+(?:\.[\w-]+)+|\[[\d:a-f.]+\])(?::\d+)?$/iu.test(url.host) &&
      url.host !== new URL(PAGE).host
      ? `${url.protocol}//${url.host}${url.pathname}`
      : undefined;
  } catch {
    return undefined;
  }
};

/** A comment after code: ` // …` or ` /* …`, outside a URL. */
const TRAILING_COMMENT = /\s(?:\/\/|\/\*)\s.*$/u;

const RESERVED =
  /^(?:localhost|\[::1\]|127(?:\.\d+){3}|0\.0\.0\.0|(?:[^.]+\.)*(?:test|example|invalid|localhost)|(?:[^.]+\.)*example\.(?:com|net|org))$/u;

/** `url` as an endpoint, or `undefined` for a host nothing reaches. */
export const endpointOf = (url: string): string | undefined => {
  const endpoint = url
    .replace(/\$\{[^}]*\}?|\{[^}]*\}|%[A-Z_]+%/gu, "{}")
    .replace(/[?#].*$/u, "")
    .replace(/[.:;/]+$/u, "");
  const [, scheme = "", rest = ""] =
    /^([a-z]+):\/\/(.*)$/iu.exec(endpoint) ?? [];
  const slash = rest.indexOf("/");
  const host = (slash === -1 ? rest : rest.slice(0, slash))
    .replace(/:\d+$/u, "")
    .toLowerCase();
  const path = slash === -1 ? "" : rest.slice(slash);
  return host === "" || RESERVED.test(host)
    ? undefined
    : `${scheme.toLowerCase()}://${host}${path}`;
};

/**
 * Whether `endpoint`'s host is built at run time (`https://{}/mcp`), so it
 * stands for any host at all. Those are listed by file rather than by package,
 * each file with its own kind, reason and number of uses, because one such
 * endpoint is a different thing in each place that builds it.
 */
export const anyHost = (endpoint: string): boolean =>
  /^[a-z]+:\/\/[^/]*\{\}/u.test(endpoint);

/**
 * JSON whose addresses name documents, not places code reaches: manifests and
 * tools' config, and a schema's name for itself.
 */
const MANIFEST = /(?:^|\/)(?:package|turbo|tsconfig[\w.-]*)\.json$/u;
const SCHEMA_NAME = /^\s*"\$(?:schema|id)"\s*:\s*"[^"]*",?\s*$/u;

/** The endpoints a line of a shipped file names. */
export const endpointsIn = (path: string, line: string): string[] =>
  !READ.test(path) ||
  MANIFEST.test(path) ||
  (path.endsWith(".json") && SCHEMA_NAME.test(line)) ||
  NOT_DESKTOP.test(path) ||
  NOT_SHIPPED.test(path) ||
  isGenerated(path) ||
  COMMENT.test(line)
    ? []
    : [
        ...new Set(
          [
            ...[
              ...line.replace(TRAILING_COMMENT, "").matchAll(URL_LITERAL),
            ].map(([url]) => url),
            ...[...line.replace(TRAILING_COMMENT, "").matchAll(SCHEMELESS)]
              .map(([url]) => offPage(url.replace(/\\\//gu, "/")))
              .filter((url) => url !== undefined),
            // A style sheet's addresses as the browser reads them, escapes
            // decoded (`url(https\3a //evil.com)`).
            ...(path.endsWith(".css")
              ? cssLoads(line, true)
                  .loads.map(({ address }) => offPage(address))
                  .filter((url) => url !== undefined)
              : []),
          ]
            .map((url) => endpointOf(url))
            .filter((endpoint) => endpoint !== undefined),
        ),
      ];

/** What a desktop does with an endpoint, written by hand: see `KINDS`. */
type Kind = (typeof KINDS)[number] | "";

/** One package's use of one endpoint. */
export type Endpoint = {
  readonly kind: Kind;
  /** What it is for, written by hand: what reaches it, and what it carries. */
  readonly why: string;
  /**
   * For an endpoint whose host is built at run time (`anyHost`), each file of
   * the package that names it, by its path from the package's root, and how
   * many lines there do. Generated.
   */
  readonly files?: Readonly<Record<string, number>> | undefined;
};

/** The policy's endpoints: each package, and each endpoint it names. */
export type EndpointMap = Readonly<
  Record<string, Readonly<Record<string, Endpoint>>>
>;

const byKey = <T>([a]: [string, T], [b]: [string, T]): number =>
  a < b ? -1 : 1;

/**
 * The endpoints in `lines` (every line of the tree), as the policy holds
 * them, with each `kind` and `why` taken from `listed`. A new one's are empty,
 * which the tree test refuses until someone writes them.
 */
export const endpointMap = (
  lines: readonly AddedLine[],
  roots: readonly string[],
  listed: EndpointMap = {},
): Record<string, Record<string, Endpoint>> => {
  // Package, then endpoint, then file, then the lines naming it there.
  const named = new Map<string, Map<string, Map<string, number>>>();
  for (const { line, path } of lines) {
    for (const endpoint of endpointsIn(path, line)) {
      const root = packageOf(path, roots);
      const endpoints = named.get(root) ?? new Map();
      const files = endpoints.get(endpoint) ?? new Map<string, number>();
      const file = inPackage(path, root);
      files.set(file, (files.get(file) ?? 0) + 1);
      named.set(root, endpoints.set(endpoint, files));
    }
  }
  return Object.fromEntries(
    [...named].sort(byKey).map(([root, endpoints]) => [
      root,
      Object.fromEntries(
        [...endpoints].sort(byKey).map(([endpoint, files]) => {
          const was = listed[root]?.[endpoint];
          return [
            endpoint,
            {
              kind: was?.kind ?? "",
              why: was?.why ?? "",
              ...(anyHost(endpoint)
                ? { files: Object.fromEntries([...files].sort(byKey)) }
                : {}),
            },
          ];
        }),
      ),
    ]),
  );
};

/**
 * Flags each added line that names an endpoint `listed` lacks for its package,
 * or, for one whose host is built at run time, for its file. A further use in
 * a file already listed changes that file's count in the policy, which is
 * itself a sensitive path, and the tree test holds the counts to the code.
 */
export const endpointFindings = (
  added: readonly AddedLine[],
  roots: readonly string[],
  listed: EndpointMap,
): Finding[] => {
  const seen = new Set<string>();
  return added.flatMap(({ line, path }) => {
    const root = packageOf(path, roots);
    return endpointsIn(path, line)
      .filter((endpoint) => {
        const entry = listed[root]?.[endpoint];
        return anyHost(endpoint)
          ? entry?.files?.[inPackage(path, root)] === undefined
          : entry === undefined;
      })
      .filter((endpoint) => {
        const key = `${anyHost(endpoint) ? path : root}\0${endpoint}`;
        const fresh = !seen.has(key);
        seen.add(key);
        return fresh;
      })
      .map((endpoint) => ({
        path,
        rule: "new-endpoint",
        subject: anyHost(endpoint)
          ? `${path} ${endpoint}`
          : `${root} ${endpoint}`,
        why: anyHost(endpoint)
          ? `${path} names ${endpoint}, which can reach any host, and its policy does not list that file for it.`
          : `${root} names ${endpoint}, which its policy does not list.`,
      }));
  });
};
