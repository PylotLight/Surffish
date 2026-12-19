//! Surffish NSH — the app's own Rust, an nshm of `poc/nsh`.
//!
//! Native pieces answering the PoC's question — can an NSH shell drive
//! WebKit's browser APIs:
//!
//! - `surffish.tab`: a native component, one `WKWebView` per tab, made with
//!   the shared `WKWebExtensionController` on its configuration and the
//!   `WKContentRuleList` ad block on its user content controller.
//! - `WebExtensions`: loads and lists WebKit Web Extensions (Bramble & co)
//!   from a directory.
//! - `Keychain`: the app's keychain entries (Bramble's quick-unlock PIN)
//!   and the Touch ID / passcode answer.
//! - `SshProxy`: manages OpenSSH and routes the tabs through its SOCKS listener.
//!
//! The Apple side is macOS-only (`objc2-web-kit`); other targets get the
//! module's "not here" answers and the component renders empty.

use nsh_core::prelude::*;

mod keychain;
mod ssh_proxy;

/// What the nshm exports to TSX, imported from `surffish-nsh-native`.
#[native_module("surffish-nsh-native")]
fn native(registry: &mut Registry) {
    registry.module::<WebExtensions>();
    registry.module::<keychain::Keychain>();
    registry.module::<ssh_proxy::SshProxy>();
}

/// WebKit Web Extensions: loading and listing (macOS 15.4+).
#[module]
pub struct WebExtensions;

#[cfg(target_os = "macos")]
#[module]
impl WebExtensions {
    /// Loads the extension at `path` — a directory holding a
    /// `manifest.json`, resolved against the working directory when it is
    /// relative — into the app's shared controller, granting the
    /// permissions it declared. Resolves with a JSON result:
    /// `{"name": …, "version": …, "permissions": […], "hosts": […]}`.
    pub async fn load(path: String) -> Result<String, String> {
        macos::load_extension(path).await
    }

    /// The loaded extensions as a JSON array of load results.
    pub fn list() -> String {
        macos::list_extensions()
    }
}

#[cfg(not(target_os = "macos"))]
#[module]
impl WebExtensions {
    /// As above; unavailable where WebKit has no Web Extensions.
    pub async fn load(_path: String) -> Result<String, String> {
        Err("Web extensions need macOS 15.4 or later".to_owned())
    }

    /// As above; empty where WebKit has no Web Extensions.
    pub fn list() -> String {
        "[]".to_owned()
    }
}

#[cfg(target_os = "macos")]
mod macos;

/// Registers the app's native components on macOS: `surffish.tab`.
#[cfg(target_os = "macos")]
#[native_components(macos)]
fn components(components: &nsh_platform_macos::Components) {
    use nsh_platform_macos::{ComponentContext, NativeComponent};
    use std::rc::Rc;

    components.register(
        "surffish.tab",
        Rc::new(|context: ComponentContext| -> Box<dyn NativeComponent> {
            Box::new(macos::TabWebView::new(context))
        }),
    );
}
