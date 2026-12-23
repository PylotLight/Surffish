// FishKit extension fixture: content script.
//
// Marks the document, then asks the service worker to echo the run nonce.
// The probe reads these data attributes back; nothing here depends on a
// wall-clock delay.

(() => {
  const root = document.documentElement;
  root.dataset.fishkitMarker = "content";
  const run = new URLSearchParams(location.search).get("run") ?? "";
  root.dataset.fishkitRun = run;
  const api = globalThis.browser ?? globalThis.chrome;
  api.runtime
    .sendMessage({ type: "marker", run })
    .then((reply) => {
      root.dataset.fishkitReply = JSON.stringify(reply ?? null);
    })
    .catch((error) => {
      root.dataset.fishkitReply = `error:${error}`;
    });
})();
