import assert from "node:assert/strict";
import test from "node:test";
import {
  externalProtocolScheme,
  isBrowserTabSleeping,
  isNavigableUrl,
  isPageSafeExternalScheme,
  isYouTubeUrl,
  navigableUrlKind,
  pageMadeUrlKind,
  pageNavigationDisposition,
  resolveExternalProtocolTarget,
  resolveNavigationTarget,
  SURFFISH_QUICK_LINKS_URL,
  typedHttpsFallbackUrl,
} from "./navigation.ts";

test("keeps explicit HTTP and HTTPS URLs as URLs", () => {
  assert.equal(
    resolveNavigationTarget("https://example.org/path"),
    "https://example.org/path",
  );
  assert.equal(
    resolveNavigationTarget("http://example.org"),
    "http://example.org/",
  );
});

test("adds HTTPS to domain-like addresses", () => {
  assert.equal(resolveNavigationTarget("example.org"), "https://example.org/");
  assert.equal(
    resolveNavigationTarget("example.org:8443/a"),
    "https://example.org:8443/a",
  );
});

test("uses HTTP for loopback development addresses", () => {
  assert.equal(
    resolveNavigationTarget("localhost:3000"),
    "http://localhost:3000/",
  );
  assert.equal(
    resolveNavigationTarget("127.0.0.1:8080"),
    "http://127.0.0.1:8080/",
  );
});

test("uses HTTP for typed local-network addresses (like Chrome), HTTPS for public ones", () => {
  assert.equal(resolveNavigationTarget("192.168.1.10"), "http://192.168.1.10/");
  assert.equal(
    resolveNavigationTarget("192.168.1.10/admin?x=1"),
    "http://192.168.1.10/admin?x=1",
  );
  assert.equal(
    resolveNavigationTarget("10.0.0.5:8080"),
    "http://10.0.0.5:8080/",
  );
  assert.equal(resolveNavigationTarget("172.20.1.1"), "http://172.20.1.1/");
  assert.equal(resolveNavigationTarget("169.254.10.1"), "http://169.254.10.1/");
  assert.equal(resolveNavigationTarget("100.100.1.2"), "http://100.100.1.2/");
  assert.equal(
    resolveNavigationTarget("printer.local"),
    "http://printer.local/",
  );
  assert.equal(resolveNavigationTarget("nas.lan"), "http://nas.lan/");
  assert.equal(
    resolveNavigationTarget("router.home.arpa"),
    "http://router.home.arpa/",
  );
  assert.equal(
    resolveNavigationTarget("grafana.internal:3000"),
    "http://grafana.internal:3000/",
  );
  assert.equal(resolveNavigationTarget("[fd00::1]"), "http://[fd00::1]/");
  // Public and look-alike addresses still try https first.
  assert.equal(resolveNavigationTarget("172.32.0.1"), "https://172.32.0.1/");
  assert.equal(resolveNavigationTarget("8.8.8.8"), "https://8.8.8.8/");
  assert.equal(
    resolveNavigationTarget("local.example.com"),
    "https://local.example.com/",
  );
  // Explicit schemes are never changed.
  assert.equal(
    resolveNavigationTarget("http://192.168.1.10"),
    "http://192.168.1.10/",
  );
  assert.equal(
    resolveNavigationTarget("https://192.168.1.1"),
    "https://192.168.1.1/",
  );
});

test("typed bare public hosts fall back to http when https fails; nothing else does", () => {
  assert.equal(
    typedHttpsFallbackUrl("example.org", "https://example.org/"),
    "http://example.org/",
  );
  assert.equal(
    typedHttpsFallbackUrl(" example.org/a?b=1 ", "https://example.org/a?b=1"),
    "http://example.org/a?b=1",
  );
  assert.equal(
    typedHttpsFallbackUrl("https://example.org", "https://example.org/"),
    null,
  );
  assert.equal(
    typedHttpsFallbackUrl("http://example.org", "http://example.org/"),
    null,
  );
  assert.equal(
    typedHttpsFallbackUrl("192.168.1.10", "http://192.168.1.10/"),
    null,
  );
  assert.equal(
    typedHttpsFallbackUrl("cats", "https://search.brave.com/search?q=cats"),
    null,
  );
  assert.equal(
    typedHttpsFallbackUrl(
      "best coffee",
      "https://search.brave.com/search?q=best+coffee",
    ),
    null,
  );
  assert.equal(typedHttpsFallbackUrl("gh", "https://github.com/"), null);
});

