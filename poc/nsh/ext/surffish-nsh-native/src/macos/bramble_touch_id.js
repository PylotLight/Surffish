// Adapter for Bramble's vault-only backend. No changes to navigator.credentials,
// website passkeys, security-key registration, or non-Surffish credentials.
function withSurffishTouchID(standard, send) {
  const prefix = [83, 70, 84, 49]; // SFT1
  const local = (id) =>
    id?.length === 36 && prefix.every((byte, i) => id[i] === byte);
  const encode = (bytes) => btoa(String.fromCharCode(...bytes));
  const decode = (value) =>
    Uint8Array.from(atob(value), (c) => c.charCodeAt(0));

  async function request(operation, entries) {
    const reply = await send("com.pylotlight.surffish.touchid", {
      operation,
      entries: entries.map(({ credentialId, salt }) => {
        if (salt?.length !== 32) throw Error("Expected a Bramble unlock salt.");
        return {
          id: credentialId ? encode(credentialId) : "",
          salt: encode(salt),
        };
      }),
    });
    if (reply?.error) throw Error(reply.error);
    const rawId = decode(reply.id);
    const prfFirst = decode(reply.value);
    if (
      !local(rawId) ||
      prfFirst.length !== 32 ||
      (operation === "open" &&
        !entries.some((entry) => encode(entry.credentialId) === reply.id))
    ) {
      throw Error("Invalid local Touch ID response.");
    }
    return { rawId, prfFirst, uv: true, synced: false, attachment: "platform" };
  }

  return {
    ...standard,
    async create(options) {
      if (options.selection?.authenticatorAttachment !== "platform") {
        return standard.create(options);
      }
      const result = await request("enroll", [{ salt: options.salt }]);
      return { ...result, prfEnabled: true };
    },
    async get(options) {
      const entries = options.allow.filter((entry) =>
        local(entry.credentialId),
      );
      if (!entries.length) return standard.get(options);
      const others = options.allow.filter(
        (entry) => !local(entry.credentialId),
      );
      if (
        others.length &&
        !confirm("Use Surffish Touch ID? Cancel to use a different key.")
      ) {
        return standard.get({ ...options, allow: others });
      }
      return request(
        "open",
        entries.map((entry) => ({
          credentialId: entry.credentialId,
          salt: entry.salt ?? options.salt,
        })),
      );
    },
  };
}
