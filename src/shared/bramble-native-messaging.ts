/**
 * Wire format and message shapes for Surffish's Bramble native-messaging bridge.
 *
 * Bramble's desktop app installs a `app.bramble.desktop` native host for the browsers on this
 * computer. Electron has no `chrome.runtime.connectNative`, so Surffish stages that bridge: it
 * reads the host manifest Bramble installed, spawns the proxy and speaks Chrome's framed JSON
 * protocol to it. This module holds the parts that do not need Electron or the filesystem.
 */

/** The native host name both Bramble's extension and desktop app agree on. */
export const BRAMBLE_NATIVE_HOST = "app.bramble.desktop";

/** The published Chromium extension id Bramble's host manifest allows. */
export const BRAMBLE_NATIVE_ORIGIN =
  "chrome-extension://kmokhdhoggbdcgoepifeckhgbfakaknm/";

/** Firefox's add-on id, present in the host manifest Bramble writes for Firefox-family browsers. */
export const BRAMBLE_FIREFOX_ADDON_ID = "firefox@bramble.app";

/** Chrome caps a native-messaging frame at 1 MiB. Bramble's proxy uses the same cap. */
export const BRAMBLE_NATIVE_MAX_FRAME = 1024 * 1024;

/** Extension-side relay key. Deliberately not a `type`: Bramble's message router ignores it. */
export const BRAMBLE_NATIVE_MESSAGE_KEY = "__surffishBrambleNative";

/** Main → extension event IPC channel (only Bramble extension pages receive it). */
export const BRAMBLE_NATIVE_EVENT_CHANNEL = "browser:bramble:native:event";

/** The only permission this bridge grants. */
export const BRAMBLE_NATIVE_PERMISSION = "nativeMessaging";

export interface BrambleNativeHostManifest {
  /** Absolute path to Bramble's stdio proxy, as written in the host manifest. */
  path: string;
}

/**
 * Accept only a host manifest for Bramble's own native host that names one of Bramble's real
 * extensions. The proxy is an executable, so a file that merely happens to sit in a browser's
 * NativeMessagingHosts folder must never be run on the extension's behalf.
 */
export function parseBrambleNativeHostManifest(
  input: unknown,
): BrambleNativeHostManifest | null {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;
  const manifest = input as Record<string, unknown>;
  if (
    manifest.name !== BRAMBLE_NATIVE_HOST ||
    manifest.type !== "stdio" ||
    typeof manifest.path !== "string" ||
    manifest.path.length === 0
  )
    return null;
  const origins = Array.isArray(manifest.allowed_origins)
    ? manifest.allowed_origins
    : [];
  const extensions = Array.isArray(manifest.allowed_extensions)
    ? manifest.allowed_extensions
    : [];
  if (
    !origins.includes(BRAMBLE_NATIVE_ORIGIN) &&
    !extensions.includes(BRAMBLE_FIREFOX_ADDON_ID)
  )
    return null;
  return { path: manifest.path };
}

/** Chrome's framing: a little-endian 32-bit byte length, then the UTF-8 JSON body. */
export function encodeBrambleNativeFrame(value: unknown): Uint8Array {
  const body = new TextEncoder().encode(JSON.stringify(value));
  if (body.byteLength > BRAMBLE_NATIVE_MAX_FRAME)
    throw new Error("The Bramble native message exceeds the 1 MiB frame cap.");
  const frame = new Uint8Array(4 + body.byteLength);
  new DataView(frame.buffer).setUint32(0, body.byteLength, true);
  frame.set(body, 4);
  return frame;
}

/**
 * Pull every complete frame out of a byte stream. Partial frames are returned as `rest` for the
 * next chunk; an oversized length fails before any allocation is attempted.
 */
export function decodeBrambleNativeFrames(buffer: Uint8Array): {
  frames: unknown[];
  rest: Uint8Array;
} {
  const frames: unknown[] = [];
  let offset = 0;
  while (buffer.byteLength - offset >= 4) {
    const size = new DataView(
      buffer.buffer,
      buffer.byteOffset + offset,
      4,
    ).getUint32(0, true);
    if (size === 0 || size > BRAMBLE_NATIVE_MAX_FRAME)
      throw new Error(`Invalid Bramble native frame length: ${size}`);
    if (buffer.byteLength - offset - 4 < size) break;
    const body = buffer.subarray(offset + 4, offset + 4 + size);
    frames.push(JSON.parse(new TextDecoder().decode(body)));
    offset += 4 + size;
  }
  return { frames, rest: buffer.subarray(offset) };
}

export interface BrambleNativeCallMessage {
  [BRAMBLE_NATIVE_MESSAGE_KEY]: "call";
  id: string;
  op: string;
  arg: Record<string, unknown>;
}

export interface BrambleNativeEventMessage {
  [BRAMBLE_NATIVE_MESSAGE_KEY]: "event";
  event: BrambleNativeEvent;
}

/** Events main pushes to extension contexts (worker, popup, options, offscreen host). */
export type BrambleNativeEvent =
  | { kind: "frame"; portId: string; frame: unknown }
  | { kind: "dead"; portId: string; reason: string }
  | { kind: "permission"; granted: boolean };

export function isBrambleNativeCallMessage(
  value: unknown,
): value is BrambleNativeCallMessage {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const message = value as Record<string, unknown>;
  return (
    message[BRAMBLE_NATIVE_MESSAGE_KEY] === "call" &&
    typeof message.id === "string" &&
    typeof message.op === "string" &&
    typeof message.arg === "object" &&
    message.arg !== null &&
    !Array.isArray(message.arg)
  );
}

export function isBrambleNativeEventMessage(
  value: unknown,
): value is BrambleNativeEventMessage {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const message = value as Record<string, unknown>;
  return (
    message[BRAMBLE_NATIVE_MESSAGE_KEY] === "event" &&
    typeof message.event === "object" &&
    message.event !== null
  );
}
