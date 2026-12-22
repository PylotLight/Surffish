import { expect, test } from "bun:test";

const adapter = await Bun.file(
  new URL("./bramble_touch_id.js", import.meta.url),
).text();
const make = new Function(
  "standard",
  "send",
  "confirm",
  "return (\n" + adapter + "\n)(standard, send)",
);
const salt = new Uint8Array(32).fill(9);
const rawId = new Uint8Array([83, 70, 84, 49, ...new Uint8Array(32).fill(7)]);
const b64 = (data) => btoa(String.fromCharCode(...data));
const value = new Uint8Array(32).fill(4);
const reply = { id: b64(rawId), value: b64(value) };
const create = { selection: { authenticatorAttachment: "platform" }, salt };
const local = { credentialId: rawId, salt };
const other = { credentialId: new Uint8Array(16).fill(1) };

test("enroll and re-open only the matching local slot with its own salt", async () => {
  const messages = [];
  const native = make({}, async (app, message) => {
    expect(app).toBe("com.pylotlight.surffish.touchid");
    messages.push(message);
    return reply;
  });
  const enrolled = await native.create(create);
  const opened = await native.get({ allow: [local], salt: new Uint8Array(32) });
  expect(enrolled.rawId).toEqual(rawId);
  expect(enrolled.synced).toBe(false);
  expect(opened.prfFirst).toEqual(enrolled.prfFirst);
  expect(opened.uv).toBe(true);
  expect(messages).toEqual([
    { operation: "enroll", entries: [{ id: "", salt: b64(salt) }] },
    { operation: "open", entries: [{ id: b64(rawId), salt: b64(salt) }] },
  ]);
});

test("security keys and existing credentials stay on the original backend", async () => {
  const standard = {
    create: (options) => options,
    get: (options) => options.allow,
  };
  const native = make(
    standard,
    () => {
      throw Error("unexpected native request");
    },
    () => false,
  );
  const usb = {
    selection: { authenticatorAttachment: "cross-platform" },
    salt,
  };
  expect(await native.create(usb)).toBe(usb);
  expect(await native.get({ allow: [other], salt })).toEqual([other]);
  expect(await native.get({ allow: [local, other], salt })).toEqual([other]);
});

test("cancellation, malformed input and mismatched replies never yield a key", async () => {
  const cancelled = make({}, async () => ({ error: "Cancelled" }));
  await expect(cancelled.create(create)).rejects.toThrow("Cancelled");
  await expect(cancelled.get({ allow: [local], salt })).rejects.toThrow(
    "Cancelled",
  );
  await expect(cancelled.create({ ...create, salt: [] })).rejects.toThrow(
    "salt",
  );
  const wrong = rawId.slice();
  wrong[10]++;
  for (const invalid of [
    { ...reply, id: b64(wrong) },
    { ...reply, value: "" },
  ]) {
    const native = make({}, async () => invalid);
    await expect(native.get({ allow: [local], salt })).rejects.toThrow(
      "Invalid local",
    );
  }
});
