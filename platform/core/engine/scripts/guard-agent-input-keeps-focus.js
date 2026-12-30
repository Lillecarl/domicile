// The shell module guard-agent-input-keeps-focus.sh loads: the user's text
// field in a strip at the top, focused, and every browser window the desk
// lists in a `<webview window>` under it.
//
// The guard types into the browser window as an agent does, through
// `devtools <window>`, and asks whether the user's field kept the focus.
//
// Console lines, which the engine writes to its log:
//
//   GUARD shell-loaded           this module ran, and the field has focus
//   GUARD window id=…            a browser window was drawn
//   GUARD user-input value=…     something typed into the user's field
//   GUARD user-pressed           the user's own press reached their field.
//                                guard-agent-popup.sh reads it.
//   GUARD window-reached         a browser window's page took the focus
//                                (`domicile-guest-focus`), which is what a
//                                shell raises and focuses a window on
//   GUARD key-delivered          a browser window's `<webview>` heard a key
//                                reach its page as the user's
//                                (`domicile-key-delivered`), which is what a
//                                shell raises and focuses a window on
//   GUARD focusin target=…       an ordinary focus event in this document
//   GUARD active=…               what the shell's activeElement became, by id
//                                or tag, at load and after each change. The
//                                command socket's devtools gives agents no
//                                Runtime.evaluate, so the guard reads this.
//   GUARD hidden                 every browser window's `<webview>` went
//                                `display: none`, as a shell hides a window
//                                on a workspace nobody is looking at, once
//                                the user's field took the text "hide".
//                                guard-agent-hidden-window.sh types it.
//   GUARD captured shown id=…    once hidden, a browser window the engine
//                                lists as captured (`isCaptured`) is drawn
//                                again, as a shell lays out a captured window
//                                nobody sees, so its page has a frame to take
//   GUARD captured hidden id=…   its capture ended, and it is hidden again
//   GUARD focus-request id=…     the engine asked the shell to focus a browser
//                                window (`domicile-focus-request`), which it
//                                leaves alone.
//                                guard-agent-load-and-close.sh reads it.
//   GUARD pid id=… pid=…         a browser window's `pid` changed.
//                                guard-agent-load-and-close.sh reads it.
//   GUARD unseen id=…            a browser window was drawn with `unseen`,
//                                as a shell draws one nobody sees, once the
//                                shell's address has `?unseen`.
//                                guard-agent-popup.sh asks for it.
//   GUARD cover-pressed          the user's press reached the shell's own sheet
//                                over the browser windows, drawn once the
//                                shell's address has `?covered`, as a shell
//                                draws its overview or a dialog. Pressing it
//                                leaves the user's field focused.
//                                guard-agent-popup.sh asks for it.
//   GUARD shell-asked-for-files mode=…
//                                a browser window's page asked this shell for
//                                files (`domicile-file-chooser`), which it
//                                leaves unclaimed, so the engine cancels it.
//                                guard-agent-file-chooser.sh reads it.
//   GUARD menu-ran action=… link=… src=…
//                                a browser window asked for its context menu,
//                                and this shell ran the next action of its
//                                address's `?menu=`, a comma-separated list,
//                                as the user or an agent picks one.
//                                guard-agent-clipboard.sh asks for it.
//
// The engine's document calls `HostShell` once the module loads.

