// A classic worker for guard-shell-workers.sh: dedicated or shared, it answers
// every message with GUARD_WORD.
// A block, so its names stay its own rather than the page's globals.
{
  importScripts("guard-shell-workers-word.js");

  const answer = (port) => {
    port.onmessage = () => port.postMessage(self.GUARD_WORD);
  };

  self.onconnect = (event) => answer(event.ports[0]);
  // A dedicated worker's port is its own global, answered by name.
  self.onmessage = () => self.postMessage(self.GUARD_WORD);
}
