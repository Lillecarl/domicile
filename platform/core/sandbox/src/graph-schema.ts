// The compiled module graph's schemas, for the build step: it checks each
// policy it reads with them and makes the graph's types from them. The
// loader checks a graph without them (graph.ts), so no process of an install
// loads zod for the sandbox.

import { z } from "zod";

import type { ModuleUses } from "./shake.ts";

/** A precompiled ES module record, as SES's `Compartment` takes it. */
export const esmRecord = z
  .object({
    __syncModuleProgram__: z.string(),
    imports: z.array(z.string()),
  })
  .catchall(z.unknown());

export const compiledModule = z.discriminatedUnion("kind", [
  z.object({
    dynamic: z.array(z.string()),
    kind: z.literal("esm"),
    named: z.record(z.string(), z.array(z.string())),
    record: esmRecord,
    /** What tree-shaking reads: the build step's alone, left out of the graph it writes. */
    uses: z.custom<ModuleUses>().optional(),
  }),
  z.object({
    dynamic: z.array(z.string()),
    exports: z.array(z.string()),
    functor: z.string(),
    imports: z.array(z.string()),
    kind: z.literal("cjs"),
    reexports: z.array(z.string()),
  }),
  z.object({ kind: z.literal("json"), value: z.unknown() }),
  z.object({ kind: z.literal("addon") }),
  /** A module tree-shaking left out, standing in for its importers' links: each export throws when used. */
  z.object({ exports: z.array(z.string()), kind: z.literal("dropped") }),
]);

export const graphModule = z.object({
  /** Each built-in module an import names, by its specifier. */
  builtins: z.record(z.string(), z.string()),
  compiled: compiledModule,
  /** Specifiers Bun can't resolve, which fail when the module reaches them. */
  missing: z.array(z.string()),
  /** The directory of the module's `package.json`. */
  package: z.string(),
  /** Each import's module, by its specifier. */
  resolved: z.record(z.string(), z.string()),
});

/** How many uses of an entry each file of the package has. */
const files = z.record(z.string(), z.number());

/** One entry of a policy list: each file using it. */
const entry = z.object({ files });

/**
 * What a package's policy lets its code use, as the loader reads it: each
 * entry's files, and each endpoint's kind. See docs/PACKAGE-POLICY.md.
 */
export const grantsSchema = z.object({
  endpoints: z
    .record(z.string(), z.object({ files: files.optional(), kind: z.string() }))
    .optional(),
  env: z.record(z.string(), entry).optional(),
  eval: z.record(z.string(), entry).optional(),
  exposesHost: z.record(z.string(), entry).optional(),
  loadsCode: z.record(z.string(), entry).optional(),
  native: z.record(z.string(), entry).optional(),
  network: entry.optional(),
  patchesShared: z.record(z.string(), entry).optional(),
  programs: z.record(z.string(), entry).optional(),
  reflection: z.record(z.string(), entry).optional(),
});

/** Why a dependency may use something, as a policy's `dependencies` lists it. */
const why = z.object({ why: z.string() });

/** What one dependency may use, as a policy's `dependencies` lists it. */
export const dependencyGrantsSchema = z.object({
  env: z.record(z.string(), why).optional(),
  eval: why.optional(),
  network: why.optional(),
  programs: z.record(z.string(), why).optional(),
});

/** A package of the graph. */
export const graphPackage = z.discriminatedUnion("dependency", [
  /** One of the tree's own, with its policy's grants for each file. */
  z.object({ dependency: z.literal(false), grants: grantsSchema }),
  /**
   * A dependency, anywhere under a `node_modules` folder, whose code no
   * review read: whatever its own policy says, it gets only what the tree's
   * packages in the graph grant it by name.
   */
  z.object({
    dependency: z.literal(true),
    grants: z.object({
      env: z.array(z.string()),
      eval: z.boolean(),
      network: z.boolean(),
      programs: z.array(z.string()),
    }),
    name: z.string(),
  }),
]);

/** A compiled module graph. */
export const graphZodSchema = z.object({
  entries: z.array(z.string()),
  modules: z.record(z.string(), graphModule),
  /** Each module's package, by its directory. */
  packages: z.record(z.string(), graphPackage),
});

export type Graph = z.infer<typeof graphZodSchema>;

/** A module compiled for a compartment. */
export type CompiledModule = z.infer<typeof compiledModule>;

export type GraphModule = z.infer<typeof graphModule>;

export type Grants = z.infer<typeof grantsSchema>;

export type DependencyGrants = z.infer<typeof dependencyGrantsSchema>;

export type GraphPackage = z.infer<typeof graphPackage>;
