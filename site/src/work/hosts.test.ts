import { expect, test } from "bun:test";

import { WORK_URL, workRedirects } from "./hosts";

test("old /work links go to the work site", () => {
  expect(workRedirects()).toEqual([
    { destination: WORK_URL, permanent: true, source: "/work" },
  ]);
  expect(WORK_URL).toBe("https://work.domicile-desktop.com/");
});
