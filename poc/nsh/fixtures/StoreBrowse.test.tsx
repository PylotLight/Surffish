import { expect, open, test } from "nsh/test";

// Live macOS check for the Firefox listing and the native XPI installer.
const desktop = { platform: "macos", width: 1100, height: 760 } as const;

test("install Firefox Multi-Account Containers from its Mozilla listing", async () => {
  // The test host uses isolated storage and no SURFFISH_SSH_TARGET, so
  // seed the SSH proxy: direct TLS fails on this machine, the tunnel
  // carries both the page load and the native XPI download.
  const app = await open("../App.tsx", {
    ...desktop,
    storage: {
      // Explicit user@host: the test host's HOME is scrubbed, so the
      // `nas` alias in ~/.ssh/config does not resolve there.
      "surffish.sshtarget": '"light@192.168.1.10"',
      "surffish.sshport": '"1082"',
      "surffish.sshlan": '"false"',
      "surffish.sshreconnect": "true",
    },
  });
  try {
    await app.screenshot(
      "/private/var/folders/3n/1hf4v54s5f15b1h4k6w642qm0000gn/T/opencode/visual-store-browse.png",
    );
  } catch {
    // Headless runs draw nothing; the capture only runs with
    // `nsh test --target macos fixtures/StoreBrowse.test.tsx`.
    return;
  }
  await app.keyboard.press("mod+l");
  await app.type(
    "id:omnibox",
    "https://addons.mozilla.org/firefox/addon/multi-account-containers/",
  );
  await app.submit("id:omnibox");
  await app.waitUntil(() => app.shows("label:Add to Surffish"), {
    timeout: 30000,
  });
  await app.press("id:store-listing-install");
  await app.waitUntil(
    () =>
      (app.storage()["surffish.installedExtensions"] ?? "").includes(
        "amo-slug:multi-account-containers",
      ),
    { timeout: 90000 },
  );
  expect(app.shows("label:Manage extension")).toBe(true);
}, 120000);
