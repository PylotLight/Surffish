/**
 * Main-process state for the small Chrome APIs Electron does not implement for Web Store extensions:
 * action badges, context menus, keyboard commands and omnibox keywords. The extension side of each
 * API lives in the shim injected by web-store-extension-adapter.ts; this module owns the state the
 * extension cannot see (Surffish's own menu, shortcuts and address bar) and sends events back through
 * the extension bridge.
 *
 * Nothing here executes extension code: menu/shortcut callbacks only report a click / keypress to
 * the extension's own listeners over its bridge.
 */
import type { Input } from "electron";
import {
  isReservedExtensionShortcut,
  normalizeCommandShortcut,
  parseOmniboxInput,
  shortcutFromInput,
} from "../shared/extension-api-shortcuts";

const IS_MAC = process.platform === "darwin";

export interface ExtensionBadge {
  text: string;
  backgroundColor?: string;
}

export interface ExtensionMenuItem {
  extensionId: string;
  id: string;
  title: string;
  contexts: string[];
  enabled?: boolean;
}

export interface ExtensionCommand {
  extensionId: string;
  name: string;
  description?: string;
  /** Normalised accelerator, e.g. "Alt+Delete" or "Ctrl+Shift+K". */
  shortcut?: string;
}

export interface ExtensionClickInfo {
  menuItemId: string;
  selectionText?: string;
  linkUrl?: string;
  pageUrl?: string;
  editable?: boolean;
}

type EventDispatcher = (
  id: string,
  name: string,
  details: Record<string, unknown>,
) => void;

const badges = new Map<string, ExtensionBadge>();
const menus = new Map<string, Map<string, ExtensionMenuItem>>();
const commands = new Map<string, Map<string, ExtensionCommand>>();
const keywords = new Map<string, string[]>();
const sidePanelOptions = new Map<string, { path?: string; enabled: boolean }>();
const sidePanelBehaviors = new Map<
  string,
  { openPanelOnActionClick: boolean }
>();
let badgeListener: (() => void) | null = null;
let dispatch: EventDispatcher | null = null;

/** The bridge is per extension and may use a worker or the hidden page; it is set up at load time. */
export function setExtensionEventDispatcher(
  next: EventDispatcher | null,
): void {
  dispatch = next;
}

export function sendExtensionApiEvent(
  id: string,
  name: string,
  details: Record<string, unknown>,
): void {
  dispatch?.(id, name, details);
}

// ---------------------------------------------------------------------------
// Toolbar badges

export function onExtensionBadgeChanged(listener: (() => void) | null): void {
  badgeListener = listener;
}

export function getExtensionBadge(id: string): ExtensionBadge | null {
  return badges.get(id) ?? null;
}

export function setExtensionBadge(id: string, badge: ExtensionBadge): void {
  const current = badges.get(id);
  if (
    current?.text === badge.text &&
    current?.backgroundColor === badge.backgroundColor
  )
    return;
  badges.set(id, { text: badge.text, backgroundColor: badge.backgroundColor });
  badgeListener?.();
}

export function clearExtensionApiState(id: string): void {
  badges.delete(id);
  menus.delete(id);
  commands.delete(id);
  keywords.delete(id);
  sidePanelOptions.delete(id);
  sidePanelBehaviors.delete(id);
  badgeListener?.();
}

// ---------------------------------------------------------------------------
// Context menus

export function setExtensionMenuItems(
  extensionId: string,
  items: readonly ExtensionMenuItem[],
): void {
  menus.set(extensionId, new Map(items.map((item) => [item.id, item])));
}

export function removeExtensionMenuItems(
  extensionId: string,
  ids: readonly string[],
): void {
  const owned = menus.get(extensionId);
  if (!owned) return;
  for (const id of ids) owned.delete(id);
}

export function extensionMenuItems(): readonly ExtensionMenuItem[] {
  return [...menus.values()].flatMap((items) => [...items.values()]);
}

export function clickExtensionMenuItem(
  item: ExtensionMenuItem,
  info: ExtensionClickInfo,
): void {
  if (item.enabled === false) return;
  sendExtensionApiEvent(item.extensionId, "contextMenus.onClicked", {
    info: {
      menuItemId: item.id,
      ...(info.selectionText ? { selectionText: info.selectionText } : {}),
      ...(info.linkUrl ? { linkUrl: info.linkUrl } : {}),
      ...(info.pageUrl ? { pageUrl: info.pageUrl } : {}),
      ...(info.editable !== undefined ? { editable: info.editable } : {}),
    },
  });
}

