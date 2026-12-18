// Reads Babel's syntax trees for the build step: the nodes under a node, and
// their positions.

/** The part of a syntax tree node the build step reads. */
export type SyntaxNode = {
  readonly argument?: SyntaxNode;
  readonly arguments?: readonly SyntaxNode[];
  readonly attributes?: readonly SyntaxNode[] | null;
  readonly await?: boolean;
  readonly body?: unknown;
  readonly callee?: SyntaxNode;
  readonly computed?: boolean;
  readonly declaration?: SyntaxNode | null;
  readonly declarations?: readonly SyntaxNode[];
  readonly end?: number | null | undefined;
  readonly exported?: SyntaxNode | null;
  readonly expressions?: readonly SyntaxNode[];
  readonly flags?: unknown;
  readonly id?: SyntaxNode | null;
  readonly imported?: SyntaxNode;
  readonly init?: SyntaxNode | null;
  readonly key?: SyntaxNode;
  readonly left?: SyntaxNode;
  readonly local?: SyntaxNode;
  readonly name?: string;
  readonly object?: SyntaxNode;
  readonly pattern?: unknown;
  readonly properties?: readonly SyntaxNode[];
  readonly property?: SyntaxNode;
  readonly quasi?: SyntaxNode;
  readonly quasis?: readonly SyntaxNode[];
  readonly right?: SyntaxNode;
  readonly source?: SyntaxNode | null;
  readonly specifiers?: readonly SyntaxNode[];
  readonly start?: number | null | undefined;
  readonly type: string;
  readonly value?: unknown;
};

/**
 * `node` and every node under it, in source order, except below a node
 * `stop` holds for.
 */
export const nodesUnder = (
  node: SyntaxNode,
  stop: (node: SyntaxNode) => boolean = () => false,
): SyntaxNode[] => [
  node,
  ...(stop(node)
    ? []
    : Object.entries(node)
        .filter(([field]) => !COMMENT_FIELDS.has(field))
        .flatMap(([, value]) => childrenOf(value))
        .flatMap((child) => nodesUnder(child, stop))),
];

/** A node's position, which the parser always sets. */
export const positionOf = (position: number | null | undefined): number => {
  if (position === null || position === undefined) {
    throw new Error("sandbox: the parser gave a node no position");
  } else {
    return position;
  }
};

/** Fields holding the comments next to a node, which are not under it. */
const COMMENT_FIELDS = new Set([
  "innerComments",
  "leadingComments",
  "trailingComments",
]);

/** The nodes a field of a node holds. */
const childrenOf = (value: unknown): SyntaxNode[] => {
  if (Array.isArray(value)) {
    return value.filter(isNode);
  } else {
    return isNode(value) ? [value] : [];
  }
};

const isNode = (value: unknown): value is SyntaxNode =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { type?: unknown }).type === "string";

/** An identifier's name, or a string literal's value where a name can be one. */
export const nameOf = (node: SyntaxNode | undefined): string => {
  if (node?.type === "Identifier" && node.name !== undefined) {
    return node.name;
  } else if (node?.type === "StringLiteral" && typeof node.value === "string") {
    return node.value;
  } else {
    throw new Error(`sandbox: a name that is a ${node?.type ?? "nothing"}`);
  }
};
