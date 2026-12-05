// The shell the focus-order guards drive: a native window `term` and a
// browser window side by side, nothing else.
//
//   `<app app-id="term">`  0,0 400x200; its client drew 400x200, so a point
//                          on it is the same point on the client
//   `<webview>`            500,0 500x400, showing `?src=`
//
// The shell routes nothing itself: the engine sends what lands on `term` to
// its client and forwards the keys this document hears to the window that has
// the keyboard.
//
// Console lines, which the engine writes to its log:
//
//   GUARD ready               `term` is on the desk and the page has loaded
//   GUARD keydown <code>      a key reached this document
//   GUARD focusin <element>   an element of this document took the focus
//   GUARD closed              the driver took the `<webview>` off the page
//   GUARD field-keydown       a key reached the shell's text field
//   GUARD locked <bool>       the desk's lock changed
//
// `?round=1` puts the `<webview>` in a tile with rounded corners, as a real
// shell does (domicile-svelte's `.tile`). A rounded clip makes the router ask
// this renderer which widget a press in the page hit, so the press waits on
// this renderer. `window.busyFor(ms)` keeps this renderer busy for `ms` from
// its next task, so that answer comes late.
//
// Under `term`, the shell's chrome at y 600, 40 high: a plain button at x 0,
// a button inside a focusable toolbar at x 150 and a text field at x 300, each
// 100 wide.
//
// Over them, as a shell draws a menu over its windows, two plain buttons: one
// at 250,120 100x50 over `term`, one at 300,600 40x40 over the field's left
// end.
//
// Beside them, two buttons that open a popup, as a bar's extension buttons do:
// one marked `domicile-focus="takes"` at 450,600 and one plain at 560,600,
// each 100x40. A click on either shows the popup's text field at 450,660
// 200x40, takes the keyboard with `focusChrome()` and focuses the field, as
// domicile-svelte's `Popup.svelte` does.
//
//   GUARD popup-keydown       a key reached the popup's field
//
// Below them, a taskbar entry for `term` at 0,700 100x40. A click on it gives
// `term` the keyboard with `focusApp("term")`, as a shell's taskbar does.
//
// `?chords=1` grabs two chords for the desktop, as a shell's bindings do:
// `Alt+a` `whileInhibited`, its way back from a VM viewer, and `Ctrl+a`
// plain.
//
//   GUARD shortcut <chord>    a grabbed chord fired on this document
//
// The engine's document calls `HostShell` once the module loads.

