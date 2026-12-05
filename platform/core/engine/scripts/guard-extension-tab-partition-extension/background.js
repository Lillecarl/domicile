// Fixture for guard-extension-tab-partition.sh. Once the shell's app page
// (`as=app`) loads, opens `as=created` with tabs.create, as Claude in Chrome
// opens its tabs, and asks each page's isolated world whether the content
// script ran there.
//
// The address is the app page's, read from tabs.onUpdated, so the fixture
// names no address of its own.
//
// Read from `globalThis` because the repo's linter does not know the
// extension global `chrome`.
// A block, so its names stay its own rather than the page's globals.
{
  const { scripting, tabs } = globalThis.chrome;

  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  const asked = new Set();

  const probe = (tab, as) =>
    scripting
      .executeScript({
        func: () => globalThis.guardContentScript === true,
        target: { tabId: tab.id },
      })
      .then(
        ([injected]) => {
          say(`content-script as=${as} ran=${injected?.result === true}`);
        },
        (error) => {
          say(`content-script as=${as} refused ${error.message}`);
        },
      );

  tabs.onUpdated.addListener((_id, change, tab) => {
    const as =
      change.status === "complete" && tab.url.startsWith("http")
        ? new URL(tab.url).searchParams.get("as")
        : null;
    if (as === null || asked.has(as)) {
      return;
    }
    asked.add(as);
    probe(tab, as);
    if (as === "app") {
      const created = new URL(tab.url);
      created.searchParams.set("as", "created");
      tabs.create({ url: created.href }).then(
        () => {
          say("created");
        },
        (error) => {
          say(`create refused ${error.message}`);
        },
      );
    }
  });
  say("listening");
}