test("sends ordinary text to Brave Search by default", () => {
  assert.equal(
    resolveNavigationTarget("cats"),
    "https://search.brave.com/search?q=cats",
  );
  assert.equal(
    resolveNavigationTarget("best coffee near me"),
    "https://search.brave.com/search?q=best+coffee+near+me",
  );
});

test("sends searches to the selected provider", () => {
  assert.equal(
    resolveNavigationTarget("cats", "duckduckgo"),
    "https://duckduckgo.com/?q=cats",
  );
  assert.equal(
    resolveNavigationTarget("cats", "google"),
    "https://www.google.com/search?q=cats",
  );
  assert.equal(
    resolveNavigationTarget("cats", "bing"),
    "https://www.bing.com/search?q=cats",
  );
});

test("rejects unsafe schemes and empty input", () => {
  assert.equal(resolveNavigationTarget("javascript:alert(1)"), null);
  assert.equal(resolveNavigationTarget("data:text/html,<h1>hi</h1>"), null);
  assert.equal(resolveNavigationTarget("vbscript:msgbox(1)"), null);
  assert.equal(resolveNavigationTarget("chrome://settings"), null);
  assert.equal(resolveNavigationTarget("surffish://quick-links"), null);
  assert.equal(
    resolveNavigationTarget("devtools://devtools/bundled/x.html"),
    null,
  );
  assert.equal(resolveNavigationTarget("ftp://example.com/file.txt"), null);
  assert.equal(resolveNavigationTarget("about:settings"), null);
  assert.equal(resolveNavigationTarget("   "), null);
});

test("opens typed local files like other browsers (file: URLs)", () => {
  assert.equal(
    resolveNavigationTarget(
      "file:///Users/lochy/Documents/NotesVault/personal/Creative%20Work/Unwritten/Maps/system_map.html",
    ),
    "file:///Users/lochy/Documents/NotesVault/personal/Creative%20Work/Unwritten/Maps/system_map.html",
  );
  assert.equal(
    resolveNavigationTarget("file:/tmp/a.html"),
    "file:///tmp/a.html",
  );
  // The URL parser canonicalizes a localhost file host away.
  assert.equal(
    resolveNavigationTarget("file://localhost/tmp/a.html"),
    "file:///tmp/a.html",
  );
  assert.equal(
    resolveNavigationTarget("file://server/share/a.html"),
    "file://server/share/a.html",
  );
  assert.equal(
    resolveNavigationTarget("FILE:///tmp/a.HTML"),
    "file:///tmp/a.HTML",
  );
  // Any file type the browser can show or download, not only documents.
  assert.equal(
    resolveNavigationTarget("file:///tmp/notes.txt"),
    "file:///tmp/notes.txt",
  );
  assert.equal(
    resolveNavigationTarget("file:///tmp/archive.zip"),
    "file:///tmp/archive.zip",
  );
});

test("opens typed absolute local paths as files", () => {
  assert.equal(
    resolveNavigationTarget("/Users/me/My Page.html"),
    "file:///Users/me/My%20Page.html",
  );
  assert.equal(resolveNavigationTarget("/tmp/a.html"), "file:///tmp/a.html");
  assert.equal(
    resolveNavigationTarget("C:\\docs\\a.pdf"),
    "file:///C:/docs/a.pdf",
  );
  assert.equal(
    resolveNavigationTarget("C:/docs/a.pdf"),
    "file:///C:/docs/a.pdf",
  );
  assert.equal(
    resolveNavigationTarget("\\\\server\\share\\a.html"),
    "file://server/share/a.html",
  );
  // Protocol-relative web addresses stay web addresses.
  assert.equal(
    resolveNavigationTarget("//example.com/x"),
    "https://example.com/x",
  );
});

test("opens view-source: and about:blank typed addresses", () => {
  assert.equal(
    resolveNavigationTarget("view-source:https://example.org/a"),
    "view-source:https://example.org/a",
  );
  assert.equal(
    resolveNavigationTarget("view-source:file:///tmp/a.html"),
    "view-source:file:///tmp/a.html",
  );
  assert.equal(
    resolveNavigationTarget("view-source:about:blank"),
    "view-source:about:blank",
  );
  assert.equal(resolveNavigationTarget("about:blank"), "about:blank");
  assert.equal(resolveNavigationTarget("ABOUT:BLANK#frag"), "about:blank");
  assert.equal(
    resolveNavigationTarget("view-source:view-source:https://example.org/"),
    null,
  );
  assert.equal(
    resolveNavigationTarget("view-source:javascript:alert(1)"),
    null,
  );
  assert.equal(resolveNavigationTarget("view-source:example.com"), null);
});

