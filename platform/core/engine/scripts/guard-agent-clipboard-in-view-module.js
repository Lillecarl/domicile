// The shell for guard-agent-clipboard-in-view.sh. It draws the first browser
// window over the left of the desk, where the user is, and the next over the
// rest, with each Electron view where its app asks, over its window.
//
//   GUARD shell-loaded          this module ran
//   GUARD user id=…             the user's window was drawn
//   GUARD app id=…              the window that holds the view was drawn
//   GUARD view id=…             the view was drawn

// The user's part of the desk, in CSS pixels. It holds the desk's center, where
// the pointer starts, so the user is not in the app's window.
const USERS_WIDTH = 600;
// The app's window's width, and both windows' height. The desk is 1024x768.
const APP_WIDTH = 400;
const WINDOW_HEIGHT = 700;

export const HostShell = (_root, desktop) => {
  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  document.body.style.margin = "0";
  const drawn = new Set();

  const draw = (id, x, y, width, height) => {
    const view = document.createElement("webview");
    view.style.position = "absolute";
    view.style.border = "0";
    view.style.insetInlineStart = `${x}px`;
    view.style.insetBlockStart = `${y}px`;
    view.style.inlineSize = `${width}px`;
    view.style.blockSize = `${height}px`;
    view.setAttribute("window", id);
    document.body.append(view);
    drawn.add(id);
  };

  desktop.addEventListener("browserwindowschanged", () => {
    const added = (desktop.browserWindows ?? []).filter(
      (window) => !drawn.has(window.id),
    );
    for (const window of added) {
      if (window.parent !== null) {
        draw(
          window.id,
          USERS_WIDTH + window.x,
          window.y,
          window.width,
          window.height,
        );
        say(`view id=${window.id}`);
      } else if (drawn.size === 0) {
        draw(window.id, 0, 0, USERS_WIDTH, WINDOW_HEIGHT);
        say(`user id=${window.id}`);
      } else {
        draw(window.id, USERS_WIDTH, 0, APP_WIDTH, WINDOW_HEIGHT);
        say(`app id=${window.id}`);
      }
    }
  });

  say("shell-loaded");
};
