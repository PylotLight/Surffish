// FishKit extension fixture: MV3 service worker.
//
// Replies to content-script markers, mirrors the nonce into the action
// badge and sends one message to the host app. Every reply is derived from
// the message it answers, so the probe can compare nonces instead of timing.

const api = globalThis.browser ?? globalThis.chrome;

api.runtime.onMessage.addListener((message, _sender, respond) => {
  if (message && message.type === "marker") {
    const run = String(message.run ?? "");
    api.action.setBadgeText({ text: run });
    api.action.setTitle({ title: `FishKit Probe ${run}` });
    respond({ type: "marker-ack", run, id: api.runtime.id });
    return;
  }
  if (message && message.type === "identity") {
    respond({ type: "identity", id: api.runtime.id });
    return;
  }
  respond({ type: "unknown", seen: String(message && message.type) });
});

// One startup message to the host app; the app's reply is recorded, not
// asserted on, because a headless host may answer asynchronously.
api.runtime
  .sendMessage({ type: "worker-ready", url: api.runtime.getURL("popup.html") })
  .then((reply) => {
    api.storage.local.set({
      "fishkit.appReply": JSON.stringify(reply ?? null),
    });
  })
  .catch(() => {});
