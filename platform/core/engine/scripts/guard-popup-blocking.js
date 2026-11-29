// The shell for guard-popup-blocking.sh. It opens a browser window in each
// profile the guard names, at `?page=` with `?as=` the profile, and draws
// every browser window the desk lists, the ones the pages open too, in its
// own <webview window>, side by side.
//
// - `?page=` is the page's address, without its query.
// - `?profiles=` is the profiles, comma-separated.
//
// Each view is in a cell of its own in a fixed grid, so a window opened
// later never moves one drawn before it, and the guard can click it.
//
// Once a view lists what popup blocking stopped, it logs the list and opens
// one after all, as the address bar's chip does: the one opened without a
// click once both of the load's windows are listed, or the first popunder or
// tab-under, which goes where the page tried to. Before that one, it logs
// where the page's window is: the engine lists a navigation it stopped once
// it canceled it, so the page staying is read then, not after a wait.
//
//   GUARD shell-loaded                   this module ran
//   GUARD target as=ID x=X y=Y           the middle of profile ID's page, in
//                                        the shell's CSS pixels, for
//                                        `popunder` and `tabunder`
//   GUARD hid as=tabunder                the tab-under's page is hidden, once
//                                        the window it opened is listed, as
//                                        a tab behind it
//   GUARD blocked as=ID reasons=R,R      what view ID's page lists, oldest
//                                        first, each by its reason
//   GUARD stayed as=ID url=URL           where view ID's window was when its
//                                        popunder or tab-under was listed
//   GUARD open-blocked as=ID             it opened view ID's one
//
// ID is the profile, read from the `as` of the blocked window's address. The
// pages log what they found themselves; see guard-popup-blocking-server.py.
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
      throw new Error(`guard-popup-blocking: ?${name}= is required`);
    } else {
      return value;
    }
  };

  const host = desktop;
  if (host === null || host === undefined) {
    throw new Error(
      "guard-popup-blocking: no desktop was handed to Shell, so this " +
        "document was not served by the forked engine",
    );
  }

  const parameters = new URLSearchParams(location.search);
  const page = required(parameters, "page");
  const profiles = required(parameters, "profiles").split(",");

  // Four columns of a quarter of the window, rows of a quarter of its height.
  const CELL_WIDTH = Math.floor(innerWidth / 4);
  const CELL_HEIGHT = Math.floor(innerHeight / 4);
  document.body.style.margin = "0";
  document.body.style.display = "grid";
  document.body.style.gridTemplateColumns = `repeat(4, ${CELL_WIDTH}px)`;
  document.body.style.gridAutoRows = `${CELL_HEIGHT}px`;

  // The profile a blocked window's address names.
  const profileOf = (url) => {
    try {
      return new URL(url).searchParams.get("as") ?? "unknown";
    } catch {
      return "unknown";
    }
  };

  // Each blocked popup opened already, by its view and id: the engine reports
  // the list again once one is taken from it.
  const openedAlready = new Set();
  const listed = new WeakMap();

  const followBlocked = (view) => {
    view.addEventListener("domicile-site-privacy-change", () => {
      const popups = view.blockedPopups();
      if (popups.length === 0) {
        return;
      }
      const as = profileOf(popups[0].url);
      const reasons = popups.map(({ reason }) => reason).join(",");
      if (listed.get(view) !== reasons) {
        listed.set(view, reasons);
        say(`blocked as=${as} reasons=${reasons}`);
      }
      const went = popups.find(
        ({ reason }) => reason === "popunder" || reason === "tabUnder",
      );
      const noClick = popups.find(({ reason }) => reason === "noClick");
      // Both windows are opened as the page loads, so open the no-click one
      // only once the list has the other too: the guard reads both.
      const chosen =
        went ?? (noClick !== undefined && popups.length >= 2 ? noClick : null);
      if (chosen === null) {
        return;
      }
      const key = `${as}/${chosen.id}`;
      if (!openedAlready.has(key)) {
        openedAlready.add(key);
        if (chosen === went) {
          const id = [...views].find(([, each]) => each === view)?.[0];
          const window = (host.browserWindows ?? []).find((w) => w.id === id);
          say(`stayed as=${as} url=${window?.url ?? "unknown"}`);
        }
        say(`open-blocked as=${as}`);
        view.openBlockedPopup(chosen.id);
      }
    });
  };

  // A <webview> for window `id`, filling the next cell. `window` is set
  // before the element enters the document, when it asks for its page.
  const views = new Map();
  const draw = (id) => {
    const cell = document.createElement("div");
    const view = document.createElement("webview");
    view.style.inlineSize = "100%";
    view.style.blockSize = "100%";
    view.style.border = "0";
    view.setAttribute("window", id);
    followBlocked(view);
    cell.append(view);
    document.body.append(cell);
    views.set(id, view);
  };

  // The pages the guard clicks, once each is drawn, and the tab-under's page
  // hidden once the window it opened is listed.
  const targeted = new Set();
  let hid = false;
  const follow = () => {
    for (const window of host.browserWindows ?? []) {
      const url = window.url ?? "";
      const view = views.get(window.id);
      const target = url.match(/\/page\?as=(popunder|tabunder)$/u);
      if (target !== null && view !== undefined && !targeted.has(target[1])) {
        targeted.add(target[1]);
        const box = view.parentElement.getBoundingClientRect();
        say(
          `target as=${target[1]} x=${Math.round(box.left + box.width / 2)} ` +
            `y=${Math.round(box.top + box.height / 2)}`,
        );
      }
      if (!hid && url.includes("what=tabunder-win")) {
        for (const [id, each] of views) {
          const of = (host.browserWindows ?? []).find((w) => w.id === id);
          if (of && /\/page\?as=tabunder$/u.test(of.url ?? "")) {
            hid = true;
            each.style.display = "none";
            say("hid as=tabunder");
          }
        }
      }
    }
  };

  // Opens the windows once the first window list has come (it is empty) and
  // the desk's profiles name every one the guard asked for, as
  // guard-browser-protections.js does.
  let windowsListed = false;
  let opened = false;
  const open = () => {
    const known = new Set((host.browserProfiles ?? []).map(({ id }) => id));
    if (opened || !windowsListed || !profiles.every((id) => known.has(id))) {
      return;
    }
    opened = true;
    say(`profiles-known ${[...known].join(",")}`);
    for (const profile of profiles) {
      host.openBrowserWindow(`${page}?as=${profile}`, undefined, profile);
    }
  };
  host.addEventListener("browserprofileschanged", open);
  const drawn = new Set();
  host.addEventListener("browserwindowschanged", () => {
    windowsListed = true;
    open();
    for (const window of host.browserWindows ?? []) {
      if (!drawn.has(window.id)) {
        drawn.add(window.id);
        draw(window.id);
      }
    }
    follow();
  });
  open();

  say("shell-loaded");
};
