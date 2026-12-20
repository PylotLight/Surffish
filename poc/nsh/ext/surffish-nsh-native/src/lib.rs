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
//! - `SiteData`: the persistent website data store's per-site records and
//!   their clearing (Settings → Privacy).
//! - `BrowserImport`: other browsers' profiles, bookmarks and history
//!   (Settings → General → Import).
//! - `SshProxy`: manages OpenSSH and routes the tabs through its SOCKS listener.
//!
//! The Apple side is macOS-only (`objc2-web-kit`); other targets get the
//! module's "not here" answers and the component renders empty.

use nsh_core::prelude::*;

mod keychain;
mod site_data;
mod browser_import;
mod ssh_proxy;

/// What the nshm exports to TSX, imported from `surffish-nsh-native`.
#[native_module("surffish-nsh-native")]
fn native(registry: &mut Registry) {
    registry.module::<WebExtensions>();
    registry.module::<keychain::Keychain>();
    registry.module::<site_data::SiteData>();
    registry.module::<browser_import::BrowserImport>();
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

    /// Fill and submit the open Bramble unlock form.
    pub async fn bramble_fill(secret: String) -> Result<String, String> {
        macos::bramble_fill(secret).await
    }

    /// Install the submit capture listener in the open popup.
    pub async fn bramble_capture() -> Result<String, String> {
        macos::bramble_capture().await
    }

    /// Take and clear the last captured password, encoded as JSON.
    pub async fn bramble_captured() -> Result<String, String> {
        macos::bramble_captured().await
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

    pub async fn bramble_fill(_secret: String) -> Result<String, String> {
        Ok("{\"filled\":false}".to_owned())
    }

    pub async fn bramble_capture() -> Result<String, String> {
        Ok("false".to_owned())
    }

    pub async fn bramble_captured() -> Result<String, String> {
        Ok("null".to_owned())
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
    components.register(
        "surffish.icon",
        Rc::new(|_context: ComponentContext| -> Box<dyn NativeComponent> {
            Box::new(macos::SymbolIcon::new())
        }),
    );
    // The app's Dock identity, wherever a host or test engine makes the
    // app's views — including the development host, a bare executable
    // that would otherwise show the generic `exec` chip in the Dock.
    macos::set_app_identity();
}
