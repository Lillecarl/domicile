// Fixture for guard-extension-create-tab.sh. Once a page loads, asks
// tabs.create and tabs.update for what the shell decides, as GoFullPage,
// OneTab and Tampermonkey do, and then for addresses no extension may open.
//
// Prints `GUARD <name> <answer>` for each call: `opened <address>`,
// `updated`, or `refused <why>`.
//
// Read from `globalThis` because the repo's linter does not know the
// extension global `chrome`.
// A block, so its names stay its own rather than the page's globals.
{
  const { tabs } = globalThis.chrome;

  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  const report = (name, call, answered) =>
    call.then(
      (tab) => {
        say(`${name} ${answered(tab)}`);
      },
      (error) => {
        say(`${name} refused ${error.message}`);
      },
    );

  const addressOf = (tab) => `opened ${tab.pendingUrl || tab.url}`;

  const start = async ({ id, url }) => {
    const create = (name, properties) =>
      report(name, tabs.create(properties), addressOf);
    await create("index", { index: 0, url });
    await create("opener", { openerTabId: id, url });
    await create("pinned", { pinned: true, url });
    await create("split", { splitWithTabId: id, url });
    await create("no-url", {});
    const inFront = async (tab) => {
      const [active] = await tabs.query({ active: true, currentWindow: true });
      return `active=${tab.active} front=${active.id === tab.id}`;
    };
    say(`behind ${await inFront(await tabs.create({ active: false, url }))}`);
    say(`new ${await inFront(await tabs.create({ url }))}`);
    await report(
      "update",
      tabs.update(id, {
        autoDiscardable: false,
        openerTabId: id,
        pinned: true,
      }),
      () => "updated",
    );
    await create("javascript", { index: 0, url: "javascript:void 0" });
    await create("untrusted", {
      pinned: true,
      url: "chrome-untrusted://terminal/",
    });
    await create("devtools", { openerTabId: id, url: "devtools://devtools/" });
    say("done");
  };

  let started = false;
  tabs.onUpdated.addListener((_id, change, tab) => {
    if (
      !started &&
      change.status === "complete" &&
      tab.url.startsWith("http")
    ) {
      started = true;
      start(tab).catch((error) => {
        say(`failed ${error.message}`);
      });
    }
  });
  say("listening");
}
