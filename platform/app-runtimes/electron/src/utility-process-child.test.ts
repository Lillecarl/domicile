import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * Every file `entry` imports statically, as Bun resolves them, transitively.
 * Reads import specifiers as text: enough to catch a module coming back.
 */
const importsOf = (entry: string): Set<string> => {
  // A statement opening a line: `import … from "x"`, `export … from "x"` or
  // `import "x"`, but not `import type`, which Bun erases. An `import` in a
  // string or comment doesn't count.
  const specifiers =
    /^(?:(?:import|export)\b(?!\s+type\b)[^;]*?\bfrom|import)\s*["']([^"']+)["']/gm;
  const found = new Set<string>([entry]);
  const pending = [entry];
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    for (const [, path] of readFileSync(file, "utf8").matchAll(specifiers)) {
      if (
        path !== undefined &&
        !path.startsWith("node:") &&
        !path.startsWith("bun:")
      ) {
        const resolved = Bun.resolveSync(path, dirname(file));
        if (!found.has(resolved)) {
          found.add(resolved);
          pending.push(resolved);
        }
      }
    }
  }
  return found;
};

describe("utility-process-child", () => {
  it("loads no zod: under the runtime sandbox it costs each utility process about 11 MiB", () => {
    const files = [
      ...importsOf(join(import.meta.dir, "utility-process-child.ts")),
    ];
    // The walk follows imports at all.
    expect(files.length).toBeGreaterThan(5);
    expect(files.filter((file) => file.includes("/zod"))).toEqual([]);
  });
});
