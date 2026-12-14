import { httpFallbackUrl, isLocalOrPrivateHost } from "./https-only";
import type { SearchEngineId } from "./types";
import { SURFFISH_SETTINGS_URL } from "./settings-tab";

export const DEFAULT_SEARCH_ENGINE: SearchEngineId = "brave";
export const SURFFISH_QUICK_LINKS_URL = "surffish://quick-links";
export const SEARCH_ENGINES = [
  {
    id: "brave",
    label: "Brave Search",
    searchUrl: "https://search.brave.com/search",
    homeUrl: "https://search.brave.com/",
  },
  {
    id: "duckduckgo",
    label: "DuckDuckGo",
    searchUrl: "https://duckduckgo.com/",
    homeUrl: "https://duckduckgo.com/",
  },
  {
    id: "google",
    label: "Google",
    searchUrl: "https://www.google.com/search",
    homeUrl: "https://www.google.com/",
  },
  {
    id: "bing",
    label: "Bing",
    searchUrl: "https://www.bing.com/search",
    homeUrl: "https://www.bing.com/",
  },
] as const satisfies readonly {
  id: SearchEngineId;
  label: string;
  searchUrl: string;
  homeUrl: string;
}[];

export function isSearchEngineId(value: unknown): value is SearchEngineId {
  return SEARCH_ENGINES.some((engine) => engine.id === value);
}

export function getSearchHomepage(engineId: SearchEngineId): string {
  return (
    SEARCH_ENGINES.find((engine) => engine.id === engineId)?.homeUrl ??
    SEARCH_ENGINES[0].homeUrl
  );
}

/** Local New Tab and Settings content is rendered by the app, so the absence of a BrowserView does not mean it is sleeping. */
export function isBrowserTabSleeping(
  hasBrowserView: boolean,
  url: string,
): boolean {
  return (
    !hasBrowserView &&
    url !== SURFFISH_QUICK_LINKS_URL &&
    url !== SURFFISH_SETTINGS_URL
  );
}

/** Match direct YouTube destinations without accepting lookalike hostnames. */
export function isYouTubeUrl(input: string): boolean {
  try {
    const url = new URL(input);
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    const host = url.hostname.toLowerCase();
    return (
      host === "youtube.com" ||
      host.endsWith(".youtube.com") ||
      host === "youtu.be" ||
      host === "youtube-nocookie.com" ||
      host.endsWith(".youtube-nocookie.com")
    );
  } catch {
    return false;
  }
}

function isIpv4(host: string): boolean {
  const parts = host.split(".");
  return (
    parts.length === 4 &&
    parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
  );
}

function isLoopback(host: string): boolean {
  const normalized = host.replace(/^\[|\]$/g, "").toLowerCase();
  return (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized === "::1" ||
    normalized.startsWith("127.")
  );
}

function searchFor(query: string, engineId: SearchEngineId): string {
  const engine =
    SEARCH_ENGINES.find((candidate) => candidate.id === engineId) ??
    SEARCH_ENGINES[0];
  const url = new URL(engine.searchUrl);
  url.searchParams.set("q", query);
  return url.toString();
}

function parseAbsoluteUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** The page kinds a tab may load: web, a local file, its source view, or the blank page. */
export type NavigableUrlKind = "web" | "file" | "view-source" | "about-blank";

/**
 * What kind of page a fully-formed URL is, or null when a tab may not load it. `view-source:`
 * wraps a web, file or about:blank URL (never another view-source:).
 */
export function navigableUrlKind(value: string): NavigableUrlKind | null {
  const url = parseAbsoluteUrl(value);
  if (!url) return null;
  if (url.protocol === "http:" || url.protocol === "https:")
    return url.hostname ? "web" : null;
  if (url.protocol === "file:") return "file";
  if (url.protocol === "about:")
    return url.pathname.toLowerCase() === "blank" ? "about-blank" : null;
  if (url.protocol === "view-source:") {
    const inner = value.slice(value.indexOf(":") + 1);
    const innerKind = navigableUrlKind(inner);
    return innerKind === "web" ||
      innerKind === "file" ||
      innerKind === "about-blank"
      ? "view-source"
      : null;
  }
  return null;
}

