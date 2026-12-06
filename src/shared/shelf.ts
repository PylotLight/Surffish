import { SIDEBAR_FLOAT, type CardRect } from "./sidebar-card";

/** How the right-side shelf is presented in the browser window. */
export const SHELF_MODES = ["floating", "docked"] as const;
export type ShelfMode = (typeof SHELF_MODES)[number];
export const DEFAULT_SHELF_MODE: ShelfMode = "floating";

export type ShelfPanelKind = "extension" | "builtin";

/** Descriptor for any panel hosted in Surffish's right-side shelf. */
export interface ShelfPanelSpec {
  /** Stable identifier (e.g. `ext:<extensionId>` or `ai`). */
  id: string;
  kind: ShelfPanelKind;
  title: string;
  iconUrl?: string | null;
  url: string;
  preload?: "extension-host" | "none" | string | null;
  allowedOrigin?: string | null;
  extensionId?: string;
}

export interface ShelfPanelSummary {
  id: string;
  kind: ShelfPanelKind;
  title: string;
  iconUrl?: string | null;
}

export interface ShelfState {
  open: boolean;
  mode: ShelfMode;
  pinned: boolean;
  hovered: boolean;
  focused: boolean;
  width: number;
  panel: ShelfPanelSummary | null;
  dark: boolean;
  glass: boolean;
}

export const SHELF_DEFAULT_WIDTH = 360;
export const SHELF_MIN_WIDTH = 260;
export const SHELF_MAX_WIDTH = 640;
export const SHELF_WINDOW_GUTTER = 120;
export const SHELF_HEADER_HEIGHT = 38;
export const SHELF_REVEAL_WIDTH = 18;
export const SHELF_REVEAL_DELAY_MS = 180;
export const SHELF_EXIT_DELAY_MS = 180;
export const SHELF_FLOAT_GAP = SIDEBAR_FLOAT.gap;
export const SHELF_FLOAT_RADIUS = SIDEBAR_FLOAT.radius;

export function normalizeShelfMode(value: unknown): ShelfMode {
  return value === "docked" || value === "floating"
    ? value
    : DEFAULT_SHELF_MODE;
}

export function clampShelfWidth(width: number, windowWidth: number): number {
  const safeWindowWidth = Number.isFinite(windowWidth)
    ? Math.max(0, windowWidth)
    : 0;
  const maxAllowed = Math.max(
    0,
    Math.min(SHELF_MAX_WIDTH, safeWindowWidth - SHELF_WINDOW_GUTTER),
  );
  if (maxAllowed === 0) return 0;
  const minAllowed = Math.min(SHELF_MIN_WIDTH, maxAllowed);
  const raw = Number.isFinite(width) ? Math.round(width) : SHELF_DEFAULT_WIDTH;
  return Math.max(minAllowed, Math.min(maxAllowed, raw));
}

export function isShelfVisible(state: {
  open: boolean;
  mode: ShelfMode;
  pinned: boolean;
  hovered: boolean;
  focused: boolean;
  panel: unknown;
}): boolean {
  if (!state.panel || !state.open) return false;
  if (state.mode === "docked") return true;
  return state.pinned || state.hovered || state.focused;
}

export function shelfFrameRight({
  visible,
  mode,
  width,
  windowWidth,
  fullscreen,
}: {
  visible: boolean;
  mode: ShelfMode;
  width: number;
  windowWidth: number;
  fullscreen: boolean;
}): number {
  if (!visible || mode !== "docked" || fullscreen) return 0;
  return clampShelfWidth(width, windowWidth);
}

export interface ShelfLayoutRects {
  card: CardRect;
  header: CardRect;
  content: CardRect;
  radius: number;
  floating: boolean;
}

const EMPTY_RECT: CardRect = { x: 0, y: 0, width: 0, height: 0 };

export function shelfLayoutRects({
  windowWidth,
  windowHeight,
  toolbarHeight,
  width,
  mode,
  visible,
  fullscreen,
}: {
  windowWidth: number;
  windowHeight: number;
  toolbarHeight: number;
  width: number;
  mode: ShelfMode;
  visible: boolean;
  fullscreen: boolean;
}): ShelfLayoutRects {
  const floating = mode === "floating";
  if (
    !visible ||
    fullscreen ||
    windowWidth <= 0 ||
    windowHeight <= toolbarHeight
  ) {
    return {
      card: { ...EMPTY_RECT },
      header: { ...EMPTY_RECT },
      content: { ...EMPTY_RECT },
      radius: 0,
      floating,
    };
  }
  const top = Math.max(0, Math.round(toolbarHeight));
  const clampedWidth = clampShelfWidth(width, windowWidth);
  if (clampedWidth <= 0) {
    return {
      card: { ...EMPTY_RECT },
      header: { ...EMPTY_RECT },
      content: { ...EMPTY_RECT },
      radius: 0,
      floating,
    };
  }
  let card: CardRect;
  let radius = 0;
  if (floating) {
    const gap = SHELF_FLOAT_GAP;
    const cardWidth = Math.min(
      clampedWidth,
      Math.max(0, Math.round(windowWidth) - gap * 2),
    );
    const cardHeight = Math.max(0, Math.round(windowHeight) - top - gap * 2);
    card = {
      x: Math.max(gap, Math.round(windowWidth) - cardWidth - gap),
      y: top + gap,
      width: cardWidth,
      height: cardHeight,
    };
    radius = SHELF_FLOAT_RADIUS;
  } else {
    card = {
      x: Math.max(0, Math.round(windowWidth) - clampedWidth),
      y: top,
      width: clampedWidth,
      height: Math.max(0, Math.round(windowHeight) - top),
    };
  }
  const headerHeight = Math.min(SHELF_HEADER_HEIGHT, card.height);
  const header: CardRect = {
    x: card.x,
    y: card.y,
    width: card.width,
    height: headerHeight,
  };
  const content: CardRect = {
    x: card.x,
    y: card.y + headerHeight,
    width: card.width,
    height: Math.max(0, card.height - headerHeight),
  };
  return { card, header, content, radius, floating };
}

export function isPointerInRightRevealZone({
  windowX,
  windowWidth,
  revealWidth = SHELF_REVEAL_WIDTH,
}: {
  windowX: number;
  windowWidth: number;
  revealWidth?: number;
}): boolean {
  if (!Number.isFinite(windowX) || !(windowWidth > 0)) return false;
  return windowX >= windowWidth - Math.max(1, revealWidth);
}

export function isPointerOutsideShelfCard({
  windowX,
  windowY,
  card,
}: {
  windowX: number;
  windowY: number;
  card: CardRect;
}): boolean {
  if (card.width <= 0 || card.height <= 0) return true;
  return (
    windowX < card.x ||
    windowX > card.x + card.width ||
    windowY < card.y ||
    windowY > card.y + card.height
  );
}
