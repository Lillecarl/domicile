// The shell module guard-webview-page-focus.sh loads: every browser window
// the desk lists, in a `<webview window>` filling the page.
//
// Once the page has loaded, the module focuses the `<webview>`, so its guest
// has the focus, and then takes the focus back into the shell's own document
// with `window.focus()`. A press the shell handles outside every `<webview>`
// does the same, through FocusController::SetFocusedFrame. The control
// (`?control=1`) gives the guest the focus again instead, with `blur()` and
// `focus()` on the `<webview>`.
//
// Console lines, which the engine writes to its log:
//
//   GUARD shell-loaded           this module ran
//   GUARD window id=…            a browser window was drawn
//   GUARD guest-took-focus       the `<webview>` said its guest took focus
//                                (`domicile-guest-focus`)
//   GUARD focused-the-guest has-focus=…
//                                the `<webview>` was focused; whether the
//                                shell's document has the focus
//   GUARD after announced=… has-focus=…
//                                once the shell took the focus back (or, in
//                                the control, gave it to the guest again):
//                                how many `domicile-guest-focus` came since,
//                                and whether the shell's document has the
//                                focus
//
// The engine's document calls `HostShell` once the module loads.

export const HostShell = (root, desktop) => {
  const say = (what) => {
    console.log(`GUARD ${what}`);
  };
  const control = new URLSearchParams(location.search).get("control") === "1";
  const settle = () => new Promise((resolve) => setTimeout(resolve, 1000));

  let announced = 0;
  document.addEventListener("domicile-guest-focus", () => {
    announced += 1;
    say("guest-took-focus");
  });

  const run = async (view) => {
    view.focus();
    await settle();
    say(`focused-the-guest has-focus=${document.hasFocus()}`);
    announced = 0;
    if (control) {
      view.blur();
      view.focus();
    } else {
      window.focus();
    }
    await settle();
    say(`after announced=${announced} has-focus=${document.hasFocus()}`);
  };

  const drawn = new Set();
  desktop.addEventListener("browserwindowschanged", () => {
    for (const window of desktop.browserWindows ?? []) {
      if (drawn.has(window.id)) {
        continue;
      }
      drawn.add(window.id);
      // An explicit size: a replaced element with `auto` size takes its
      // intrinsic 300x150. `window` is set before attaching, since the element
      // reads it once, on asking for a guest.
      const view = document.createElement("webview");
      view.style.position = "absolute";
      view.style.inset = "0";
      view.style.inlineSize = "100%";
      view.style.blockSize = "100%";
      view.style.border = "0";
      view.setAttribute("window", window.id);
      let started = false;
      view.addEventListener("domicile-loading-change", () => {
        if (!started && !view.loading && view.url !== "") {
          started = true;
          run(view).catch((error) => say(`threw ${error}`));
        }
      });
      root.append(view);
      say(`window id=${window.id}`);
    }
  });

  say("shell-loaded");
};