/** Whether a tab may load this fully-formed URL (see navigableUrlKind). */
export function isNavigableUrl(value: string): boolean {
  return navigableUrlKind(value) !== null;
}

/**
 * Schemes handed to the OS instead of loaded, minus Chromium's hard denylist: schemes that
 * execute shell commands or open local resources (file, shell, javascript, …), browser-internal
 * schemes (chrome, surffish, devtools, …) and dead ones Chromium no longer loads (ftp, ws, …).
 */
const BLOCKED_EXTERNAL_SCHEMES = new Set([
  "about",
  "afp",
  "applescript",
  "blob",
  "chrome",
  "chrome-extension",
  "chrome-search",
  "chrome-untrusted",
  "data",
  "devtools",
  "disk",
  "disks",
  "edge",
  "file",
  "filesystem",
  "ftp",
  "gopher",
  "hcp",
  "http",
  "https",
  "ie.http",
  "intent",
  "jar",
  "javascript",
  "mk",
  "moz-extension",
  "ms-browser-extension",
  "ms-help",
  "ms-msdt",
  "nntp",
  "res",
  "shell",
  "smb",
  "surffish",
  "vbscript",
  "view-source",
  "vnd.ms.radio",
  "ws",
  "wss",
]);

/**
 * The external-app scheme of a fully-formed URL (mailto:, tel:, magnet:, spotify:, …), or null
 * when the URL is a tab page, a blocked scheme, or not a URL. Single-letter schemes are drive
 * letters, never app schemes.
 */
export function externalProtocolScheme(value: string): string | null {
  const url = parseAbsoluteUrl(value);
  if (!url) return null;
  const scheme = url.protocol.replace(/:$/, "").toLowerCase();
  if (scheme.length < 2 || BLOCKED_EXTERNAL_SCHEMES.has(scheme)) return null;
  if (navigableUrlKind(value) !== null) return null;
  return scheme;
}

/**
 * Communication schemes a page may hand to the OS on a click, like Chrome's prompt-free mailto
 * handling: opening a mail composer or dialer carries no surprise beyond the click itself. Every
 * other app scheme needs the site's "Open external apps" switch (or a typed address).
 */
const PAGE_SAFE_EXTERNAL_SCHEMES = new Set([
  "facetime",
  "mailto",
  "sms",
  "tel",
]);

export function isPageSafeExternalScheme(scheme: string): boolean {
  return PAGE_SAFE_EXTERNAL_SCHEMES.has(scheme.toLowerCase());
}

/** A typed absolute local path: `/…` (but not protocol-relative `//host`), `C:\…`, or a UNC path. */
export function isLocalPathInput(value: string): boolean {
  return (
    /^[a-z]:[\\/]/i.test(value) ||
    /^[a-z]:$/i.test(value) ||
    value.startsWith("\\\\") ||
    (value.startsWith("/") && !value.startsWith("//"))
  );
}

