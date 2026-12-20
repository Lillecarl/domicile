import { describe, expect, it } from "bun:test";
import fs, {
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import fsPromises, { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileCall, filePinner } from "./files";

/** A pinner that records each process file it's asked for, refusing none. */
const recording = () => {
  const named: string[] = [];
  return { named, pin: filePinner((path) => named.push(path)) };
};

describe("filePinner", () => {
  it("pins a file to the very one checked, under its own path", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pin-"));
    const file = join(folder, "a");
    writeFileSync(file, "a");
    const { named, pin } = recording();
    const pinned = pin(file, "read");
    writeFileSync(join(folder, "b"), "b");
    // A rename over the name after the check doesn't reach the call.
    Bun.spawnSync(["mv", join(folder, "b"), file]);
    expect(readFileSync(pinned.path, "utf8")).toBe("a");
    pinned.close();
    expect(named).toEqual([]);
  });

  it("names the kernel's process files, however reached", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pin-"));
    const link = join(folder, "link");
    symlinkSync("/proc/self/environ", link);
    const { named, pin } = recording();
    pin("/proc/self/environ", "read").close();
    pin(link, "read").close();
    pin("/proc/self/mem", "write").close();
    expect(named).toEqual(["/proc/self/environ", link, "/proc/self/mem"]);
  });

  it("lets a package read the kernel's files about the system, but by the file opened", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pin-"));
    const link = join(folder, "link");
    symlinkSync("/proc/version", link);
    const { named, pin } = recording();
    const pinned = pin("/proc/version", "read");
    expect(readFileSync(pinned.path, "utf8")).toStartWith("Linux");
    pinned.close();
    pin(link, "read").close();
    expect(named).toEqual([]);
    pin("/proc/version", "change").close();
    // A name checked as a system file that opens another process file.
    const swapped: string[] = [];
    filePinner(
      (path) => swapped.push(path),
      () => "/proc/version",
    )("/proc/self/environ", "read").close();
    expect([named, swapped]).toEqual([
      ["/proc/version"],
      ["/proc/self/environ"],
    ]);
  });

  it("lets a package read a process's status line, and nothing else of it", () => {
    const { named, pin } = recording();
    const pinned = pin(`/proc/${process.pid}/stat`, "read");
    expect(readFileSync(pinned.path, "utf8")).toStartWith(`${process.pid} (`);
    pinned.close();
    pin("/proc/self/stat", "read").close();
    expect(named).toEqual([]);
    pin("/proc/self/stat", "change").close();
    pin("/proc/self/status", "read").close();
    expect(named).toEqual(["/proc/self/stat", "/proc/self/status"]);
  });

  it("names a link to a host descriptor, whatever that descriptor holds", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pin-"));
    const held = join(folder, "held");
    writeFileSync(held, "held");
    const fd = fs.openSync(held, "r");
    fs.unlinkSync(held);
    const deleted = join(folder, "deleted");
    symlinkSync(`/proc/self/fd/${fd}`, deleted);
    const { named, pin } = recording();
    try {
      pin(deleted, "read").close();
    } finally {
      fs.closeSync(fd);
    }
    expect(named).toEqual([deleted]);
  });

  it("names a host descriptor's file no name of its own reaches, though another does", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pin-"));
    const kept = join(folder, "kept");
    const opened = join(folder, "opened");
    writeFileSync(kept, "held");
    fs.linkSync(kept, opened);
    const fd = fs.openSync(opened, "r");
    // Its link now names "<opened> (deleted)", a path outside /proc.
    fs.unlinkSync(opened);
    const { named, pin } = recording();
    try {
      pin(`/proc/self/fd/${fd}`, "read").close();
      // Through a link swapped in once the name was checked, too.
      const link = join(folder, "link");
      symlinkSync(`/proc/self/fd/${fd}`, link);
      filePinner(
        (path) => named.push(path),
        () => kept,
      )(link, "read").close();
      // The file by the name it has is as any other.
      pin(kept, "read").close();
      expect(named).toEqual([`/proc/self/fd/${fd}`, link]);
    } finally {
      fs.closeSync(fd);
    }
  });

  it("names a removed host file, though a link stands at the name its descriptor gives", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pin-"));
    const held = join(folder, "held");
    writeFileSync(held, "held");
    const fd = fs.openSync(held, "r");
    fs.unlinkSync(held);
    // A link at "<held> (deleted)" back to the descriptor's own file.
    symlinkSync(`/proc/self/fd/${fd}`, fs.readlinkSync(`/proc/self/fd/${fd}`));
    const named: string[] = [];
    try {
      filePinner(
        (path) => named.push(path),
        () => "/plain",
      )(`/proc/self/fd/${fd}`, "read").close();
    } finally {
      fs.closeSync(fd);
    }
    expect(named).toEqual([`/proc/self/fd/${fd}`]);
  });

  it("fails as the kernel would for a missing folder's name or no name", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pin-"));
    const { pin } = recording();
    expect(() => pin(`${folder}/new/`, "write")).toThrow(
      expect.objectContaining({ code: "EISDIR" }),
    );
    expect(() => pin(`${folder}/new/`, "new")).toThrow(
      expect.objectContaining({ code: "EISDIR" }),
    );
    expect(fs.existsSync(`${folder}/new`)).toBe(false);
    // An existing name with a slash, file or folder, is no file to make.
    writeFileSync(`${folder}/plain`, "");
    fs.mkdirSync(`${folder}/sub`);
    for (const [name, access] of [
      ["plain/", "write"],
      ["plain/", "new"],
      ["sub/", "new"],
      ["", "new"],
    ] as const) {
      expect(() => pin(`${folder}/${name}`, access)).toThrow(
        expect.objectContaining({ code: "EISDIR" }),
      );
    }
    // A missing folder found first, as the kernel does.
    expect(() => pin(`${folder}/nope/new/`, "write")).toThrow(
      expect.objectContaining({ code: "ENOENT" }),
    );
    expect(() => pin("", "read")).toThrow(
      expect.objectContaining({ code: "ENOENT" }),
    );
  });

  it("writes through a link to a missing file the file it names, as fs does", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pin-"));
    const link = join(folder, "link");
    symlinkSync(join(folder, "missing"), link);
    const { named, pin } = recording();
    const pinned = pin(link, "write", { mode: 0o600 });
    writeFileSync(pinned.path, "x");
    pinned.close();
    expect(readFileSync(join(folder, "missing"), "utf8")).toBe("x");
    expect(named).toEqual([]);
    expect(() => pin(link, "new")).toThrow(
      expect.objectContaining({ code: "EEXIST" }),
    );
  });

  it("holds a link itself when asked not to follow it, naming nothing", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pin-"));
    writeFileSync(join(folder, "target"), "");
    symlinkSync(join(folder, "target"), join(folder, "live"));
    symlinkSync(join(folder, "missing"), join(folder, "dangling"));
    const { named, pin } = recording();
    for (const link of ["live", "dangling"]) {
      const pinned = pin(join(folder, link), "read", { follow: false });
      // Opening a link itself fails as `O_NOFOLLOW` would.
      expect(() => fs.openSync(pinned.path, "r")).toThrow();
      pinned.close();
    }
    expect(named).toEqual([]);
  });

  it("names no file another program replaces as it's pinned", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pin-"));
    const file = join(folder, "file");
    writeFileSync(file, "a");
    // Replaced over and over, as an editor saving it would.
    const writer = Bun.spawn([
      "sh",
      "-c",
      'while :; do echo b > "$1/next"; mv "$1/next" "$1/file"; done',
      "sh",
      folder,
    ]);
    const { named, pin } = recording();
    try {
      const until = Date.now() + 1000;
      while (Date.now() < until) {
        pin(file, "read").close();
      }
    } finally {
      writer.kill();
      await writer.exited;
    }
    expect(named).toEqual([]);
  });

  it("closes a pin once, though the file is gone when it opens it again", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pin-"));
    const file = join(folder, "file");
    writeFileSync(file, "a");
    // Removed and made again over and over: some reopens find nothing.
    const writer = Bun.spawn([
      "sh",
      "-c",
      'while :; do rm -f "$1/file"; echo b > "$1/file"; done',
      "sh",
      folder,
    ]);
    const { pin } = recording();
    const codes = new Set<unknown>();
    try {
      const until = Date.now() + 1000;
      while (Date.now() < until) {
        try {
          pin(file, "read").close();
        } catch (error) {
          codes.add((error as { code?: unknown }).code);
        }
      }
    } finally {
      writer.kill();
      await writer.exited;
    }
    // A second close would fail EBADF, or close another's descriptor.
    expect([...codes].filter((code) => code !== "ENOENT")).toEqual([]);
  });

  it("follows `..` through links as the kernel does, not by the path's text", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pin-"));
    fs.mkdirSync(join(folder, "other/dir"), { recursive: true });
    symlinkSync(join(folder, "other/dir"), join(folder, "sym"));
    writeFileSync(join(folder, "other/file"), "other");
    writeFileSync(join(folder, "file"), "top");
    const { pin } = recording();
    const read = pin(`${folder}/sym/../file`, "read");
    expect(readFileSync(read.path, "utf8")).toBe("other");
    read.close();
    symlinkSync("sym/../made", join(folder, "through"));
    const made = pin(join(folder, "through"), "write");
    made.close();
    expect(fs.existsSync(join(folder, "other/made"))).toBe(true);
    for (const target of ["missing/.", "nope/../made"]) {
      const link = join(folder, `to-${target.length}`);
      symlinkSync(target, link);
      expect(() => pin(link, "write")).toThrow(
        expect.objectContaining({ code: "ENOENT" }),
      );
    }
  });

  it("refuses to make a file where a link names a folder", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pin-"));
    const link = join(folder, "link");
    symlinkSync("missing/", link);
    const { pin } = recording();
    expect(() => pin(link, "write")).toThrow(
      expect.objectContaining({ code: "EISDIR" }),
    );
  });

  it("names a host pipe, by a link or by one swapped in", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pin-"));
    const link = join(folder, "link");
    symlinkSync("/proc/self/fd/0", link);
    // A child whose standard input is a pipe: its link names no path.
    const child = Bun.spawn(
      [
        process.execPath,
        "-e",
        `const { filePinner } = await import(${JSON.stringify(`${import.meta.dir}/files.ts`)});
        const named = [];
        const pin = filePinner((path) => named.push(path));
        // As if a link were swapped in once its name was checked.
        const swapped = filePinner((path) => named.push(path), () => "/plain");
        for (const path of ["/proc/self/fd/0", "/dev/fd/0", ${JSON.stringify(link)}]) {
          pin(path, "read").close();
        }
        swapped(${JSON.stringify(link)}, "read").close();
        console.log(JSON.stringify(named));`,
      ],
      { stdin: "pipe", stdout: "pipe" },
    );
    child.stdin.end();
    expect(JSON.parse(await new Response(child.stdout).text())).toEqual([
      "/proc/self/fd/0",
      "/dev/fd/0",
      link,
      link,
    ]);
  });

  it("names a process file even when a link swaps in between its checks", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pin-"));
    const link = join(folder, "link");
    writeFileSync(join(folder, "plain"), "");
    symlinkSync("/proc/self/environ", link);
    const named: string[] = [];
    const pin = filePinner(
      (path) => named.push(path),
      // The path as it was when read by name: a plain file.
      () => join(folder, "plain"),
    );
    pin(link, "read").close();
    expect(named).toEqual([link]);
  });

  it("makes a new file itself, in the folder checked, with the mode asked", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pin-"));
    const file = join(folder, "new");
    const { pin } = recording();
    const pinned = pin(file, "write", { mode: 0o600 });
    writeFileSync(pinned.path, "x");
    pinned.close();
    expect(readFileSync(file, "utf8")).toBe("x");
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("never follows a link planted by a new file's name", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pin-"));
    const target = join(folder, "target");
    writeFileSync(target, "kept");
    symlinkSync(target, join(folder, "planted"));
    const { pin } = recording();
    const pinned = pin(join(folder, "planted"), "write");
    // An existing link is followed as the call would, and checked.
    writeFileSync(pinned.path, "x");
    pinned.close();
    expect(readFileSync(target, "utf8")).toBe("x");
  });

  it("throws as the call would for a missing file it only reads or changes", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pin-"));
    const { pin } = recording();
    expect(() => pin(join(folder, "none"), "read")).toThrow(
      expect.objectContaining({ code: "ENOENT" }),
    );
    expect(() => pin(join(folder, "none"), "change")).toThrow(
      expect.objectContaining({ code: "ENOENT" }),
    );
  });

  it("refuses an existing file asked for as new", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pin-"));
    const file = join(folder, "a");
    writeFileSync(file, "a");
    const { pin } = recording();
    expect(() => pin(file, "new")).toThrow(
      expect.objectContaining({ code: "EEXIST", path: file }),
    );
    const made = pin(join(folder, "b"), "new");
    made.close();
    expect(readFileSync(join(folder, "b"), "utf8")).toBe("");
  });

  it("refuses a process file when its check throws, leaving nothing open", () => {
    const pin = filePinner(() => {
      throw new Error("refused");
    });
    expect(() => pin("/proc/self/environ", "read")).toThrow("refused");
  });
});

