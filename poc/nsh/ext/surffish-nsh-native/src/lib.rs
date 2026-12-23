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
//! - `Keychain`: generic passwords and native owner authentication.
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

    /// Like `load`, but pins the context's unique identifier (a Chrome
    /// Web Store ID) so storage, updates and the registry keep keying
    /// on the ID the extension was installed under.
    pub async fn load_as(path: String, identifier: String) -> Result<String, String> {
        macos::load_extension_as(path, Some(identifier)).await
    }

    /// The loaded extensions as a JSON array of load results.
    pub fn list() -> String {
        macos::list_extensions()
    }

    /// Unload the extension with `identifier` (its context stops running).
    pub async fn unload(identifier: String) -> Result<String, String> {
        macos::unload_extension(identifier).await
    }

    /// Ask the user for an extension folder or ZIP archive with the
    /// system open panel; resolves with the path, or "" when cancelled.
    pub async fn pick() -> Result<String, String> {
        macos::pick_extension().await
    }

    /// Check Bramble's stable Firefox releases and extension update feeds —
    /// loaded ones plus the registered-but-disabled entries in
    /// `installed` (registry JSON); resolves with a JSON array of results.
    pub async fn check_updates(installed: String) -> Result<String, String> {
        Ok(macos::check_updates(installed).await)
    }

    /// Download and load the newest version of the extension with
    /// `identifier`, swapping its loaded context over. Resolves with the
    /// new load result.
    pub async fn update(identifier: String) -> Result<String, String> {
        macos::update_extension(identifier).await
    }

    /// Load a Firefox Add-ons or Chrome Web Store package, checking for duplicates.
    pub async fn install_from_store(identifier: String, installed: String) -> Result<String, String> {
        macos::install_from_store(identifier, installed).await
    }

    /// Perform an extension's toolbar action (its popup), from any
    /// page — including the New Tab page, which has no TabWeb.
    pub async fn perform_action(identifier: String, x: f64, y: f64) -> Result<String, String> {
        macos::perform_action(identifier, x, y).await
    }

    /// Authenticate locally, then enroll or unlock inside Bramble's own popup.
    pub async fn bramble_unlock(enroll: bool, biometry_only: bool, x: f64, y: f64) -> Result<String, String> {
        macos::bramble_unlock(enroll, biometry_only, x, y).await
    }

    /// Clear the session and invalidate pending enrollment.
    pub fn forget_bramble() {
        macos::forget_bramble();
    }

    /// Whether an extension's popup popover is on screen right now — the
    /// frame tidies the blank tab it materialised as the popover's anchor
    /// once the popup is gone.
    pub fn popup_shown() -> bool {
        macos::popup_shown()
    }
}

#[cfg(not(target_os = "macos"))]
#[module]
impl WebExtensions {
    /// As above; unavailable where WebKit has no Web Extensions.
    pub async fn load(_path: String) -> Result<String, String> {
        Err("Web extensions need macOS 15.4 or later".to_owned())
    }

    pub async fn load_as(_path: String, _identifier: String) -> Result<String, String> {
        Err("Web extensions need macOS 15.4 or later".to_owned())
    }

    /// As above; empty where WebKit has no Web Extensions.
    pub fn list() -> String {
        "[]".to_owned()
    }

    pub async fn unload(_identifier: String) -> Result<String, String> {
        Err("Web extensions need macOS 15.4 or later".to_owned())
    }

    pub async fn pick() -> Result<String, String> {
        Err("Web extensions need macOS 15.4 or later".to_owned())
    }

    pub async fn check_updates(_installed: String) -> Result<String, String> {
        Ok("[]".to_owned())
    }

    pub async fn update(_identifier: String) -> Result<String, String> {
        Err("Web extensions need macOS 15.4 or later".to_owned())
    }

    pub async fn install_from_store(_identifier: String, _installed: String) -> Result<String, String> {
        Err("Web extensions need macOS 15.4 or later".to_owned())
    }

    pub async fn perform_action(_identifier: String, _x: f64, _y: f64) -> Result<String, String> {
        Err("Web extensions need macOS 15.4 or later".to_owned())
    }

    pub async fn bramble_unlock(_enroll: bool, _biometry_only: bool, _x: f64, _y: f64) -> Result<String, String> {
        Err("Bramble quick unlock needs macOS".to_owned())
    }

    pub fn forget_bramble() {}

    pub fn popup_shown() -> bool {
        false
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
