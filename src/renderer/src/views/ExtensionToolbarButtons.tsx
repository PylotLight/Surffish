import { useEffect, useRef, useState } from "react";
import { useStoredState } from "../lib/stored-state";
import { usePopoverDismiss } from "../lib/popover-dismiss";
import type {
  WebStoreExtensionsState,
  WebStoreExtensionSummary,
} from "../../../shared/types";
import { runExtensionAction } from "./useWebStoreExtensions";
import {
  useReturnFocusRef,
  useToolbarOpenRequest,
  useToolbarSlot,
} from "./toolbar/toolbar-slot";
import { PinGlyph } from "./toolbar/ToolbarGlyph";

/** Toolbar pin overrides by extension id (`bramble` for the built-in password manager). */
const PIN_STORAGE_KEY = "surffish.toolbar.extensionPins";
export const BRAMBLE_TOOLBAR_ID = "bramble";

type PinMap = Record<string, boolean>;

/**
 * Which extensions sit on the toolbar. Background-only extensions (no popup) start hidden in the
 * overflow menu; everything else starts pinned.
 */
export function useExtensionPins(): {
  isPinned: (id: string, hasPopup: boolean) => boolean;
  setPinned: (id: string, pinned: boolean) => void;
} {
  const [pins, setPins] = useStoredState<PinMap>(PIN_STORAGE_KEY, {});
  return {
    isPinned: (id, hasPopup) => pins[id] ?? hasPopup,
    setPinned: (id, pinned) => setPins({ ...pins, [id]: pinned }),
  };
}

export interface BrambleToolbarEntry {
  label: string;
  iconSrc: string;
  disabled: boolean;
  onOpen: () => void;
  /** Alt-click / right-click on the Bramble row: the extension menu. */
  onShowMenu?: () => void;
}

interface Props {
  state: WebStoreExtensionsState;
  setState: (state: WebStoreExtensionsState) => void;
  pins: ReturnType<typeof useExtensionPins>;
  bramble?: BrambleToolbarEntry;
  onManage: () => void;
  /** "Customize toolbar…" in an extension's menu. */
  onCustomize?: () => void;
  /** Lets the shell grow the toolbar view so the menu isn't clipped by the page view. */
  onMenuOpenChange?: (open: boolean) => void;
}

