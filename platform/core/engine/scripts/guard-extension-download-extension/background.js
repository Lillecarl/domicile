// Fixture for guard-extension-download.sh: downloads the page the shell's
// browser window shows twice, as `quiet.html` with `saveAs: false` and as
// `asked.html` naming no `saveAs`, and logs each download's state.
//
// The page's address is the window's, read from tabs.onUpdated, so the
// fixture names no address of its own.
//
// Read from `globalThis` because the repo's linter does not know the
// extension global `chrome`.
// A block, so its names stay its own rather than the page's globals.
{
  const { downloads, tabs } = globalThis.chrome;

  // The file names the guard looks for. Must match the guard's `QUIET` and
  // `ASKED`.
  const QUIET = "quiet.html";
  const ASKED = "asked.html";

  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  const names = new Map();

  downloads.onChanged.addListener((delta) => {
    if (delta.state !== undefined) {
      say(`state name=${names.get(delta.id)} ${delta.state.current}`);
    }
  });

  const download = (url, filename, options) =>
    downloads.download({ filename, url, ...options }).then(
      (id) => {
        names.set(id, filename);
        say(`started name=${filename}`);
      },
      (error) => {
        say(`refused name=${filename} ${error.message}`);
      },
    );

  let downloaded = false;
  tabs.onUpdated.addListener((_id, change, tab) => {
    if (
      !downloaded &&
      change.status === "complete" &&
      tab.url.startsWith("http")
    ) {
      downloaded = true;
      download(tab.url, QUIET, { saveAs: false });
      download(tab.url, ASKED, {});
    }
  });
  say("listening");
}
