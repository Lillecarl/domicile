import { describe, expect, it } from "bun:test";

import { approveView, describeChange, shown, wordDiff } from "./approve-view";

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
          : [{ path: "b.sh", rule, verify: "Read it.", why: "It runs code." }],
      head: "head",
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
    expect(shownWhole).toContain("Everything else (1 file)");
    expect(shownWhole).toContain("-landed");
    expect(shownWhole).not.toContain("rename to");
  });

  it("shows any other moved file as what the move changed", async () => {
    const shownMoved = await view();
    expect(shownMoved).toContain("rename to b.sh");
    expect(shownMoved).not.toContain("+landed");
  });
});

describe("describeChange", () => {
  it("shows a changed entry's files as only what changed", () => {
    expect(
      plain(
        describeChange({
          check: "Read each use.",
          files: [
            { file: "b.ts", is: 3, was: 2 },
            { file: "c.ts", was: 1 },
            { file: "d.ts", is: 2 },
          ],
          key: "network",
          op: "changed",
          title: "May use the network: which files, and how often, changed",
          unchangedFiles: 2,
          was: "a.ts (1), b.ts (2), c.ts (1), e.ts (1)",
          why: "a.ts (1), b.ts (3), d.ts (2), e.ts (1)",
        }),
      ),
    ).toBe(
      [
        "  ~ May use the network: which files, and how often, changed",
        "      ~ b.ts: 2 → 3",
        "      − c.ts (was 1)",
        "      + d.ts (2)",
        "      2 other files unchanged",
        "      Check: Read each use.",
        "",
      ].join("\n"),
    );
  });

  it("marks only the words a new why changed", () => {
    const diff = wordDiff(
      "Fetches the feed daily.",
      "Fetches the news feed hourly.",
    );
    const marked = (words: readonly { text: string; changed: boolean }[]) =>
      words.filter(({ changed }) => changed).map(({ text }) => text);
    expect(marked(diff.was)).toEqual(["daily."]);
    expect(marked(diff.is)).toEqual(["news", "hourly."]);
  });

  it("shows a new why's words through `shown`", () => {
    const diff = wordDiff("a", "a \u001b[31mb");
    expect(diff.is.map(({ text }) => text)).toEqual(["a", "^[[31mb"]);
  });

  it("shows an unchanged why plainly, in quotes", () => {
    expect(
      plain(
        describeChange({
          key: "env",
          op: "changed",
          title: "t",
          was: "one two",
          why: "one three",
        }),
      ),
    ).toBe(
      ["  ~ t", '      Was: "one two"', '      Now: "one three"', ""].join(
        "\n",
      ),
    );
  });

  it("keeps a file name with a newline on its own line", () => {
    const view = plain(
      describeChange({
        files: [{ file: "x.ts\n      − a.ts (was 1)", is: 9 }],
        key: "network",
        op: "changed",
        title: "t",
      }),
    );
    expect(view).toBe(
      ["  ~ t", "      + x.ts^J      − a.ts (was 1) (9)", ""].join("\n"),
    );
  });

  it("marks a word that only looks the same once shown", () => {
    const diff = wordDiff("Reads ^[ here", "Reads \u001b here");
    expect(
      diff.is.filter(({ changed }) => changed).map(({ text }) => text),
    ).toEqual(["^["]);
  });

  it("says when only the spacing of a why changed", () => {
    expect(
      plain(
        describeChange({
          key: "env",
          op: "changed",
          title: "t",
          was: "a b",
          why: "a  b",
        }),
      ),
    ).toContain("(only the spacing changed)");
  });

  it("marks a CR or U+FEFF put between words, shown as it is", () => {
    for (const [between, looks] of [
      ["\r", "^M"],
      ["\ufeff", "<U+FEFF>"],
    ] as const) {
      const view = plain(
        describeChange({
          key: "env",
          op: "changed",
          title: "t",
          was: "a b",
          why: `a${between}b`,
        }),
      );
      expect(view).toContain(`a${looks}b`);
      expect(view).not.toContain("(only the spacing changed)");
    }
  });
});
