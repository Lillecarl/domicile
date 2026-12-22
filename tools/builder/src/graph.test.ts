import { describe, expect, it } from "bun:test";

import { importGraph, mergedGraph, packageOf } from "./graph";

/** A disk of these files and nothing else. */
const disk =
  (files: Readonly<Record<string, string>>) =>
  (path: string): string | undefined =>
    files[path];

describe("importGraph", () => {
  it("follows the entry's relative imports, and names each package it imports", () => {
    const graph = importGraph(
      "/home/me/desk/domicile.tsx",
      disk({
        "/home/me/desk/domicile.tsx": `
          import { runManganese } from "@domicile-desktop/manganese";
          import { MailCount } from "./mail";
          export const Shell = runManganese({});
        `,
        "/home/me/desk/mail/index.tsx": `
          import { z } from "zod";
          import "./mail.css";
          export const MailCount = () => null;
        `,
        "/home/me/desk/mail/mail.css": "span { color: red; }",
      }),
    );

    expect([...graph.files.keys()].sort()).toEqual([
      "/home/me/desk/domicile.tsx",
      "/home/me/desk/mail/index.tsx",
      "/home/me/desk/mail/mail.css",
    ]);
    expect([...graph.packages].sort()).toEqual([
      "@domicile-desktop/manganese",
      "zod",
    ]);
  });

  it.each([
    ["TypeScript named as the script it compiles to", "./a.js", "a.ts"],
    ["TypeScript named as JSX", "./a.jsx", "a.tsx"],
    ["TypeScript named as an ES module", "./a.mjs", "a.mts"],
    ["an ES module's TypeScript, unnamed", "./a", "a.mts"],
    ["JSON, unnamed", "./a", "a.json"],
    ["a file imported by a Vite query", "./a.svg?raw", "a.svg"],
  ])("finds %s", (_what, specifier, file) => {
    const { files } = importGraph(
      "/desk/domicile.ts",
      disk({
        "/desk/domicile.ts": `import a from "${specifier}"; export { a };`,
        [`/desk/${file}`]: "0",
      }),
    );

    expect([...files.keys()]).toContain(`/desk/${file}`);
  });

  it("prefers the file an import names to one it could stand for", () => {
    const { files } = importGraph(
      "/desk/domicile.ts",
      disk({
        "/desk/a.js": "0",
        "/desk/a.ts": "0",
        "/desk/domicile.ts": `import "./a.js";`,
      }),
    );

    expect([...files.keys()]).toContain("/desk/a.js");
    expect([...files.keys()]).not.toContain("/desk/a.ts");
  });

  it.each(["vite.config.mts", "vite.config.cts", "vite.config.cjs"])(
    "names the packages %s imports",
    (config) => {
      const { packages } = importGraph(
        `/desk/${config}`,
        disk({ [`/desk/${config}`]: `import "vite";` }),
      );

      expect([...packages]).toEqual(["vite"]);
    },
  );

  // The cache key is these files, so one left out would leave an edit unseen.
  it("follows the files a stylesheet uses", () => {
    const { files } = importGraph(
      "/desk/domicile.ts",
      disk({
        "/desk/colors.css": "",
        "/desk/desk.css": `@import "./colors.css";
          @import url(fonts.css);
          @import "a-package/theme.css";
          @font-face { src: url("./mono.woff2?v=2#iefix"); }
          body { background: url("./desk.png"); }
          p { background: url(data:image/png;base64,AAAA); }`,
        "/desk/desk.png": "",
        "/desk/domicile.ts": `import "./desk.css";`,
        "/desk/fonts.css": "",
        "/desk/mono.woff2": "",
      }),
    );

    expect([...files.keys()].sort()).toEqual([
      "/desk/colors.css",
      "/desk/desk.css",
      "/desk/desk.png",
      "/desk/domicile.ts",
      "/desk/fonts.css",
      "/desk/mono.woff2",
    ]);
  });

  it("follows a file named by its URL, such as a worker", () => {
    const { files, packages } = importGraph(
      "/desk/domicile.ts",
      disk({
        "/desk/domicile.ts": `new Worker(
          new URL("./worker.ts", import.meta.url), { type: "module" });`,
        "/desk/worker.ts": `import "zod";`,
      }),
    );

    expect([...files.keys()]).toContain("/desk/worker.ts");
    expect([...packages]).toEqual(["zod"]);
  });

  it("refuses a relative import that names no file", () => {
    expect(() =>
      importGraph(
        "/desk/domicile.ts",
        disk({ "/desk/domicile.ts": `import "./gone";` }),
      ),
    ).toThrow("./gone");
  });
});

describe("mergedGraph", () => {
  it("has every graph's files and packages", () => {
    const merged = mergedGraph([
      {
        files: new Map([["/desk/domicile.ts", "a"]]),
        packages: new Set(["zod"]),
      },
      {
        files: new Map([["/desk/vite.config.ts", "b"]]),
        packages: new Set(["zod", "vite"]),
      },
    ]);
    expect([...merged.files]).toEqual([
      ["/desk/domicile.ts", "a"],
      ["/desk/vite.config.ts", "b"],
    ]);
    expect([...merged.packages]).toEqual(["zod", "vite"]);
  });
});

describe("packageOf", () => {
  it("is the package a bare specifier is in, scoped or not", () => {
    expect(packageOf("zod")).toBe("zod");
    expect(packageOf("zod/v4")).toBe("zod");
    expect(packageOf("@domicile-desktop/sdk/key-action")).toBe(
      "@domicile-desktop/sdk",
    );
  });
});
