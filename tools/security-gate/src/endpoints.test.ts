import { describe, expect, it } from "bun:test";
import type { EndpointMap } from "./endpoints";
import {
  endpointFindings,
  endpointMap,
  endpointOf,
  endpointsIn,
} from "./endpoints";

describe("endpointOf", () => {
  it("drops the query, fragment and trailing punctuation", () => {
    expect(endpointOf("https://Google.com/search?q=%QUERY%")).toBe(
      "https://google.com/search",
    );
    expect(endpointOf("https://messages.google.com/web/")).toBe(
      "https://messages.google.com/web",
    );
    expect(endpointOf("https://a.org/x#top")).toBe("https://a.org/x");
    expect(endpointOf("https://a.org:8443/x")).toBe("https://a.org/x");
  });

  it("writes each interpolation as {}", () => {
    expect(endpointOf("https://a.org/m/${id}?format=x")).toBe(
      "https://a.org/m/{}",
    );
    expect(endpointOf("https://{host}/mcp")).toBe("https://{}/mcp");
    expect(endpointOf("https://a.org/maps/%QUERY%")).toBe(
      "https://a.org/maps/{}",
    );
    expect(endpointOf("https://${query}")).toBe("https://{}");
  });

  it("is undefined for loopback and reserved hosts", () => {
    for (const url of [
      "http://localhost:3000/x",
      "http://127.0.0.1/x",
      "http://[::1]/x",
      "https://a.test/x",
      "https://news.example/x",
      "https://example.com/x",
      "https://www.example.org/x",
      "https://x.invalid",
      "https://",
    ]) {
      expect(endpointOf(url)).toBeUndefined();
    }
  });

  it("keeps lookalikes of reserved hosts", () => {
    expect(endpointOf("https://example.com.evil.org/x")).toBe(
      "https://example.com.evil.org/x",
    );
    expect(endpointOf("https://notexample.com")).toBe("https://notexample.com");
  });
});

describe("endpointsIn", () => {
  it("reads code, markup and styles that ship", () => {
    expect(endpointsIn("a.ts", 'await fetch("https://a.org/x?y=1");')).toEqual([
      "https://a.org/x",
    ]);
    expect(
      endpointsIn("a.css", "body { background: url(https://a.org/p.png); }"),
    ).toEqual(["https://a.org/p.png"]);
    expect(endpointsIn("a.c", 'char* a = "https://a.org/c";')).toEqual([
      "https://a.org/c",
    ]);
    expect(endpointsIn("a.rs", 'const A: &str = "wss://a.org/s";')).toEqual([
      "wss://a.org/s",
    ]);
    expect(endpointsIn("a.mts", '"https://a.org/m"')).toEqual([
      "https://a.org/m",
    ]);
  });

  it("reads JSON code can import, but not a manifest or a schema's name", () => {
    const line = '  "collector": "https://a.org/c",';
    expect(endpointsIn("src/a.json", line)).toEqual(["https://a.org/c"]);
    expect(endpointsIn("x/package.json", line)).toEqual([]);
    expect(endpointsIn("a.json", '  "$schema": "https://a.org/s",')).toEqual(
      [],
    );
    expect(
      endpointsIn("a.json", '{ "$schema": "https://a.org/s", "x": 1 }'),
    ).toEqual(["https://a.org/s"]);
  });

  it("reads an address with no scheme, and a style sheet's escaped one", () => {
    expect(endpointsIn("a.ts", 'fetch("//a.org/x");')).toEqual([
      "https://a.org/x",
    ]);
    expect(endpointsIn("a.ts", "f(); //a.org is a comment")).toEqual([]);
    expect(
      endpointsIn("a.ts", 'f("/\\\\a.org./x", "//u@b.org:81/y");'),
    ).toEqual(["https://a.org/x", "https://b.org/y"]);
    expect(
      endpointsIn("a.css", "a { background: url(https\\3a //a.org/p.png); }"),
    ).toEqual(["https://a.org/p.png"]);
    expect(endpointsIn("a.css", "a { background: url( //a.org/q ); }")).toEqual(
      ["https://a.org/q"],
    );
  });

  it("skips tests, the website, comments and other files", () => {
    expect(endpointsIn("a.test.ts", '"https://a.org"')).toEqual([]);
    expect(endpointsIn("tests/a.rs", '"https://a.org"')).toEqual([]);
    expect(endpointsIn("site/a.tsx", '"https://a.org"')).toEqual([]);
    expect(endpointsIn("work/a.tsx", '"https://a.org"')).toEqual([]);
    expect(endpointsIn("workspace/a.tsx", '"https://a.org"')).not.toEqual([]);
    expect(endpointsIn("a.md", "https://a.org")).toEqual([]);
    expect(endpointsIn("a.ts", "// https://a.org")).toEqual([]);
    expect(endpointsIn("a.ts", 'f("x"); // see https://a.org')).toEqual([]);
  });
});

