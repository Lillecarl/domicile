import { describe, expect, it } from "bun:test";

import { approveView, shown } from "./approve-view";

// biome-ignore lint/suspicious/noControlCharactersInRegex: strips the view's colors
const plain = (text: string): string => text.replace(/\u001b\[[0-9;]*m/gu, "");

describe("shown", () => {
  it("shows what less would draw wide or hide as text, astral ones whole", () => {
    expect(shown("a\u2028b\u2029c\ue000d\u{f0000}e\u{10fffd}f\u061cg")).toBe(
      "a<U+2028>b<U+2029>c<U+E000>d<U+F0000>e<U+10FFFD>f<U+061C>g",
    );
    expect(shown("\u{1f600}\u4e00\t\n")).toBe("\u{1f600}\u4e00\t\n");
    expect(shown("\u00ad\u{e0001}\u{e0041}\u2061\u206a\u0890")).toBe(
      "<U+00AD><U+E0001><U+E0041><U+2061><U+206A><U+0890>",
    );
  });
});

describe("approveView", () => {
  const view = async (rule?: string) => {
    const text = await approveView({
      base: "base",
      changes: [],
      files: [{ oldPath: "docs/a.md", path: "b.sh" }],
      findings:
        rule === undefined
          ? []
          : [{ path: "b.sh", rule, why: "It runs code." }],
      head: "head",
      packages: new Map([[".", "root"]]),
      refused: [],
      run: (args) =>
        Promise.resolve(
          args.includes("--no-renames")
            ? "diff --git a/b.sh b/b.sh\n+landed\ndiff --git a/docs/a.md b/docs/a.md\n-landed\n"
            : "diff --git a/docs/a.md b/b.sh\nrename to b.sh\n",
        ),
    });
    return plain(text);
  };

  it("shows all of a moved file a finding names, not only that it moved", async () => {
    const shownWhole = await view("dynamic-code");
    expect(shownWhole).toContain("+landed");
    expect(shownWhole).toContain("Full diff (2 files)");
    expect(shownWhole).toContain("-landed");
    expect(shownWhole).not.toContain("rename to");
  });

  it("shows any other moved file as what the move changed", async () => {
    const shownMoved = await view();
    expect(shownMoved).toContain("rename to b.sh");
    expect(shownMoved).not.toContain("+landed");
  });
});

describe("approveView", () => {
  it("shows a removed lockfile by its diff, and new names as a list", async () => {
    const found = (path: string, subject: string) => ({
      path,
      rule: "new-dependency" as const,
      subject,
      why: "The reason.",
    });
    const view = plain(
      await approveView({
        base: "base",
        changes: [],
        files: [{ path: "a/bun.lock" }, { path: "bun.lock" }],
        findings: [
          found("a/bun.lock", '{ "packages": {}, }'),
          found("bun.lock", '["left-pad"]'),
        ],
        head: "head",
        packages: new Map([[".", "root"]]),
        refused: [],
        run: async (command) =>
          command.includes("diff")
            ? "diff --git a/a/bun.lock b/a/bun.lock\n--- a/a/bun.lock\n+++ /dev/null\n@@ -1 +0,0 @@\n-gone\ndiff --git a/bun.lock b/bun.lock\n"
            : "{}",
      }),
    );
    expect(view).toContain("gone");
    expect(view).toContain("+ left-pad");
    expect(view).toContain(
      "  Install a dependency\n  root\n  new permission\n",
    );
  });

  it("lists what is signed before the diffs, with no line of its own from a file's text", async () => {
    const view = plain(
      await approveView({
        base: "base",
        changes: [],
        files: [{ path: "a.ts" }, { path: ".github/x.sh" }],
        findings: [
          {
            path: ".github/x.sh",
            rule: "sensitive-path",
            why: "It runs in CI.",
          },
        ],
        head: "head",
        packages: new Map([[".", "root\n  Nothing to sign"]]),
        refused: [],
        run: () =>
          Promise.resolve(
            "diff --git a/.github/x.sh b/.github/x.sh\n@@ -7 +7,2 @@\n-old\n+new\u001b[2K\n+# why\ndiff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-a\n+b\n",
          ),
      }),
    );
    expect(view).toStartWith(
      [
        "",
        "── You're signing for 1 permission ─────────────────────────────────────────",
        "",
        "  Run in CI",
        "  root^J  Nothing to sign",
        "  changed code that uses this permission",
        "    .github/x.sh",
        "      7 − old",
        "      7 + new^[[2K",
        "      8 + # why",
        "",
        "── Full diff (2 files) ─────────────────────────────────────────────────────",
        "",
        "  .github/x.sh",
        "  a.ts",
        "",
      ].join("\n"),
    );
  });

  it("folds a long line behind a gutter, so none of it starts a row", async () => {
    const view = plain(
      await approveView({
        base: "base",
        changes: [],
        files: [{ path: ".github/x.sh" }],
        findings: [
          { path: ".github/x.sh", rule: "sensitive-path", why: "It runs." },
        ],
        head: "head",
        packages: new Map([[".", "root"]]),
        refused: [],
        run: () =>
          Promise.resolve(
            `diff --git a/.github/x.sh b/.github/x.sh\n@@ -0,0 +1 @@\n+${"a".repeat(68)}  Nothing else\n`,
          ),
      }),
    );
    expect(view).toContain(
      `      1 + ${"a".repeat(68)}\n        │   Nothing else\n`,
    );
  });

  it("reads a moved file's code before the change at its old path", async () => {
    const read: string[] = [];
    const view = plain(
      await approveView({
        base: "base",
        changes: [
          {
            changes: [
              { entry: "eval(a)", key: "eval", op: "removed", title: "" },
              {
                entry: "eval(b)",
                key: "eval",
                may: "May run code from a string",
                op: "added",
                title: "",
                where: [{ line: 1, path: "pkg/b.ts", text: "eval(b);" }],
              },
            ],
            path: "pkg/package.json",
            root: "pkg",
          },
        ],
        files: [
          { oldPath: "pkg/a.ts", path: "pkg/b.ts" },
          { path: "pkg/package.json" },
        ],
        findings: [
          {
            path: "pkg/package.json",
            rule: "sensitive-path",
            subject: '[{"key":"eval","op":"added"}]',
            why: "",
          },
        ],
        head: "head",
        packages: new Map([["pkg", "pkg"]]),
        refused: [],
        run: (args) => {
          if (args[1] === "show") {
            read.push(args[2] ?? "");
            return Promise.resolve(
              args[2] === "base:pkg/a.ts" ? "eval(a);\n" : "eval(b);\n",
            );
          } else {
            return Promise.resolve(
              args.includes("--no-renames")
                ? "diff --git a/pkg/a.ts b/pkg/a.ts\ndeleted file mode 100644\n@@ -1 +0,0 @@\n-eval(a);\ndiff --git a/pkg/b.ts b/pkg/b.ts\nnew file mode 100644\n@@ -0,0 +1 @@\n+eval(b);\ndiff --git a/pkg/package.json b/pkg/package.json\n"
                : "diff --git a/pkg/a.ts b/pkg/b.ts\nrename from pkg/a.ts\nrename to pkg/b.ts\n@@ -1 +1 @@\n-eval(a);\n+eval(b);\n",
            );
          }
        },
      }),
    );
    expect(read).not.toContain("base:pkg/b.ts");
    expect(view).toContain(
      "  changed code that uses this permission\n    pkg/b.ts\n      1 − eval(a);\n      1 + eval(b);\n",
    );
  });

  it("shows a file that became a link, and a submodule", async () => {
    const view = plain(
      await approveView({
        base: "base",
        changes: [],
        files: [{ path: ".github/v" }, { path: ".github/x.ts" }],
        findings: [".github/v", ".github/x.ts"].map((path) => ({
          path,
          rule: "sensitive-path",
          why: "",
        })),
        head: "head",
        packages: new Map([[".", "root"]]),
        refused: [],
        run: (args) =>
          args[2] === "head:.github/v"
            ? Promise.reject(new Error("bad object"))
            : Promise.resolve(
                args[1] === "show"
                  ? "f();\n"
                  : "diff --git a/.github/v b/.github/v\nindex 1..2 160000\n@@ -1 +1 @@\n-Subproject commit 1\n+Subproject commit 2\ndiff --git a/.github/x.ts b/.github/x.ts\ndeleted file mode 100644\n--- a/.github/x.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-f();\ndiff --git a/.github/x.ts b/.github/x.ts\nnew file mode 120000\n--- /dev/null\n+++ b/.github/x.ts\n@@ -0,0 +1 @@\n+/etc\n",
              ),
      }),
    );
    expect(view).toContain("1 + Subproject commit 2\n");
    expect(view).toContain("1 − f();\n      1 + /etc\n\n── Full diff");
  });
});
