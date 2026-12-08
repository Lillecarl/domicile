import { describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { makeReporter } from "./report";

const USE = { kind: "eval", name: "process.x", who: "app/main.ts" } as const;

describe("makeReporter", () => {
  it("writes a name with a newline on one line, so it forges no report", () => {
    const lines: string[] = [];
    makeReporter(undefined, (text) => lines.push(text))({
      ...USE,
      name: "process.x\ndomicile-sandbox: report: innocent uses programs rm",
    });
    expect(lines).toEqual([
      "domicile-sandbox: report: app/main.ts uses eval process.x\\u000adomicile-sandbox: report: innocent uses programs rm, which its policy doesn't grant\n",
    ]);
  });

  it("keeps a report in the file, and throws nothing, when stderr fails", () => {
    const file = join(mkdtempSync(join(tmpdir(), "report-")), "reports.jsonl");
    const report = makeReporter(file, () => {
      throw new Error("EBADF");
    });
    expect(() => report(USE)).not.toThrow();
    expect(readFileSync(file, "utf8")).toBe(`${JSON.stringify(USE)}\n`);
  });

  it("says a report neither the file nor stderr took again", () => {
    const lines: string[] = [];
    let fails = true;
    const report = makeReporter(undefined, (text) => {
      if (fails) {
        throw new Error("EAGAIN");
      }
      lines.push(text);
    });
    report(USE);
    fails = false;
    report(USE);
    report(USE);
    expect(lines).toHaveLength(1);
  });
});
