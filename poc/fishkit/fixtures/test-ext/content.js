// FishKit extension fixture: content script.
//
// Marks the document, asks the service worker to echo the run nonce, then
// walks the two host-app channels and an extension tab request. The probe
// reads these data attributes back; nothing here depends on a wall-clock
// delay.

(() => {
  const run = new URLSearchParams(location.search).get("run") ?? "";
  const mark = () => {
    const root = document.documentElement;
    if (!root) return false;
    root.dataset.fishkitMarker = "content";
    root.dataset.fishkitRun = run;
    const api = globalThis.browser ?? globalThis.chrome;
    api.runtime
      .sendMessage({ type: "marker", run })
      .then((reply) => {
        root.dataset.fishkitReply = JSON.stringify(reply ?? null);
        return api.runtime.sendMessage({ type: "notify-app", run });
      })
      .then((reply) => {
        root.dataset.fishkitNotify = JSON.stringify(reply ?? null);
        return api.runtime.sendMessage({
          type: "open-tab",
          url: `${location.origin}/ext/allowed?run=${run}-opened`,
        });
      })
      .then((reply) => {
        root.dataset.fishkitOpenTab = JSON.stringify(reply ?? null);
      })
      .catch((error) => {
        root.dataset.fishkitOpenTab = `error:${error}`;
      });
    return true;
  };
  // WebKit can inject before documentElement exists; retry once on the
  // earliest document node instead of dropping the marker.
  if (!mark())
    document.addEventListener("DOMContentLoaded", mark, { once: true });
})();
