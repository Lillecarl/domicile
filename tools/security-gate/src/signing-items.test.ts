import { describe, expect, it } from "bun:test";

import type { Finding } from "./finding";
import { describePolicyChange } from "./policy-changes";
import { KINDS } from "./sensitive-paths";
import { RULES, signingItems, spansOf } from "./signing-items";
import { usesInFile } from "./uses";

const GRANT = {
  path: "pkg/package.json",
  rule: "sensitive-path",
  subject: '[{"key":"any","op":"added"}]',
  why: "It lets a package do something new.",
};

/** A diff of whole texts: `before`'s lines out, `after`'s in. */
const whole = (path: string, before: string, after: string) => {
  const lines = (sign: string, text: string) =>
    text === ""
      ? ""
      : text
          .split("\n")
          .map((line) => `${sign}${line}\n`)
          .join("");
  return `diff --git a/${path} b/${path}\n@@ -1,9 +1,9 @@\n${lines("-", before)}${lines("+", after)}`;
};

const items = async ({
  after = {},
  before = {},
  diffs,
  findings = [GRANT],
  policy,
}: {
  readonly after?: Readonly<Record<string, string>>;
  readonly before?: Readonly<Record<string, string>>;
  readonly diffs?: Readonly<Record<string, string>>;
  readonly findings?: readonly Finding[];
  readonly policy?: { readonly was: unknown; readonly is: unknown };
}) => {
  const found = await signingItems({
    changes:
      policy === undefined
        ? []
        : [
            {
              changes: describePolicyChange(
                "pkg",
                {
                  after: JSON.stringify({ policy: policy.is }),
                  before: JSON.stringify({ policy: policy.was }),
                  path: "pkg/package.json",
                },
                [],
                Object.entries(after).flatMap(([path, text]) =>
                  usesInFile(path, text, new Set()),
                ),
              ),
              path: "pkg/package.json",
              root: "pkg",
            },
          ],
    diffs: new Map(
      Object.entries(
        diffs ??
          Object.fromEntries(
            Object.entries(after).map(([path, text]) => [
              path,
              before[path] === text
                ? ""
                : whole(path, before[path] ?? "", text),
            ]),
          ),
      ),
    ),
    findings,
    otherPath: new Map(),
    rootOf: () => "pkg",
    textAt: (side, path) =>
      Promise.resolve(
        (side === "after" ? after : before)[path] ??
          (diffs?.[path] ?? "")
            .split("\n")
            .flatMap((line) =>
              line.startsWith(side === "after" ? "+" : "-")
                ? [line.slice(1)]
                : [],
            )
            .join("\n"),
      ),
    versions: (_path, name) => (name === "left-pad" ? "1.3.0" : undefined),
  });
  return found.map(({ parts, permission, status }) => ({
    lines: parts.flatMap(({ lines, more = 0, path }) => [
      ...(path === undefined ? [] : [path]),
      ...lines.map(
        ({ line, sign, text }) => `${line ?? ""}${sign} ${text.trim()}`,
      ),
      ...(more === 0 ? [] : [`${more} more`]),
    ]),
    permission,
    status,
  }));
};

const list = (entry: string, why = "w", file = "a.ts", count = 1) => ({
  [entry]: { files: { [file]: count }, why },
});

