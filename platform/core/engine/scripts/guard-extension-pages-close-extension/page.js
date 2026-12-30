// The page guard-extension-pages-close.sh opens. It opens the extension's
// offscreen document and then titles itself `ready`, which the shell sees.
//
// The offscreen document is what makes a crash count: Chrome ends an extension
// when the process of a page no window shows dies, and not for a service
// worker's or a tab's.
//
// Read from `globalThis` because the repo's linter does not know the
// extension global `chrome`.
await globalThis.chrome.offscreen.createDocument({
  justification: "Ends the extension when its process dies.",
  reasons: ["DOM_PARSER"],
  url: "offscreen.html",
});
document.title = "ready";
