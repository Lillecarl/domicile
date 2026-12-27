// Fixture for guard-extension-events.sh: tells the service worker once the page
// has loaded.
//
// Read from `globalThis` because the repo's linter does not know the
// extension global `chrome`.
globalThis.chrome.runtime.sendMessage({ kind: "loaded" });
