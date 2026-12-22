// No network requests or persistent page storage. Keep credential IDs and
// PRF output in this page's memory only, outside the diagnostic report.
const output = document.querySelector("textarea");
const statusLine = document.querySelector("#status");
const assertion = document.querySelector("#assert");
const copy = document.querySelector("#copy");
const report = (...items) => {
  output.value += items.join(" ") + "\n";
  output.scrollTop = output.scrollHeight;
  copy.textContent = "Copy results";
};
const bytes = () => crypto.getRandomValues(new Uint8Array(32));
const extensions = { prf: { eval: { first: bytes() } } };
let registration;

let popup;
try {
  const extension =
    globalThis.browser?.extension ?? globalThis.chrome?.extension;
  popup = extension?.getViews?.({ type: "popup" })?.includes(window);
} catch {
  // Some WebKit hosts expose only part of the extension API.
}
report("View", popup === undefined ? "unknown" : popup ? "popup" : "tab");
report("Origin scheme", location.protocol, "secure", isSecureContext);
if (window.PublicKeyCredential) {
  PublicKeyCredential.getClientCapabilities?.()
    .then((c) => report("PRF advertised", c["extension:prf"] ?? "unknown"))
    .catch((err) => report(err.name));
  PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
    .then((ok) => report("Platform available", ok))
    .catch((err) => report(err.name));
} else {
  report("PublicKeyCredential unavailable");
  statusLine.textContent =
    "WebAuthn is unavailable here. Copy the results below.";
}

async function test(mode) {
  const create = mode !== "assert";
  const explicit = mode === "explicit" || mode === "bramble";
  const rpId = create
    ? explicit
      ? "bramble.sh"
      : undefined
    : registration.rpId;
  const selection = { authenticatorAttachment: "platform" };
  if (mode === "bramble" || mode === "platform") {
    selection.residentKey = "required";
    selection.userVerification = "required";
  }
  report(
    mode,
    "focused",
    document.hasFocus(),
    "activation",
    navigator.userActivation.isActive,
  );
  const buttons = document.querySelectorAll("button:not(#copy)");
  buttons.forEach((b) => (b.disabled = true));
  statusLine.textContent = "Waiting for WebKit…";
  try {
    const common = { challenge: bytes(), timeout: 30000 };
    const credential = create
      ? await navigator.credentials.create({
          publicKey: {
            ...common,
            rp: { name: "Surffish probe", ...(rpId ? { id: rpId } : {}) },
            user: {
              id: bytes(),
              name: "surffish-test",
              displayName: "Surffish test",
            },
            pubKeyCredParams: [{ type: "public-key", alg: -7 }],
            authenticatorSelection: selection,
            ...(mode === "implicit" ? {} : { extensions }),
          },
        })
      : await navigator.credentials.get({
          publicKey: {
            ...common,
            ...(rpId ? { rpId } : {}),
            allowCredentials: [{ type: "public-key", id: registration.id }],
            userVerification: "required",
            extensions,
          },
        });
    const prf = credential.getClientExtensionResults().prf;
    if (create) {
      registration = { id: credential.rawId, rpId };
      assertion.textContent = "Run first check";
      report(
        "Registered",
        "PRF enabled",
        prf?.enabled ?? "unknown",
        "attachment",
        credential.authenticatorAttachment ?? "unknown",
      );
      statusLine.textContent = "Passkey saved. Run the first check.";
      return;
    }
    const value = prf?.results?.first;
    if (value?.byteLength !== 32) {
      report("No 32-byte PRF result");
      statusLine.textContent =
        "The passkey worked but returned no usable PRF result.";
      return;
    }
    const result = new Uint8Array(value);
    if (!registration.previous) {
      registration.previous = result;
      report("First assertion returned 32 bytes");
      assertion.textContent = "Run second check";
      statusLine.textContent = "First check succeeded. Run the second check.";
      return;
    }
    const match = result.every((v, i) => v === registration.previous[i]);
    report("Repeated PRF result matches", match);
    statusLine.textContent = match
      ? "Success. Both checks returned the same 32-byte value."
      : "The two PRF values differ. This key cannot reliably unlock a vault.";
    assertion.textContent = "Check again";
  } catch (err) {
    report(err.name, err.message);
    statusLine.textContent =
      err.name === "NotAllowedError"
        ? "Cancelled, timed out or denied. Note whether a system prompt appeared."
        : "Request failed. See the results below.";
  } finally {
    buttons.forEach((b) => (b.disabled = false));
    assertion.disabled = !registration;
  }
}

for (const button of document.querySelectorAll("button:not(#copy)")) {
  button.onclick = () => test(button.id);
}
copy.onclick = async () => {
  try {
    await navigator.clipboard.writeText(output.value);
    copy.textContent = "Copied";
  } catch {
    output.focus();
    output.select();
    copy.textContent = "Press ⌘C";
  }
};
