// Popup for guard-webview-tabs.sh. It queries the active tab in the current
// window, zooms that tab, reads the zoom back, lists the tab's frames, and asks
// for its page's language, which a desk refuses. Then it groups the tab, as
// Claude in Chrome keeps its tabs, finds it by its group and ungroups it, and
// attaches chrome.debugger to it and reads its address, as Claude in Chrome
// takes screenshots, clicks and types. With the debugger attached it reloads
// the tab with Page.reload, as Claude in Chrome navigates a tab. Last, it
// closes the other window with tabs.remove and checks tabs.query no longer
// lists it.
//
// The result goes into this page's own address,
// `?active=<url>&debugger=<url>&frames=<url>&group=<ok>&language=<error>&removed=<gone>&zoom=<f>`,
// because the shell sees each page the <webview> shows via
// `domicile-page-change`. `active` is the tab's url when exactly one tab
// matched, else `count-<n>`, so an empty result still reports.
//
// The manifest requests the `tabs` permission; without it the url is blank.
// It requests `webNavigation` for getAllFrames, which password managers such as
// 1Password fill through, `tabGroups` to name a group, and `debugger` to
// attach to the tab.
//
// Read off `globalThis` because the linter does not know the `chrome` global.
// A block, so its names stay its own rather than the page's globals.
{
  const {
    debugger: devtools,
    tabGroups,
    tabs,
    webNavigation,
  } = globalThis.chrome;

  // The guard expects this as "1.50".
  const ZOOM = 1.5;

  const answer = (found) =>
    found.length === 1 ? found[0].url : `count-${found.length}`;

  // The title the popup names its group, and a pattern only it matches.
  const TITLE = "Guard group";
  const TITLE_PATTERN = "Guard*";

  const say = (active, zoom, frames, language, group, debugged, gone) => {
    const query = new URLSearchParams({
      active,
      debugger: debugged,
      frames,
      group,
      language,
      removed: gone,
      zoom,
    });
    location.replace(`popup.html?${query}`);
  };

  /**
   * Zooms `tab` and returns the zoom tabs.getZoom reads back, or
   * `error-<message>` on failure.
   */
  const zoomed = (tab) =>
    tabs
      .setZoom(tab.id, ZOOM)
      .then(() => tabs.getZoom(tab.id))
      .then(
        (factor) => factor.toFixed(2),
        (error) => `error-${error.message}`,
      );

  const zoomAnswer = (found) =>
    found.length === 1 ? zoomed(found[0]) : Promise.resolve("no-tab");

  /**
   * Returns the url of the top frame webNavigation.getAllFrames lists for `tab`,
   * else `count-<n>` for the frames it listed, `no-tab` when it found no such
   * tab, or `error-<message>` on failure.
   */
  const topFrame = (tab) =>
    webNavigation.getAllFrames({ tabId: tab.id }).then(
      (frames) => (frames === null ? "no-tab" : topFrameUrl(frames)),
      (error) => `error-${error.message}`,
    );

  const topFrameUrl = (frames) => {
    const top = frames.filter((frame) => frame.frameId === 0);
    return top.length === 1 ? top[0].url : `count-${frames.length}`;
  };

  const framesAnswer = (found) =>
    found.length === 1 ? topFrame(found[0]) : Promise.resolve("no-tab");

  /** What tabs.detectLanguage answers for `tab`, or `error-<message>`. */
  const languageOf = (tab) =>
    tabs.detectLanguage(tab.id).catch((error) => `error-${error.message}`);

  const languageAnswer = (found) =>
    found.length === 1 ? languageOf(found[0]) : Promise.resolve("no-tab");

  /**
   * Groups `tab` in its window, checks the group id is above 0 as Chrome's are,
   * names the group, finds the tab by it with tabs.query, reads
   * the group back with tabGroups.get and query, then ungroups the tab, which
   * must leave no group. Returns `ok`, else the first step that went wrong.
   */
  const grouped = async (tab) => {
    const id = await tabs.group({
      createProperties: { windowId: tab.windowId },
      tabIds: [tab.id],
    });
    // Chrome's group ids are never 0; extensions check the id is truthy.
    if (!(id > 0)) {
      return `group-id-${id}`;
    }
    await tabGroups.update(id, { color: "yellow", title: TITLE });
    const members = await tabs.query({ groupId: id });
    if (members.length !== 1 || members[0].id !== tab.id) {
      return `query-count-${members.length}`;
    }
    if (members[0].groupId !== id) {
      return `tab-group-${members[0].groupId}`;
    }
    const group = await tabGroups.get(id);
    if (
      group.title !== TITLE ||
      group.color !== "yellow" ||
      group.windowId !== tab.windowId
    ) {
      return `get-${group.title}-${group.color}-${group.windowId}`;
    }
    const listed = await tabGroups.query({ title: TITLE_PATTERN });
    if (listed.length !== 1 || listed[0].id !== id) {
      return `list-count-${listed.length}`;
    }
    await tabs.ungroup(tab.id);
    const after = await tabs.get(tab.id);
    if (after.groupId !== tabGroups.TAB_GROUP_ID_NONE) {
      return `ungrouped-${after.groupId}`;
    }
    return tabGroups.get(id).then(
      () => "group-outlived-its-tab",
      () => "ok",
    );
  };

  const groupAnswer = (found) =>
    found.length === 1
      ? grouped(found[0]).catch((error) => `error-${error.message}`)
      : Promise.resolve("no-tab");

  /**
   * Attaches chrome.debugger to `tab`, reads its page's address with
   * Runtime.evaluate, reloads the tab with the debugger attached and detaches.
   * Returns the address, or `error-<message>`: a desk tab's embedder is the
   * shell, which the extension may not attach to, and `detached-<reason>` is the
   * debugger dropped as the tab navigated.
   */
  const debugged = async (tab) => {
    const target = { tabId: tab.id };
    await devtools.attach(target, "1.3");
    const { result } = await devtools.sendCommand(target, "Runtime.evaluate", {
      expression: "location.href",
    });
    await reloaded(target);
    await devtools.detach(target);
    return result.value;
  };

  /**
   * Reloads the debugged tab with Page.reload, as Claude in Chrome navigates a
   * tab, and resolves once the session hears the new page's script context
   * made. Rejects with `detached-<reason>` when the debugger is detached first:
   * Chrome checks the attach again for the new page before it commits, and a
   * Page.reload that reloaded the shell destroys the tab.
   *
   * Only a clearing after Page.reload answers counts: it answers once the
   * reload has started, so an earlier one is the page's own refresh. Nothing is
   * sent to the tab after the reload, so a later navigation cannot cut a reply
   * short.
   */
  const reloaded = (target) =>
    new Promise((resolve, reject) => {
      let reloading = false;
      let navigated = false;
      const heard = (source, method, params) => {
        if (source.tabId === target.tabId) {
          if (reloading && method === "Runtime.executionContextsCleared") {
            navigated = true;
          }
          if (
            navigated &&
            method === "Runtime.executionContextCreated" &&
            params.context.auxData.isDefault
          ) {
            stop();
            resolve();
          }
        }
      };
      const detached = (source, reason) => {
        if (source.tabId === target.tabId) {
          stop();
          reject(new Error(`detached-${reason}`));
        }
      };
      const stop = () => {
        devtools.onEvent.removeListener(heard);
        devtools.onDetach.removeListener(detached);
      };
      devtools.onEvent.addListener(heard);
      devtools.onDetach.addListener(detached);
      // Runtime.enable reports the current page's contexts before it answers,
      // so a context heard after the reload's clearing is the new page's.
      devtools
        .sendCommand(target, "Runtime.enable")
        .then(() => devtools.sendCommand(target, "Page.reload"))
        .then(() => {
          reloading = true;
        })
        .catch((error) => {
          stop();
          reject(error);
        });
    });

  const debuggerAnswer = (found) =>
    found.length === 1
      ? debugged(found[0]).catch((error) => `error-${error.message}`)
      : Promise.resolve("no-tab");

  /**
   * Closes the window `tab` is not, with tabs.remove, and asks tabs.query for
   * every tab once it resolves. Returns `gone` when the closed tab is no longer
   * listed, as Chrome's resolves only once the tab is closed; `listed` when it
   * still is; `no-other` when there was no other window to close.
   */
  const removed = async (tab) => {
    const others = (await tabs.query({})).filter(
      (other) => other.id !== tab.id && other.url.startsWith("http"),
    );
    if (others.length !== 1) {
      return `no-other-${others.length}`;
    }
    await tabs.remove(others[0].id);
    const after = await tabs.query({});
    return after.some((left) => left.id === others[0].id) ? "listed" : "gone";
  };

  const removedAnswer = (found) =>
    found.length === 1
      ? removed(found[0]).catch((error) => `error-${error.message}`)
      : Promise.resolve("no-tab");

  // Run only on first load; the reload from `say` carries `?active=`.
  if (!new URLSearchParams(location.search).has("active")) {
    tabs.query({ active: true, currentWindow: true }).then(
      (found) =>
        Promise.all([
          zoomAnswer(found),
          framesAnswer(found),
          languageAnswer(found),
          groupAnswer(found),
        ])
          // After the others: the debugger reloads the tab under them.
          .then((answers) =>
            debuggerAnswer(found).then((debugged) => [...answers, debugged]),
          )
          // Last: it closes the other window, which the zoom is checked on.
          .then((answers) =>
            removedAnswer(found).then((gone) => [...answers, gone]),
          )
          .then(([zoom, frames, language, group, debugged, gone]) => {
            say(answer(found), zoom, frames, language, group, debugged, gone);
          }),
      (error) => {
        say(
          `error-${error.message}`,
          "no-tab",
          "no-tab",
          "no-tab",
          "no-tab",
          "no-tab",
          "no-tab",
        );
      },
    );
  }
}
