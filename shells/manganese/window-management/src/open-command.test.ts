import { describe, expect, it } from "bun:test";

import { pathArgument } from "./open-command";

describe(pathArgument, () => {
  it("names a path under home from the home, where programs start", () => {
    expect(pathArgument("Notes/today.org")).toBe("./Notes/today.org");
  });

  it("passes an absolute path through as itself", () => {
    expect(pathArgument("/etc/hosts")).toBe("/etc/hosts");
  });

  it("keeps a name that starts with a dash from reading as an option", () => {
    expect(pathArgument("-rf")).toBe("./-rf");
  });
});