test("classifies navigable and external URLs", () => {
  assert.equal(navigableUrlKind("https://example.com/"), "web");
  assert.equal(navigableUrlKind("file:///tmp/a.html"), "file");
  assert.equal(
    navigableUrlKind("view-source:https://example.com/"),
    "view-source",
  );
  assert.equal(navigableUrlKind("about:blank"), "about-blank");
  assert.equal(navigableUrlKind("about:version"), null);
  assert.equal(navigableUrlKind("chrome-extension://abc/popup.html"), null);
  assert.equal(navigableUrlKind("blob:https://example.com/x"), null);
  assert.equal(isNavigableUrl("file:///tmp/a.html"), true);
  assert.equal(isNavigableUrl("mailto:a@b.c"), false);
  assert.equal(externalProtocolScheme("mailto:a@b.c"), "mailto");
  assert.equal(externalProtocolScheme("magnet:?xt=urn:btih:x"), "magnet");
  assert.equal(externalProtocolScheme("ftp://example.com/x"), null);
  assert.equal(externalProtocolScheme("file:///tmp/a.html"), null);
  assert.equal(externalProtocolScheme("javascript:alert(1)"), null);
  assert.equal(isPageSafeExternalScheme("mailto"), true);
  assert.equal(isPageSafeExternalScheme("tel"), true);
  assert.equal(isPageSafeExternalScheme("magnet"), false);
  assert.equal(isPageSafeExternalScheme("spotify"), false);
});

test("resolves typed external-app schemes for the OS hand-off", () => {
  assert.equal(
    resolveExternalProtocolTarget("mailto:someone@example.com?subject=hi"),
    "mailto:someone@example.com?subject=hi",
  );
  assert.equal(
    resolveExternalProtocolTarget("tel:+1-555-0100"),
    "tel:+1-555-0100",
  );
  assert.equal(resolveExternalProtocolTarget("tel:12345"), "tel:12345");
  assert.equal(
    resolveExternalProtocolTarget("sms:12345?&body=hi"),
    "sms:12345?&body=hi",
  );
  assert.equal(
    resolveExternalProtocolTarget("magnet:?xt=urn:btih:abc123"),
    "magnet:?xt=urn:btih:abc123",
  );
  assert.equal(
    resolveExternalProtocolTarget("spotify:track:123"),
    "spotify:track:123",
  );
  assert.equal(
    resolveExternalProtocolTarget("vscode://file/Users/me/a.ts"),
    "vscode://file/Users/me/a.ts",
  );
  // Not external: bare hosts (with or without a port), tab pages, blocked schemes, searches.
  assert.equal(resolveExternalProtocolTarget("example.com:8080"), null);
  assert.equal(resolveExternalProtocolTarget("localhost:3000"), null);
  assert.equal(resolveExternalProtocolTarget("https://example.com/"), null);
  assert.equal(resolveExternalProtocolTarget("file:///tmp/a.html"), null);
  assert.equal(resolveExternalProtocolTarget("/tmp/a.html"), null);
  assert.equal(resolveExternalProtocolTarget("javascript:alert(1)"), null);
  assert.equal(resolveExternalProtocolTarget("chrome://settings"), null);
  assert.equal(resolveExternalProtocolTarget("surffish://quick-links"), null);
  assert.equal(resolveExternalProtocolTarget("a:b"), null);
  assert.equal(resolveExternalProtocolTarget("best coffee near me"), null);
  assert.equal(resolveExternalProtocolTarget("mailto:a@b.c with spaces"), null);
});

