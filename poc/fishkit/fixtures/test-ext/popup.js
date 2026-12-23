// FishKit extension fixture: popup page. Reports the extension identity it
// was loaded under, so the probe can prove the popup runs inside the loaded
// context rather than as a plain web page.
(() => {
  const api = globalThis.browser ?? globalThis.chrome;
  const status = document.getElementById("status");
  const parts = ["popup", String(api.runtime.id ?? "?")];
  const manifest = api.runtime.getManifest ? api.runtime.getManifest() : null;
  if (manifest)
    parts.push(String(manifest.name ?? "?"), String(manifest.version ?? "?"));
  status.textContent = parts.join(":");
})();
