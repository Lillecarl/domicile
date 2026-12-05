// The shell for guard-electron-spellcheck.sh. It draws each browser window in
// a full-page <webview window>, and answers the app's popup menu the way a
// shell's own menu does, as far as focus goes: the menu takes focus from the
// page and the user chooses "receive". It never gives the page focus back, so
// every edit the app then asks for comes while the shell has focus.
//
//   GUARD shell-loaded                          this module ran
//   GUARD drawn id=…                            a window was drawn
//   GUARD popup id=… <labels> took-focus=…      a popup menu, and whether
//                                               taking focus left the page
//   GUARD chose id=… command=…                  the shell chose from it

export const HostShell = (_root, desktop) => {
  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  document.body.style.margin = "0";
  // What the menu focuses while it is open, as a shell's menu item takes it.
  const menu = document.createElement("button");
  menu.textContent = "menu";
  menu.style.position = "fixed";
  menu.style.insetInlineEnd = "0";
  menu.style.insetBlockEnd = "0";
  document.body.append(menu);

  const drawn = new Map();
  const answered = new Set();

  desktop.addEventListener("browserwindowschanged", () => {
    for (const window of desktop.browserWindows ?? []) {
      if (window.parent !== null) {
        continue;
      }
      let view = drawn.get(window.id);
      if (view === undefined) {
        view = document.createElement("webview");
        view.style.position = "absolute";
        view.style.inset = "0";
        view.style.inlineSize = "100%";
        view.style.blockSize = "100%";
        view.style.border = "0";
        view.setAttribute("window", window.id);
        document.body.prepend(view);
        drawn.set(window.id, view);
        say(`drawn id=${window.id}`);
      }
      const popup =
        window.popupMenu === null ? null : JSON.parse(window.popupMenu);
      if (popup === null || answered.has(window.popupMenu)) {
        continue;
      }
      answered.add(window.popupMenu);
      menu.focus();
      const labels = popup.menu.map((entry) => entry.label).join(",");
      say(
        `popup id=${window.id} ${labels} took-focus=${document.activeElement === menu}`,
      );
      const receive = popup.menu.find((entry) => entry.label === "receive");
      if (receive !== undefined) {
        desktop.answerBrowserWindowPopupMenu(window.id, receive.id);
        say(`chose id=${window.id} command=${receive.id}`);
      }
    }
  });

  say("shell-loaded");
};
