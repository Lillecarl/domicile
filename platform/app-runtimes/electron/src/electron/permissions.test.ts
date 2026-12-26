import { describe, expect, it } from "bun:test";

import type {
  IncomingPermissionCheck,
  IncomingPermissionRequest,
  PermissionMessage,
} from "./permissions.ts";
import { createPermissions } from "./permissions.ts";

const setUp = () => {
  const sent: PermissionMessage[] = [];
  const permissions = createPermissions(
    (message) => sent.push(message),
    (window) => (window === 1 ? { id: 1 } : undefined),
    (window) => (window === 1 ? "persist:a" : undefined),
  );
  return { permissions, sent };
};

const check = (
  more: Partial<IncomingPermissionCheck> = {},
): IncomingPermissionCheck => ({
  embedding_origin: "https://a.test",
  requesting_origin: "https://b.test",
  session: "persist:a",
  window: 1,
  ...more,
});

const incoming = (
  more: Partial<IncomingPermissionRequest> = {},
): IncomingPermissionRequest => ({
  ask: 3,
  permission: "notifications",
  requesting_url: "https://a.test/",
  session: "",
  window: 1,
  ...more,
});

describe(createPermissions, () => {
  it("tells the engine when a session's request handler comes and goes", () => {
    const { permissions, sent } = setUp();
    const session = permissions.forSession("persist:a");

    session.setPermissionRequestHandler(() => undefined);
    session.setPermissionRequestHandler(null);

    expect(sent).toEqual([
      { handle: true, session: "persist:a", type: "permission_handler" },
      { handle: false, session: "persist:a", type: "permission_handler" },
    ]);
  });

  it("asks the handler and answers with what it says", () => {
    const { permissions, sent } = setUp();
    const heard: unknown[] = [];
    permissions
      .forSession("")
      .setPermissionRequestHandler(
        (webContents, permission, callback, details) => {
          heard.push([webContents, permission, details]);
          callback(permission === "media");
        },
      );
    sent.length = 0;

    permissions.hear(incoming());
    permissions.hear(
      incoming({
        ask: 4,
        media_types: ["video", "audio"],
        permission: "media",
      }),
    );

    expect(heard).toEqual([
      [{ id: 1 }, "notifications", { requestingUrl: "https://a.test/" }],
      [
        { id: 1 },
        "media",
        { mediaTypes: ["video", "audio"], requestingUrl: "https://a.test/" },
      ],
    ]);
    expect(sent).toEqual([
      { ask: 3, granted: false, type: "permission_answer" },
      { ask: 4, granted: true, type: "permission_answer" },
    ]);
  });

  it.each([
    [undefined, false],
    [null, false],
    [{}, true],
  ])(
    "reads %p from the handler as a boolean, as Electron does",
    (says, granted) => {
      const { permissions, sent } = setUp();
      permissions
        .forSession("")
        .setPermissionRequestHandler(
          (_, __, callback: (says: never) => void) => {
            callback(says as never);
          },
        );
      sent.length = 0;

      permissions.hear(incoming());

      expect(sent).toEqual([{ ask: 3, granted, type: "permission_answer" }]);
    },
  );

  it("answers once, and later calls of the callback change nothing", () => {
    const { permissions, sent } = setUp();
    let later: ((granted: boolean) => void) | undefined;
    permissions
      .forSession("")
      .setPermissionRequestHandler((_, __, callback) => {
        later = callback;
      });
    sent.length = 0;

    permissions.hear(incoming());
    expect(sent).toEqual([]);
    later?.(true);
    later?.(false);

    expect(sent).toEqual([
      { ask: 3, granted: true, type: "permission_answer" },
    ]);
  });

  it("gives a page no window made a null webContents", () => {
    const { permissions } = setUp();
    const heard: unknown[] = [];
    permissions
      .forSession("")
      .setPermissionRequestHandler((webContents, _, callback) => {
        heard.push(webContents);
        callback(true);
      });

    permissions.hear(incoming({ window: undefined }));
    permissions.hear(incoming({ ask: 4, window: 9 }));

    expect(heard).toEqual([null, null]);
  });

  it("denies a request its session no longer has a handler for", () => {
    const { permissions, sent } = setUp();
    const session = permissions.forSession("");
    session.setPermissionRequestHandler(() => undefined);
    session.setPermissionRequestHandler(null);
    sent.length = 0;

    permissions.hear(incoming());

    expect(sent).toEqual([
      { ask: 3, granted: false, type: "permission_answer" },
    ]);
  });

  it("denies the request when the handler throws, and lets the throw go", () => {
    const { permissions, sent } = setUp();
    permissions.forSession("").setPermissionRequestHandler(() => {
      throw new Error("the app's bug");
    });
    sent.length = 0;

    expect(() => permissions.hear(incoming())).toThrow("the app's bug");
    expect(sent).toEqual([
      { ask: 3, granted: false, type: "permission_answer" },
    ]);
  });

  it("tells the engine when a session's check handler comes and goes", () => {
    const { permissions, sent } = setUp();
    const session = permissions.forSession("persist:a");

    session.setPermissionCheckHandler(() => true);
    session.setPermissionCheckHandler(null);

    expect(sent).toEqual([
      { handle: true, session: "persist:a", type: "permission_check_handler" },
      { handle: false, session: "persist:a", type: "permission_check_handler" },
    ]);
  });

  it("asks the check handler about every check and sends what it granted", () => {
    const { permissions, sent } = setUp();
    const heard: unknown[] = [];
    permissions
      .forSession("persist:a")
      .setPermissionCheckHandler((webContents, permission, origin, details) => {
        heard.push([webContents, permission, origin, details]);
        return (
          permission === "notifications" ||
          (permission === "media" && details.mediaType === "audio")
        );
      });
    sent.length = 0;

    permissions.heardCheck(check());

    expect(sent).toEqual([
      {
        embedding_origin: "https://a.test",
        granted: ["media:audio", "notifications"],
        requesting_origin: "https://b.test",
        session: "persist:a",
        type: "permission_check_answers",
      },
    ]);
    // Origins as URLs, as Electron gives them.
    const details = {
      embeddingOrigin: "https://a.test/",
      isMainFrame: false,
      requestingUrl: "https://b.test/",
    };
    expect(heard).toContainEqual([
      { id: 1 },
      "notifications",
      "https://b.test/",
      details,
    ]);
    expect(heard).toContainEqual([
      { id: 1 },
      "media",
      "https://b.test/",
      { ...details, mediaType: "video", securityOrigin: "https://b.test/" },
    ]);
    expect(heard).toHaveLength(12);
  });

  it("answers nothing for an opaque origin, which the engine would refuse", () => {
    const { permissions, sent } = setUp();
    permissions.forSession("persist:a").setPermissionCheckHandler(() => true);
    sent.length = 0;

    permissions.heardCheck(check({ requesting_origin: "null" }));
    permissions.heardCheck(check({ embedding_origin: "null" }));

    expect(sent).toEqual([]);
  });

  it("answers nothing for a session whose check handler went", () => {
    const { permissions, sent } = setUp();
    const session = permissions.forSession("persist:a");
    session.setPermissionCheckHandler(() => true);
    session.setPermissionCheckHandler(null);
    sent.length = 0;

    permissions.heardCheck(check());

    expect(sent).toEqual([]);
  });

  it("denies a check whose handler throws, answers the rest, and lets the throw go", () => {
    const { permissions, sent } = setUp();
    permissions
      .forSession("persist:a")
      .setPermissionCheckHandler((_, permission) => {
        if (permission === "geolocation") {
          throw new Error("the app's bug");
        }
        return permission === "midi";
      });
    sent.length = 0;

    expect(() => permissions.heardCheck(check())).toThrow("the app's bug");
    expect(sent).toEqual([
      expect.objectContaining({
        granted: ["midi"],
        type: "permission_check_answers",
      }),
    ]);
  });

  it("answers a page's origin before it loads, when its session has a check handler", () => {
    const { permissions, sent } = setUp();
    permissions.navigating(1, "https://a.test/x");
    expect(sent).toEqual([]);
    permissions
      .forSession("persist:a")
      .setPermissionCheckHandler((_, permission) => permission === "midi");
    sent.length = 0;

    permissions.navigating(1, "https://a.test:443/x");
    // An origin a URL can't name waits for the page's check.
    permissions.navigating(1, "app://own/index.html");
    permissions.navigating(2, "https://a.test/x");

    expect(sent).toEqual([
      {
        embedding_origin: "https://a.test",
        granted: ["midi"],
        requesting_origin: "https://a.test",
        session: "persist:a",
        type: "permission_check_answers",
      },
    ]);
  });
});
