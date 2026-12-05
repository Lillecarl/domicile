// A module worker for guard-shell-workers.sh: dedicated or shared, it answers
// every message with GUARD_WORD.
import "./guard-shell-workers-word.js";

const answer = (port) => {
  port.onmessage = () => port.postMessage(self.GUARD_WORD);
};

self.onconnect = (event) => answer(event.ports[0]);
// A dedicated worker's port is its own global, answered by name.
self.onmessage = () => self.postMessage(self.GUARD_WORD);