describe("fileCall", () => {
  /** Calls `fs`'s (or `fs/promises`'s) `member`, `real`, through the pin. */
  const call = (
    member: string,
    real: (...args: never[]) => unknown,
    args: readonly unknown[],
    promise = false,
  ) => {
    const { named, pin } = recording();
    return {
      named,
      result: fileCall(
        pin,
        member,
        real as (...args: unknown[]) => unknown,
        undefined,
        args,
        promise,
      ),
    };
  };

  it("names a process file each reading member reaches, then reads it as asked", async () => {
    expect(
      call("readFileSync", fs.readFileSync, ["/proc/self/environ"]).named,
    ).toEqual(["/proc/self/environ"]);
    const viaPromise = call(
      "readFile",
      fsPromises.readFile,
      ["/proc/self/environ"],
      true,
    );
    await viaPromise.result;
    expect(viaPromise.named).toEqual(["/proc/self/environ"]);
    const viaCallback = await new Promise<string[]>((resolve) => {
      const made = call("readFile", fs.readFile, [
        new URL("file:///proc/self/environ"),
        () => resolve(made.named),
      ]);
    });
    expect(viaCallback).toEqual(["/proc/self/environ"]);
    const opened = call("openSync", fs.openSync, [
      Buffer.from("/proc/self/mem"),
      "r+",
    ]);
    fs.closeSync(opened.result as number);
    expect(opened.named).toEqual(["/proc/self/mem"]);
  });

  it("writes, appends and copies as fs does, through the files pinned", async () => {
    const folder = await mkdtemp(join(tmpdir(), "call-"));
    const file = join(folder, "a");
    call("writeFileSync", fs.writeFileSync, [file, "a", { mode: 0o600 }]);
    call("appendFileSync", fs.appendFileSync, [file, "b"]);
    expect(fs.readFileSync(file, "utf8")).toBe("ab");
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(() =>
      call("writeFileSync", fs.writeFileSync, [file, "c", { flag: "wx" }]),
    ).toThrow(expect.objectContaining({ code: "EEXIST", path: file }));
    call("copyFileSync", fs.copyFileSync, [
      file,
      join(folder, "b"),
      fs.constants.COPYFILE_EXCL,
    ]);
    expect(fs.readFileSync(join(folder, "b"), "utf8")).toBe("ab");
    expect(fs.statSync(join(folder, "b")).mode & 0o777).toBe(0o600);
    await call("writeFile", fsPromises.writeFile, [file, "d"], true).result;
    expect(fs.readFileSync(file, "utf8")).toBe("d");
    call("truncateSync", fs.truncateSync, [file, 0]);
    expect(fs.readFileSync(file, "utf8")).toBe("");
  });

  it("opens with flags and a callback, and reads a file handle's file", async () => {
    const folder = await mkdtemp(join(tmpdir(), "call-"));
    const file = join(folder, "a");
    fs.writeFileSync(file, "ab");
    const fd = await new Promise<number>((resolve, reject) =>
      call("open", fs.open, [
        file,
        "r",
        (error: Error | null, opened: number) =>
          error ? reject(error) : resolve(opened),
      ]),
    );
    expect(fs.readFileSync(fd, "utf8")).toBe("ab");
    fs.closeSync(fd);
    const handle = await fsPromises.open(file, "r+");
    try {
      expect(
        await call("readFile", fsPromises.readFile, [handle, "utf8"], true)
          .result,
      ).toBe("ab");
      await call("appendFile", fsPromises.appendFile, [handle, "c"], true)
        .result;
    } finally {
      await handle.close();
    }
    expect(fs.readFileSync(file, "utf8")).toBe("abc");
  });

  it("keeps its files pinned until the callback Bun calls, past any later argument", async () => {
    const folder = await mkdtemp(join(tmpdir(), "call-"));
    const file = join(folder, "a");
    fs.writeFileSync(file, "ab");
    const read = await new Promise((resolve, reject) =>
      call("readFile", fs.readFile, [
        file,
        "utf8",
        (error: Error | null, data: string) =>
          error ? reject(error) : resolve(data),
        1,
      ]),
    );
    expect(read).toBe("ab");
  });

  it("makes a stream that opens its file through the fs it's given", async () => {
    const folder = await mkdtemp(join(tmpdir(), "call-"));
    const file = join(folder, "a");
    const writer = call("createWriteStream", fs.createWriteStream, [file])
      .result as fs.WriteStream;
    await new Promise((resolve) => writer.end("ab", () => resolve(undefined)));
    expect(writer.path).toBe(file);
    const reader = call("createReadStream", fs.createReadStream, [
      file,
      "utf8",
    ]);
    let read = "";
    for await (const chunk of reader.result as fs.ReadStream) {
      read += chunk;
    }
    expect(read).toBe("ab");
  });

  it("reads openAsBlob's file at once, so its blob holds no path", async () => {
    const folder = await mkdtemp(join(tmpdir(), "call-"));
    const file = join(folder, "a");
    fs.writeFileSync(file, "ab");
    const blob = (await call("openAsBlob", fs.openAsBlob, [file])
      .result) as Blob;
    fs.writeFileSync(file, "changed");
    expect(await blob.text()).toBe("ab");
  });
});