export const HostShell = (root, desktop) => {
  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  const parameters = new URLSearchParams(location.search);
  const strip = parameters.get("strip");
  if (strip === null) {
    throw new Error("guard-agent-input-keeps-focus: ?strip= is required");
  }
  const unseen = parameters.has("unseen");
  // What each context menu in turn is asked to do.
  const menu = parameters.get("menu")?.split(",") ?? [];
  let menus = 0;

  // Where the user is typing.
  const field = document.createElement("input");
  field.id = "user";
  field.setAttribute("aria-label", "the user's field");
  field.style.position = "absolute";
  field.style.insetBlockStart = "0";
  field.style.insetInline = "0";
  field.style.blockSize = `${strip}px`;
  field.addEventListener("pointerdown", () => {
    say("user-pressed");
  });
  field.addEventListener("input", () => {
    say(`user-input value=${field.value}`);
    if (field.value === "hide") {
      hidden = true;
      showCaptured();
      say("hidden");
    }
  });

  // Whether the user's field hid every browser window. A captured one is
  // drawn all the same: a page with no layout box draws nothing to capture.
  let hidden = false;
  const captured = new Set();
  const showCaptured = () => {
    for (const view of document.querySelectorAll("webview")) {
      const id = view.getAttribute("window");
      const now = (desktop.browserWindows ?? []).some(
        (window) => window.id === id && window.isCaptured,
      );
      view.style.display = hidden && !now ? "none" : "";
      if (hidden && now !== captured.has(id)) {
        if (now) {
          captured.add(id);
        } else {
          captured.delete(id);
        }
        say(`captured ${now ? "shown" : "hidden"} id=${id}`);
      }
    }
  };
  root.append(field);

  if (parameters.has("covered")) {
    const cover = document.createElement("div");
    cover.style.position = "absolute";
    cover.style.insetBlockStart = `${strip}px`;
    cover.style.insetInline = "0";
    cover.style.insetBlockEnd = "0";
    cover.style.zIndex = "1";
    cover.style.background = "rgb(0 0 0 / 50%)";
    cover.addEventListener("mousedown", (event) => {
      event.preventDefault();
      say("cover-pressed");
    });
    root.append(cover);
  }

  document.addEventListener("domicile-guest-focus", () => {
    say("window-reached");
  });
  document.addEventListener("focusin", (event) => {
    say(`focusin target=${event.target.localName}`);
  });

  const drawn = new Set();
  const pids = new Map();
  desktop.addEventListener("browserwindowschanged", () => {
    for (const window of desktop.browserWindows ?? []) {
      if (window.pid !== pids.get(window.id)) {
        pids.set(window.id, window.pid);
        say(`pid id=${window.id} pid=${window.pid}`);
      }
      if (!drawn.has(window.id)) {
        drawn.add(window.id);
        // An explicit size: a replaced element with `auto` size takes its
        // intrinsic 300x150. `window` is set before attaching, since the
        // element reads it once, on asking for a guest.
        const view = document.createElement("webview");
        view.style.position = "absolute";
        view.style.insetBlockStart = `${strip}px`;
        view.style.insetInlineStart = "0";
        view.style.inlineSize = "100%";
        view.style.blockSize = `calc(100% - ${strip}px)`;
        view.style.border = "0";
        view.setAttribute("window", window.id);
        if (unseen) {
          view.setAttribute("unseen", "");
        }
        view.addEventListener("domicile-key-delivered", () => {
          say("key-delivered");
        });
        view.addEventListener("domicile-focus-request", () => {
          say(`focus-request id=${window.id}`);
        });
        view.addEventListener("domicile-file-chooser", (event) => {
          say(`shell-asked-for-files mode=${event.mode}`);
        });
        view.addEventListener("domicile-context-menu", (event) => {
          const action = menu[menus];
          menus += 1;
          if (action !== undefined) {
            event.run(action);
            say(
              `menu-ran action=${action} link=${event.linkUrl} src=${event.srcUrl}`,
            );
          }
        });
        root.append(view);
        say(`window id=${window.id}`);
        if (unseen) {
          say(`unseen id=${window.id}`);
        }
      }
    }
    showCaptured();
  });

  field.focus();
  let active = "";
  const sayActive = () => {
    const now =
      document.activeElement?.id || document.activeElement?.localName || "none";
    if (now !== active) {
      active = now;
      say(`active=${now}`);
    }
  };
  sayActive();
  setInterval(sayActive, 100);
  say("shell-loaded");
};
