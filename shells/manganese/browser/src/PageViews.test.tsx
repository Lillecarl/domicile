import { describe, expect, it } from "bun:test";
import { FakeDesktop } from "@domicile-desktop/sdk/fake-desktop";
import {
  WEBVIEW_GUEST_FOCUS_EVENT,
  WEBVIEW_PAGE_FULLSCREEN_CHANGE_EVENT,
} from "@domicile-desktop/sdk/webview-element";
import { act, render } from "@testing-library/react";

import { PageViews } from "./PageViews";

/** The `<webview>`s drawn, by their `window` attribute. */
const drawn = (container: HTMLElement) =>
  new Map(
    [...container.querySelectorAll("webview")].map((view) => [
      view.getAttribute("window"),
      view,
    ]),
  );

describe("PageViews", () => {
  it("draws the window's views where the app put them, bottom first", () => {
    const fake = new FakeDesktop();
    fake.openBrowser("app://claude/", { isApp: true });
    fake.openBrowser("app://claude/chat", {
      height: 500,
      parent: "1",
      width: 800,
      x: 10,
      y: 20,
    });
    fake.openBrowser("app://claude/find", {
      height: 40,
      parent: "1",
      width: 200,
      x: 600,
      y: 0,
    });

    const { container } = render(
      <PageViews
        domicile={fake.domicile}
        fullscreen={false}
        onPageFullscreen={() => undefined}
        onReach={() => undefined}
        unclickable={false}
        window="1"
      />,
    );

    const views = drawn(container);
    expect([...views.keys()]).toEqual(["2", "3"]);
    const chat = views.get("2");
    expect(chat?.style.insetInlineStart).toBe("10px");
    expect(chat?.style.insetBlockStart).toBe("20px");
    expect(chat?.style.inlineSize).toBe("800px");
    expect(chat?.style.blockSize).toBe("500px");
    expect(chat?.style.visibility).toBe("");
  });

  it("draws only this window's views", () => {
    const fake = new FakeDesktop();
    fake.openBrowser("app://claude/", { isApp: true });
    fake.openBrowser("app://slack/", { isApp: true });
    fake.openBrowser("app://slack/view", { parent: "2" });

    const { container } = render(
      <PageViews
        domicile={fake.domicile}
        fullscreen={false}
        onPageFullscreen={() => undefined}
        onReach={() => undefined}
        unclickable={false}
        window="1"
      />,
    );

    expect(drawn(container).size).toBe(0);
  });

  it("keeps a hidden view's page but does not show it", () => {
    const fake = new FakeDesktop();
    fake.openBrowser("app://claude/", { isApp: true });
    fake.openBrowser("app://claude/chat", { isHidden: true, parent: "1" });

    const { container } = render(
      <PageViews
        domicile={fake.domicile}
        fullscreen={false}
        onPageFullscreen={() => undefined}
        onReach={() => undefined}
        unclickable={false}
        window="1"
      />,
    );

    expect(drawn(container).get("2")?.style.visibility).toBe("hidden");
  });

  it("follows the views as the app moves them, keeping each view's element", () => {
    const fake = new FakeDesktop();
    fake.openBrowser("app://claude/", { isApp: true });
    fake.openBrowser("app://claude/chat", { parent: "1", width: 100 });
    const { container } = render(
      <PageViews
        domicile={fake.domicile}
        fullscreen={false}
        onPageFullscreen={() => undefined}
        onReach={() => undefined}
        unclickable={false}
        window="1"
      />,
    );
    const before = drawn(container).get("2");

    act(() => {
      fake.changeBrowser("2", { width: 300 });
    });

    const after = drawn(container).get("2");
    // The engine reads `window` once, at insertion: a new element would be
    // refused the page.
    expect(after).toBe(before);
    expect(after?.style.inlineSize).toBe("300px");
  });

  it("drops a view the app takes out", () => {
    const fake = new FakeDesktop();
    fake.openBrowser("app://claude/", { isApp: true });
    fake.openBrowser("app://claude/chat", { parent: "1" });
    const { container } = render(
      <PageViews
        domicile={fake.domicile}
        fullscreen={false}
        onPageFullscreen={() => undefined}
        onReach={() => undefined}
        unclickable={false}
        window="1"
      />,
    );

    act(() => {
      fake.closeBrowser("2");
    });

    expect(drawn(container).size).toBe(0);
  });

  it("reports a click in a view as a reach, unless nothing can click it", () => {
    const fake = new FakeDesktop();
    fake.openBrowser("app://claude/", { isApp: true });
    fake.openBrowser("app://claude/chat", { parent: "1" });
    let reaches = 0;
    const onReach = () => {
      reaches += 1;
    };
    const { container, rerender } = render(
      <PageViews
        domicile={fake.domicile}
        fullscreen={false}
        onPageFullscreen={() => undefined}
        onReach={onReach}
        unclickable={false}
        window="1"
      />,
    );

    drawn(container)
      .get("2")
      ?.dispatchEvent(new Event(WEBVIEW_GUEST_FOCUS_EVENT));
    expect(reaches).toBe(1);

    rerender(
      <PageViews
        domicile={fake.domicile}
        fullscreen={false}
        onPageFullscreen={() => undefined}
        onReach={onReach}
        unclickable={true}
        window="1"
      />,
    );
    drawn(container)
      .get("2")
      ?.dispatchEvent(new Event(WEBVIEW_GUEST_FOCUS_EVENT));
    expect(reaches).toBe(1);
  });

  describe("a view whose page goes fullscreen", () => {
    const setUp = () => {
      const fake = new FakeDesktop();
      fake.openBrowser("app://notes/", { isApp: true });
      fake.openBrowser("https://video.example/", {
        height: 200,
        parent: "1",
        width: 300,
        x: 27,
        y: 176,
      });
      fake.openBrowser("app://notes/find", { parent: "1" });
      const reports: boolean[] = [];
      const views = (fullscreen: boolean) => (
        <PageViews
          domicile={fake.domicile}
          fullscreen={fullscreen}
          onPageFullscreen={(filled) => {
            reports.push(filled);
          }}
          onReach={() => undefined}
          unclickable={false}
          window="1"
        />
      );
      const { container, rerender } = render(views(false));
      const video = drawn(container).get("2");
      if (video === undefined) {
        throw new Error("the video's view is not drawn");
      }
      const becomes = (pageFullscreen: boolean) => {
        Object.defineProperty(video, "pageFullscreen", {
          configurable: true,
          value: pageFullscreen,
        });
        act(() => {
          video.dispatchEvent(new Event(WEBVIEW_PAGE_FULLSCREEN_CHANGE_EVENT));
        });
      };
      let exits = 0;
      video.exitPageFullscreen = () => {
        exits += 1;
      };
      return {
        becomes,
        exits: () => exits,
        fake,
        fills: (fullscreen: boolean) => {
          rerender(views(fullscreen));
        },
        find: () => drawn(container).get("3"),
        reports,
        video,
      };
    };

    it("fills the window alone until it leaves, where the app put it", () => {
      const { becomes, find, reports, video } = setUp();
      // Nothing yet, as the window may be fullscreen by its own page.
      expect(reports).toEqual([]);

      becomes(true);
      expect(reports).toEqual([true]);
      expect(video.style.insetBlockStart).toBe("0");
      expect(video.style.insetInlineStart).toBe("0");
      expect(video.style.inlineSize).toBe("100%");
      expect(video.style.blockSize).toBe("100%");
      expect(find()?.style.visibility).toBe("hidden");

      becomes(false);
      expect(reports).toEqual([true, false]);
      expect(video.style.insetBlockStart).toBe("176px");
      expect(video.style.inlineSize).toBe("300px");
      expect(find()?.style.visibility).toBe("");
    });

    it("leaves as the window does", () => {
      const { becomes, exits, fills } = setUp();
      becomes(true);
      fills(true);

      fills(false);

      expect(exits()).toBe(1);
    });

    it("gives the screen back as the app closes it", () => {
      const { becomes, fake, find, reports } = setUp();
      becomes(true);

      act(() => {
        fake.closeBrowser("2");
      });

      expect(reports).toEqual([true, false]);
      expect(find()?.style.visibility).toBe("");
    });
  });
});