test("page-initiated navigations follow the source page's scheme", () => {
  const allow = "allow" as const;
  assert.equal(
    pageNavigationDisposition("https://a.test/", "https://b.test/"),
    allow,
  );
  assert.equal(
    pageNavigationDisposition("https://a.test/", "file:///tmp/a.html"),
    "block",
  );
  assert.equal(
    pageNavigationDisposition("file:///tmp/a.html", "file:///tmp/b.html"),
    allow,
  );
  assert.equal(
    pageNavigationDisposition("file:///tmp/a.html", "https://b.test/"),
    allow,
  );
  assert.equal(
    pageNavigationDisposition(
      "file:///tmp/a.html",
      "view-source:https://b.test/",
    ),
    "block",
  );
  assert.equal(
    pageNavigationDisposition("https://a.test/", "view-source:https://b.test/"),
    "block",
  );
  assert.equal(
    pageNavigationDisposition("https://a.test/", "about:blank"),
    allow,
  );
  assert.equal(
    pageNavigationDisposition("https://a.test/", "mailto:a@b.c"),
    "external",
  );
  assert.equal(
    pageNavigationDisposition("https://a.test/", "mailto:a@b.c", true),
    "block",
  );
  assert.equal(
    pageNavigationDisposition("https://a.test/", "spotify:track:1"),
    "external",
  );
  assert.equal(
    pageNavigationDisposition("https://a.test/", "javascript:alert(1)"),
    "block",
  );
  assert.equal(
    pageNavigationDisposition("https://a.test/", "chrome://settings"),
    "block",
  );
  assert.equal(
    pageNavigationDisposition("https://a.test/", "ftp://a.test/x"),
    "block",
  );
  assert.equal(
    pageNavigationDisposition("https://a.test/", "blob:https://a.test/uuid"),
    allow,
  );
  assert.equal(
    pageNavigationDisposition("https://a.test/", "data:text/html,hi"),
    allow,
  );
  assert.equal(
    pageNavigationDisposition("blob:file:///uuid", "file:///tmp/a.html"),
    allow,
  );
  assert.equal(
    pageNavigationDisposition("blob:https://a.test/uuid", "file:///tmp/a.html"),
    "block",
  );
  assert.equal(
    pageNavigationDisposition("about:blank", "file:///tmp/a.html"),
    "block",
  );
  assert.equal(pageNavigationDisposition("", "file:///tmp/a.html"), "block");
});

test("does not mark the renderer-owned New Tab as sleeping when it has no BrowserView", () => {
  assert.equal(isBrowserTabSleeping(false, SURFFISH_QUICK_LINKS_URL), false);
  assert.equal(isBrowserTabSleeping(false, "https://example.org/"), true);
  assert.equal(isBrowserTabSleeping(true, "https://example.org/"), false);
});

test("recognizes YouTube destinations without matching lookalike hosts or schemes", () => {
  assert.equal(isYouTubeUrl("https://www.youtube.com/watch?v=abc"), true);
  assert.equal(isYouTubeUrl("https://music.youtube.com/watch?v=abc"), true);
  assert.equal(isYouTubeUrl("https://youtu.be/abc"), true);
  assert.equal(
    isYouTubeUrl("https://www.youtube-nocookie.com/embed/abc"),
    true,
  );
  assert.equal(
    isYouTubeUrl("https://youtube.com.attacker.example/watch?v=abc"),
    false,
  );
  assert.equal(isYouTubeUrl("https://notyoutube.com/watch?v=abc"), false);
  assert.equal(isYouTubeUrl("javascript:https://youtube.com/"), false);
  assert.equal(isYouTubeUrl("not a URL"), false);
});

test("recognizes page-made blob: and data: URLs only", () => {
  assert.equal(
    pageMadeUrlKind(
      "blob:https://example.com/0f8a6c1e-1111-4222-8333-444455556666",
    ),
    "blob",
  );
  assert.equal(pageMadeUrlKind("blob:http://127.0.0.1:8080/abc"), "blob");
  assert.equal(pageMadeUrlKind("blob:file:///abc"), "blob");
  assert.equal(pageMadeUrlKind("data:application/pdf;base64,JVBERi0="), "data");
  assert.equal(pageMadeUrlKind("DATA:text/plain,hi"), "data");
  assert.equal(pageMadeUrlKind("blob:null/abc"), null);
  assert.equal(pageMadeUrlKind("blob:chrome-extension://abc/def"), null);
  assert.equal(pageMadeUrlKind("blob:"), null);
  assert.equal(pageMadeUrlKind("https://example.com/blob:x"), null);
  assert.equal(pageMadeUrlKind("javascript:alert(1)"), null);
});

test("the address bar never opens blob: or data: URLs", () => {
  assert.match(
    resolveNavigationTarget("blob:https://example.com/abc") ?? "",
    /^https:\/\/search\.brave\.com\//,
  );
  assert.equal(resolveNavigationTarget("data:text/html,<h1>hi</h1>"), null);
});
