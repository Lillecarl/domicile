import { describe, expect, it } from "bun:test";

import { shown } from "./approve-view";
import { describePolicyChange, policyChanges } from "./policy-changes";
import type { PlacedUse } from "./uses";

const manifest = (policy: unknown): string =>
  JSON.stringify({ name: "pkg", policy });

/** A use in `path` at `line`, as the package's code has it. */
const placed = (
  use: PlacedUse["key"],
  entry: string | undefined,
  path: string,
  line: number,
  text: string,
): PlacedUse =>
  use === "network" || entry === undefined
    ? { at: 0, key: "network", line, path, text }
    : { at: 0, entry, key: use, line, path, text };

describe("describePolicyChange", () => {
  it("reads each list entry added with its why, and every place the package uses it", () => {
    expect(
      describePolicyChange(
        "pkg",
        {
          after: manifest({
            env: { HOME: { why: "Finds the config." } },
            programs: {
              "{}": {
                files: { "src/b.ts": 1 },
                why: "Runs what the user binds.",
              },
            },
          }),
          before: manifest({}),
          path: "pkg/package.json",
        },
        [],
        [
          placed("env", "HOME", "pkg/src/a.ts", 3, "process.env.HOME;"),
          placed(
            "env",
            "HOME",
            "pkg/src/c.ts",
            9,
            "const { HOME } = process.env;",
          ),
          placed("env", "TERM", "pkg/src/a.ts", 4, "process.env.TERM;"),
          placed(
            "programs",
            "{}",
            "pkg/src/b.ts",
            7,
            "processes.launch(argv);",
          ),
        ],
      ),
    ).toEqual([
      {
        check:
          "Is the why true, and does the package need this variable? A secret in it must go nowhere it doesn't have to.",
        key: "env",
        op: "added",
        title: "May read the environment variable HOME",
        where: [
          "pkg/src/a.ts:3  process.env.HOME;",
          "pkg/src/c.ts:9  const { HOME } = process.env;",
        ],
        why: "Finds the config.",
      },
      {
        check:
          "Is the why true, and does the package need to start it? Check what it is given: nothing a page or the network controls may reach its arguments unchecked. It names what it uses at run time, so read each use: what can the name be, and who picks it?",
        key: "programs",
        op: "added",
        title: "May start programs it names at run time, in src/b.ts (1)",
        where: ["pkg/src/b.ts:7  processes.launch(argv);"],
        why: "Runs what the user binds.",
      },
    ]);
  });

  it("reads an eval entry by its code, a list's new files, and the network", () => {
    expect(
      describePolicyChange(
        "pkg",
        {
          after: manifest({
            eval: { 'eval("1")': { files: { "a.ts": 2 }, why: "w" } },
            network: "Fetches the feed.",
          }),
          before: manifest({
            eval: { 'eval("1")': { files: { "a.ts": 1 }, why: "w" } },
          }),
          path: "pkg/package.json",
        },
        [],
        [
          placed("eval", 'eval("1")', "pkg/a.ts", 1, 'eval("1");'),
          placed("eval", 'eval("1")', "pkg/a.ts", 5, 'eval("1");'),
          placed("network", undefined, "pkg/b.ts", 2, "fetch(url);"),
        ],
      ).map(({ entry, op, title, was, where, why }) => ({
        entry,
        op,
        title,
        was,
        where,
        why,
      })),
    ).toEqual([
      {
        entry: 'eval("1")',
        op: "changed",
        title:
          "May run code from a string: which files, and how often, changed",
        was: "a.ts (1)",
        where: ['pkg/a.ts:1  eval("1");', 'pkg/a.ts:5  eval("1");'],
        why: "a.ts (2)",
      },
      {
        entry: undefined,
        op: "added",
        title: "May use the network",
        was: undefined,
        where: ["pkg/b.ts:2  fetch(url);"],
        why: "Fetches the feed.",
      },
    ]);
  });

  it("reads the network moved from a sentence to an entry counting its files", () => {
    const use = placed("network", undefined, "pkg/src/a.ts", 2, "fetch(url);");
    const read = (before: unknown, after: unknown) =>
      describePolicyChange(
        "pkg",
        {
          after: manifest({ network: after }),
          before: manifest({ network: before }),
          path: "pkg/package.json",
        },
        [],
        [use],
      );
    expect(
      read("Fetches the feed.", {
        files: { "src/a.ts": 1 },
        why: "Fetches the feed.",
      }),
    ).toEqual([
      {
        check:
          "Read each use in these files. Is the why true, and does the package need the network here? Each address it names is listed under endpoints.",
        key: "network",
        op: "changed",
        title: "May use the network: which files, and how often, changed",
        was: "",
        where: ["pkg/src/a.ts:2  fetch(url);"],
        why: "src/a.ts (1)",
      },
    ]);
    expect(
      read(undefined, { files: { "src/a.ts": 1 }, why: "Fetches the feed." }),
    ).toEqual([
      {
        check:
          "Is the why true, and does the package need the network here? Each address it names is listed under endpoints.",
        key: "network",
        op: "added",
        title: "May use the network, in src/a.ts (1)",
        where: ["pkg/src/a.ts:2  fetch(url);"],
        why: "Fetches the feed.",
      },
    ]);
  });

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
