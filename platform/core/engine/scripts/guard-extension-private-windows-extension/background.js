// Fixture for guard-extension-private-windows.sh: once two private pages have
// loaded, moves the first into a private window of its own and closes that with
// windows.remove, opens its popup over the second, and gives the second a
// focused private window of its own:
//
//   GUARD allowed                        this copy may see private windows
//   GUARD before desk=<id>               the private pages' window
//   GUARD named window=<id> <answer>     windows.remove by id: `removed`, or
//                                        its error
//   GUARD unset <answer>                 action.openPopup with no popup set on
//                                        the private page: `opened`, or its error
//   GUARD popup <answer>                 the same, with one set on that page
//   GUARD focused window=<id>            the second page's private window, once
//                                        Chrome's reads have the focus there
//   GUARD done
//   GUARD heard removed window=<id>      windows.onRemoved
//   GUARD heard focus window=<id>        windows.onFocusChanged
//   GUARD failed <message>               a call failed that should not have
//
// It runs in every browser profile, and only the private one's copy sees a
// private page. One service worker serves both its ordinary and its private
// pages, so it is a caller outside the private windows it names.
//
// Read from `globalThis` because the repo's linter does not know the
// extension global `chrome`.
// A block, so its names stay its own rather than the page's globals.
{
  const { action, extension, tabs, windows } = globalThis.chrome;

  const POLL_MS = 50;

  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  /** What `call` came to: `done` once it resolves, or its error. */
  const answer = (call, done) =>
    call.then(
      () => done,
      (error) => error.message,
    );

  windows.onRemoved.addListener((window) => {
    say(`heard removed window=${window}`);
  });
  windows.onFocusChanged.addListener((window) => {
    say(`heard focus window=${window}`);
  });

  /** Focuses `tab`, and resolves once Chrome's reads have the focus there. */
  const focus = async (tab) => {
    await tabs.update(tab, { active: true });
    await focused(tab);
  };

  const focused = async (tab) => {
    const last = await windows.getLastFocused({ populate: true });
    if (!last.tabs.some(({ active, id }) => active && id === tab)) {
      await new Promise((resolve) => {
        setTimeout(resolve, POLL_MS);
      });
      await focused(tab);
    }
  };

  /** Moves private tab `tab` into a private window of its own. */
  const windowFor = (tab) =>
    windows.create({ focused: false, incognito: true, tabId: tab });

  const run = async ([first, second]) => {
    say(`before desk=${second.windowId}`);

    const named = await windowFor(first.id);
    say(
      `named window=${named.id} ${await answer(windows.remove(named.id), "removed")}`,
    );

    await focus(second.id);
    say(`unset ${await answer(action.openPopup(), "opened")}`);
    await action.setPopup({ popup: "popup.html", tabId: second.id });
    say(`popup ${await answer(action.openPopup(), "opened")}`);

    const own = await windowFor(second.id);
    await focus(second.id);
    say(`focused window=${own.id}`);
    say("done");
  };

  let started = false;
  const runOnceLoaded = async () => {
    const found = await tabs.query({ status: "complete" });
    const loaded = found.filter(
      ({ incognito, url }) => incognito && url.startsWith("http:"),
    );
    if (!started && loaded.length === 2) {
      started = true;
      await run(loaded);
    }
  };

  const start = () => {
    runOnceLoaded().catch((error) => {
      say(`failed ${error.message}`);
    });
  };

  tabs.onUpdated.addListener(start);
  // The private profile's copy can start after its pages have loaded.
  start();

  const sayIfAllowed = async () => {
    if (await extension.isAllowedIncognitoAccess()) {
      say("allowed");
    }
  };
  sayIfAllowed().catch((error) => {
    say(`failed ${error.message}`);
  });

  // Badged only once the listeners are registered: the shell waits for the
  // badge before the guard opens the pages.
  action.setBadgeText({ text: "on" }).catch((error) => {
    say(`failed ${error.message}`);
  });
}
