import { expect, test } from "bun:test";

// Exercise the actual WKWebView async function body with a fake popup.
const body = await Bun.file(
  new URL("./bramble_unlock.js", import.meta.url),
).text();
const AsyncFunction = (async () => {}).constructor;
const run = new AsyncFunction(
  "expected",
  "secret",
  "location",
  "window",
  "top",
  "document",
  "HTMLInputElement",
  "getComputedStyle",
  "setTimeout",
  "clearTimeout",
  body,
);
const expected = "webkit-extension://bramble/popup.html";
const password = ' a "🐟" ';

async function popup({
  enroll,
  href = expected,
  extra,
  reject,
  label = "Unlock Vault",
} = {}) {
  const events = [];
  const page = {};
  class Input {
    name = "masterPassword";
    type = "password";
    autocomplete = "off";
    getClientRects() {
      return [{}];
    }
    getAttribute() {
      return reject ? "true" : "false";
    }
    dispatchEvent(event) {
      events.push(event.type);
    }
    get value() {
      return this.text;
    }
    set value(value) {
      this.text = value;
    }
  }
  const input = new Input();
  input.value = enroll ? password : "";
  const form = (input.form = {
    isConnected: true,
    querySelector: (selector) =>
      selector.includes(":disabled") ? null : { getAttribute: () => label },
    addEventListener(_, callback) {
      queueMicrotask(() => {
        callback({ isTrusted: true });
        if (!reject) form.isConnected = false;
      });
    },
    removeEventListener() {},
    requestSubmit() {
      events.push("submit");
      if (!reject) form.isConnected = false;
    },
  });
  const document = {
    querySelectorAll: () => (extra ? [input, new Input()] : [input]),
    querySelector: () => (form.isConnected ? input : null),
  };
  const result = await run(
    expected,
    enroll ? "" : password,
    { href },
    page,
    page,
    document,
    Input,
    () => ({ visibility: "visible" }),
    (callback, ms) => {
      if (ms < 1000) queueMicrotask(callback);
    },
    () => {},
  );
  return { result, events, value: input.value };
}

test("only a successful manual unlock enrolls", async () => {
  expect((await popup({ enroll: true })).result).toBe("enroll:" + password);
  expect((await popup({ enroll: true, reject: true })).result).toBe("rejected");
});

test("fill submits once and detects rejection", async () => {
  expect(await popup()).toEqual({
    result: "unlocked",
    events: ["input", "change", "submit"],
    value: password,
  });
  expect((await popup({ reject: true })).result).toBe("rejected");
});

test("other pages and change-password forms never receive a password", async () => {
  for (const config of [
    { href: "webkit-extension://other/popup.html" },
    { extra: true },
    { label: "Security key PIN" },
  ]) {
    expect(await popup(config)).toEqual({ result: "", events: [], value: "" });
  }
});
