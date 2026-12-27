// Fixture for guard-extension-events.sh: does to two tabs what makes each event
// Chrome's extensions hear, and logs what it heard:
//
//   GUARD page tab=<id> window=<id>    the first page loaded, in its tab
//   GUARD child tab=<id>               the page it opened loaded, in its tab
//   GUARD options                      it asks for its options page
//   GUARD done                         every step ran; the extension reloads
//   GUARD heard <event> …              an event, whenever it came
//   GUARD failed <message>             a call failed that should not have
//
// Read from `globalThis` because the repo's linter does not know the
// extension global `chrome`.
// A block, so its names stay its own rather than the page's globals.
{
  const {
    action,
    debugger: debug,
    runtime,
    scripting,
    tabs,
    webNavigation,
    windows,
  } = globalThis.chrome;

  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  /** Resolves once `heard` has said `what`. */
  const said = new Set();
  const waiting = new Map();
  const heard = (what) => {
    say(`heard ${what}`);
    said.add(what);
    waiting.get(what)?.();
  };
  // A step whose event never comes goes on: the guard blames what is missing.
  const hearing = (what) =>
    said.has(what)
      ? Promise.resolve()
      : new Promise((resolve) => {
          waiting.set(what, resolve);
          setTimeout(resolve, 8000);
        });

  windows.onFocusChanged.addListener((window) => {
    heard(`focus window=${window}`);
  });
  tabs.onCreated.addListener(({ id }) => {
    heard(`created tab=${id}`);
  });
  tabs.onRemoved.addListener((tab) => {
    heard(`removed tab=${tab}`);
  });
  tabs.onActivated.addListener(({ tabId }) => {
    heard(`activated tab=${tabId}`);
  });
  tabs.onZoomChange.addListener(({ newZoomFactor, oldZoomFactor, tabId }) => {
    if (newZoomFactor !== oldZoomFactor) {
      heard(`zoom tab=${tabId} from=${oldZoomFactor} to=${newZoomFactor}`);
    }
  });
  tabs.onUpdated.addListener((tab, change) => {
    if (change.favIconUrl !== undefined) {
      heard(`icon tab=${tab} path=${new URL(change.favIconUrl).pathname}`);
    }
    if (change.audible !== undefined) {
      heard(`audible tab=${tab} audible=${change.audible}`);
    }
    if (change.mutedInfo !== undefined) {
      heard(`muted tab=${tab} muted=${change.mutedInfo.muted}`);
    }
    if (change.groupId !== undefined) {
      heard(`grouped tab=${tab}`);
    }
  });
  webNavigation.onCreatedNavigationTarget.addListener(
    ({ sourceTabId, tabId }) => {
      heard(`opened tab=${tabId} by=${sourceTabId}`);
    },
  );

  /** Runs `func` in the tab's page, as the page's own script. */
  const inPage = (tab, func) =>
    scripting.executeScript({ func, target: { tabId: tab }, world: "MAIN" });

  let childLoaded;
  const child = new Promise((resolve) => {
    childLoaded = resolve;
  });

  const run = async (page) => {
    await hearing(`icon tab=${page} path=/icon.png`);

    // The page's own functions: guard-extension-events-server.py.
    await inPage(page, () => {
      globalThis.guardPlay();
    });
    await hearing(`audible tab=${page} audible=true`);
    await inPage(page, () => {
      globalThis.guardStop();
    });
    await hearing(`audible tab=${page} audible=false`);

    await tabs.update(page, { muted: true });
    await hearing(`muted tab=${page} muted=true`);
    await tabs.setZoom(page, 1.5);
    await hearing(`zoom tab=${page} from=1 to=1.5`);
    await tabs.group({ tabIds: [page] });
    await hearing(`grouped tab=${page}`);

    // As a click does: popup blocking stops a page that opens one with none.
    await debug.attach({ tabId: page }, "1.3");
    await debug.sendCommand({ tabId: page }, "Runtime.evaluate", {
      expression: 'open("/child")',
      userGesture: true,
    });
    await debug.detach({ tabId: page });
    const opened = await child;
    say(`child tab=${opened}`);
    await hearing(`opened tab=${opened} by=${page}`);
    await hearing(`activated tab=${opened}`);
    await tabs.remove(opened);
    await hearing(`removed tab=${opened}`);

    say("options");
    await runtime.openOptionsPage();
  };

  let started = false;
  runtime.onMessage.addListener(({ kind }, { tab }) => {
    if (kind === "options-drawn") {
      say("done");
      runtime.reload();
    } else if (started) {
      childLoaded(tab.id);
    } else {
      started = true;
      say(`page tab=${tab.id} window=${tab.windowId}`);
      run(tab.id).catch((error) => {
        say(`failed ${error.message}`);
      });
    }
  });

  // Badged only once the listeners are registered: the shell waits for the
  // badge before the guard opens the page.
  action.setBadgeText({ text: "on" }).catch((error) => {
    say(`failed ${error.message}`);
  });
}
