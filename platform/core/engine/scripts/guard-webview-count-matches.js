// The shell guard-webview-count-matches.sh runs: one browser window, whose
// element counts a selector's matches in its page once it has loaded.
//
// Logs to the console, which the engine writes to its log:
//
//   GUARD shell-loaded               the module ran
//   GUARD bad-selector name=…        what countMatches("[") threw
//   GUARD counted n=… views=…        the selector's count, and the count of
//                                    `webview`, which the page has none of
//                                    and the shell has one of
//   GUARD never-counted why=…        the page never gave a count
//   GUARD at-once n=…                nextMatchCount(selector, -1): a count
//                                    that already differs answers at once
//   GUARD followed n=… ms=…          nextMatchCount("p.grown", 0), answered
//                                    once the page grew its paragraph
//   GUARD grew-too-soon n=…          the page had grown before the shell
//                                    asked, so the follow proves nothing
//   GUARD never-followed why=…       nextMatchCount rejected
//
// `?selector=` is the selector counted.

export const HostShell = () => {
  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  const parameters = new URLSearchParams(location.search);
  const src = parameters.get("src");
  const selector = parameters.get("selector");
  if (src === null || selector === null) {
    throw new Error(
      "guard-webview-count-matches: ?src= and ?selector= are required",
    );
  } else {
    const view = document.createElement("webview");
    view.style.position = "absolute";
    view.style.inset = "0";
    view.style.border = "0";
    document.body.append(view);
    view.setAttribute("src", src);

    const wait = (milliseconds) =>
      new Promise((resolve) => {
        setTimeout(resolve, milliseconds);
      });

    // The element has no guest until the page is attached, and about:blank
    // answers before the page commits, so this asks once the page has loaded.
    const counted = async (tries, why) => {
      if (tries === 0) {
        say(`never-counted why=${why}`);
        return undefined;
      } else if (view.loading || view.url !== src) {
        await wait(250);
        return counted(tries - 1, `url=${view.url} loading=${view.loading}`);
      } else {
        try {
          return {
            n: await view.countMatches(selector),
            views: await view.countMatches("webview"),
          };
        } catch (error) {
          await wait(250);
          return counted(tries - 1, error.name);
        }
      }
    };

    const run = async () => {
      try {
        await view.countMatches("[");
        say("bad-selector name=none");
      } catch (error) {
        say(`bad-selector name=${error.name}`);
      }
      const count = await counted(240, "never asked");
      if (count !== undefined) {
        say(`counted n=${count.n} views=${count.views}`);
        await followed();
      }
    };

    // The page (at /grows) adds a `p.grown` a while after it loads: counted
    // none first, the count must then be heard changing to 1.
    const followed = async () => {
      try {
        say(`at-once n=${await view.nextMatchCount(selector, -1)}`);
        const before = await view.countMatches("p.grown");
        if (before !== 0) {
          say(`grew-too-soon n=${before}`);
          return;
        }
        const asked = Date.now();
        const after = await view.nextMatchCount("p.grown", 0);
        say(`followed n=${after} ms=${Date.now() - asked}`);
      } catch (error) {
        say(`never-followed why=${error.name}`);
      }
    };
    run().catch((error) => {
      say(`threw ${error}`);
    });

    say("shell-loaded");
  }
};
