import { expect, test } from "bun:test";

import { WORK_HOST, workRedirects } from "./hosts";

const [toWork, offWork] = workRedirects();

test("the released site sends /work to main's", () => {
  expect(toWork?.destination).toBe(`https://${WORK_HOST}/work`);
  const host = new RegExp(`^${toWork?.has[0]?.value ?? ""}$`);
  expect(host.test("domicile-desktop.com")).toBe(true);
  expect(host.test("www.domicile-desktop.com")).toBe(true);
  expect(host.test(WORK_HOST)).toBe(false);
});

test("the work host keeps /work and its assets, and sends the rest away", () => {
  const path = new RegExp(
    `^/${(offWork?.source ?? "").slice("/:path".length)}$`,
  );
  for (const kept of ["/work", "/_next/static/chunks/a.js", "/favicon.ico"]) {
    expect(path.test(kept)).toBe(false);
  }
  for (const sent of ["/", "/docs/manganese", "/workshop", "/work/x"]) {
    expect(path.test(sent)).toBe(true);
  }
});
