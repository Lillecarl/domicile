import { expect, test } from "bun:test";
import {
  WEBVIEW_PAGE_CHANGE_EVENT,
  WEBVIEW_ZOOM_CHANGE_EVENT,
} from "@domicile-desktop/sdk/webview-element";

import { standInForWindows } from "./stand-ins";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a webview shows its window's page in a frame, and follows it to a new one", async () => {
  const root = document.createElement("div");
  const { stop } = standInForWindows(root, {
    apps: {},
    pageOf: (window) => (window === "3" ? "/desk/faster" : undefined),
  });
  const view = document.createElement("webview");
  view.setAttribute("window", "3");
  root.append(view);
  await settle();

  expect(view.querySelector("iframe")?.getAttribute("src")).toBe(
    "/desk/faster",
  );
  view.setAttribute("src", "/desk/proof");
  await settle();
  expect(view.querySelector("iframe")?.getAttribute("src")).toBe("/desk/proof");
  stop();
});

test("a webview answers what the browser window asks of it, and says its zoom is read", async () => {
  const root = document.createElement("div");
  const { stop } = standInForWindows(root, {
    apps: {},
    pageOf: () => undefined,
  });
  const view = document.createElement("webview");
  let zoomSaid = false;
  view.addEventListener(WEBVIEW_ZOOM_CHANGE_EVENT, () => {
    zoomSaid = true;
  });
  root.append(view);
  await settle();

  const asked = view as unknown as { zoom: number; reload: () => void };
  expect(asked.zoom).toBe(1);
  expect(() => asked.reload()).not.toThrow();
  expect(zoomSaid).toBe(true);
  stop();
});

test("a webview says its page changed once its address names it", async () => {
  const root = document.createElement("div");
  const { stop } = standInForWindows(root, {
    apps: {},
    pageOf: () => "/desk/lighter",
  });
  const view = document.createElement("webview");
  const addresses: unknown[] = [];
  view.addEventListener(WEBVIEW_PAGE_CHANGE_EVENT, () => {
    addresses.push((view as unknown as { url: string }).url);
  });
  root.append(view);
  await settle();

  expect(addresses).toEqual(["/desk/lighter"]);
  stop();
});

test("an app shows the page standing in for it, and one with none shows nothing", async () => {
  const root = document.createElement("div");
  const { stop } = standInForWindows(root, {
    apps: { foot: "/desk/app/terminal" },
    pageOf: () => undefined,
  });
  const foot = document.createElement("app");
  foot.setAttribute("app-id", "foot");
  const other = document.createElement("app");
  other.setAttribute("app-id", "gimp");
  root.append(foot, other);
  await settle();

  expect(foot.querySelector("iframe")?.getAttribute("src")).toBe(
    "/desk/app/terminal",
  );
  expect(other.querySelector("iframe")).toBeNull();
  stop();
});

test("says when every frame's page has loaded", async () => {
  const root = document.createElement("div");
  const { framesLoaded, stop } = standInForWindows(root, {
    apps: { foot: "/desk/app/terminal" },
    pageOf: () => undefined,
  });
  const foot = document.createElement("app");
  foot.setAttribute("app-id", "foot");
  root.append(foot);
  await settle();
  let loaded = false;
  const done = framesLoaded().then(() => {
    loaded = true;
  });
  await settle();
  expect(loaded).toBe(false);

  foot.querySelector("iframe")?.dispatchEvent(new Event("load"));
  await done;
  expect(loaded).toBe(true);
  stop();
});

test("waits for every frame, not just the first", async () => {
  const root = document.createElement("div");
  const { framesLoaded, stop } = standInForWindows(root, {
    apps: { foot: "/desk/app/terminal", term: "/desk/app/terminal" },
    pageOf: () => undefined,
  });
  const [foot, term] = ["foot", "term"].map((id) => {
    const app = document.createElement("app");
    app.setAttribute("app-id", id);
    root.append(app);
    return app;
  });
  await settle();
  let loaded = false;
  const done = framesLoaded().then(() => {
    loaded = true;
  });
  foot?.querySelector("iframe")?.dispatchEvent(new Event("load"));
  await settle();
  expect(loaded).toBe(false);

  term?.querySelector("iframe")?.dispatchEvent(new Event("load"));
  await done;
  expect(loaded).toBe(true);
  stop();
});

