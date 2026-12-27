// The page's service worker. It answers one of the page's requests with a word
// from the script it imports and what the app serves it.
importScripts("worker-part.js");

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener("fetch", (event) => {
  if (event.request.url === "guard://app/through-the-worker.txt") {
    event.respondWith(
      fetch("data.txt")
        .then((response) => response.text())
        .then((read) => new Response(`${self.said} ${read}`)),
    );
  }
});
