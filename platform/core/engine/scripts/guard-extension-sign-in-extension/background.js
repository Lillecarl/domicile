// Fixture for guard-extension-sign-in.sh: once the guard's page is open, signs
// in twice at its site with chrome.identity.launchWebAuthFlow().
//
// - `allow`: the sign-in page sends the user back to the extension. Logs
//   `GUARD allow answered` when the call gives the address with the code.
// - `close`: the page waits, and the shell closes its window. Logs
//   `GUARD close <error>`, as Chrome words the user closing it.
//
// Read from `globalThis` because the repo's linter does not know the
// extension global `chrome`.
// A block, so its names stay its own rather than the page's globals.
{
  const { identity, tabs } = globalThis.chrome;

  const signIn = async (site, step) => {
    const back = identity.getRedirectURL("back");
    const url = `${site}/sign-in?step=${step}&back=${encodeURIComponent(back)}`;
    try {
      const answer = await identity.launchWebAuthFlow({
        interactive: true,
        url,
      });
      return answer === `${back}?code=guard` ? "answered" : `got ${answer}`;
    } catch (error) {
      return error.message;
    }
  };

  let started = false;
  const startAt = (tab) => {
    if (!started && URL.canParse(tab.url)) {
      const { origin, pathname } = new URL(tab.url);
      if (pathname === "/start") {
        started = true;
        const run = async () => {
          console.log(`GUARD allow ${await signIn(origin, "allow")}`);
          console.log(`GUARD close ${await signIn(origin, "close")}`);
        };
        void run();
      }
    }
  };
  // Either may come first: the page, or this worker.
  tabs.onUpdated.addListener((_id, _change, tab) => startAt(tab));
  void tabs.query({}).then((open) => open.forEach(startAt));
}
