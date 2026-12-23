// F16: FishKit port of NSH surffish-nsh-native bramble_unlock.js — the vault-unlock
// body run in a private content world over the Bramble popup. Kept verbatim
// apart from this header and the final `result;` -> `return result;`: NSH's
// block reads WebKit's undefined completion as "", so the verdict needs the
// explicit return to survive the async wrapper.
// WKWebView.callAsyncJavaScript body in a private content world. The arguments
// come from native code. Never attach the password or a listener to page globals.
// The runtime binds `expected` and `secret` as the body's parameters; the
// declarations keep the linter's scope model honest about them.
var expected, secret;
const result = await (async () => {
  if (location.href.split("#")[0] !== expected || window !== top) return "";
  const wait = () => new Promise((resolve) => setTimeout(resolve, 100));
  const selector = 'input[type="password"],input[name="masterPassword"]';
  // Bramble 1.47 also names its security-key PIN field masterPassword.
  // Accept only the two master-password submit labels (l36Fjy and vRUO7O).
  const unlockLabels = new Set([
    "Unlock with master password",
    "Unlock Vault",
    "Desbloquear con contraseña maestra",
    "Desbloquear caja fuerte",
    "Desbloquear com senha mestra",
    "Desbloquear Cofre",
    "Mit Master-Passwort entsperren",
    "Tresor entsperren",
    "Sblocca con la password principale",
    "Sblocca Cassaforte",
    "Déverrouiller avec le mot de passe maître",
    "Déverrouiller le coffre",
    "마스터 비밀번호로 잠금 해제",
    "보관함 잠금 해제",
    "মাস্টার পাসওয়ার্ড দিয়ে আনলক করুন",
    "ভল্ট আনলক করুন",
  ]);
  const find = () => {
    const fields = document.querySelectorAll(selector);
    const input = fields[0];
    if (
      fields.length !== 1 ||
      input.name !== "masterPassword" ||
      input.type !== "password" ||
      !input.form ||
      input.disabled ||
      input.readOnly ||
      !input.getClientRects().length ||
      getComputedStyle(input).visibility === "hidden" ||
      !unlockLabels.has(
        input.form
          .querySelector('button[type="submit"]')
          ?.getAttribute("aria-label"),
      )
    )
      return null;
    return input;
  };
  let input;
  for (let i = 0; i < 40 && !(input = find()); i++) await wait();
  if (!input) return "";
  const form = input.form;
  if (!secret) {
    secret = await new Promise((resolve) => {
      const finish = (value) => {
        clearTimeout(timer);
        form.removeEventListener("submit", submitted, true);
        resolve(value);
      };
      const submitted = (event) => {
        if (event.isTrusted && find() === input) finish(input.value);
      };
      const timer = setTimeout(() => finish(""), 60000);
      form.addEventListener("submit", submitted, true);
    });
    if (!secret) return "";
  } else {
    if (input.value) return "";
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(input, secret);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await wait();
    if (
      find() !== input ||
      input.value !== secret ||
      form.querySelector('[type="submit"]:disabled')
    )
      return "";
    form.requestSubmit();
    secret = "";
  }
  // As in Electron, require the unlock form to disappear before arming.
  for (let i = 0; i < 80; i++) {
    await wait();
    if (input.getAttribute("aria-invalid") === "true" && !input.disabled)
      return "rejected";
    if (!form.isConnected && !document.querySelector(selector)) {
      await wait();
      if (!document.querySelector(selector))
        return secret ? "enroll:" + secret : "unlocked";
    }
  }
  return "";
})();
return result;
