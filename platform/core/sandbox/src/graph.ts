// The compiled module graph of a Bun process's entries: what the build step
// writes and the loader runs. Paths are relative to the graph's root, so the
// graph moves with the tree it was compiled from.

import { z } from "zod";

/** A precompiled ES module record, as SES's `Compartment` takes it. */
export const esmRecord = z
  .object({
    __syncModuleProgram__: z.string(),
    imports: z.array(z.string()),
  })
  .catchall(z.unknown());

const compiledModule = z.discriminatedUnion("kind", [
  z.object({
    dynamic: z.array(z.string()),
    kind: z.literal("esm"),
    named: z.record(z.string(), z.array(z.string())),
    record: esmRecord,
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
]);

const graphModule = z.object({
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

/** A compiled module graph. */
export const graphSchema = z.object({
  entries: z.array(z.string()),
  modules: z.record(z.string(), graphModule),
});

export type Graph = z.infer<typeof graphSchema>;

/** A module compiled for a compartment. */
export type CompiledModule = z.infer<typeof compiledModule>;

export type GraphModule = z.infer<typeof graphModule>;

/** The graph's file, at the root of the tree it was compiled from. */
export const GRAPH_FILE = "sandbox-graph.json";
