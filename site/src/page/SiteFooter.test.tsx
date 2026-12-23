import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { SiteFooter } from "./SiteFooter";

test("every footer links the privacy policy and the terms", () => {
  const html = renderToStaticMarkup(<SiteFooter links={[]}>Hi</SiteFooter>);
  expect(html).toContain('href="/privacy"');
  expect(html).toContain('href="/terms"');
});

test("every footer links both chats", () => {
  const html = renderToStaticMarkup(<SiteFooter links={[]}>Hi</SiteFooter>);
  expect(html).toContain("https://matrix.to/");
  expect(html).toContain('href="https://discord.gg/bpsu8DpBVc"');
});

test("every footer links the work in progress", () => {
  const html = renderToStaticMarkup(<SiteFooter links={[]}>Hi</SiteFooter>);
  expect(html).toContain('href="https://work.domicile-desktop.com/"');
});
