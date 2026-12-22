# Is there a tracking issue for desktop-assisted extension unlock on macOS?

Is there an existing issue for the desktop-assisted unlock mentioned in
[#196](https://github.com/bramble-sh/bramble/issues/196#issuecomment-6806894073)?
Surffish is a macOS browser using WKWebExtension. It would help to know
which parts of the native messaging integration a browser host should
support to participate in testing.

## What we tried

On macOS 27.3, Bramble 1.47.0's Firefox build requested the explicit
`bramble.sh` RP ID from an extension page. WebKit rejected registration
with `SecurityError` because the origin was not authorized for that RP ID.

A minimal extension with host permission for `https://bramble.sh/*`
produced the same results in a Surffish options tab and a standalone
Swift WKWebExtension host. Both tests ran on a focused, secure
`webkit-extension://` page with active user gestures.

| Probe                                                           | Result          |
| --------------------------------------------------------------- | --------------- |
| Platform authenticator available                                | False           |
| PRF advertised                                                  | True            |
| Platform registration with implicit RP ID, with and without PRF | NotAllowedError |
| Platform registration with explicit bramble.sh RP ID and PRF    | SecurityError   |

Surffish's development host is ad hoc signed and lacks Apple's browser
passkey entitlement. We understand that the browser must address that
limitation. A follow-up in the Surffish toolbar popup produced the same
errors as the options tab. Switching views as discussed in
[#364](https://github.com/bramble-sh/bramble/issues/364) did not resolve them here.

## Integration question

The [desktop design](https://github.com/bramble-sh/bramble/blob/main/docs/desktop-port.md#deferred-extension-unlock-delegation)
describes keeping vault operations in the desktop app for paired clients.
Is that still the preferred direction for browsers where platform
passkeys are unavailable? Would a WKWebExtension test host or targeted
integration tests help? The goal is to let users authorize access through
Bramble Desktop with Touch ID while keeping the master password and vault
encryption key out of the browser host.
