/**
 * Entry point web-store-extensions.ts loads on demand for extensions that use declarativeNetRequest
 * or webNavigation: Surffish's DNR enforcement plus the channel into the extension's worker
 * (service-worker preload, or the hidden bridge page as fallback). Kept out of the startup
 * bundle (most profiles have no such extension).
 */
import type { Session, WebContents } from "electron";
import {
  manifestUsesDnr,
  registerExtensionDnr,
  unregisterExtensionDnr,
} from "./extension-dnr";
import {
  disposeExtensionBridges,
  sendExtensionEvent,
  startExtensionBridge,
  stopExtensionBridge,
} from "./extension-bridge";
import {
  clearExtensionApiState,
  setExtensionCommands,
  setExtensionEventDispatcher,
  setExtensionOmniboxKeywords,
} from "./extension-api-host";

export interface ExtensionRuntimeOptions {
  id: string;
  directory: string;
  manifest: Record<string, unknown>;
  extensionUrl: string;
  session: Session;
  statePath: string;
  sidePanelDefaultPath?: string | null;
  isTab(contents: WebContents): boolean;
  createTab?(url: string): Record<string, unknown> | undefined;
  openPopup?(): void;
  openSidePanel?(path?: string): void;
  closeSidePanel?(): void;
}

function hasServiceWorker(manifest: Record<string, unknown>): boolean {
  const background = manifest.background;
  return (
    typeof background === "object" &&
    background !== null &&
    typeof (background as Record<string, unknown>).service_worker === "string"
  );
}

export function startExtensionRuntimeSupport(
  options: ExtensionRuntimeOptions,
): void {
  const permissions = Array.isArray(options.manifest.permissions)
    ? options.manifest.permissions
    : [];
  setExtensionEventDispatcher(sendExtensionEvent);
  registerExtensionDnr(
    options.session,
    options.id,
    options.directory,
    options.manifest,
    options.statePath,
  );
  startExtensionBridge({
    id: options.id,
    extensionUrl: options.extensionUrl,
    session: options.session,
    webNavigation: permissions.includes("webNavigation"),
    dnr: manifestUsesDnr(options.manifest),
    serviceWorker: hasServiceWorker(options.manifest),
    sidePanelDefaultPath: options.sidePanelDefaultPath,
    isTab: options.isTab,
    createTab: options.createTab,
    openPopup: options.openPopup,
    openSidePanel: options.openSidePanel,
    closeSidePanel: options.closeSidePanel,
  });
  setExtensionCommands(options.id, options.manifest.commands);
  const omnibox = options.manifest.omnibox;
  setExtensionOmniboxKeywords(
    options.id,
    omnibox && typeof omnibox === "object"
      ? (omnibox as Record<string, unknown>).keyword
      : null,
  );
}

export function stopExtensionRuntimeSupport(id: string): void {
  stopExtensionBridge(id);
  unregisterExtensionDnr(id);
  clearExtensionApiState(id);
}

export function disposeExtensionRuntimeSupport(): void {
  disposeExtensionBridges();
  setExtensionEventDispatcher(null);
}