// ---------------------------------------------------------------------------
// Keyboard commands

export function setExtensionCommands(
  extensionId: string,
  declared: unknown,
): void {
  const parsed = new Map<string, ExtensionCommand>();
  if (declared && typeof declared === "object" && !Array.isArray(declared)) {
    for (const [name, raw] of Object.entries(declared)) {
      const entry =
        raw && typeof raw === "object" && !Array.isArray(raw)
          ? (raw as Record<string, unknown>)
          : {};
      const suggested = entry.suggested_key;
      const shortcut =
        typeof suggested === "string"
          ? normalizeCommandShortcut(suggested, IS_MAC)
          : suggested && typeof suggested === "object"
            ? normalizeCommandShortcut(
                (suggested as Record<string, unknown>).default ??
                  (IS_MAC
                    ? (suggested as Record<string, unknown>).mac
                    : (suggested as Record<string, unknown>).default),
                IS_MAC,
              )
            : null;
      parsed.set(name, {
        extensionId,
        name,
        ...(typeof entry.description === "string"
          ? { description: entry.description }
          : {}),
        ...(shortcut ? { shortcut } : {}),
      });
    }
  }
  commands.set(extensionId, parsed);
}

export function listExtensionCommands(): readonly ExtensionCommand[] {
  return [...commands.values()].flatMap((items) => [...items.values()]);
}

/** Dispatch a key press to every extension that registered a matching shortcut. */
export function dispatchExtensionCommand(input: Input): boolean {
  const shortcut = shortcutFromInput(input, IS_MAC);
  if (!shortcut || isReservedExtensionShortcut(shortcut)) return false;
  let handled = false;
  for (const command of listExtensionCommands()) {
    if (command.shortcut !== shortcut) continue;
    sendExtensionApiEvent(command.extensionId, "commands.onCommand", {
      name: command.name,
    });
    handled = true;
  }
  return handled;
}

// ---------------------------------------------------------------------------
// Omnibox keywords

export function setExtensionOmniboxKeywords(
  extensionId: string,
  keyword: unknown,
): void {
  keywords.set(
    extensionId,
    typeof keyword === "string" && keyword.length > 0 ? [keyword] : [],
  );
}

/** Hand typed "keyword text" to the extension; it decides what to open. */
export function dispatchExtensionOmniboxInput(input: string): boolean {
  let handled = false;
  for (const [extensionId, words] of keywords) {
    const parsed = parseOmniboxInput(input, words);
    if (!parsed) continue;
    sendExtensionApiEvent(extensionId, "omnibox.onInputEntered", {
      text: parsed.text,
    });
    handled = true;
  }
  return handled;
}

// ---------------------------------------------------------------------------
// Side panel options & behavior

export function setExtensionSidePanelOptions(
  extensionId: string,
  options: { path?: string; enabled?: boolean },
  defaultPath?: string | null,
): void {
  const current = getExtensionSidePanelOptions(extensionId, defaultPath);
  sidePanelOptions.set(extensionId, {
    path: options.path ?? current.path,
    enabled: options.enabled ?? current.enabled,
  });
}

export function getExtensionSidePanelOptions(
  extensionId: string,
  defaultPath?: string | null,
): { path?: string; enabled: boolean } {
  const stored = sidePanelOptions.get(extensionId);
  if (stored) return stored;
  return {
    ...(defaultPath ? { path: defaultPath } : {}),
    enabled: Boolean(defaultPath),
  };
}

export function setExtensionSidePanelBehavior(
  extensionId: string,
  behavior: { openPanelOnActionClick?: boolean },
): void {
  const current = getExtensionSidePanelBehavior(extensionId);
  sidePanelBehaviors.set(extensionId, {
    openPanelOnActionClick:
      behavior.openPanelOnActionClick ?? current.openPanelOnActionClick,
  });
}

export function getExtensionSidePanelBehavior(extensionId: string): {
  openPanelOnActionClick: boolean;
} {
  return (
    sidePanelBehaviors.get(extensionId) ?? { openPanelOnActionClick: false }
  );
}
