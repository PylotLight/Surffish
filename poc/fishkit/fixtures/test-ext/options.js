// FishKit extension fixture: options page. Same identity report as the
// popup, tagged so the probe can tell the two extension URLs apart.
(() => {
  const api = globalThis.browser ?? globalThis.chrome;
  const status = document.getElementById("status");
  const parts = ["options", String(api.runtime.id ?? "?")];
  const manifest = api.runtime.getManifest ? api.runtime.getManifest() : null;
  if (manifest)
    parts.push(String(manifest.name ?? "?"), String(manifest.version ?? "?"));
  status.textContent = parts.join(":");
})();
