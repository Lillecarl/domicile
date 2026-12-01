import { describe, expect, it } from "bun:test";

import { shown } from "./approve-view";
import { describePolicyChange, policyChanges } from "./policy-changes";

const manifest = (policy: unknown): string =>
  JSON.stringify({ name: "pkg", policy });

describe("describePolicyChange", () => {
  it("reads an added capability with its why, and where the change uses it", () => {
    expect(
      describePolicyChange(
        "pkg",
        {
          after: manifest({ capabilities: { process: "Runs git." } }),
          before: manifest({}),
          path: "pkg/package.json",
        },
        [
          { line: '  Bun.spawn(["git"]);', number: 4, path: "pkg/a.ts" },
          { line: 'Bun.spawn(["git"]);', number: 1, path: "other/a.ts" },
        ],
      ),
    ).toEqual([
      {
        check: "Is the why true, and does the package need it?",
        key: "capabilities",
        op: "added",
        title: "May run programs (process)",
        where: ['pkg/a.ts:4  Bun.spawn(["git"]);'],
        why: "Runs git.",
      },
    ]);
  });

  it("reads a removed capability and a new reason for one, in the schema's order", () => {
    expect(
      describePolicyChange(
        "pkg",
        {
          after: manifest({ capabilities: { network: "Fetches the feed." } }),
          before: manifest({
            capabilities: { environment: "Reads HOME.", network: "Fetches." },
          }),
          path: "pkg/package.json",
        },
        [],
      ).map(({ op, title, was, why }) => ({ op, title, was, why })),
    ).toEqual([
      {
        op: "changed",
        title: "May use the network (network), for a new reason",
        was: "Fetches.",
        why: "Fetches the feed.",
      },
      {
        op: "removed",
        title: "No longer reads environment variables (environment)",
        was: "Reads HOME.",
        why: undefined,
      },
    ]);
  });

  it("reads an endpoint by what the desktop does with it", () => {
    const endpoint = "https://a.org/x";
    const changes = describePolicyChange(
      "pkg",
      {
        after: manifest({
          endpoints: {
            [endpoint]: { kind: "fetched", why: "Polls it." },
            "https://b.org": { kind: "opened", why: "Help." },
          },
        }),
        before: manifest({
          endpoints: { "https://b.org": { kind: "not-fetched", why: "Help." } },
        }),
        path: "pkg/package.json",
      },
      [{ line: `fetch("${endpoint}")`, number: 2, path: "pkg/a.ts" }],
    );
    expect(
      changes.map(({ entry, op, title }) => ({ entry, op, title })),
    ).toEqual([
      {
        entry: endpoint,
        op: "added",
        title: "May fetch, in the background",
      },
      {
        entry: "https://b.org",
        op: "changed",
        title:
          "May open as a page, instead of: names an address it never fetches",
      },
    ]);
    expect(changes[0]?.where).toEqual([`pkg/a.ts:2  fetch("${endpoint}")`]);
  });

  it("says when the files that build an any-host address change", () => {
    const entry = (files: Record<string, number>) =>
      manifest({
        endpoints: { "https://{}": { files, kind: "fetched", why: "MCP." } },
      });
    expect(
      describePolicyChange(
        "pkg",
        {
          after: entry({ "a.ts": 1, "b.ts": 2 }),
          before: entry({ "a.ts": 1 }),
          path: "pkg/package.json",
        },
        [],
      ).map(({ title, was, why }) => ({ title, was, why })),
    ).toEqual([
      {
        title: "Which files build this address changed",
        was: "a.ts (1)",
        why: "a.ts (1), b.ts (2)",
      },
    ]);
  });

  it("reads a pinned file by its hash, and says when the file itself changes", () => {
    const AA = "a".repeat(64);
    const CC = "c".repeat(64);
    const pinned = (sha256: string, why: string) =>
      manifest({ files: { "blob.bin": { sha256, why } } });
    const read = (before: string, after: string) =>
      describePolicyChange(
        "pkg",
        { after, before, path: "pkg/package.json" },
        [],
      ).map(({ entry, op, title, was, why }) => ({
        entry,
        op,
        title,
        was,
        why,
      }));
    expect(read(manifest({}), pinned(AA, "A fixture."))).toEqual([
      {
        entry: "blob.bin",
        op: "added",
        title: `May hold an unreadable file, sha256 ${AA}`,
        was: undefined,
        why: "A fixture.",
      },
    ]);
    expect(read(pinned(AA, "A fixture."), pinned(CC, "A fixture."))).toEqual([
      {
        entry: "blob.bin",
        op: "changed",
        title: `Holds a new version of this unreadable file, sha256 ${CC}`,
        was: "A fixture.",
        why: "A fixture.",
      },
    ]);
    expect(read(pinned(AA, "A fixture."), manifest({}))).toEqual([
      {
        entry: "blob.bin",
        op: "removed",
        title: "No longer holds this unreadable file",
        was: "A fixture.",
        why: undefined,
      },
    ]);
  });

  it("leaves out what only explains code layout", () => {
    expect(
      policyChanges(
        [
          {
            after: manifest({ layer: "app" }),
            before: manifest({ layer: "tool" }),
            path: "pkg/package.json",
          },
        ],
        [],
      ),
    ).toEqual([]);
  });

  it("refuses a policy key nobody says how to read", () => {
    expect(() =>
      describePolicyChange(
        "pkg",
        {
          after: manifest({ secrets: { TOKEN: "Needs it." } }),
          path: "pkg/package.json",
        },
        [],
      ),
    ).toThrow("pkg/package.json's policy doesn't read");
  });

  it("reads a package added at the repository's root as `.`", () => {
    expect(
      policyChanges(
        [
          {
            after: manifest({ capabilities: { network: "Fetches." } }),
            path: "package.json",
          },
        ],
        [],
      ).map(({ path, root }) => ({ path, root })),
    ).toEqual([{ path: "package.json", root: "." }]);
  });
});

describe("shown", () => {
  it("shows control characters as text, keeping tabs and newlines", () => {
    expect(shown("a\x1b[8mb\rc\td\ne\x7f")).toBe("a^[[8mb^Mc\td\ne^?");
  });

  it("shows the characters that reorder or hide text by their code", () => {
    expect(shown("a\u202eb\u200bc\u009bd")).toBe(
      "a<U+202E>b<U+200B>c<U+009B>d",
    );
  });
});
