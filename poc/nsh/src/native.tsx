import { nativeComponent } from "nsh";
import type { NavItem, Navigation, SwipeEvent } from "./types";

export const TabWeb = nativeComponent<
  {
    initial: { url: string; request?: number; private?: boolean };
    active: boolean;
  },
  {
    navigation: Navigation;
    locationChange: { url: string };
    openTab: {
      url: string;
      active: boolean;
      request: number;
      /** ⌘+click (or a background request): open behind the current tab. */
      background?: boolean;
    };
    /** The trackpad pinch: the live page-zoom factor; `end` carries the
     *  finished one for the per-origin zoom store. */
    magnify: { factor: number; phase: "begin" | "end" };
    /** An extension's options page: opens as a fresh tab, whose web
     *  view is built from the extension context's configuration. */
    openExtensionPage: { url: string };
    find: { count: number; index: number };
    download: {
      id: number;
      name: string;
      state: "downloading" | "done" | "failed";
      path: string;
    };
    downloadProgress: { id: number; progress: number };
    defaultBrowser: { isDefault: boolean };
    libraryExported: { path: string };
    pageDigest: { digest: string };
    /** The page's current text selection (translate selection). */
    selectionText: { text: string };
    /** The local SOCKS proxy probe (Settings → Connection). */
    proxyTest: { ok: boolean; ms: number; error: string | null };
    failed: { url: string; message: string };
    audio: { playing: boolean };
    progress: { progress: number };
    permission: { id: number; host: string; kind: string };
    history: { back: NavItem[]; forward: NavItem[] };
    certificate: { url: string; valid: boolean; chain: string[] };
    favicon: { url: string };
    speech: { speaking: boolean };
    speechVoices: {
      voices: { identifier: string; name: string; language: string }[];
    };
    /** The system's Reduce Transparency accessibility setting. */
    reduceTransparency: { enabled: boolean };
    screenshot: { saved: boolean; path: string; truncated?: boolean };
    /** The wake-snapshot "last picture": a PNG data URI of the viewport. */
    bitmap: { data: string };
    crashed: { reason: string };
    wakeState: { url: string; state: unknown };
    /** A navigation the native side cancelled: an external-app scheme
     *  (mailto:, tel:, a deep link), for the frame's per-scheme policy. */
    externalLink: { url: string; scheme: string };
    /** The page's HTML5 fullscreen flipped (a video going fullscreen). */
    fullscreen: { entering: boolean };
    /** A polled "theater" expansion: a video covering the viewport
     *  without the fullscreen API (page-fullscreen.ts). */
    pageExpanded: { expanded: boolean };
    /** A two-finger trackpad swipe over the page. */
    swipe: SwipeEvent;
    /** The page's own navigator.storage.estimate usage, in bytes (the
     *  site-data row's storage figure for the page behind Settings). */
    storageEstimate: { usage: number | null };
    /** The page's getDisplayMedia wrapper: the frame's ask (an id the
     *  decision answers), the share starting and ending. */
    screenShare: {
      host: string;
      phase: "ask" | "sharing" | "ended";
      id: number;
    };
  }
>("surffish.tab", {
  props: ["initial", "active"],
  events: [
    "navigation",
    "locationChange",
    "openTab",
    "magnify",
    "openExtensionPage",
    "find",
    "download",
    "downloadProgress",
    "defaultBrowser",
    "libraryExported",
    "pageDigest",
    "selectionText",
    "proxyTest",
    "failed",
    "audio",
    "progress",
    "permission",
    "history",
    "certificate",
    "favicon",
    "speech",
    "speechVoices",
    "reduceTransparency",
    "screenshot",
    "bitmap",
    "crashed",
    "wakeState",
    "externalLink",
    "fullscreen",
    "pageExpanded",
    "swipe",
    "storageEstimate",
    "screenShare",
  ],
});

/** An SF Symbol drawn by AppKit — the frame's real icons. macOS only;
 *  an unknown name simply renders nothing. */
export const SymbolIcon = nativeComponent<
  {
    name: string;
    size?: number;
    color?: string;
    weight?: string;
    scale?: string;
  },
  {}
>("surffish.icon", {
  props: ["name", "size", "color", "weight", "scale"],
});