export const HostShell = (_root, desktop) => {
  if (desktop === null || desktop === undefined) {
    throw new Error(
      "guard-focus-order: no desktop was handed to Shell, so this document" +
        " was not served by the forked engine",
    );
  }
  const parameters = new URLSearchParams(location.search);
  const source = parameters.get("src");
  const busy = Number(parameters.get("busy") ?? "300");
  const round = parameters.get("round") === "1";
  const chords = parameters.get("chords") === "1";
  if (source === null) {
    throw new Error("guard-focus-order: ?src= is required");
  }
  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  const term = document.createElement("app");
  term.setAttribute("app-id", "term");
  Object.assign(term.style, {
    background: "#336",
    blockSize: "200px",
    inlineSize: "400px",
    insetBlockStart: "0",
    insetInlineStart: "0",
    margin: "0",
    position: "fixed",
  });

  // An explicit size: a replaced element with `auto` size takes its intrinsic
  // 300x150.
  const view = document.createElement("webview");
  const place = {
    blockSize: "400px",
    border: "0",
    inlineSize: "500px",
    insetBlockStart: "0",
    insetInlineStart: "500px",
    margin: "0",
    position: "fixed",
  };
  let tile = view;
  if (round) {
    tile = document.createElement("div");
    Object.assign(tile.style, place, { borderRadius: "8px", overflow: "hidden" });
    Object.assign(view.style, { blockSize: "100%", border: "0", inlineSize: "100%" });
    tile.append(view);
  } else {
    Object.assign(view.style, place);
  }

  // A busy shell: its renderer answers a press on `term` `?busy=` ms late
  // (300 when not given). A key the driver writes right after the press then
  // reaches the browser before the renderer has handled the press, as on a
  // loaded machine. With 0 the renderer answers between two DevTools commands,
  // and no key races it. A design that cannot race passes at every delay.
  term.addEventListener(
    "pointerdown",
    () => {
      const until = performance.now() + busy;
      while (performance.now() < until) {
        // Busy on purpose: a timer would give the renderer back.
      }
    },
    { capture: true },
  );

  document.addEventListener("keydown", (event) => {
    say(`keydown ${event.code}`);
  });
  if (chords) {
    desktop.grabShortcut("Alt+a", true);
    desktop.grabShortcut("Ctrl+a");
    desktop.addEventListener("shortcut", (event) => {
      say(`shortcut ${event.chord}`);
    });
  }
  document.addEventListener("focusin", (event) => {
    say(`focusin ${event.target.localName}`);
  });
  // So a quiet run proves the shell heard each press, not that none landed.
  document.addEventListener(
    "pointerdown",
    (event) => {
      say(`pressed ${event.target.localName}`);
    },
    { capture: true },
  );
  window.busyFor = (ms) => {
    setTimeout(() => {
      const until = performance.now() + ms;
      while (performance.now() < until) {
        // Busy on purpose, as on `term` above.
      }
    });
  };
  // The driver locks the desk through the page, as a shell's lock button does.
  window.lockDesk = () => {
    desktop.lock();
  };
  desktop.addEventListener("lockedchanged", () => {
    say(`locked ${desktop.locked}`);
  });
  // The driver closes the window through the page, as a shell does when its
  // close button is pressed, but with no press: a press on the shell moves
  // the keyboard on its own.
  window.closeBrowserWindow = () => {
    view.remove();
    say("closed");
  };
  // The shell takes `term`'s <app> off the page with the window still open,
  // as a shell does when it switches workspace, with no press.
  window.removeTerm = () => {
    term.remove();
    say("removed");
  };
  // The shell says a press on its text field is for `term` after all, so
  // `term` keeps the keyboard.
  window.keepTerm = () => {
    term.addEventListener("domicile-focus-release-requested", (event) => event.preventDefault());
    say("keeping");
  };

  let loaded = false;
  let said = false;
  const ready = () => {
    const ids = desktop.windows.map((window) => window.appId);
    if (!said && loaded && ids.includes("term")) {
      said = true;
      say("ready");
    }
  };
  view.addEventListener("domicile-loading-change", () => {
    if (!view.loading && view.url !== "") {
      loaded = true;
      ready();
    }
  });
  desktop.addEventListener("windowschanged", ready);

  // The shell's chrome, under `term`: a plain button, a button inside a
  // focusable toolbar, and a text field. No handler cancels a press.
  const at = (element, left) => {
    Object.assign(element.style, {
      blockSize: "40px",
      inlineSize: "100px",
      insetBlockStart: "600px",
      insetInlineStart: `${left}px`,
      margin: "0",
      padding: "0",
      position: "fixed",
    });
    return element;
  };
  const button = at(document.createElement("button"), 0);
  button.textContent = "plain";
  const toolbar = at(document.createElement("div"), 150);
  toolbar.tabIndex = -1;
  toolbar.setAttribute("role", "toolbar");
  const inner = document.createElement("button");
  inner.textContent = "in a toolbar";
  Object.assign(inner.style, { blockSize: "100%", inlineSize: "100%" });
  toolbar.append(inner);
  const field = at(document.createElement("input"), 300);
  // DevTools keys carry no text, so the field counts keys, not its value.
  field.addEventListener("keydown", () => {
    say("field-keydown");
  });

  const over = (left, top, width, height) => {
    const cover = document.createElement("button");
    cover.textContent = "over";
    Object.assign(cover.style, {
      blockSize: `${height}px`,
      inlineSize: `${width}px`,
      insetBlockStart: `${top}px`,
      insetInlineStart: `${left}px`,
      margin: "0",
      padding: "0",
      position: "fixed",
      zIndex: "1",
    });
    return cover;
  };

  const popup = document.createElement("input");
  Object.assign(popup.style, {
    blockSize: "40px",
    display: "none",
    inlineSize: "200px",
    insetBlockStart: "660px",
    insetInlineStart: "450px",
    margin: "0",
    padding: "0",
    position: "fixed",
  });
  popup.addEventListener("keydown", () => {
    say("popup-keydown");
  });
  const opener = (left, marked) => {
    const trigger = at(document.createElement("button"), left);
    trigger.textContent = marked ? "popup, marked" : "popup";
    if (marked) {
      trigger.setAttribute("domicile-focus", "takes");
    }
    trigger.addEventListener("click", () => {
      popup.style.display = "block";
      desktop.focusChrome();
      popup.focus();
    });
    return trigger;
  };

  const entry = at(document.createElement("button"), 0);
  entry.textContent = "term";
  entry.style.insetBlockStart = "700px";
  entry.addEventListener("click", () => {
    say("asked term");
    desktop.focusApp("term");
  });

  document.body.style.margin = "0";
  document.body.append(
    term,
    tile,
    button,
    toolbar,
    field,
    over(250, 120, 100, 50),
    over(300, 600, 40, 40),
    opener(450, true),
    opener(560, false),
    popup,
    entry,
  );
  view.setAttribute("src", source);
  ready();
};
