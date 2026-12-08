// The shell for guard-electron-focus.sh. It draws the app's two browser
// windows in <webview window>s, beside an <input> of its own, and once both
// are drawn moves the keyboard between them on a schedule, saying each move
// first:
//
//   GUARD shell-loaded          this module ran
//   GUARD drawn id=…            a window was drawn
//   GUARD focus page            window 1's page took the keyboard
//   GUARD focus other-page      window 2's page took it, as when the user
//                               picks another tab
//   GUARD focus shell           the shell's own <input> took it

export const HostShell = (_root, desktop) => {
  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  const place = (element, top) => {
    element.style.position = "absolute";
    element.style.insetInlineStart = "0";
    element.style.insetBlockStart = `${top}px`;
    element.style.inlineSize = "300px";
    element.style.blockSize = "200px";
    document.body.append(element);
    return element;
  };

  const shellInput = place(document.createElement("input"), 440);
  const drawn = new Map();

  const moveTheKeyboard = () => {
    // In the order the app opened them.
    const [page, otherPage] = drawn.values();
    const moves = [
      ["page", page],
      ["other-page", otherPage],
      ["page", page],
      ["shell", shellInput],
    ];
    moves.forEach(([name, element], index) => {
      setTimeout(
        () => {
          say(`focus ${name}`);
          element.focus();
        },
        2000 * (index + 1),
      );
    });
  };

  desktop.addEventListener("browserwindowschanged", () => {
    for (const window of desktop.browserWindows ?? []) {
      if (!drawn.has(window.id)) {
        const page = document.createElement("webview");
        page.setAttribute("window", window.id);
        drawn.set(window.id, place(page, drawn.size * 220));
        say(`drawn id=${window.id}`);
        if (drawn.size === 2) {
          moveTheKeyboard();
        }
      }
    }
  });

  say("shell-loaded");
};
