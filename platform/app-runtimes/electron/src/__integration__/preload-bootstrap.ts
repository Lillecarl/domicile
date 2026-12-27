// Runs the engine's own preload bootstrap (kBootstrap in electron_preload.cc)
// here, with stand-ins for its natives, so tests see what an app's page gets.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

const PRELOAD_CC = join(
  import.meta.dir,
  "../../../../core/engine/src/components/domicile/renderer/electron_preload.cc",
);

/** The bootstrap's source, as the engine compiles it. */
const bootstrapSource = async () => {
  const source = await readFile(PRELOAD_CC, "utf8");
  const found = /kBootstrap\[\] = R"JS\(([\s\S]*?)\)JS";/.exec(source)?.[1];
  if (found === undefined) {
    throw new Error(`${PRELOAD_CC} has no kBootstrap raw string`);
  }
  return found;
};

/** What the bootstrap calls the browser and renderer with. */
export type Natives = Record<string, (...args: never[]) => unknown>;

/** What Node's module function gives a preload. */
export type Preload = (
  require: (name: string) => unknown,
  process: unknown,
  module: unknown,
  exports: unknown,
  global: unknown,
  setImmediate: typeof globalThis.setImmediate,
  clearImmediate: typeof globalThis.clearImmediate,
  Buffer: unknown,
) => void;

/** The calls the bootstrap hands the engine, as the engine reads them. */
const Calls = z.object({
  documentEnd: z.function(),
  electron: z.record(z.string(), z.unknown()),
  settle: z.custom<(id: number, ok: boolean, answer: string) => void>(
    (value) => typeof value === "function",
  ),
  toPort: z.custom<(port: string, json: string) => void>(
    (value) => typeof value === "function",
  ),
});

/**
 * Runs the bootstrap as the engine does.
 *
 * @param preload The app's preload, or null in a page with Node, whose own
 * `require` loads it later.
 * @param natives The natives the test watches; each other one answers with
 * its own name, which nothing reads.
 * @returns What the bootstrap hands back: the calls the engine makes.
 */
export const runBootstrap = async (
  preload: Preload | null,
  natives: Natives = {},
) => {
  const bootstrap: unknown = (0, eval)(await bootstrapSource());
  if (typeof bootstrap !== "function") {
    throw new Error("kBootstrap is not a function");
  }
  const all = new Proxy(natives, {
    get: (watched, name) =>
      watched[String(name)] ?? (() => `native ${String(name)}`),
  });
  return Calls.parse(
    bootstrap(all, preload, true, {
      arch: "x64",
      argv: ["/engine/chrome", "--a-switch"],
      chromeVersion: "160.0.0.0",
      contextId: "context",
      electronVersion: "45.2.1",
      frameToken: "token",
      resourcesPath: "/opt/app/resources",
      routingId: 1,
    }),
  );
};
