/**
 * Pure helpers for the extension APIs Surffish shims from its own UI: keyboard commands and omnibox
 * keywords. Both sides (the injected shim and main) use the same normalised "Alt+Delete" spelling.
 */

/** Chrome's suggested_key uses CamelCase modifiers ("MacCtrl", "Command"); normalise to Electron's names. */
export function normalizeCommandShortcut(
  suggestedKey: unknown,
  isMac: boolean,
): string | null {
  if (typeof suggestedKey !== "string") return null;
  const modifiers = new Set<string>();
  let key: string | null = null;
  for (const part of suggestedKey.split("+").filter(Boolean)) {
    switch (part.toLowerCase()) {
      case "alt":
        modifiers.add("Alt");
        break;
      case "shift":
        modifiers.add("Shift");
        break;
      case "ctrl":
      case "macctrl":
        modifiers.add("Ctrl");
        break;
      case "command":
      case "meta":
        modifiers.add(isMac ? "Cmd" : "Ctrl");
        break;
      default:
        key = part.length === 1 ? part.toUpperCase() : part;
    }
  }
  if (!key) return null;
  const order = ["Ctrl", "Alt", "Shift", "Cmd"];
  return [...order.filter((name) => modifiers.has(name)), key].join("+");
}

/** Normalise a before-input-event the same way as normalizeCommandShortcut. */
export function shortcutFromInput(
  input: {
    type: string;
    key: string;
    code: string;
    control: boolean;
    alt: boolean;
    shift: boolean;
    meta: boolean;
  },
  isMac: boolean,
): string | null {
  if (input.type !== "keyDown") return null;
  let key = input.key;
  // Option changes `key` on macOS, so fall back to the physical code (as Surffish's own shortcuts do).
  if (/^Key[A-Z]$/.test(input.code)) key = input.code.slice(3);
  else if (/^Digit\d$/.test(input.code)) key = input.code.slice(5);
  if (key.length === 1) key = key.toUpperCase();
  const modifiers: string[] = [];
  if (input.control) modifiers.push("Ctrl");
  if (input.alt) modifiers.push("Alt");
  if (input.shift) modifiers.push("Shift");
  if (input.meta) modifiers.push(isMac ? "Cmd" : "Ctrl");
  return [...modifiers, key].join("+");
}

/**
 * Chrome reserves some browser shortcuts for the user. An extension may declare one in its manifest,
 * but Surffish keeps its own browser behaviour for these instead of letting an extension take them.
 */
const RESERVED_COMMAND_KEYS = new Set([
  "T",
  "N",
  "W",
  "L",
  "R",
  "Q",
  "P",
  "S",
  "F",
  "H",
  "K",
  "J",
  "U",
  "I",
  "O",
  "B",
  "D",
  "E",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  ",",
  "[",
  "]",
  "\\",
]);

export function isReservedExtensionShortcut(shortcut: string): boolean {
  const parts = shortcut.split("+");
  const key = parts.at(-1) ?? "";
  const primary = parts.includes("Ctrl") || parts.includes("Cmd");
  if (!primary) return false;
  return RESERVED_COMMAND_KEYS.has(key);
}

/** Split a typed "keyword text" into the keyword and the extension's input. */
export function parseOmniboxInput(
  value: string,
  keywords: readonly string[],
): { keyword: string; text: string } | null {
  const trimmed = value.trim();
  if (!trimmed.includes(" ")) return null;
  const [keyword, ...rest] = trimmed.split(/\s+/);
  const text = rest.join(" ");
  if (!keyword || !text || !keywords.includes(keyword)) return null;
  return { keyword, text };
}
