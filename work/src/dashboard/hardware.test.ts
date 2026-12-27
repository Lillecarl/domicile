import { expect, test } from "bun:test";

import { addHardware, parseHardware } from "./hardware";

const BODY =
  "Computers.\n\n- **desk**: A tower\n- **lyra** (default): Framework 13\n\nfooter";

test("lists the default first", () => {
  expect(parseHardware(BODY)).toEqual([
    { name: "lyra", spec: "Framework 13" },
    { name: "desk", spec: "A tower" },
  ]);
});

test("adds one after the others", () => {
  const body = addHardware(BODY, {
    name: "lyra, docked",
    spec: "Two\nscreens",
  });
  expect(body).toBe(
    BODY.replace("13\n", "13\n- **lyra, docked**: Two screens\n"),
  );
  expect(addHardware(BODY, { name: "desk", spec: "Another" })).toBeUndefined();
});
