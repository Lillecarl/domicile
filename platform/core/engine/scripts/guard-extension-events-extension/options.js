// Fixture for guard-extension-events.sh: tells the service worker its options
// page is open, which the shell has drawn by then.
globalThis.chrome.runtime.sendMessage({ kind: "options-drawn" });
