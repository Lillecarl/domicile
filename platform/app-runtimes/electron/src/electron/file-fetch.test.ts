import { describe, expect, it } from "bun:test";
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { fetchWithFiles, fileOf, fileResponse } from "./file-fetch.ts";
import { NETWORK } from "./network.fixture.ts";

const folder = await mkdtemp(join(tmpdir(), "file-fetch-"));
const script = join(folder, "main.js");
await writeFile(script, "export {};");

describe("fetchWithFiles", () => {
  it("answers a file: URL with the file and its type, as Electron's net.fetch does", async () => {
    const response = await fetchWithFiles(NETWORK, pathToFileURL(script).href);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "text/javascript;charset=utf-8",
    );
    expect(fileOf(response)).toBe(script);
    expect(await response.text()).toBe("export {};");
  });

  it("fails a file: URL with no file, as a network error", async () => {
    await expect(
      fetchWithFiles(NETWORK, pathToFileURL(join(folder, "gone.js")).href),
    ).rejects.toThrow("fetch failed: no file at");
  });

  it("fails a file: URL naming a folder", async () => {
    await expect(
      fetchWithFiles(NETWORK, pathToFileURL(folder).href),
    ).rejects.toThrow("fetch failed: no file at");
  });

  it("takes a URL object, as fetch does", async () => {
    const file = await fetchWithFiles(NETWORK, pathToFileURL(script));
    const other = await fetchWithFiles(NETWORK, new URL("data:text/plain,hi"));

    expect(fileOf(file)).toBe(script);
    expect(await other.text()).toBe("hi");
  });

  it("leaves any other URL to fetch", async () => {
    const response = await fetchWithFiles(NETWORK, "data:text/plain,hi");

    expect(await response.text()).toBe("hi");
    expect(fileOf(response)).toBeUndefined();
  });
});

describe("fileResponse", () => {
  it("holds no file open while its body goes unread, as the engine reads the file itself", async () => {
    const big = join(folder, "big.js");
    await writeFile(big, "x".repeat(1 << 20));
    const open = async () => (await readdir("/proc/self/fd")).length;
    const before = await open();

    const responses = await Promise.all(
      Array.from({ length: 20 }, () => fileResponse(big)),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(await open()).toBe(before);
    expect((await responses[0]?.text())?.length).toBe(1 << 20);
  });

  it("keeps the type its headers give", async () => {
    const response = await fileResponse(
      script,
      new Headers({ "content-type": "text/plain" }),
    );

    expect(response?.headers.get("content-type")).toBe("text/plain");
  });

  it("gives a file of no known type none", async () => {
    const odd = join(folder, "data.bin");
    await writeFile(odd, "x");

    expect((await fileResponse(odd))?.headers.has("content-type")).toBe(false);
  });
});
