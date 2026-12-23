// FishKit extension fixture: MV3 service worker.
//
// Replies to content-script markers, mirrors the nonce into the action
// badge and exercises both host-app channels: a one-shot native message
// and a native message port. Every reply is derived from the message it
// answers, so the probe compares nonces instead of timing.
//
// Two WebKit rules drive this file:
//   * `runtime.sendMessage` replies arrive through the callback rather
//     than the promise the call returns, so `call` wraps each invocation.
//   * `runtime.sendNativeMessage` and `runtime.connectNative` — the only
//     routes to the host app — exist only once the `nativeMessaging`
//     permission is granted. Without it they are undefined and the app
//     delegate never runs.

const api = globalThis.browser ?? globalThis.chrome;

const APP = "fishkit";

const call = (invoke) =>
  new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      resolve(value === undefined ? "undefined" : JSON.stringify(value));
    };
    try {
      invoke(done);
    } catch (error) {
      done(`throw:${error}`);
    }
  });

api.runtime.onMessage.addListener((message, _sender, respond) => {
  if (message && message.type === "marker") {
    const run = String(message.run ?? "");
    api.action.setBadgeText({ text: run });
    api.action.setTitle({ title: `FishKit Probe ${run}` });
    respond({ type: "marker-ack", run, id: api.runtime.id });
    return;
  }
  if (message && message.type === "identity") {
    respond({
      type: "identity",
      id: api.runtime.id,
      url: api.runtime.getURL("popup.html"),
    });
    return;
  }
  if (message && message.type === "notify-app") {
    // The probe asks for this explicitly, so both app hops run after the
    // host is ready instead of at worker start. Returning true keeps the
    // response channel open; without it WebKit settles the content
    // script's promise with undefined and can retire the worker first.
    (async () => {
      const oneShot = await call((done) =>
        api.runtime.sendNativeMessage(APP, { type: "worker-ready" }, done),
      );
      let portReply = "unavailable";
      if (api.runtime.connectNative) {
        const port = api.runtime.connectNative(APP);
        port.onMessage.addListener((value) => {
          portReply = JSON.stringify(value ?? null);
        });
        port.postMessage({
          type: "worker-port",
          run: String(message.run ?? ""),
        });
        // The port is the only thing keeping this worker alive, so give
        // the host app a bounded chance to answer before disconnecting.
        await new Promise((resolve) => setTimeout(resolve, 2000));
        port.disconnect();
      }
      respond({ type: "notify-app", oneShot, portReply });
    })().catch((error) =>
      respond({ type: "notify-app", error: String(error) }),
    );
    return true;
  }
  if (message && message.type === "open-tab") {
    // The page's main world has no chrome namespace, so the content
    // script relays the request here where tabs.create is available.
    const url = String(message.url ?? "");
    api.tabs
      .create({ url })
      .then(() => respond({ type: "open-tab", ok: true, url }))
      .catch((error) =>
        respond({ type: "open-tab", ok: false, error: String(error) }),
      );
    return true;
  }
  respond({ type: "unknown", seen: String(message && message.type) });
});
