import { expect, open, test } from "nsh/test";

const desktop = { platform: "macos", width: 1100, height: 760 } as const;

test("the omnibox searches, opens addresses and cancels edits", async () => {
  const app = await open("./App.tsx", desktop);
  const input = "id:omnibox";

  await app.keyboard.press("mod+l");
  await app.keyboard.press("b");
  expect(app.value(input)).toBe("b");
  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.com/redirect",
    title: "Redirected",
    loading: false,
    canGoBack: true,
    canGoForward: false,
  });
  expect(app.value(input)).toBe("b");
  await app.keyboard.press("escape");
  expect(app.value(input)).toBe("https://example.com/redirect");

  for (const [text, url] of [
    [
      "bramble browser & tabs",
      "https://duckduckgo.com/?q=bramble%20browser%20%26%20tabs",
    ],
    ["example.org/docs", "https://example.org/docs"],
    ["http://localhost:8080", "http://localhost:8080"],
  ]) {
    await app.clear(input);
    await app.type(input, text);
    await app.submit(input);
    expect(app.value(input)).toBe(url);
  }
});

test("vertical tabs and the sidebar share tabs without replacing the pages", async () => {
  const app = await open("./App.tsx", desktop);
  const input = "id:omnibox";

  await app.nativeEvent("id:page-1", "navigation", {
    url: "https://example.com/read",
    title: "Reading",
    loading: false,
    canGoBack: true,
    canGoForward: false,
  });
  await app.press("label:New tab");
  expect(app.value(input)).toBe("https://example.com");

  await app.press("label:Use vertical tabs");
  expect(app.shows("id:vertical-tabs")).toBe(true);
  expect(app.shows("id:horizontal-tabs")).toBe(false);
  await app.press("label:Reading");
  expect(app.value(input)).toBe("https://example.com/read");
  expect(app.nativeProps("id:page-1")).toMatchObject({
    props: { initial: { url: "https://example.com" } },
  });

  await app.press("label:Toggle open tabs sidebar");
  expect(app.layout("id:sidebar-panel")?.width).toBeGreaterThan(0);
  await app.press("id:sidebar-panel >> label:Close Reading");
  expect(app.value(input)).toBe("https://example.com");
  expect(app.shows("id:page-1")).toBe(false);
  expect(app.shows("id:page-2")).toBe(true);

  await app.press("label:Toggle extensions sidebar");
  expect(app.texts()).toContain("Load Bramble");
  await app.press("label:Close sidebar");
  expect(app.layout("id:sidebar-panel")?.width ?? 0).toBe(0);
  await app.press("label:Use horizontal tabs");
  expect(app.shows("id:horizontal-tabs")).toBe(true);
  expect(app.shows("id:page-2")).toBe(true);
});

test("the SSH proxy panel reports its status and validates the port", async () => {
  const app = await open("./App.tsx", desktop);
  expect(app.texts()).toContain("SSH proxy stopped");

  await app.clear("label:SSH target");
  await app.type("label:SSH target", "nas");
  await app.clear("label:SOCKS port");
  await app.type("label:SOCKS port", "65536");
  await app.press("label:Start SSH proxy");
  expect(app.texts()).toContain("Enter a port between 1 and 65535");
});
