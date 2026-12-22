// Body of WKWebView.callAsyncJavaScript, in an isolated content world.
// Decode inside the tab: its CSP, data store and proxy still apply, and the
// chrome receives only a tiny PNG, never a URL to fetch independently.
async function readFavicon() {
  if (!/^https?:$/.test(location.protocol)) return "";
  const urls = new Set();
  for (const link of document.querySelectorAll("link[href][rel]")) {
    if (!/(?:^|\s)(?:icon|apple-touch-icon)(?:\s|$)/i.test(link.rel)) continue;
    if (
      /^https?:\/\//i.test(link.href) ||
      (link.href.length < 128 * 1024 && /^data:image\//i.test(link.href))
    ) {
      urls.add(link.href);
    }
    if (urls.size === 4) break;
  }
  urls.add(new URL("/favicon.ico", location.origin).href);
  for (const url of urls) {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.referrerPolicy = "no-referrer";
    const loaded = await new Promise((resolve) => {
      const finish = (ok) => {
        clearTimeout(timer);
        image.onload = image.onerror = null;
        if (!ok) image.removeAttribute("src");
        resolve(ok);
      };
      const timer = setTimeout(() => finish(false), 1800);
      image.onload = () => finish(true);
      image.onerror = () => finish(false);
      image.src = url;
    });
    if (!loaded || !image.naturalWidth || !image.naturalHeight) continue;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 32;
      const scale = 32 / Math.max(image.naturalWidth, image.naturalHeight);
      const w = image.naturalWidth * scale,
        h = image.naturalHeight * scale;
      canvas
        .getContext("2d")
        .drawImage(image, (32 - w) / 2, (32 - h) / 2, w, h);
      return canvas.toDataURL("image/png");
    } catch {
      // Canvas access denied or unsupported image. Try the next candidate.
    }
  }
  return "";
}

// Watch <head> for icon swaps (SPAs change the favicon without a
// navigation commit). Results land in the root element's dataset, which
// the native side reads cheaply via `faviconCached` — no image decode
// happens unless an icon link actually changed.
function installFaviconWatcher() {
  if (window.__surffishFaviconWatcher || !document.head) return;
  window.__surffishFaviconWatcher = true;
  let timer = 0;
  const refresh = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const value = await readFavicon();
      if (value) document.documentElement.dataset.surffishFavicon = value;
    }, 300);
  };
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes") {
        if (record.attributeName !== "href" && record.attributeName !== "rel")
          continue;
        if (
          !/(?:^|\s)(?:icon|apple-touch-icon)(?:\s|$)/i.test(
            record.target.rel || "",
          )
        )
          continue;
        refresh();
        return;
      }
      for (const node of record.addedNodes) {
        if (
          node.nodeType === 1 &&
          node.tagName === "LINK" &&
          /(?:^|\s)(?:icon|apple-touch-icon)(?:\s|$)/i.test(node.rel || "")
        ) {
          refresh();
          return;
        }
      }
    }
  }).observe(document.head, {
    childList: true,
    attributes: true,
    attributeFilter: ["href", "rel"],
    subtree: true,
  });
}
