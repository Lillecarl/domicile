// Fixture for guard-extension-hears-tabs.sh: logs what Chrome's events say of
// the guard's pages, and once all three have loaded, moves the focus between
// two windows and removes an empty list of tabs.
//
//   GUARD page tab=<id> path=<path>      a page finished loading
//   GUARD heard icon=<path> tab=<id>     tabs.onUpdated named a new icon
//   GUARD heard audible=<bool> tab=<id>  tabs.onUpdated said sound started or
//                                        stopped
//   GUARD heard opened from=<tab> frame=<id> tab=<id> path=<path>
//                                        webNavigation.onCreatedNavigationTarget
//   GUARD heard focus window=<id>        windows.onFocusChanged
//   GUARD windows desk=<id> made=<id>    the desk's own window, and the one the
//                                        fixture made; the focus moves next
//   GUARD focused tab=<id> window=<id>   Chrome's reads have the focus there
//   GUARD removed <answer>               what tabs.remove([]) did before the
//                                        call after it was answered: `answered`,
//                                        `nothing`, or its error
//   GUARD done
//   GUARD failed <message>               a call failed that should not have
//
// Read from `globalThis` because the repo's linter does not know the
// extension global `chrome`.
// A block, so its names stay its own rather than the page's globals.
{
  const { action, tabs, webNavigation, windows } = globalThis.chrome;

  const POLL_MS = 50;

  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  const pathOf = (url) => new URL(url).pathname;

  windows.onFocusChanged.addListener((window) => {
    say(`heard focus window=${window}`);
  });
  webNavigation.onCreatedNavigationTarget.addListener((opened) => {
    say(
      `heard opened from=${opened.sourceTabId} frame=${opened.sourceFrameId}` +
        ` tab=${opened.tabId} path=${pathOf(opened.url)}`,
    );
  });

  /** Resolves once `tab` is its window's active tab and that window is focused. */
  const focused = async (tab) => {
    const last = await windows.getLastFocused({ populate: true });
    if (last.tabs.some(({ active, id }) => active && id === tab)) {
      say(`focused tab=${tab} window=${last.id}`);
    } else {
      await new Promise((resolve) => {
        setTimeout(resolve, POLL_MS);
      });
      await focused(tab);
    }
  };

  const focus = async (tab) => {
    await tabs.update(tab, { active: true });
    await focused(tab);
  };

  /**
   * Moves the focus to a window of its own for `opened`, back to the desk's,
   * to another tab there, and to the other window again. Then moves `opened`,
   * still focused, back to the desk's window.
   */
  const moveFocus = async (page, opened, middle) => {
    const desk = (await tabs.get(page)).windowId;
    const made = await windows.create({ focused: false, tabId: opened });
    say(`windows desk=${desk} made=${made.id}`);
    await focus(opened);
    await focus(middle);
    await focus(page);
    await focus(opened);
    await tabs.move(opened, { index: -1, windowId: desk });
    await focused(opened);
  };

  // Chrome answers an extension's calls in order, so the second answer comes
  // after the first call's.
  const removeNone = () =>
    Promise.race([
      tabs.remove([]).then(
        () => "answered",
        (error) => error.message,
      ),
      tabs.query({}).then(() => "nothing"),
    ]);

  const run = async (loaded) => {
    await moveFocus(
      loaded.get("/page"),
      loaded.get("/opened"),
      loaded.get("/middle"),
    );
    say(`removed ${await removeNone()}`);
    say("done");
  };

  const loaded = new Map();
  tabs.onUpdated.addListener((tab, change, { url }) => {
    if (change.favIconUrl !== undefined) {
      say(`heard icon=${pathOf(change.favIconUrl)} tab=${tab}`);
    }
    if (change.audible !== undefined) {
      say(`heard audible=${change.audible} tab=${tab}`);
    }
    if (change.status === "complete" && !loaded.has(pathOf(url))) {
      loaded.set(pathOf(url), tab);
      say(`page tab=${tab} path=${pathOf(url)}`);
      if (loaded.size === 3) {
        run(loaded).catch((error) => {
          say(`failed ${error.message}`);
        });
      }
    }
  });

  // Badged only once the listeners are registered: the shell waits for the
  // badge before the guard opens the page.
  action.setBadgeText({ text: "on" }).catch((error) => {
    say(`failed ${error.message}`);
  });
}
