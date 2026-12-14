import { describe, expect, mock, test } from "bun:test";
import type { MenuItemConstructorOptions } from "electron";
import {
  buildBrambleMenu,
  buildWebStoreExtensionMenu,
  siteAccessMenuItems,
  type BrambleMenuActions,
  type WebStoreExtensionMenuActions,
} from "./extension-toolbar-menu.ts";

function labels(items: MenuItemConstructorOptions[]): string[] {
  return items.map((item) =>
    item.type === "separator" ? "—" : String(item.label),
  );
}

function click(items: MenuItemConstructorOptions[], label: string): void {
  const item = items.find((candidate) => candidate.label === label);
  expect(item, label).toBeDefined();
  (item?.click as unknown as (() => void) | undefined)?.();
}

function webStoreActions(): WebStoreExtensionMenuActions &
  Record<string, ReturnType<typeof mock>> {
  const names = [
    "openOptions",
    "openSidePanel",
    "checkForUpdate",
    "setEnabled",
    "remove",
    "togglePin",
    "manage",
    "customize",
  ];
  return Object.fromEntries(
    names.map((name) => [name, mock(() => undefined)]),
  ) as unknown as WebStoreExtensionMenuActions &
    Record<string, ReturnType<typeof mock>>;
}

function brambleActions(): BrambleMenuActions &
  Record<string, ReturnType<typeof mock>> {
  const names = [
    "open",
    "setup",
    "install",
    "installUpdate",
    "checkForUpdates",
    "togglePin",
    "manage",
    "customize",
  ];
  return Object.fromEntries(
    names.map((name) => [name, mock(() => undefined)]),
  ) as unknown as BrambleMenuActions & Record<string, ReturnType<typeof mock>>;
}

describe("site access rows", () => {
  test("no declared patterns reads as can't read or change site data", () => {
    expect(labels(siteAccessMenuItems([]))).toEqual([
      "Can't read or change site's data",
    ]);
    expect(labels(siteAccessMenuItems([" ", ""]))).toEqual([
      "Can't read or change site's data",
    ]);
  });

  test("declared patterns are listed, deduped and capped", () => {
    const items = siteAccessMenuItems([
      "*://example.com/*",
      "*://example.com/*",
      "https://a.test/*",
      "https://b.test/*",
      "https://c.test/*",
      "https://d.test/*",
    ]);
    expect(labels(items)).toEqual([
      "*://example.com/*",
      "https://a.test/*",
      "https://b.test/*",
      "https://c.test/*",
      "+1 more",
    ]);
    expect(items.every((item) => item.enabled === false)).toBe(true);
  });
});

describe("Web Store extension menu", () => {
  const info = {
    name: "React Developer Tools",
    hostPermissions: [] as string[],
    hasOptions: true,
    hasSidePanel: true,
    pinned: true,
    canPin: true,
    enabled: true,
  };

  test("Edge-shaped order: site access, remove, pin, update, enable, manage", () => {
    const actions = webStoreActions();
    const items = buildWebStoreExtensionMenu(info, actions);
    expect(labels(items)).toEqual([
      "React Developer Tools",
      "—",
      "Site Access",
      "Can't read or change site's data",
      "—",
      "Options",
      "Open side panel",
      "Remove from Surffish…",
      "Unpin from Toolbar",
      "Check for update",
      "Disable Extension",
      "—",
      "Manage Extension",
      "Customize toolbar…",
    ]);
    click(items, "Options");
    expect(actions.openOptions).toHaveBeenCalled();
    click(items, "Remove from Surffish…");
    expect(actions.remove).toHaveBeenCalled();
    click(items, "Unpin from Toolbar");
    expect(actions.togglePin).toHaveBeenCalled();
    click(items, "Check for update");
    expect(actions.checkForUpdate).toHaveBeenCalled();
    click(items, "Disable Extension");
    expect(actions.setEnabled).toHaveBeenCalledWith(false);
    click(items, "Manage Extension");
    expect(actions.manage).toHaveBeenCalled();
    click(items, "Customize toolbar…");
    expect(actions.customize).toHaveBeenCalled();
  });

  test("unpinned, off and busy: pin/enable labels flip, update disabled", () => {
    const actions = webStoreActions();
    const items = buildWebStoreExtensionMenu(
      { ...info, pinned: false, enabled: false, busy: true },
      actions,
    );
    expect(labels(items)).toContain("Pin to Toolbar");
    expect(labels(items)).toContain("Enable Extension");
    expect(
      items.find((item) => item.label === "Check for update")?.enabled,
    ).toBe(false);
    click(items, "Enable Extension");
    expect(actions.setEnabled).toHaveBeenCalledWith(true);
  });

  test("background-only extension: no pin, options, side panel or customize rows", () => {
    const actions = webStoreActions();
    const { customize: _customize, ...noCustomize } = actions;
    const items = buildWebStoreExtensionMenu(
      {
        ...info,
        hostPermissions: ["*://*/*"],
        hasOptions: false,
        hasSidePanel: false,
        canPin: false,
      },
      noCustomize,
    );
    const names = labels(items);
    expect(names).not.toContain("Options");
    expect(names).not.toContain("Open side panel");
    expect(names).not.toContain("Pin to Toolbar");
    expect(names).not.toContain("Unpin from Toolbar");
    expect(names).not.toContain("Customize toolbar…");
    expect(names).toContain("*://*/*");
    expect(names.at(-1)).toBe("Manage Extension");
  });
});

describe("Bramble menu", () => {
  test("installed: open, setup, update check, pin, manage, customize", () => {
    const actions = brambleActions();
    const items = buildBrambleMenu(
      {
        installed: true,
        hostPermissions: ["<all_urls>"],
        pinned: true,
        updateAvailable: true,
      },
      actions,
    );
    expect(labels(items)).toEqual([
      "Bramble",
      "—",
      "Site Access",
      "<all_urls>",
      "—",
      "Open Bramble",
      "Setup",
      "Update Bramble…",
      "Check for updates",
      "—",
      "Unpin from Toolbar",
      "Manage Extension",
      "Customize toolbar…",
    ]);
    click(items, "Open Bramble");
    expect(actions.open).toHaveBeenCalled();
    click(items, "Setup");
    expect(actions.setup).toHaveBeenCalled();
    click(items, "Update Bramble…");
    expect(actions.installUpdate).toHaveBeenCalled();
    click(items, "Check for updates");
    expect(actions.checkForUpdates).toHaveBeenCalled();
  });

  test("installed up to date on an unpinned button: no update row, pin row flips", () => {
    const items = buildBrambleMenu(
      { installed: true, hostPermissions: [], pinned: false },
      brambleActions(),
    );
    const names = labels(items);
    expect(names).not.toContain("Update Bramble…");
    expect(names).toContain("Pin to Toolbar");
    expect(names).toContain("Can't read or change site's data");
  });

  test("not installed: install replaces open/setup/site access", () => {
    const actions = brambleActions();
    const items = buildBrambleMenu(
      { installed: false, hostPermissions: [], pinned: true, busy: true },
      actions,
    );
    expect(labels(items)).toEqual([
      "Bramble",
      "—",
      "Install Bramble…",
      "—",
      "Unpin from Toolbar",
      "Manage Extension",
      "Customize toolbar…",
    ]);
    expect(
      items.find((item) => item.label === "Install Bramble…")?.enabled,
    ).toBe(false);
  });
});
