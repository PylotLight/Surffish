/**
 * Templates for the Alt-click / right-click menu on an extension toolbar button, modelled on
 * Edge's extension menu: the extension name, its site access, remove, pin state, update and
 * enable state, then Manage / Customize. Pure builders: callers pass the state they have and
 * the actions to run; items that only report back to the renderer (pin, manage, customize)
 * are wired by the caller through those actions.
 */
import type { MenuItemConstructorOptions } from "electron";

/** Result a caller sends back to the renderer after the menu closes. */
export type ExtensionToolbarMenuAction = "toggle-pin" | "manage" | "customize";

const MAX_SITE_ACCESS_ITEMS = 4;

/**
 * The read-only site-access rows under the "Site Access" header: the host patterns the
 * extension declared. Surffish mounts no per-site toggle (Electron loads the manifest's
 * permissions as-is), so these state what was declared instead of offering a choice that
 * would do nothing. No patterns reads like Edge's "can't read or change" state.
 */
export function siteAccessMenuItems(
  hostPermissions: readonly string[],
): MenuItemConstructorOptions[] {
  const patterns = [
    ...new Set(
      hostPermissions.map((pattern) => pattern.trim()).filter(Boolean),
    ),
  ];
  if (patterns.length === 0) {
    return [{ label: "Can't read or change site's data", enabled: false }];
  }
  const shown = patterns.slice(0, MAX_SITE_ACCESS_ITEMS);
  const items: MenuItemConstructorOptions[] = shown.map((pattern) => ({
    label: pattern,
    enabled: false,
  }));
  if (patterns.length > shown.length) {
    items.push({
      label: `+${patterns.length - shown.length} more`,
      enabled: false,
    });
  }
  return items;
}

export interface WebStoreExtensionMenuInfo {
  name: string;
  hostPermissions: readonly string[];
  hasOptions: boolean;
  hasSidePanel: boolean;
  pinned: boolean;
  canPin: boolean;
  enabled: boolean;
  busy?: boolean;
}

export interface WebStoreExtensionMenuActions {
  openOptions: () => void;
  openSidePanel: () => void;
  checkForUpdate: () => void;
  setEnabled: (enabled: boolean) => void;
  remove: () => void;
  togglePin: () => void;
  manage: () => void;
  customize?: () => void;
}

export function buildWebStoreExtensionMenu(
  info: WebStoreExtensionMenuInfo,
  actions: WebStoreExtensionMenuActions,
): MenuItemConstructorOptions[] {
  const template: MenuItemConstructorOptions[] = [
    { label: info.name, enabled: false },
    { type: "separator" },
    { label: "Site Access", enabled: false },
    ...siteAccessMenuItems(info.hostPermissions),
    { type: "separator" },
  ];
  if (info.hasOptions) {
    template.push({ label: "Options", click: () => actions.openOptions() });
  }
  if (info.hasSidePanel) {
    template.push({
      label: "Open side panel",
      click: () => actions.openSidePanel(),
    });
  }
  template.push({
    label: "Remove from Surffish…",
    click: () => actions.remove(),
  });
  if (info.canPin) {
    template.push({
      label: info.pinned ? "Unpin from Toolbar" : "Pin to Toolbar",
      click: () => actions.togglePin(),
    });
  }
  template.push(
    {
      label: "Check for update",
      enabled: !info.busy,
      click: () => actions.checkForUpdate(),
    },
    {
      label: info.enabled ? "Disable Extension" : "Enable Extension",
      click: () => actions.setEnabled(!info.enabled),
    },
    { type: "separator" },
    { label: "Manage Extension", click: () => actions.manage() },
  );
  if (actions.customize) {
    template.push({
      label: "Customize toolbar…",
      click: () => actions.customize?.(),
    });
  }
  return template;
}

export interface BrambleMenuInfo {
  installed: boolean;
  hostPermissions: readonly string[];
  pinned: boolean;
  updateAvailable?: boolean;
  /** Installing / checking is running: update actions stay disabled. */
  busy?: boolean;
}

export interface BrambleMenuActions {
  open: () => void;
  setup: () => void;
  install: () => void;
  installUpdate: () => void;
  checkForUpdates: () => void;
  togglePin: () => void;
  manage: () => void;
  customize: () => void;
}

export function buildBrambleMenu(
  info: BrambleMenuInfo,
  actions: BrambleMenuActions,
): MenuItemConstructorOptions[] {
  const template: MenuItemConstructorOptions[] = [
    { label: "Bramble", enabled: false },
    { type: "separator" },
  ];
  if (info.installed) {
    template.push(
      { label: "Site Access", enabled: false },
      ...siteAccessMenuItems(info.hostPermissions),
      { type: "separator" },
      { label: "Open Bramble", click: () => actions.open() },
      { label: "Setup", click: () => actions.setup() },
    );
    if (info.updateAvailable) {
      template.push({
        label: "Update Bramble…",
        enabled: !info.busy,
        click: () => actions.installUpdate(),
      });
    }
    template.push({
      label: "Check for updates",
      enabled: !info.busy,
      click: () => actions.checkForUpdates(),
    });
  } else {
    template.push({
      label: "Install Bramble…",
      enabled: !info.busy,
      click: () => actions.install(),
    });
  }
  template.push(
    { type: "separator" },
    {
      label: info.pinned ? "Unpin from Toolbar" : "Pin to Toolbar",
      click: () => actions.togglePin(),
    },
    { label: "Manage Extension", click: () => actions.manage() },
    { label: "Customize toolbar…", click: () => actions.customize() },
  );
  return template;
}