describe("endpointFindings", () => {
  const roots = ["pkg", "other"];

  it("flags an endpoint the policy lacks for that package", () => {
    const listed: EndpointMap = {
      other: { "https://a.org/x": { kind: "fetched", why: "w" } },
    };
    expect(
      endpointFindings(
        [
          { line: '"https://a.org/x"', path: "pkg/a.ts" },
          { line: '"https://a.org/x"', path: "pkg/b.ts" },
          { line: '"https://a.org/x"', path: "other/a.ts" },
        ],
        roots,
        listed,
      ),
    ).toEqual([
      {
        path: "pkg/a.ts",
        rule: "new-endpoint",
        subject: "pkg https://a.org/x",
        why: "pkg names https://a.org/x, which its policy does not list.",
      },
    ]);
  });

  it("passes a listed endpoint", () => {
    expect(
      endpointFindings(
        [{ line: '"https://a.org/x?y"', path: "pkg/a.ts" }],
        roots,
        { pkg: { "https://a.org/x": { kind: "fetched", why: "w" } } },
      ),
    ).toEqual([]);
  });
});

describe("endpointFindings for a host built at run time", () => {
  const listed: EndpointMap = {
    pkg: {
      "https://{}": { files: { "a.ts": 1 }, kind: "opened", why: "w" },
    },
  };

  it("passes it in a file the policy lists", () => {
    expect(
      endpointFindings(
        [{ line: "`https://${host}`", path: "pkg/a.ts" }],
        ["pkg"],
        listed,
      ),
    ).toEqual([]);
  });

  it("flags it in another file of the same package", () => {
    expect(
      endpointFindings(
        [{ line: "fetch(`https://${host}`)", path: "pkg/b.ts" }],
        ["pkg"],
        listed,
      ),
    ).toEqual([
      {
        path: "pkg/b.ts",
        rule: "new-endpoint",
        subject: "pkg/b.ts https://{}",
        why: "pkg/b.ts names https://{}, which can reach any host, and its policy does not list that file for it.",
      },
    ]);
  });
});

describe("endpointMap", () => {
  it("lists each package's endpoints, sorted, keeping each kind and why", () => {
    expect(
      endpointMap(
        [
          { line: '"https://b.org"', path: "pkg/a.ts" },
          { line: '"https://a.org"', path: "pkg/a.ts" },
          { line: '"https://a.org"', path: "other/a.rs" },
        ],
        ["pkg", "other"],
        {
          other: { "https://gone.org": { kind: "fetched", why: "Gone." } },
          pkg: { "https://a.org": { kind: "opened", why: "Why a." } },
        },
      ),
    ).toEqual({
      other: { "https://a.org": { kind: "", why: "" } },
      pkg: {
        "https://a.org": { kind: "opened", why: "Why a." },
        "https://b.org": { kind: "", why: "" },
      },
    });
  });

  it("counts the uses of a host built at run time in each file", () => {
    expect(
      endpointMap(
        [
          { line: "`https://${a}/mcp`", path: "pkg/b.ts" },
          { line: "`https://${a}/mcp`", path: "pkg/a.ts" },
          { line: "`https://${b}/mcp`", path: "pkg/a.ts" },
        ],
        ["pkg"],
        { pkg: { "https://{}/mcp": { kind: "not-fetched", why: "A." } } },
      ),
    ).toEqual({
      pkg: {
        "https://{}/mcp": {
          files: { "a.ts": 2, "b.ts": 1 },
          kind: "not-fetched",
          why: "A.",
        },
      },
    });
  });
});
