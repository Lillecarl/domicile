/**
 * What the engine's C++ and GN files use (./uses). C++ is read from its syntax
 * tree; a part the grammar can't read, as macros can leave, is read by line
 * patterns, so a use there is never passed over. GN is a build file: a
 * dependency on a network target is read from its lines.
 */
import type { Node } from "web-tree-sitter";
import { descendants, syntaxTree } from "./tree-sitter";
import type { LinePattern, Use } from "./use";
import { COMPUTED, patternUses } from "./use";

/** Headers that reach the network. */
const NETWORK_HEADERS =
  /^(?:net\/|services\/network\/|content\/public\/browser\/(?:storage_partition|url_loader)|google_apis\/)/u;
/** Functions that read one environment variable, named by their argument. */
const ENV_READS = new Set(["getenv", "secure_getenv", "GetVar", "HasVar"]);
/** Functions that start or become a program, by a name nobody pins. */
const STARTS =
  /^(?:LaunchProcess|execl|execlp|execle|execv|execvp|execve|execvpe|fexecve|posix_spawn|posix_spawnp|system|popen|fork|vfork)$/u;

/** Line patterns for what the grammar can't read. */
const FALLBACK: readonly LinePattern[] = [
  {
    pattern:
      /\b(?:secure_)?getenv\s*\(\s*(?:"([^"\\]*)"\s*\))?|\b(?:GetVar|HasVar)\s*\(\s*(?:"([^"\\]*)")?/gu,
    use: (match, at) => ({
      at,
      entry: match[1] ?? match[2] ?? COMPUTED,
      key: "env",
    }),
  },
  {
    pattern:
      /\b(?:LaunchProcess|exec[lv]p?e?|posix_spawnp?|system|popen|v?fork)\s*\(/gu,
    use: (_match, at) => ({ at, entry: COMPUTED, key: "programs" }),
  },
  {
    pattern:
      /#include\s+"(?:net\/|services\/network\/|content\/public\/browser\/(?:storage_partition|url_loader)|google_apis\/)/gu,
    use: (_match, at) => ({ at, key: "network" }),
  },
];

/** The name a call's function has, without its object or namespace. */
const calledName = (node: Node | null): string | undefined => {
  switch (node?.type) {
    case "identifier":
    case "field_identifier":
      return node.text;
    case "qualified_identifier":
      return calledName(node.childForFieldName("name"));
    case "field_expression":
      return calledName(node.childForFieldName("field"));
    case "template_function":
      return calledName(node.childForFieldName("name"));
    default:
      return undefined;
  }
};

/** The string a C++ string literal holds, if it holds one without escapes. */
const literal = (node: Node | null | undefined): string | undefined =>
  node?.type === "string_literal" &&
  node.namedChildren.every(({ type }) => type === "string_content")
    ? node.text.slice(1, -1)
    : undefined;

/** Each use in the C++ `text` of a file. */
export const cppUses = (_path: string, text: string): Use[] => {
  const root = syntaxTree("cpp", text);
  const bindings = new Map<string, number>();
  const strings = new Map<string, string | undefined>();
  for (const node of descendants(root, () => false)) {
    if (node.type === "init_declarator") {
      let declarator = node.childForFieldName("declarator");
      while (
        declarator !== null &&
        declarator.type !== "identifier" &&
        declarator.childForFieldName("declarator") !== null
      ) {
        declarator = declarator.childForFieldName("declarator");
      }
      if (declarator?.type === "identifier") {
        bindings.set(declarator.text, (bindings.get(declarator.text) ?? 0) + 1);
        strings.set(declarator.text, literal(node.childForFieldName("value")));
      }
    } else if (
      node.type === "parameter_declaration" ||
      node.type === "declaration"
    ) {
      const declarator = node.childForFieldName("declarator");
      if (declarator?.type === "identifier") {
        bindings.set(declarator.text, (bindings.get(declarator.text) ?? 0) + 1);
      }
    }
  }
  const stringOf = (node: Node | undefined): string | undefined =>
    node?.type === "identifier" && bindings.get(node.text) === 1
      ? strings.get(node.text)
      : literal(node);

  const uses: Use[] = [];
  for (const node of descendants(root, (node) => {
    if (node.type === "comment") {
      return true;
    } else if (node.type === "ERROR") {
      uses.push(...patternUses(FALLBACK, node.text, node.startIndex));
      return true;
    } else {
      return false;
    }
  })) {
    if (node.type === "preproc_include") {
      const header = node.childForFieldName("path");
      if (
        header?.type === "string_literal" &&
        NETWORK_HEADERS.test(header.text.slice(1, -1))
      ) {
        uses.push({ at: node.startIndex, key: "network" });
      }
    } else if (node.type === "call_expression") {
      const name = calledName(node.childForFieldName("function")) ?? "";
      const [argument] =
        node.childForFieldName("arguments")?.namedChildren ?? [];
      if (ENV_READS.has(name)) {
        uses.push({
          at: node.startIndex,
          entry: stringOf(argument ?? undefined) ?? COMPUTED,
          key: "env",
        });
      } else if (STARTS.test(name)) {
        uses.push({ at: node.startIndex, entry: COMPUTED, key: "programs" });
      }
    }
  }
  return uses;
};

/** A GN dependency on a network target. */
const GN_NETWORK = /"\/\/(?:net|services\/network|google_apis)[:/"]/gu;

/** Each use in a GN file's `text`: a dependency on a network target. */
export const gnUses = (_path: string, text: string): Use[] =>
  text.split("\n").reduce<{ at: number; uses: Use[] }>(
    ({ at, uses }, line) => ({
      at: at + line.length + 1,
      uses: /^\s*#/u.test(line)
        ? uses
        : [
            ...uses,
            ...[...line.matchAll(GN_NETWORK)].map(
              (match): Use => ({ at: at + match.index, key: "network" }),
            ),
          ],
    }),
    { at: 0, uses: [] },
  ).uses;