function ExtensionIcon({
  extension,
}: {
  extension: WebStoreExtensionSummary;
}): React.JSX.Element {
  return extension.iconDataUrl ? (
    <img
      className="extension-toolbar-icon"
      src={extension.iconDataUrl}
      alt=""
    />
  ) : (
    <span className="extension-toolbar-fallback" aria-hidden="true">
      {extension.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Pinned Web Store extensions on the toolbar, plus a puzzle-piece overflow menu for the rest. */
export function ExtensionToolbarButtons({
  state,
  setState,
  pins,
  bramble,
  onManage,
  onCustomize,
  onMenuOpenChange,
}: Props): React.JSX.Element | null {
  const [menuOpen, setMenuOpen] = useState(false);
  const controlRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const active = state.extensions.filter(
    (extension) => extension.enabled && extension.loaded,
  );
  const pinned = active.filter(
    (extension) =>
      (extension.hasPopup || extension.hasOptions || extension.hasSidePanel) &&
      pins.isPinned(
        extension.id,
        extension.hasPopup || Boolean(extension.hasSidePanel),
      ),
  );

  useEffect(() => {
    onMenuOpenChange?.(menuOpen);
  }, [menuOpen, onMenuOpenChange]);

  const { folded } = useToolbarSlot();
  const returnFocusRef = useReturnFocusRef(menuButtonRef);
  useToolbarOpenRequest("extensions", () => setMenuOpen(true));
  usePopoverDismiss(menuOpen, controlRef, () => setMenuOpen(false), {
    returnFocusRef,
    preventEscapeDefault: true,
  });

  const openExtension = (
    extension: WebStoreExtensionSummary,
    anchorEl: HTMLElement,
  ): void => {
    if (!extension.hasPopup && !extension.hasSidePanel) {
      if (extension.hasOptions)
        void runExtensionAction(
          () => window.api.browser.extensions.openOptions(extension.id),
          setState,
          state,
        );
      return;
    }
    const bounds = anchorEl.getBoundingClientRect();
    const anchor = {
      x: bounds.left,
      y: bounds.top,
      width: bounds.width,
      height: bounds.height,
    };
    void runExtensionAction(
      () => window.api.browser.extensions.openPopup(extension.id, anchor),
      setState,
      state,
    );
  };

  const showExtensionMenu = async (
    extension: WebStoreExtensionSummary,
    pinnedState: boolean,
    canPin: boolean,
  ): Promise<void> => {
    const action = await window.api.browser.extensions.showMenu(extension.id, {
      pinned: pinnedState,
      canPin,
    });
    if (action === "toggle-pin") pins.setPinned(extension.id, !pinnedState);
    else if (action === "manage") onManage();
    else if (action === "customize") onCustomize?.();
  };

  if (active.length === 0 && !bramble) return null;

  return (
    <div
      className="extension-toolbar-buttons"
      role="group"
      aria-label="Extensions"
      ref={controlRef}
    >
      {!folded &&
        pinned.map((extension) => (
          <button
            key={extension.id}
            className={`toolbar-button extension-toolbar-button${state.popupOpenId === extension.id ? " is-open" : ""}`}
            type="button"
            aria-label={extension.name}
            aria-haspopup={extension.hasPopup ? "dialog" : undefined}
            aria-expanded={
              extension.hasPopup
                ? state.popupOpenId === extension.id
                : undefined
            }
            title={`${extension.name} · Alt-click or right-click for menu`}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              void showExtensionMenu(extension, true, true);
            }}
            onClick={(event) => {
              if (event.altKey) {
                event.preventDefault();
                void showExtensionMenu(extension, true, true);
                return;
              }
              openExtension(extension, event.currentTarget);
            }}
          >
            <ExtensionIcon extension={extension} />
            {extension.badge?.text && (
              <span
                className="extension-toolbar-badge"
                style={{
                  backgroundColor: extension.badge.backgroundColor,
                }}
              >
                {extension.badge.text}
              </span>
            )}
          </button>
        ))}
      <div className="extension-overflow-control">
        <button
          ref={menuButtonRef}
          hidden={folded}
          className={`toolbar-button extension-overflow-button${menuOpen ? " is-open" : ""}`}
          type="button"
          aria-label="Extensions"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls="extensions-menu"
          title="Extensions"
          onClick={() => setMenuOpen((open) => !open)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M10 4.5a2 2 0 0 1 4 0V6h3.5A1.5 1.5 0 0 1 19 7.5V11h-1.5a2 2 0 0 0 0 4H19v3.5a1.5 1.5 0 0 1-1.5 1.5H14v-1.5a2 2 0 0 0-4 0V20H6.5A1.5 1.5 0 0 1 5 18.5V15h1.5a2 2 0 0 0 0-4H5V7.5A1.5 1.5 0 0 1 6.5 6H10z" />
          </svg>
        </button>
        {menuOpen && (
          <div
            id="extensions-menu"
            className="extensions-menu"
            role="menu"
            aria-label="Extensions"
          >
            <header className="extensions-menu-header">
              <strong>Extensions</strong>
              <span>{active.length + (bramble ? 1 : 0)} active</span>
            </header>
            <ul className="extensions-menu-list">
              {bramble &&
                (() => {
                  const isPinned = pins.isPinned(BRAMBLE_TOOLBAR_ID, true);
                  return (
                    <li className="extensions-menu-row">
                      <button
                        type="button"
                        role="menuitem"
                        className="extensions-menu-open"
                        disabled={bramble.disabled}
                        title="Open Bramble · Alt-click or right-click for menu"
                        onContextMenu={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          setMenuOpen(false);
                          bramble.onShowMenu?.();
                        }}
                        onClick={(event) => {
                          setMenuOpen(false);
                          if (event.altKey && bramble.onShowMenu) {
                            event.preventDefault();
                            bramble.onShowMenu();
                            return;
                          }
                          bramble.onOpen();
                        }}
                      >
                        <img
                          className="extension-toolbar-icon"
                          src={bramble.iconSrc}
                          alt=""
                        />
                        <span className="extensions-menu-name">
                          {bramble.label}
                          <small>Built in</small>
                        </span>
                      </button>
                      <button
                        type="button"
                        className={`extensions-menu-pin${isPinned ? " is-pinned" : ""}`}
                        aria-pressed={isPinned}
                        aria-label={
                          isPinned
                            ? "Hide Bramble from toolbar"
                            : "Show Bramble on toolbar"
                        }
                        title={
                          isPinned ? "Hide from toolbar" : "Pin to toolbar"
                        }
                        onClick={() =>
                          pins.setPinned(BRAMBLE_TOOLBAR_ID, !isPinned)
                        }
                      >
                        <PinGlyph pinned={isPinned} />
                      </button>
                    </li>
                  );
                })()}
              {active.map((extension) => {
                const canPin =
                  extension.hasPopup ||
                  extension.hasOptions ||
                  Boolean(extension.hasSidePanel);
                const isPinned =
                  canPin &&
                  pins.isPinned(
                    extension.id,
                    extension.hasPopup || Boolean(extension.hasSidePanel),
                  );
                return (
                  <li className="extensions-menu-row" key={extension.id}>
                    <button
                      type="button"
                      role="menuitem"
                      className="extensions-menu-open"
                      disabled={!canPin}
                      title={
                        canPin
                          ? `Open ${extension.name}`
                          : `${extension.name} runs in the background`
                      }
                      onContextMenu={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        setMenuOpen(false);
                        void showExtensionMenu(extension, isPinned, canPin);
                      }}
                      onClick={(event) => {
                        setMenuOpen(false);
                        if (event.altKey) {
                          event.preventDefault();
                          void showExtensionMenu(extension, isPinned, canPin);
                          return;
                        }
                        openExtension(
                          extension,
                          (folded
                            ? returnFocusRef.current
                            : menuButtonRef.current) ?? event.currentTarget,
                        );
                      }}
                    >
                      <ExtensionIcon extension={extension} />
                      {extension.badge?.text && (
                        <span
                          className="extension-toolbar-badge"
                          style={{
                            backgroundColor: extension.badge.backgroundColor,
                          }}
                        >
                          {extension.badge.text}
                        </span>
                      )}
                      <span className="extensions-menu-name">
                        {extension.name}
                        <small>
                          {extension.hasPopup
                            ? "Popup"
                            : extension.hasOptions
                              ? "Options only"
                              : "Background only"}
                        </small>
                      </span>
                    </button>
                    {canPin && (
                      <button
                        type="button"
                        className={`extensions-menu-pin${isPinned ? " is-pinned" : ""}`}
                        aria-pressed={isPinned}
                        aria-label={
                          isPinned
                            ? `Hide ${extension.name} from toolbar`
                            : `Show ${extension.name} on toolbar`
                        }
                        title={
                          isPinned ? "Hide from toolbar" : "Pin to toolbar"
                        }
                        onClick={() => pins.setPinned(extension.id, !isPinned)}
                      >
                        <PinGlyph pinned={isPinned} />
                      </button>
                    )}
                  </li>
                );
              })}
              {active.length === 0 && !bramble && (
                <li className="extensions-menu-empty">No extensions running</li>
              )}
            </ul>
            <button
              type="button"
              role="menuitem"
              className="extensions-menu-manage"
              onClick={() => {
                setMenuOpen(false);
                onManage();
              }}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4 18 18M6 18l1.6-1.6M16.4 7.6 18 6" />
              </svg>
              Manage extensions
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
