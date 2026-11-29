import { describe, expect, test } from "bun:test";

import { bunEdges, cargoEdges, importedPackages, isDevFile } from "./workspace";

describe("importedPackages", () => {
  test("reads imports, re-exports, type imports and dynamic imports", () => {
    expect(
      importedPackages(
        "a.ts",
        `
        import { a } from "@domicile-desktop/sdk/system";
        import type { B } from "@domicile-desktop/sdk-react";
        export { c } from "@domicile-desktop/sdk-component-library";
        const d = await import("@domicile-desktop/system-apps");
        import "@domicile-desktop/sdk";
      `,
      ),
    ).toEqual([
      "@domicile-desktop/sdk",
      "@domicile-desktop/sdk-react",
      "@domicile-desktop/sdk-component-library",
      "@domicile-desktop/system-apps",
    ]);
  });

  test("ignores a name in a string or a comment", () => {
    expect(
      importedPackages(
        "a.ts",
        `
        // import { x } from "@domicile-desktop/manganese";
        const shown = \`import { Clock } from "@domicile-desktop/manganese-bar-module-clock";\`;
      `,
      ),
    ).toEqual([]);
  });
});

describe("isDevFile", () => {
  test("tests, stories, fixtures and configs are not shipped", () => {
    for (const file of [
      "src/a.test.ts",
      "src/A.stories.tsx",
      "src/held.fixture.ts",
      "tests/e2e.ts",
      ".storybook/main.ts",
      "vite.config.ts",
    ]) {
      expect(isDevFile(file)).toBe(true);
    }
    expect(isDevFile("src/index.ts")).toBe(false);
  });
});

describe("bunEdges", () => {
  test("manifest and import edges carry whether they ship", () => {
    const scoped = new Set([
      "@domicile-desktop/kit",
      "@domicile-desktop/check",
    ]);
    const { edges, undeclared } = bunEdges(
      "@domicile-desktop/app",
      "packages/app",
      {
        dependencies: {
          "@domicile-desktop/kit": "workspace:*",
          zod: "catalog:",
        },
      },
      [
        { path: "src/index.ts", source: 'import "@domicile-desktop/kit";' },
        { path: "src/a.test.ts", source: 'import "@domicile-desktop/check";' },
      ],
      scoped,
    );
    expect(edges).toEqual([
      {
        from: "@domicile-desktop/app",
        kind: "runtime",
        to: "@domicile-desktop/kit",
        where: "packages/app/package.json",
      },
      {
        from: "@domicile-desktop/app",
        kind: "runtime",
        to: "@domicile-desktop/kit",
        where: "packages/app/src/index.ts",
      },
      {
        from: "@domicile-desktop/app",
        kind: "dev",
        to: "@domicile-desktop/check",
        where: "packages/app/src/a.test.ts",
      },
    ]);
    expect(undeclared).toEqual([
      "@domicile-desktop/app imports @domicile-desktop/check in packages/app/src/a.test.ts, which its package.json does not list",
    ]);
  });
});

describe("cargoEdges", () => {
  test("dev-dependencies are for tests; other crates are left out", () => {
    expect(
      cargoEdges(
        "desk",
        {
          dependencies: { kit: { path: "../kit" }, serde: "1" },
          "dev-dependencies": { check: { path: "../check" } },
        },
        new Set(["desk", "kit", "check"]),
      ),
    ).toEqual([
      { from: "desk", kind: "runtime", to: "kit", where: "Cargo.toml" },
      { from: "desk", kind: "dev", to: "check", where: "Cargo.toml" },
    ]);
  });
});
