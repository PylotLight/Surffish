import type { WakeField, WakeState } from "./types";

/** The native side's captured state → a validated snapshot on `url`. */
export function parseWakeState(value: unknown, url: string): WakeState | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const finite = (n: unknown): n is number =>
    typeof n === "number" && Number.isFinite(n);
  if (!finite(record.x) || !finite(record.y)) return null;
  const fields: WakeField[] = [];
  if (Array.isArray(record.fields)) {
    for (const item of record.fields) {
      if (typeof item !== "object" || item === null) continue;
      const field = item as Record<string, unknown>;
      if (typeof field.key !== "string" || field.key === "") continue;
      const entry: WakeField = { key: field.key };
      if (typeof field.value === "string") entry.value = field.value;
      if (typeof field.checked === "boolean") entry.checked = field.checked;
      fields.push(entry);
    }
  }
  return { url, x: record.x, y: record.y, fields };
}

/** A stored snapshot (the session store's) → the tab's wake state. */
export function parseStoredWakeState(value: unknown): WakeState | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.url !== "string") return undefined;
  return parseWakeState(record, record.url) ?? undefined;
}

/** The page a snapshot shows is the one about to load (fragments aside). */
export function sameWakePage(snapshotUrl: string, targetUrl: string): boolean {
  const strip = (value: string): string | null => {
    try {
      const url = new URL(value);
      url.hash = "";
      return url.toString();
    } catch {
      return null;
    }
  };
  const captured = strip(snapshotUrl);
  return captured !== null && captured === strip(targetUrl);
}
