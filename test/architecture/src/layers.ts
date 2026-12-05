// Which layer each package is in, and what each layer may use. See the
// README's "Layers".

/** A layer, and the layers below it that it may use. */
export type Layer = {
  readonly about: string;
  readonly uses: readonly string[];
};

/** A use the layers refuse that is allowed anyway, and why. */
export type Exception = {
  readonly from: string;
  readonly to: string;
  readonly why: string;
};

/** `layers.json`'s layers, with each package's layer and exceptions from its
 * package.json policy. */
export type Declared = {
  readonly layers: Readonly<Record<string, Layer>>;
  readonly packages: Readonly<Record<string, string>>;
  readonly exceptions: readonly Exception[];
};

/** How one package depends on another. */
export type Kind =
  /** Shipped with it: a dependency, peer dependency or build dependency. */
  | "runtime"
  /** Only for its tests, stories and tools: a dev-dependency, or an import
   * from a test, story or fixture. Tests may exercise any layer, since
   * nothing ships them. */
  | "dev";

/** One package depending on another, and where that is said. */
export type Edge = {
  readonly from: string;
  readonly to: string;
  readonly kind: Kind;
  readonly where: string;
};

/** What is wrong with `declared` itself: a layer using one that does not
 * exist, or a package in one that does not. */
export const problemsOfTheDeclaration = (declared: Declared): string[] => [
  ...Object.entries(declared.layers).flatMap(([name, layer]) =>
    layer.uses
      .filter((used) => !(used in declared.layers))
      .map((used) => `layer ${name} uses ${used}, which is no layer`),
  ),
  ...Object.entries(declared.packages)
    .filter(([, layer]) => !(layer in declared.layers))
    .map(([pkg, layer]) => `${pkg} is in ${layer}, which is no layer`),
];

/** Whether a package in layer `from` may depend on one in layer `to` as
 * `kind` says. */
export const allowed = (
  declared: Declared,
  from: string,
  to: string,
  kind: Kind,
): boolean =>
  kind === "dev" ||
  from === to ||
  (declared.layers[from]?.uses.includes(to) ?? false);

/**
 * Every package that is not declared, every declared package that is gone,
 * and every edge its layers refuse, each as a line to show.
 */
export const problems = (
  declared: Declared,
  packages: readonly string[],
  edges: readonly Edge[],
): string[] => {
  const present = new Set(packages);
  const undeclared = packages
    .filter((pkg) => !(pkg in declared.packages))
    .map(
      (pkg) =>
        `${pkg} is in no layer: give it a \`layer\` in its package.json policy`,
    );
  const gone = Object.keys(declared.packages)
    .filter((pkg) => !present.has(pkg))
    .map((pkg) => `${pkg} has a layer but is no package here`);
  const excepted = (edge: Edge) =>
    declared.exceptions.some(
      (exception) => exception.from === edge.from && exception.to === edge.to,
    );
  const refusedEdges = edges.filter((edge) => {
    const from = declared.packages[edge.from];
    const to = declared.packages[edge.to];
    return (
      from !== undefined &&
      to !== undefined &&
      !allowed(declared, from, to, edge.kind)
    );
  });
  const refused = refusedEdges
    .filter((edge) => !excepted(edge))
    .map(
      (edge) =>
        `${edge.from} (${declared.packages[edge.from]}) uses ${edge.to} ` +
        `(${declared.packages[edge.to]}) in ${edge.where}, which its layer may not`,
    );
  const stale = declared.exceptions
    .filter(
      (exception) =>
        !refusedEdges.some(
          (edge) => edge.from === exception.from && edge.to === exception.to,
        ),
    )
    .map(
      (exception) =>
        `the exception for ${exception.from} using ${exception.to} is no longer needed: remove it from ${exception.from}'s package.json policy`,
    );
  return [
    ...problemsOfTheDeclaration(declared),
    ...undeclared,
    ...gone,
    ...refused,
    ...stale,
  ];
};
