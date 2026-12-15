// Fixture for guard-click-activates-tab.sh: on each message from a
// page, asks for the current window's active tab, as Bitwarden's background
// does (BrowserApi.getTabFromCurrentWindowId) to pick the logins it offers,
// and logs it beside the page that asked:
//
//   GUARD <kind> sender=<tab> active=<tab> at=<ms>
//
// `at` is when the answer came, by Date.now(), which the guard compares with
// the shell's.
//
// Read from `globalThis` because the repo's linter does not know the
// extension global `chrome`.
// A block, so its names stay its own rather than the page's globals.
{
  const { action, runtime, tabs, windows } = globalThis.chrome;

  runtime.onMessage.addListener((message, sender) => {
    tabs
      .query({ active: true, windowId: windows.WINDOW_ID_CURRENT })
      .then((found) => {
        const active = found.length > 0 ? found[0].id : "none";
        console.log(
          `GUARD ${message.kind} sender=${sender.tab?.id ?? "none"} active=${active} at=${Date.now()}`,
        );
      })
      .catch((error) => {
        console.error(`GUARD refused ${error.message}`);
      });
  });

  // Badged only once the listener is registered: the shell waits for the
  // badge before the guard opens the pages.
  action.setBadgeText({ text: "on" }).catch((error) => {
    console.error(`GUARD refused ${error.message}`);
  });
}
