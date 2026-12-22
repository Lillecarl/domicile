// Fixture for guard-extension-focus-names-desk.sh. Follows Bitwarden's
// TabsBackground: it keeps the last window windows.onFocusChanged named,
// ignoring WINDOW_ID_NONE, and hears a tab's tabs.onUpdated only when the tab
// is active and no window was named or the tab is in the named one. Bitwarden
// refreshes a page's logins on what it hears.
//
//   GUARD focus id=<id> desk=<1|0>   windows.onFocusChanged named <id>;
//                                    desk=1 if windows.getAll lists it
//   GUARD heard url=<url>            a page load Bitwarden would refresh for
//   GUARD skipped url=<url> named=<id> active=<bool>
//                                    one it would skip
//
// A page at `#control` names a window the tab is not in just before its load
// is checked, so the guard's control sees a skip.
//
// Listeners are added synchronously, so an event wakes the worker at a later
// start. Read from `globalThis` because the repo's linter does not know the
// extension global `chrome`.
{
  const { action, tabs, windows } = globalThis.chrome;
  let named = -1;

  windows.onFocusChanged.addListener((id) => {
    if (id < 0) {
      return;
    }
    named = id;
    windows
      .getAll({ windowTypes: ["normal", "popup", "app", "devtools", "panel"] })
      .then((all) => {
        const desk = all.some((window) => window.id === id) ? 1 : 0;
        console.log(`GUARD focus id=${id} desk=${desk}`);
      })
      .catch((error) => {
        console.error(`GUARD refused ${error.message}`);
      });
  });

  tabs.onUpdated.addListener((id, change, tab) => {
    if (change.status !== "complete" || !tab.url?.startsWith("http")) {
      return;
    }
    if (new URL(tab.url).hash === "#control") {
      named = tab.windowId + 1;
    }
    if (tab.active && (named <= 0 || tab.windowId === named)) {
      console.log(`GUARD heard url=${tab.url}`);
    } else {
      console.log(
        `GUARD skipped url=${tab.url} named=${named} active=${tab.active}`,
      );
    }
  });

  // Badged once the listeners are added: the shell waits for the badge.
  action.setBadgeText({ text: "on" }).catch((error) => {
    console.error(`GUARD refused ${error.message}`);
  });
}