test("doesn't wait for a window closed before its page loaded", async () => {
  const root = document.createElement("div");
  const { framesLoaded, stop } = standInForWindows(root, {
    apps: { foot: "/desk/app/terminal" },
    pageOf: () => undefined,
  });
  const foot = document.createElement("app");
  foot.setAttribute("app-id", "foot");
  root.append(foot);
  await settle();

  foot.remove();
  await framesLoaded();
  stop();
});

test("doesn't wait for a frame taken away before it loaded", async () => {
  const root = document.createElement("div");
  const { framesLoaded, stop } = standInForWindows(root, {
    apps: { foot: "/desk/app/terminal" },
    pageOf: () => undefined,
  });
  const foot = document.createElement("app");
  foot.setAttribute("app-id", "foot");
  root.append(foot);
  await settle();

  foot.setAttribute("app-id", "nothing");
  await framesLoaded();
  expect(foot.querySelector("iframe")).toBeNull();
  stop();
});

test("has nothing to wait for with no windows", async () => {
  const { framesLoaded, stop } = standInForWindows(
    document.createElement("div"),
    { apps: {}, pageOf: () => undefined },
  );
  await framesLoaded();
  stop();
});

test("still waits for a window that only moved", async () => {
  const root = document.createElement("div");
  const { framesLoaded, stop } = standInForWindows(root, {
    apps: { foot: "/desk/app/terminal" },
    pageOf: () => undefined,
  });
  const foot = document.createElement("app");
  foot.setAttribute("app-id", "foot");
  const tile = document.createElement("div");
  root.append(tile, foot);
  await settle();
  let loaded = false;
  const done = framesLoaded().then(() => {
    loaded = true;
  });

  tile.append(foot);
  await settle();
  expect(loaded).toBe(false);

  foot.querySelector("iframe")?.dispatchEvent(new Event("load"));
  await done;
  expect(loaded).toBe(true);
  stop();
});

test("a webview sent to another site shows why it can't, and still says where it was sent", async () => {
  const root = document.createElement("div");
  const { stop } = standInForWindows(root, {
    apps: {},
    pageOf: () => undefined,
  });
  const view = document.createElement("webview");
  view.setAttribute("src", "https://example.com/a?b=c");
  root.append(view);
  await settle();

  expect(view.querySelector("iframe")?.getAttribute("src")).toBe(
    "/desk/elsewhere?url=https%3A%2F%2Fexample.com%2Fa%3Fb%3Dc",
  );
  expect((view as Element & { url: string }).url).toBe(
    "https://example.com/a?b=c",
  );
  stop();
});

test("a webview on this site's own page shows it", async () => {
  const root = document.createElement("div");
  const { stop } = standInForWindows(root, {
    apps: {},
    pageOf: () => `${window.location.origin}/desk/build`,
  });
  const view = document.createElement("webview");
  view.setAttribute("window", "1");
  root.append(view);
  await settle();

  expect(view.querySelector("iframe")?.getAttribute("src")).toBe(
    `${window.location.origin}/desk/build`,
  );
  stop();
});

test("a webview sent to another site by an address without its scheme still shows why it can't", async () => {
  const happyDom = (
    window as unknown as { happyDOM: { setURL: (url: string) => void } }
  ).happyDOM;
  happyDom.setURL("https://domicile-desktop.com/");
  try {
    const root = document.createElement("div");
    const { stop } = standInForWindows(root, {
      apps: {},
      pageOf: () => undefined,
    });
    const view = document.createElement("webview");
    view.setAttribute("src", "//example.com/x");
    root.append(view);
    await settle();

    expect(view.querySelector("iframe")?.getAttribute("src")).toBe(
      "/desk/elsewhere?url=https%3A%2F%2Fexample.com%2Fx",
    );
    stop();
  } finally {
    happyDom.setURL("about:blank");
  }
});