describe("signingItems", () => {
  it("shows a new permission by the call that uses it, unchanged code too", async () => {
    const code = 'let x;\nBun.spawn([\n  "git",\n]);\nlet y;';
    expect(
      await items({
        after: { "pkg/a.ts": code },
        before: { "pkg/a.ts": code },
        policy: { is: { programs: list("git") }, was: {} },
      }),
    ).toEqual([
      {
        lines: ["pkg/a.ts", "2  Bun.spawn([", '3  "git",', "4  ]);"],
        permission: "Start the program git",
        status: "new permission",
      },
    ]);
  });

  it("shows code whose entry replaced another as only its changed lines", async () => {
    expect(
      await items({
        after: { "pkg/a.ts": "eval(\n  a +\n  c,\n);" },
        before: { "pkg/a.ts": "eval(\n  a +\n  b,\n);" },
        diffs: {
          "pkg/a.ts":
            "diff --git a/pkg/a.ts b/pkg/a.ts\n@@ -1,4 +1,4 @@\n eval(\n   a +\n-  b,\n+  c,\n );\n",
        },
        policy: {
          is: { eval: list("eval( a + c, )") },
          was: { eval: list("eval( a + b, )") },
        },
      }),
    ).toEqual([
      {
        lines: ["pkg/a.ts", "3- b,", "3+ c,"],
        permission: "Run code from a string",
        status: "changed code that uses this permission",
      },
    ]);
  });

  it("calls code in another file new, whatever was removed", async () => {
    const [item] = await items({
      after: { "pkg/b.ts": "eval(c);" },
      before: { "pkg/a.ts": "eval(b);" },
      policy: {
        is: { eval: list("eval(c)", "w", "b.ts") },
        was: { eval: list("eval(b)") },
      },
    });
    expect(item?.status).toBe("new permission");
    expect(item?.lines).toEqual(["pkg/b.ts", "1+ eval(c);"]);
  });

  it("calls code elsewhere in the file new too", async () => {
    const [item] = await items({
      after: { "pkg/a.ts": "let a;\nlet b;\neval(c);" },
      before: { "pkg/a.ts": "eval(b);\nlet a;\nlet b;" },
      diffs: {
        "pkg/a.ts":
          "diff --git a/pkg/a.ts b/pkg/a.ts\n@@ -1 +0,0 @@\n-eval(b);\n@@ -3,0 +3 @@\n+eval(c);\n",
      },
      policy: {
        is: { eval: list("eval(c)") },
        was: { eval: list("eval(b)") },
      },
    });
    expect(item?.status).toBe("new permission");
  });

  it("shows only the files that use a permission more", async () => {
    const files = (count: number) => ({
      network: { files: { "a.ts": 1, "b.ts": count }, why: "w" },
    });
    expect(
      await items({
        after: {
          "pkg/a.ts": "fetch(a);",
          "pkg/b.ts": "fetch(b);\nfetch(c);",
        },
        policy: { is: files(2), was: files(1) },
      }),
    ).toEqual([
      {
        lines: ["pkg/b.ts", "1+ fetch(b);", "2+ fetch(c);"],
        permission: "Use the network",
        status: "changed code that uses this permission",
      },
    ]);
  });

  it("shows only a reworded reason's changed sentences", async () => {
    expect(
      await items({
        policy: {
          is: { env: list("HOME", "Same. New one.") },
          was: { env: list("HOME", "Same. Old one.") },
        },
      }),
    ).toEqual([
      {
        lines: ["- Old one.", "+ New one."],
        permission: "Read the environment variable HOME",
        status: "reworded reason",
      },
    ]);
  });

  it("leaves out what grants nothing", async () => {
    expect(
      await items({
        after: { "pkg/a.ts": 'Bun.spawn(["git"]);' },
        policy: {
          is: { env: list("A"), programs: list("git") },
          was: { env: list("B"), programs: list("git", "w", "a.ts", 2) },
        },
      }),
    ).toHaveLength(1);
  });

  it("names an address, a pinned file and a dependency's use", async () => {
    const sha256 = "a".repeat(64);
    const found = await items({
      policy: {
        is: {
          dependencies: { bus: { network: { why: "w" } } },
          endpoints: { "https://a.org": { kind: "fetched", why: "w" } },
          files: { "x.bin": { sha256, why: "w" } },
        },
        was: {},
      },
    });
    expect(found.map(({ lines, permission }) => [permission, lines])).toEqual([
      ["Let its dependency bus use the network", ["+ bus"]],
      ["Fetch, in the background", ["+ https://a.org"]],
      [
        "Hold an unreadable file",
        [`+ x.bin: May hold an unreadable file, sha256 ${sha256}`],
      ],
    ]);
  });

  const finding = (path: string, more: Partial<Finding> = {}): Finding => ({
    path,
    rule: "sensitive-path",
    why: "Why.",
    ...more,
  });
  const lines = (count: number, text: string) =>
    Array.from({ length: count }, () => text).join("\n");

  it("lists a long change's telling lines, and counts the rest", async () => {
    const path = ".github/x.sh";
    const [item] = await items({
      diffs: { [path]: whole(path, "", `${lines(50, "echo")}\ncurl x`) },
      findings: [finding(path)],
    });
    expect(item).toEqual({
      lines: [path, "51+ curl x", "50 more"],
      permission: KINDS.ci,
      status: "changed code that uses this permission",
    });
  });

  it("lists a long change's first lines when none is telling", async () => {
    const path = ".github/x.sh";
    const [item] = await items({
      diffs: { [path]: whole(path, "", lines(50, "echo")) },
      findings: [finding(path)],
    });
    expect(item?.lines).toHaveLength(42);
    expect(item?.lines.at(-1)).toBe("10 more");
  });

  it("says when a file is new", async () => {
    const path = ".github/x.sh";
    const [item] = await items({
      diffs: {
        [path]: whole(path, "", "echo").replace(
          "@@",
          "new file mode 100755\n@@",
        ),
      },
      findings: [finding(path)],
    });
    expect(item?.status).toBe("new file that uses this permission");
  });

  it("names the addresses, libraries and packages a finding judged", async () => {
    const found = await items({
      diffs: {},
      findings: [
        finding("a/package.json", { subject: '{"origins":["https://a.org"]}' }),
        finding("Cargo.toml", { rule: "new-library", subject: '["reqwest"]' }),
        finding("package.json", {
          rule: "install-script",
          subject: '[["old","same"],["same","evil"]]',
        }),
        finding("distro/nix/workspace.nix"),
      ],
    });
    expect(found.map(({ lines, permission }) => [permission, lines])).toEqual([
      [
        "Let a shell's page reach an address",
        ["a/package.json", "+ https://a.org"],
      ],
      [RULES["new-library"]?.[0] ?? "", ["Cargo.toml", "+ reqwest"]],
      [RULES["install-script"]?.[0] ?? "", ["package.json", "- old", "+ evil"]],
      [
        KINDS["build-config"],
        [
          "distro/nix/workspace.nix",
          "moved, deleted, binary or its mode changed: see its diff below",
        ].map((text, index) => (index === 0 ? text : `  ${text}`)),
      ],
    ]);
  });

  it("lists every changed line of the gate, however many", async () => {
    const path = "tools/security-gate/src/gate.ts";
    const [item] = await items({
      diffs: { [path]: whole(path, "", lines(500, "f();")) },
      findings: [finding(path)],
    });
    expect(item?.lines).toHaveLength(501);
  });

  it("says when a file moved, was deleted or changed its mode", async () => {
    const [item] = await items({
      diffs: {
        ".github/x.sh":
          "diff --git a/.github/x.sh b/.github/x.sh\nold mode 100644\nnew mode 100755\n",
      },
      findings: [finding(".github/x.sh")],
    });
    expect(item?.lines[1]).toContain("its mode changed");
  });

  it("shows what an engine patch's finding judged, not the patch's own lines", async () => {
    const path = "platform/core/engine/patches/1.patch";
    const [item] = await items({
      diffs: { [path]: whole(path, "", "+encoded") },
      findings: [
        finding(path, {
          rule: "engine-patch-code",
          subject: JSON.stringify({
            dropped: ["/*"],
            target: "a.cc",
            uses: ["env X @ getenv(x)"],
          }),
        }),
      ],
    });
    expect(item?.lines).toEqual([
      path,
      "  a.cc",
      "- /*",
      "+ env X @ getenv(x)",
      "1 more",
    ]);
  });

  it("counts a file's other lines once, however many findings it has", async () => {
    const path = "platform/core/engine/patches/1.patch";
    const patched = (target: string) =>
      finding(path, {
        rule: "engine-patch-code",
        subject: JSON.stringify({ target, uses: ["env X"] }),
      });
    const [item] = await items({
      diffs: { [path]: whole(path, "", lines(4, "+x")) },
      findings: [patched("a.cc"), patched("b.cc")],
    });
    expect(item?.lines.at(-1)).toBe("4 more");
  });

  it("names what an engine line uses", async () => {
    const path = "platform/core/engine/src/chrome/browser/x.cc";
    const [item] = await items({
      diffs: { [path]: whole(path, "", `${lines(50, "f();")}\nOpenURL(x);`) },
      findings: [finding(path, { why: "It names OpenURL: it opens one." })],
    });
    expect(item).toMatchObject({
      lines: [path, "51+ OpenURL(x);", "50 more"],
      permission: "Use OpenURL in the engine",
    });
  });

  it("puts new permissions first, and files of one permission together", async () => {
    const found = await items({
      diffs: {},
      findings: [
        finding(".github/x.sh"),
        finding("bun.lock", {
          rule: "new-dependency",
          subject: '["left-pad"]',
        }),
        finding(".github/y.sh"),
      ],
    });
    expect(found.map(({ permission }) => permission)).toEqual([
      "Install a dependency",
      KINDS.ci,
    ]);
    expect(found[0]?.lines).toEqual(["bun.lock", "+ left-pad 1.3.0"]);
  });

  it("shows a finding of a rule it doesn't know, or a policy with nothing to show", async () => {
    const found = await items({
      diffs: {},
      findings: [finding("x", { rule: "no-such-rule" }), GRANT],
      policy: { is: {}, was: {} },
    });
    expect(found.map(({ permission }) => permission)).toEqual([
      "no-such-rule",
      KINDS.package,
    ]);
  });
});

describe("spansOf", () => {
  it("finds each copy of collapsed code, by its lines", () => {
    expect(spansOf("f(\n  a,\n);\nf( a, );", "f( a, )")).toEqual([
      [1, 2, 3],
      [4],
    ]);
    expect(spansOf("f(b)", "f(a)")).toEqual([]);
    expect(spansOf("f(b)", "")).toEqual([]);
  });
});
