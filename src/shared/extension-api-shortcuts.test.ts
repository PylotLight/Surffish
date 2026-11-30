import assert from "node:assert/strict";
import test from "node:test";
import {
  isReservedExtensionShortcut,
  normalizeCommandShortcut,
  parseOmniboxInput,
  shortcutFromInput,
} from "./extension-api-shortcuts.ts";

test("manifest suggested keys normalize to the same spelling on both platforms", () => {
  assert.equal(normalizeCommandShortcut("Alt+Delete", false), "Alt+Delete");
  assert.equal(normalizeCommandShortcut("Ctrl+Shift+A", false), "Ctrl+Shift+A");
  assert.equal(normalizeCommandShortcut("Command+K", true), "Cmd+K");
  assert.equal(normalizeCommandShortcut("Command+K", false), "Ctrl+K");
  assert.equal(
    normalizeCommandShortcut("MacCtrl+Shift+9", true),
    "Ctrl+Shift+9",
  );
  assert.equal(normalizeCommandShortcut(undefined, false), null);
});

test("a before-input-event matches its manifest shortcut", () => {
  const input = {
    type: "keyDown",
    key: "Delete",
    code: "Delete",
    control: false,
    alt: true,
    shift: false,
    meta: false,
  };
  assert.equal(
    shortcutFromInput(input, false),
    normalizeCommandShortcut("Alt+Delete", false),
  );
  assert.equal(shortcutFromInput({ ...input, type: "keyUp" }, false), null);
  assert.equal(
    shortcutFromInput(
      { ...input, key: "é", code: "KeyE", meta: true, alt: false },
      true,
    ),
    "Cmd+E",
  );
});

test("browser-reserved shortcuts are not handed to extensions", () => {
  assert.equal(isReservedExtensionShortcut("Ctrl+T"), true);
  assert.equal(isReservedExtensionShortcut("Cmd+Shift+["), true);
  assert.equal(isReservedExtensionShortcut("Alt+Delete"), false);
  assert.equal(isReservedExtensionShortcut("Alt+Insert"), false);
  assert.equal(isReservedExtensionShortcut("Ctrl+Alt+Delete"), false);
});

test("only a registered omnibox keyword consumes the address-bar input", () => {
  assert.deepEqual(parseOmniboxInput("yomi 猫", ["yomi"]), {
    keyword: "yomi",
    text: "猫",
  });
  assert.equal(parseOmniboxInput("yomi", ["yomi"]), null);
  assert.equal(parseOmniboxInput("https://example.com", ["yomi"]), null);
  assert.equal(parseOmniboxInput("other 猫", ["yomi"]), null);
});
