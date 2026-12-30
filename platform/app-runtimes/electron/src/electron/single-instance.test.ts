import { describe, expect, it } from "bun:test";
import { linkSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { SecondInstance } from "./single-instance.ts";
import { createSingleInstanceLock, LOCK } from "./single-instance.ts";

const launch = (argv: string[]): SecondInstance => ({
  additionalData: { from: argv[0] },
  argv,
  workingDirectory: "/home/someone",
});

describe("the single-instance lock", () => {
  it("goes to the first instance, and a later one hands it its launch", async () => {
    const dir = mkdtempSync(join(tmpdir(), "single-instance-"));
    const heard: SecondInstance[] = [];
    const first = createSingleInstanceLock(
      () => dir,
      (l) => heard.push(l),
    );
    // A later instance is another process: another pid, the parent's.
    const second = createSingleInstanceLock(
      () => dir,
      () => undefined,
      process.ppid,
    );

    expect(first.request(launch(["slack"]))).toBe(true);
    expect(first.has()).toBe(true);
    expect(second.request(launch(["slack", "slack://open"]))).toBe(false);
    expect(second.has()).toBe(false);

    for (let tries = 0; heard.length === 0 && tries < 100; tries++) {
      await Bun.sleep(10);
    }
    expect(heard).toEqual([launch(["slack", "slack://open"])]);
    first.release();
  });

  it("is free again once released", () => {
    const dir = mkdtempSync(join(tmpdir(), "single-instance-"));
    const first = createSingleInstanceLock(
      () => dir,
      () => undefined,
    );
    const second = createSingleInstanceLock(
      () => dir,
      () => undefined,
      process.ppid,
    );

    first.request(launch(["a"]));
    first.release();

    expect(second.request(launch(["b"]))).toBe(true);
    second.release();
  });

  it("is free when the instance that held it died", () => {
    const dir = mkdtempSync(join(tmpdir(), "single-instance-"));
    // A pid with another start time: what a dead instance leaves.
    writeFileSync(join(dir, LOCK), `${process.ppid} 1`);

    const lock = createSingleInstanceLock(
      () => dir,
      () => undefined,
    );

    expect(lock.request(launch(["a"]))).toBe(true);
    lock.release();
  });

  it("is taken from a holder that ended, before its parent asks how", async () => {
    const dir = mkdtempSync(join(tmpdir(), "single-instance-"));
    // The shell's child ends once the shell is `sleep`, which never asks. A
    // shell asks about a child that ends sooner.
    const child = "until grep -q sleep /proc/$$/comm; do :; done";
    const parent = Bun.spawn(
      ["sh", "-c", `${child} & echo $!; exec sleep 60`],
      {
        stdout: "pipe",
      },
    );
    const { value } = await parent.stdout.getReader().read();
    const pid = new TextDecoder().decode(value).trim();
    const stat = () => readFileSync(`/proc/${pid}/stat`, "utf8");
    while (!stat().includes(") Z ")) {
      await Bun.sleep(5);
    }
    const start = stat().split(") ")[1]?.split(" ")[19];
    writeFileSync(join(dir, LOCK), `${pid} ${start}`);
    const lock = createSingleInstanceLock(
      () => dir,
      () => undefined,
    );

    expect(lock.request(launch(["a"]))).toBe(true);

    lock.release();
    parent.kill();
  });

  it("is held where the file system has no links", () => {
    const dir = mkdtempSync(join(tmpdir(), "single-instance-"));
    writeFileSync(join(dir, LOCK), `${process.ppid} 1`);
    const [first, second] = [process.pid, process.ppid].map((self) =>
      createSingleInstanceLock(
        () => dir,
        () => undefined,
        self,
        () => {
          throw Object.assign(new Error("no links"), { code: "EPERM" });
        },
      ),
    );

    expect(first?.request(launch(["a"]))).toBe(true);
    expect(second?.request(launch(["b"]))).toBe(false);

    first?.release();
  });

  it("is held when making its link says one is there", () => {
    const dir = mkdtempSync(join(tmpdir(), "single-instance-"));
    const lock = createSingleInstanceLock(
      () => dir,
      () => undefined,
      process.pid,
      (from, to) => {
        linkSync(from, to);
        throw Object.assign(new Error("made twice"), { code: "EEXIST" });
      },
    );

    expect(lock.request(launch(["a"]))).toBe(true);

    lock.release();
  });

  it("goes to one of two that ask at once after one died", async () => {
    for (let round = 0; round < 5; round++) {
      const dir = mkdtempSync(join(tmpdir(), "single-instance-"));
      writeFileSync(join(dir, LOCK), `${process.ppid} 1`);
      const at = String(Date.now() + 200);
      const racers = [1, 2].map(() =>
        Bun.spawn(
          [
            process.execPath,
            join(import.meta.dir, "single-instance-racer.fixture.ts"),
            dir,
            at,
          ],
          { stdin: "pipe", stdout: "pipe" },
        ),
      );

      const said = await Promise.all(
        racers.map(async ({ stdout }) => {
          const { value } = await stdout.getReader().read();
          return new TextDecoder().decode(value);
        }),
      );
      for (const racer of racers) {
        racer.stdin.end();
      }

      expect(said.sort()).toEqual(["got it", "no"]);
    }
  });
});
