import { expect, it } from "bun:test";

import { changedContents } from "./changed-contents";

it("reads a file whose name git would take for a pathspec", async () => {
  const run = (args: readonly string[]): Promise<string> => {
    switch (args[1]) {
      case "merge-base":
        return Promise.resolve("base\n");
      case "show":
        return Promise.resolve(`text of ${args[2] ?? ""}`);
      default:
        // Without the flag, git lists nothing for this name.
        return Promise.resolve(
          args[1] === "--literal-pathspecs" && args.includes("head")
            ? ":/warm.rs\0"
            : "",
        );
    }
  };
  expect(
    await changedContents("base", "head", [{ path: ":/warm.rs" }], run),
  ).toEqual([{ after: "text of head::/warm.rs", path: ":/warm.rs" }]);
});
