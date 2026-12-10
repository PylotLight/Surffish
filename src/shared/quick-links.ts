import type { BrowsingHistoryEntry, PinnedSite } from "./types";
import { normalizeBookmarkUrl } from "./bookmarks.ts";
import { normalizeHttpOrigin } from "./persistence.ts";

export const MAX_FREQUENT_SITES = 8;

export interface QuickLinkSite {
  title: string;
  url: string;
  origin: string;
  faviconUrl?: string;
}

/** Host label for a tile: the hostname without a leading "www.". */
function displayHostname(value: string): string {
  try {
    return new URL(value).hostname.replace(/^www\./i, "");
  } catch {
    return value;
  }
}

type MapsKind = "google" | "apple" | "osm" | "bing";

const GOOGLE_HOST = /(^|\.)google\.[a-z]{2,}(\.[a-z]{2,})?$/;

function mapsKind(url: URL): MapsKind | null {
  const host = url.hostname.toLowerCase();
  const path = url.pathname;
  if (
    host.startsWith("maps.google.") ||
    host === "maps.app.goo.gl" ||
    (GOOGLE_HOST.test(host) && (path === "/maps" || path.startsWith("/maps/")))
  )
    return "google";
  if (host === "maps.apple.com") return "apple";
  if (host === "openstreetmap.org" || host.endsWith(".openstreetmap.org"))
    return "osm";
  if (
    host === "maps.bing.com" ||
    (host === "www.bing.com" && path.startsWith("/maps"))
  )
    return "bing";
  return null;
}

function mapsTitle(kind: MapsKind): string {
  switch (kind) {
    case "apple":
      return "Apple Maps";
    case "osm":
      return "OpenStreetMap";
    case "bing":
      return "Bing Maps";
    case "google":
      return "Google Maps";
  }
}

/**
 * Whether a URL is a maps page (Google/Apple/OpenStreetMap/Bing Maps). Maps
 * pages are the one exception to the host-root rule below: a pinned maps
 * place keeps its exact URL instead of collapsing to the search home page.
 */
export function isMapsQuickLinkUrl(value: string): boolean {
  const normalized = normalizeBookmarkUrl(value);
  if (!normalized) return false;
  return mapsKind(new URL(normalized)) !== null;
}

/**
 * Where a New Tab tile for this URL opens: the site root (`scheme://host/`,
 * path/query/hash stripped) for ordinary sites, the exact URL for maps.
 */
export function quickLinkTargetUrl(value: unknown): string | null {
  const normalized = normalizeBookmarkUrl(value);
  if (!normalized) return null;
  const origin = normalizeHttpOrigin(normalized);
  if (!origin) return null;
  return mapsKind(new URL(normalized)) ? normalized : `${origin}/`;
}

/**
 * Parse a typed-in site (the New Tab "Add a site" field) into a pinned site:
 * a bare host ("github.com", "localhost:3000/app") gets a scheme, deep paths
 * collapse to the host root, and maps URLs keep their page. The optional name
 * wins; otherwise the tile is labelled by host (or by the maps service).
 */
