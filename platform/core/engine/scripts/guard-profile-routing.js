// The shell for guard-profile-routing.sh. It opens one browser window at
// `?from=`, draws it in a <webview window>, and once the page shows, takes it
// to `?to=` as the address bar does, by setting the element's `src`. Then it
// does the same with a window at `?from=` for each path beside `?to=` that
// shows no page: `file`, a download, and `nothing`, a 204. Each such window's
// page has the path's name as its `?as=`.
//
// - `?settle=` is the ms between the first page showing and the navigation,
//   and between the navigation and saying settled.
//
// With `?slow=`, once settled, it takes the window there, and `?settle=` ms
// after that moved the window to another profile, back to `?from=`.
//
// It logs to the console, which the engine writes to its log:
//
//   GUARD shell-loaded     this module ran
//   GUARD attached         the <webview> reported its first page
//   GUARD navigated        the shell set `src` to `?to=`
//   GUARD profile=ID       the first window's profile, as the list says, on
//                          every change of it
//   GUARD settled          `?settle=` ms after navigating
//   GUARD left-slow        `?settle=` ms after going back to `?from=`
//
// The page logs where it is and its visibility itself; see
// guard-profile-routing-server.py.
//
// Everything is inside `HostShell`, which Domicile's document calls once the
// module loads.

export const HostShell = (_root, desktop) => {
  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  /**
   * Reads a required query parameter. A default would make a misinvoked guard
   * measure the wrong thing.
   */
  const required = (parameters, name) => {
    const value = parameters.get(name);
    if (value === null) {
      throw new Error(`guard-profile-routing: ?${name}= is required`);
    } else {
      return value;
    }
  };

  const host = desktop;
  if (host === null || host === undefined) {
    throw new Error(
      "guard-profile-routing: no desktop was handed to Shell, so this " +
        "document was not served by the forked engine",
    );
  }

  const parameters = new URLSearchParams(location.search);
  const from = required(parameters, "from");
  const to = required(parameters, "to");
  const slow = parameters.get("slow");
  const settle = Number(required(parameters, "settle"));

  document.body.style.margin = "0";

  // Takes the window to `url`, as the address bar does.
  const go = (view, url) => {
    view.src = url;
  };

  // Runs once, as the first window's profile next changes.
  let moved = null;

  // `slow` answers nothing, so its page is still on its way as the window
  // leaves for `from`. Resolves `settle` ms after it left.
  const leaveSlow = (view) =>
    new Promise((resolve) => {
      moved = () => {
        setTimeout(() => {
          go(view, from);
          setTimeout(() => {
            say("left-slow");
            resolve();
          }, settle);
        }, settle);
      };
      go(view, slow);
    });

  // Where each window opens, and where it is then taken.
  const [first, ...rest] = [
    { from, to },
    ...["file", "nothing"].map((name) => ({
      from: `${from}?as=${name}`,
      to: new URL(name, to).href,
    })),
  ];

  // A full-size <webview> for window `id`. `window` is set before the element
  // enters the document, when it asks for its page. Resolves with the element
  // `settle` ms after the window is taken to `to`.
  const draw = (id, to) =>
    new Promise((resolve) => {
      const view = document.createElement("webview");
      view.style.position = "absolute";
      view.style.inset = "0";
      view.style.inlineSize = "100%";
      view.style.blockSize = "100%";
      view.style.border = "0";
      view.setAttribute("window", id);
      // The first report is the window's first page showing. The browser logs
      // each attach, which is how the guard counts the replacement's.
      let navigated = false;
      view.addEventListener("domicile-page-change", () => {
        if (!navigated) {
          navigated = true;
          say("attached");
          setTimeout(() => {
            go(view, to);
            say("navigated");
            setTimeout(() => {
              say("settled");
              resolve(view);
            }, settle);
          }, settle);
        }
      });
      document.body.append(view);
    });

  // The first list is empty, so this opens the first window; a later one holds
  // it. Each window after opens once the one before settled, and the first left
  // `slow`.
  let listed = false;
  let opening = first;
  const open = () => {
    host.openBrowserWindow(opening.from);
  };
  let profile = null;
  const drawn = new Set();
  host.addEventListener("browserwindowschanged", () => {
    const windows = host.browserWindows ?? [];
    if (!listed) {
      listed = true;
      if (windows.length === 0) {
        open();
      }
    }
    for (const { id } of windows) {
      if (!drawn.has(id)) {
        drawn.add(id);
        const settled = draw(id, opening.to);
        const done =
          opening === first && slow !== null
            ? settled.then(leaveSlow)
            : settled;
        done.then(
          () => {
            opening = rest.shift();
            if (opening !== undefined) {
              open();
            }
          },
          (error) => say(`threw ${error}`),
        );
      }
    }
    const [firstId] = drawn;
    const shown = windows.find(({ id }) => id === firstId);
    if (shown !== undefined && shown.profile !== profile) {
      profile = shown.profile;
      say(`profile=${profile}`);
      const next = moved;
      moved = null;
      next?.();
    }
  });

  say("shell-loaded");
};