function fileUrlFromLocalPath(path: string): string | null {
  try {
    if (/^[a-z]:[\\/]/i.test(path) || /^[a-z]:$/i.test(path)) {
      const url = new URL("file://");
      url.pathname = `/${path.replace(/\\/g, "/").replace(/^\/+/, "")}`;
      return url.toString();
    }
    if (path.startsWith("\\\\")) {
      const url = new URL(`file://${path.replace(/\\/g, "/").slice(2)}`);
      url.username = "";
      url.password = "";
      return url.toString();
    }
    const url = new URL(`file://${path}`);
    url.username = "";
    url.password = "";
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Address-bar input that names an external app handler (a typed mailto:, tel:, magnet: or any
 * other app scheme), canonicalized for the OS, or null. Typing the scheme is the consent, as in
 * Chrome's omnibox; host:port input (example.com:8443) and local paths are not schemes. Input
 * with whitespace is ordinary search text here, so a spaced subject must be %20-encoded first.
 */
export function resolveExternalProtocolTarget(input: string): string | null {
  const value = input.trim();
  if (!value || /\s/.test(value) || value.length > 4096) return null;
  if (isLocalPathInput(value)) return null;
  const match = /^([a-z][a-z0-9+.-]*):(.*)$/i.exec(value);
  if (!match) return null;
  const scheme = match[1]!.toLowerCase();
  const rest = match[2]!;
  if (scheme.length < 2) return null;
  // tel:12345 reaches a phone number, not a port; every other scheme followed by digits is a
  // bare host:port address, which the normal resolver handles.
  const bypassesPortGuard =
    scheme === "facetime" ||
    scheme === "magnet" ||
    scheme === "mailto" ||
    scheme === "sms" ||
    scheme === "tel";
  if (!bypassesPortGuard && /^\d+(?:[/?#]|$)/.test(rest)) return null;
  const url = parseAbsoluteUrl(value);
  if (!url) return null;
  const canonical = url.toString();
  return externalProtocolScheme(canonical) ? canonical : null;
}

/** The scheme a page's own URL effectively carries (blob:/view-source: unwrap to their inner page). */
function effectiveSourceScheme(sourceUrl: string): string | null {
  const value = sourceUrl.trim();
  const url = parseAbsoluteUrl(value);
  if (!url) return null;
  if (url.protocol === "blob:") {
    const inner = parseAbsoluteUrl(value.slice("blob:".length));
    return inner ? inner.protocol.replace(/:$/, "").toLowerCase() : "blob";
  }
  if (url.protocol === "view-source:") {
    const inner = parseAbsoluteUrl(value.slice(value.indexOf(":") + 1));
    return inner
      ? inner.protocol.replace(/:$/, "").toLowerCase()
      : "view-source";
  }
  return url.protocol.replace(/:$/, "").toLowerCase();
}

export type PageNavigationDisposition = "allow" | "external" | "block";

/**
 * Whether a page-initiated navigation (link click, script redirect, window.open) may proceed:
 * - web and about:blank targets always load; page-made blob:/data: targets load (Chromium keeps
 *   its own rules on top, as before);
 * - file: targets load only from a local-file page (a web page linking to file:// stays blocked,
 *   here and in Chromium);
 * - view-source: targets never load from a page (typed/trusted navigations only);
 * - external-app schemes report "external" for the caller to hand to the OS under its rules, and
 *   are blocked on redirects, which carry no click to consent with;
 * - everything else (script schemes, browser-internal schemes, dead schemes) is blocked.
 */
export function pageNavigationDisposition(
  sourceUrl: string,
  targetUrl: string,
  isRedirect = false,
): PageNavigationDisposition {
  if (!isRedirect && pageMadeUrlKind(targetUrl)) return "allow";
  const kind = navigableUrlKind(targetUrl);
  if (kind === "web" || kind === "about-blank") return "allow";
  if (kind === "file")
    return effectiveSourceScheme(sourceUrl) === "file" ? "allow" : "block";
  if (kind === "view-source") return "block";
  if (!isRedirect && externalProtocolScheme(targetUrl)) return "external";
  return "block";
}

/**
 * Resolve address-bar input to a tab URL, a search URL, or null when it cannot be opened.
 * Explicit web addresses, local files (file: URLs and typed absolute paths), view-source: and
 * about:blank open in the tab, like Chrome/Edge; blob:/data: and script or browser-internal
 * schemes never open from the address bar. External-app schemes (mailto:, tel:, …) are not tab
 * URLs: the caller hands those to the OS via resolveExternalProtocolTarget instead.
 */
export function resolveNavigationTarget(
  input: string,
  engineId: SearchEngineId = DEFAULT_SEARCH_ENGINE,
): string | null {
  const value = input.trim();
  if (!value) return null;

  // A local file path typed or pasted without a scheme (/Users/me/a.html, C:\docs\a.pdf).
  // Checked before the whitespace/search rule: paths legitimately contain spaces.
  if (isLocalPathInput(value)) return fileUrlFromLocalPath(value);

  const schemeMatch = /^([a-z][a-z0-9+.-]*):(.*)$/i.exec(value);
  const schemeCandidate = schemeMatch?.[1]?.toLowerCase() ?? null;
  const afterColon = schemeMatch?.[2] ?? "";
  // host:port (example.com:8443, localhost:3000) is a bare address, not an explicit scheme.
  const looksLikeHostPort =
    schemeCandidate !== null && /^\d+(?:[/?#]|$)/.test(afterColon);
  const explicitScheme =
    schemeCandidate !== null &&
    schemeCandidate.length > 1 &&
    !looksLikeHostPort &&
    (!schemeCandidate.includes(".") || afterColon.startsWith("//"))
      ? schemeCandidate
      : null;

  if (explicitScheme === "http" || explicitScheme === "https") {
    try {
      const url = new URL(value);
      return url.hostname ? url.toString() : null;
    } catch {
      return null;
    }
  }
  if (explicitScheme === "file") {
    try {
      const url = new URL(value);
      url.username = "";
      url.password = "";
      return url.toString();
    } catch {
      return null;
    }
  }
  if (explicitScheme === "view-source") {
    const innerInput = value.slice(value.indexOf(":") + 1);
    const innerKind = navigableUrlKind(innerInput);
    if (
      innerKind !== "web" &&
      innerKind !== "file" &&
      innerKind !== "about-blank"
    )
      return null;
    try {
      const inner = new URL(innerInput);
      inner.username = "";
      inner.password = "";
      return `view-source:${innerKind === "about-blank" ? "about:blank" : inner.toString()}`;
    } catch {
      return null;
    }
  }
  if (explicitScheme === "about") {
    return navigableUrlKind(value) === "about-blank" ? "about:blank" : null;
  }
  // Every other explicit scheme is refused as a tab page. blob: is the one exception: it falls
  // through to the search below, as before (a copied blob URL means nothing to a fresh omnibox).
  if (explicitScheme !== null && explicitScheme !== "blob") return null;

  // Whitespace is a strong signal that the user entered a search query.
  if (/\s/.test(value)) return searchFor(value, engineId);

  try {
    const url = new URL(`https://${value}`);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const looksLikeAddress =
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.includes(".") ||
      isIpv4(host) ||
      host.includes(":");
    if (!looksLikeAddress) return searchFor(value, engineId);
    // Like Chrome: a typed local address (loopback, RFC 1918/CGNAT/link-local IPs, .local/.lan/
    // .home.arpa/.internal names) opens over plain http. LAN devices (routers, NAS, printers)
    // mostly serve http only, and the ones with https redirect there themselves. Public names
    // try https first; the main process falls back to http if that fails (typedHttpsFallbackUrl).
    if (isLoopback(url.hostname) || isLocalOrPrivateHost(url.hostname))
      url.protocol = "http:";
    return url.toString();
  } catch {
    return searchFor(value, engineId);
  }
}

/**
 * When address-bar `input` had no scheme and resolveNavigationTarget gave it https:// (a public
 * host name), the http:// URL to fall back to if the secure connection fails. Null for explicit
 * schemes, searches and anything already http.
 */
export function typedHttpsFallbackUrl(
  input: string,
  resolvedUrl: string,
): string | null {
  const value = input.trim();
  if (
    !value ||
    /\s/.test(value) ||
    /^https?:/i.test(value) ||
    /^[a-z][a-z\d+.-]*:\/\//i.test(value)
  )
    return null;
  try {
    const resolved = new URL(resolvedUrl);
    if (resolved.protocol !== "https:") return null;
    if (new URL(`https://${value}`).host !== resolved.host) return null;
  } catch {
    return null;
  }
  return httpFallbackUrl(resolvedUrl);
}

export type PageMadeUrlKind = "blob" | "data";

/**
 * blob: (URL.createObjectURL) and data: URLs a page opens itself: a link click, target=_blank or
 * window.open. Never from the address bar (resolveNavigationTarget still refuses them there).
 * Chromium keeps its own rules on top: a blob only resolves in the storage partition (and opener)
 * that made it, and page-initiated top-level data: documents are blocked unless they download.
 * Only blobs minted by a web or local-file page count; opaque-origin blobs (blob:null/...) don't.
 */
export function pageMadeUrlKind(input: string): PageMadeUrlKind | null {
  if (/^data:/i.test(input)) return "data";
  if (!/^blob:/i.test(input)) return null;
  try {
    const inner = new URL(input.slice("blob:".length));
    return inner.protocol === "https:" ||
      inner.protocol === "http:" ||
      inner.protocol === "file:"
      ? "blob"
      : null;
  } catch {
    return null;
  }
}