export function customPinnedSite(
  input: string,
  name?: string,
): PinnedSite | null {
  const raw = input.trim();
  if (!raw || /\s/.test(raw)) return null;
  let candidate = raw;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    const hostPart = candidate.split(/[/?#]/)[0] ?? "";
    const local =
      hostPart.startsWith("localhost") ||
      hostPart.startsWith("127.") ||
      hostPart.startsWith("[::1]");
    if (!local && !hostPart.includes(".") && !hostPart.includes(":"))
      return null;
    candidate = `${local ? "http" : "https"}://${candidate}`;
  }
  const normalized = normalizeBookmarkUrl(candidate);
  if (!normalized) return null;
  const origin = normalizeHttpOrigin(normalized);
  if (!origin) return null;
  const url = new URL(normalized);
  const kind = mapsKind(url);
  const title =
    name?.trim().slice(0, 80) ||
    (kind ? mapsTitle(kind) : displayHostname(origin));
  return { title, url: kind ? normalized : `${origin}/` };
}

/**
 * The site a history entry counts for in "Most visited": the origin for
 * ordinary sites, and a single stable maps tile per maps service (so every
 * place searched counts toward the one Maps tile, not a tile per place).
 */
function frequentSiteFor(
  rawUrl: string,
): { key: string; url: string; origin: string; title: string } | null {
  const normalized = normalizeBookmarkUrl(rawUrl);
  const origin = normalizeHttpOrigin(rawUrl);
  if (!normalized || !origin) return null;
  const url = new URL(normalized);
  const kind = mapsKind(url);
  if (!kind)
    return { key: origin, url: origin, origin, title: displayHostname(origin) };
  const host = url.hostname.toLowerCase();
  // google.com/maps/... collapses to the maps root on that origin; the
  // dedicated maps hosts already open Maps at their root.
  const onGoogleHost =
    kind === "google" &&
    !host.startsWith("maps.google.") &&
    host !== "maps.app.goo.gl";
  const tileUrl = onGoogleHost
    ? `${origin}/maps`
    : kind === "google" && host === "maps.app.goo.gl"
      ? normalized
      : `${origin}/`;
  return { key: tileUrl, url: tileUrl, origin, title: mapsTitle(kind) };
}

/** Frequently visited sites are derived only from the browser's locally stored history. */
export function buildFrequentSites(
  history: readonly BrowsingHistoryEntry[],
  pinnedSites: readonly PinnedSite[],
  limit = MAX_FREQUENT_SITES,
): QuickLinkSite[] {
  const pinnedOrigins = new Set(
    pinnedSites
      .map((site) => normalizeHttpOrigin(site.url))
      .filter((origin): origin is string => origin !== null),
  );
  const pinnedKeys = new Set(
    pinnedSites.flatMap((site) => {
      const frequent = frequentSiteFor(site.url);
      return frequent ? [frequent.key] : [];
    }),
  );
  const byKey = new Map<
    string,
    {
      count: number;
      newestVisit: number;
      title: string;
      url: string;
      origin: string;
      faviconUrl?: string;
    }
  >();

  for (const entry of history) {
    const frequent = frequentSiteFor(entry.url);
    if (!frequent) continue;
    if (pinnedOrigins.has(frequent.origin) || pinnedKeys.has(frequent.key))
      continue;
    const current = byKey.get(frequent.key);
    if (current) {
      current.count += 1;
      if (entry.visitedAt > current.newestVisit)
        current.newestVisit = entry.visitedAt;
      if (!current.faviconUrl && entry.faviconUrl)
        current.faviconUrl = entry.faviconUrl;
    } else {
      byKey.set(frequent.key, {
        count: 1,
        newestVisit: entry.visitedAt,
        title: frequent.title,
        url: frequent.url,
        origin: frequent.origin,
        ...(entry.faviconUrl ? { faviconUrl: entry.faviconUrl } : {}),
      });
    }
  }

  const safeLimit = Number.isFinite(limit)
    ? Math.max(0, Math.min(MAX_FREQUENT_SITES, Math.floor(limit)))
    : MAX_FREQUENT_SITES;
  return [...byKey.entries()]
    .sort(
      ([keyA, a], [keyB, b]) =>
        b.count - a.count ||
        b.newestVisit - a.newestVisit ||
        keyA.localeCompare(keyB),
    )
    .slice(0, safeLimit)
    .map(([, site]) => ({
      title: site.title || displayHostname(site.origin),
      url: site.url,
      origin: site.origin,
      ...(site.faviconUrl ? { faviconUrl: site.faviconUrl } : {}),
    }));
}

/**
 * A pinned favourite's New Tab tile. Ordinary sites open at their host root
 * (path/query/hash stripped, and a deep page's title replaced by the host so
 * the tile names the site it opens); maps pages are the exception and keep
 * their exact URL and title, so a pinned Google Maps place stays Maps. The
 * stored bookmark itself is untouched — the sidebar strip still opens it.
 */
export function toQuickLinkSite(site: PinnedSite): QuickLinkSite | null {
  const normalized = normalizeBookmarkUrl(site.url);
  const origin = normalizeHttpOrigin(site.url);
  if (!normalized || !origin) return null;
  const url = new URL(normalized);
  const maps = mapsKind(url) !== null;
  const atRoot = url.pathname === "" || url.pathname === "/";
  const title =
    site.title.trim() && (maps || atRoot)
      ? site.title.trim()
      : displayHostname(origin);
  return {
    title: title || displayHostname(origin),
    url: maps ? normalized : `${origin}/`,
    origin,
    ...(site.faviconUrl ? { faviconUrl: site.faviconUrl } : {}),
  };
}

/** Favourite tiles in order, de-duplicated by the URL they open (two deep pages on one host are one tile). */
export function buildFavouriteQuickLinks(
  pinnedSites: readonly PinnedSite[],
): QuickLinkSite[] {
  const seen = new Set<string>();
  const sites: QuickLinkSite[] = [];
  for (const site of pinnedSites) {
    const quickLink = toQuickLinkSite(site);
    if (!quickLink || seen.has(quickLink.url)) continue;
    seen.add(quickLink.url);
    sites.push(quickLink);
  }
  return sites;
}
