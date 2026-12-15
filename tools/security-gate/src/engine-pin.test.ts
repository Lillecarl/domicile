import { describe, expect, it } from "bun:test";

import { enginePinFindings, PIN, VERSION } from "./engine-pin";

const held = (
  pin: { before?: string; after?: string },
  version: { before?: string; after?: string },
) =>
  enginePinFindings([
    { path: PIN, ...pin },
    { path: VERSION, ...version },
  ]).map(({ rule }) => rule);

const OLD = "# comment\n1111111111111111111111111111111111111111\n";
const NEW = "# comment\n2222222222222222222222222222222222222222\n";

describe("enginePinFindings", () => {
  it("passes a roll that raises the version", () => {
    expect(
      held(
        { after: NEW, before: OLD },
        { after: "161.0.8206.0\n", before: "160.0.8179.0\n" },
      ),
    ).toEqual([]);
  });

  it("compares versions by number, not text", () => {
    expect(
      held(
        { after: NEW, before: OLD },
        { after: "161.0.10000.0\n", before: "161.0.9999.0\n" },
      ),
    ).toEqual([]);
  });

  it("passes a change that leaves the pin alone", () => {
    expect(
      held(
        { after: OLD, before: OLD },
        { after: "1.0.0.0\n", before: "161.0.8206.0\n" },
      ),
    ).toEqual([]);
  });

  it("holds a pin back to an older version", () => {
    expect(
      held(
        { after: NEW, before: OLD },
        { after: "160.0.8179.0\n", before: "161.0.8206.0\n" },
      ),
    ).toEqual(["engine-pin"]);
  });

  it("holds a new pin at the same version", () => {
    expect(
      held(
        { after: NEW, before: OLD },
        { after: "161.0.8206.0\n", before: "161.0.8206.0\n" },
      ),
    ).toEqual(["engine-pin"]);
  });

  it("holds a version it can't read", () => {
    expect(
      held(
        { after: NEW, before: OLD },
        { after: "162.0.1.0 \n", before: "161.0.8206.0\n" },
      ),
    ).toEqual(["engine-pin"]);
    expect(held({ after: NEW, before: OLD }, {})).toEqual(["engine-pin"]);
  });

  it("holds a pin not written as comments and then one commit id", () => {
    const raised = { after: "162.0.0.0\n", before: "161.0.0.0\n" };
    for (const after of [
      "# c\n22222222222222222222\n22222222222222222222\n",
      `${NEW}# after\n`,
      NEW.replace("\n2", "\n 2"),
      `# c\n${"A".repeat(40)}\n`,
      NEW.slice(0, -1),
    ]) {
      expect(held({ after, before: OLD }, raised)).toEqual(["engine-pin"]);
    }
  });

  it("holds a pin removed or added", () => {
    expect(
      held({ before: OLD }, { after: "162.0.0.0\n", before: "161.0.0.0\n" }),
    ).toEqual(["engine-pin"]);
  });
});
