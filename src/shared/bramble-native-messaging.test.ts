import { describe, expect, test } from "bun:test";
import {
  BRAMBLE_FIREFOX_ADDON_ID,
  BRAMBLE_NATIVE_HOST,
  BRAMBLE_NATIVE_MAX_FRAME,
  BRAMBLE_NATIVE_MESSAGE_KEY,
  BRAMBLE_NATIVE_ORIGIN,
  decodeBrambleNativeFrames,
  encodeBrambleNativeFrame,
  isBrambleNativeCallMessage,
  isBrambleNativeEventMessage,
  parseBrambleNativeHostManifest,
} from "./bramble-native-messaging.ts";

const manifest = (overrides: Record<string, unknown> = {}) => ({
  name: BRAMBLE_NATIVE_HOST,
  description: "Bramble password manager",
  path: "/Applications/Bramble.app/Contents/Helpers/bramble-proxy",
  type: "stdio",
  allowed_origins: [BRAMBLE_NATIVE_ORIGIN],
  ...overrides,
});

describe("parseBrambleNativeHostManifest", () => {
  test("accepts Chromium and Firefox host manifests", () => {
    expect(parseBrambleNativeHostManifest(manifest())).toEqual({
      path: manifest().path,
    });
    expect(
      parseBrambleNativeHostManifest(
        manifest({
          allowed_origins: undefined,
          allowed_extensions: [BRAMBLE_FIREFOX_ADDON_ID],
        }),
      ),
    ).not.toBeNull();
  });

  test("refuses another host, a non-stdio host or a manifest naming another extension", () => {
    expect(
      parseBrambleNativeHostManifest(manifest({ name: "com.other.app" })),
    ).toBeNull();
    expect(
      parseBrambleNativeHostManifest(manifest({ type: "tcp" })),
    ).toBeNull();
    expect(
      parseBrambleNativeHostManifest(
        manifest({ allowed_origins: ["chrome-extension://other/"] }),
      ),
    ).toBeNull();
    expect(parseBrambleNativeHostManifest(manifest({ path: "" }))).toBeNull();
    expect(parseBrambleNativeHostManifest(null)).toBeNull();
    expect(parseBrambleNativeHostManifest([])).toBeNull();
  });
});

describe("native frames", () => {
  test("round-trips JSON with the 4-byte little-endian length", () => {
    const value = { op: "hello", bytes: [1, 2, 3], text: "vault ✓" };
    const frame = encodeBrambleNativeFrame(value);
    expect(new DataView(frame.buffer).getUint32(0, true)).toBe(
      frame.byteLength - 4,
    );
    expect(decodeBrambleNativeFrames(frame)).toEqual({
      frames: [value],
      rest: new Uint8Array(),
    });
  });

  test("keeps an incomplete frame for the next chunk", () => {
    const frame = encodeBrambleNativeFrame({ ok: true });
    const first = decodeBrambleNativeFrames(frame.subarray(0, 7));
    expect(first.frames).toEqual([]);
    expect(first.rest.byteLength).toBe(7);
    const second = decodeBrambleNativeFrames(
      new Uint8Array([...first.rest, ...frame.subarray(7)]),
    );
    expect(second.frames).toEqual([{ ok: true }]);
    expect(second.rest.byteLength).toBe(0);
  });

  test("decodes several frames from one chunk", () => {
    const a = encodeBrambleNativeFrame({ n: 1 });
    const b = encodeBrambleNativeFrame({ n: 2 });
    const both = new Uint8Array([...a, ...b]);
    expect(decodeBrambleNativeFrames(both).frames).toEqual([
      { n: 1 },
      { n: 2 },
    ]);
  });

  test("refuses oversized and empty lengths", () => {
    const oversized = new Uint8Array(4);
    new DataView(oversized.buffer).setUint32(
      0,
      BRAMBLE_NATIVE_MAX_FRAME + 1,
      true,
    );
    expect(() => decodeBrambleNativeFrames(oversized)).toThrow(/frame length/);
    expect(() => decodeBrambleNativeFrames(new Uint8Array(4))).toThrow(
      /frame length/,
    );
    expect(() =>
      encodeBrambleNativeFrame("x".repeat(BRAMBLE_NATIVE_MAX_FRAME)),
    ).toThrow(/1 MiB/);
  });
});

describe("relay messages", () => {
  test("recognises calls but never Bramble's own router messages", () => {
    const call = {
      [BRAMBLE_NATIVE_MESSAGE_KEY]: "call",
      id: "1",
      op: "portOpen",
      arg: {},
    };
    expect(isBrambleNativeCallMessage(call)).toBe(true);
    expect(isBrambleNativeCallMessage({ type: "DESKTOP_LINK_STATUS" })).toBe(
      false,
    );
    expect(isBrambleNativeCallMessage({ ...call, arg: null })).toBe(false);
    expect(
      isBrambleNativeEventMessage({
        [BRAMBLE_NATIVE_MESSAGE_KEY]: "event",
        event: { kind: "permission", granted: true },
      }),
    ).toBe(true);
    expect(isBrambleNativeEventMessage(call)).toBe(false);
  });
});
