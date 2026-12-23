import { expect, test } from "bun:test";

import config from "../vercel.json";

test("Vercel deploys main and no other branch", () => {
  const rules = config.git.deploymentEnabled;
  expect(rules).toEqual({ "**": false, main: true });
});
