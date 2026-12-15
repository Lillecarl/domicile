// Fixture for guard-click-activates-tab.sh: tells the service worker
// when the page loads and when its field takes focus, as Bitwarden's content
// script tells its background when a login field does.
//
// Read from `globalThis` because the repo's linter does not know the
// extension global `chrome`.
// A block, so its names stay its own rather than the page's globals.
{
  const { runtime } = globalThis.chrome;
  runtime.sendMessage({ kind: "loaded" });
  document.addEventListener("focusin", () => {
    runtime.sendMessage({ kind: "focus" });
  });
}
