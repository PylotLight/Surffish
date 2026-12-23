//! The Apple side of the PoC: WebKit tabs, Web Extensions and content rules.
//!
//! - [`TabWebView`] is the `surffish.tab` native component: one `WKWebView`,
//!   configured before it exists with the app's shared
//!   `WKWebExtensionController`, plus the starter `WKContentRuleList` ad
//!   block on its user content controller.
//! - [`load_extension`] and [`list_extensions`] back the `WebExtensions`
//!   module.
//!
//! WebKit's classes are main-thread only; everything here runs on the main
//! thread (NSH makes components there, and module functions reach it through
//! `run_on_main_thread`).

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::ffi::{CString, c_char};
use std::rc::Rc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use nsh_core::JsonValue;
use nsh_core::prelude::*;
use nsh_platform_macos::{
    ComponentContext, NativeComponent,
    objc2::{
        AnyThread, ClassType, DefinedClass, MainThreadMarker, MainThreadOnly, Message, class,
        define_class, msg_send, rc::Retained,
        runtime::{AnyObject, Bool, NSObject, ProtocolObject},
        sel,
    },
    objc2_app_kit::{
        NSAlert, NSAlertFirstButtonReturn, NSApplication, NSAutoresizingMaskOptions,
        NSBitmapImageFileType, NSBitmapImageRep, NSGraphicsContext, NSEvent, NSEventMask,
        NSEventModifierFlags, NSEventPhase, NSEventSwipeTrackingOptions, NSImage, NSImageView,
        NSMagnificationGestureRecognizer, NSGestureRecognizerState, NSOpenPanel,
        NSBitmapImageRepPropertyKey, NSRunningApplication, NSView, NSWorkspace, NSTextField,
    },
    objc2_foundation::{
        NSArray, NSData, NSDictionary, NSError, NSNumber, NSBundle, NSFileManager, NSObjectProtocol, NSProcessInfo,
        NSProgressReporting, NSKeyValueObservingOptions, NSObjectNSKeyValueObserverRegistration,
        NSPoint, NSRect, NSSize, NSString, NSURL, NSURLRequest, NSURLResponse, NSURLSession,
        NSURLSessionConfiguration, NSURLSessionDataDelegate, NSURLSessionDataTask,
        NSDataBase64EncodingOptions, NSURLSessionDelegate, NSURLSessionResponseDisposition,
        NSURLSessionTaskDelegate,
    },
};
use objc2_web_kit::{
    WKBackForwardListItem, WKContentRuleList, WKContentRuleListStore, WKDownload,
    WKDownloadDelegate, WKFrameInfo, WKFullscreenState, WKMediaCaptureType, WKMediaPlaybackState,
    WKNavigation, WKNavigationAction, WKNavigationActionPolicy, WKNavigationDelegate,
    WKPermissionDecision, WKScriptMessage, WKScriptMessageHandler, WKSecurityOrigin,
    WKSnapshotConfiguration, WKUIDelegate, WKContentWorld, WKUserContentController,
    WKUserScript, WKUserScriptInjectionTime, WKWebExtension, WKWebExtensionContext,
    WKWebExtensionContextPermissionStatus, WKWebView, WKWebViewConfiguration, WKWebsiteDataStore,
    WKWindowFeatures,
};
use serde::Serialize;
use serde_json::json;
use objc2_security::SecTrust;
use security_framework_sys::certificate::SecCertificateCopySubjectSummary;
#[allow(deprecated)]
use security_framework_sys::trust::{
    SecTrustEvaluateWithError, SecTrustGetCertificateAtIndex, SecTrustGetCertificateCount,
    __SecTrust,
};

mod bramble_local;
mod bramble_release;
mod extensions;
mod firefox_store;

fn sha256(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub use extensions::{bramble_unlock, forget_bramble, popup_shown};

/// The product's icon (`src/resources/icons/surffish-256.png`), embedded so
/// a host built from a bare executable — the development host, which has no
/// bundle of its own — still shows Surffish in the Dock rather than the
/// generic `exec` chip.
const APP_ICON_PNG: &[u8] =
    include_bytes!("../../../../../src/resources/icons/surffish-256.png");

thread_local! {
    /// The Dock identity's name line is logged once per process.
    static APP_IDENTITY_LOGGED: Cell<bool> = const { Cell::new(false) };
}

/// Puts the product's icon on the running app (`NSApp`'s
/// `applicationIconImage`) and logs its name once, so the Dock — and the
/// app switcher — show Surffish even when the host is a bare executable
/// with no bundle of its own; the log line is the identity check. The
/// component registration calls it wherever a host or test engine makes
/// the app's views: idempotent, and headless-safe — it does nothing
/// rather than panic off the main thread.
pub(super) fn set_app_identity() {
    let Some(mtm) = MainThreadMarker::new() else {
        return; // Headless: no AppKit, no Dock.
    };
    // NSImage is any-thread; its `alloc` comes from the AnyThread trait.
    use nsh_platform_macos::objc2::AnyThread as _;
    let Some(image) =
        NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(APP_ICON_PNG))
    else {
        log::warn!("surffish: the embedded app icon is not an image");
        return;
    };
    let app = NSApplication::sharedApplication(mtm);
    // SAFETY: the setter is unsafe only because it might not take `None`;
    // this passes an image (as nsh's own host does for its `--icon`).
    unsafe { app.setApplicationIconImage(Some(&image)) };
    APP_IDENTITY_LOGGED.with(|logged| {
        if logged.get() {
            return;
        }
        logged.set(true);
        let name = NSRunningApplication::currentApplication()
            .localizedName()
            .map(|name| ns_string(&name))
            .unwrap_or_default();
        // The dev host's logger forwards records whose target starts with
        // "nsh" (or any warn and above), so the line names its target.
        log::info!(target: "nsh::surffish", "the app's name is {name:?} — its Dock identity");
    });
}

/// An NSString as Rust text — the UTF8String idiom the module's JS results
/// use.
fn ns_string(value: &NSString) -> String {
    // SAFETY: UTF8String is a standard NSString method answering a NUL-
    // terminated UTF-8 C string the receiver keeps.
    let bytes: *const c_char = unsafe { msg_send![value, UTF8String] };
    if bytes.is_null() {
        return String::new();
    }
    unsafe { std::ffi::CStr::from_ptr(bytes) }
        .to_string_lossy()
        .into_owned()
}

define_class!(
    #[unsafe(super(NSImageView))]
    #[thread_kind = MainThreadOnly]
    #[name = "SurffishSymbolIconView"]
    pub(super) struct IconView;

    impl IconView {
        #[unsafe(method_id(hitTest:))]
        unsafe fn hit_test(&self, _point: NSPoint) -> Option<Retained<NSView>> {
            None
        }
    }
);

/// An in-place SF Symbol image view for the frame.
pub struct SymbolIcon {
    view: Retained<IconView>,
    name: String,
    size: f64,
    color: String,
    weight: String,
    scale: String,
}

impl SymbolIcon {
    pub fn new() -> Self {
        let mtm = MainThreadMarker::new().expect("surffish.icon needs the main thread");
        let view: Retained<IconView> =
            unsafe { msg_send![IconView::alloc(mtm), initWithFrame: NSRect::ZERO] };
        // Frame icons are static: without this, every image assignment
        // restarts AppKit's symbol animation and re-rasterizes the glyph.
        view.setAnimates(false);
        Self {
            view,
            name: String::new(),
            size: 16.0,
            color: "#ffffff".to_owned(),
            weight: String::new(),
            scale: String::new(),
        }
    }

    fn update(&self) {
        use nsh_platform_macos::objc2_app_kit::{
            NSColor, NSImageSymbolConfiguration, NSImageSymbolScale,
            NSFontWeightUltraLight, NSFontWeightThin, NSFontWeightLight, NSFontWeightRegular,
            NSFontWeightMedium, NSFontWeightSemibold, NSFontWeightBold, NSFontWeightHeavy,
            NSFontWeightBlack,
        };
        let weight = unsafe {
            match self.weight.as_str() {
                "ultraLight" => NSFontWeightUltraLight, "thin" => NSFontWeightThin,
                "light" => NSFontWeightLight, "medium" => NSFontWeightMedium,
                "semibold" | "semiBold" => NSFontWeightSemibold, "bold" => NSFontWeightBold,
                "heavy" => NSFontWeightHeavy, "black" => NSFontWeightBlack,
                _ => NSFontWeightRegular,
            }
        };
        // AppKit exposes only small, medium and large; larger requests use large.
        let scale = match self.scale.as_str() {
            "small" => NSImageSymbolScale::Small,
            "large" | "largeExtra" => NSImageSymbolScale::Large,
            _ => NSImageSymbolScale::Medium,
        };
        let hex = self.color.strip_prefix('#').unwrap_or(&self.color);
        let rgb = if hex.len() == 3 && hex.is_ascii() {
            u32::from_str_radix(&format!("{0}{0}{1}{1}{2}{2}", &hex[0..1], &hex[1..2], &hex[2..3]), 16).ok()
        } else if hex.len() == 6 {
            u32::from_str_radix(hex, 16).ok()
        } else { None }.unwrap_or(0xffffff);
        let color = NSColor::colorWithSRGBRed_green_blue_alpha(
            ((rgb >> 16) & 255) as f64 / 255.0,
            ((rgb >> 8) & 255) as f64 / 255.0,
            (rgb & 255) as f64 / 255.0, 1.0,
        );
        // The frame re-applies icon props often; resolving the same
        // symbol + configuration again re-runs AppKit's rendition
        // lookup. Cache the built pair per (name, size, weight, scale);
        // icons are main-thread only, so a thread-local cache suffices.
        use std::cell::RefCell;
        use std::collections::HashMap;
        thread_local! {
            static CACHE: RefCell<HashMap<(String, u64, u64, NSImageSymbolScale), (Option<Retained<NSImage>>, Retained<NSImageSymbolConfiguration>)>> =
                RefCell::new(HashMap::new());
        }
        let key = (self.name.clone(), self.size.to_bits(), weight.to_bits(), scale);
        let entry = CACHE.with(|cache| {
            let mut cache = cache.borrow_mut();
            cache.entry(key).or_insert_with(|| {
                let image = NSImage::imageWithSystemSymbolName_accessibilityDescription(
                    &NSString::from_str(&self.name), None,
                );
                let config = NSImageSymbolConfiguration::configurationWithPointSize_weight_scale(
                    self.size, weight, scale,
                );
                let config = config.configurationByApplyingConfiguration(
                    &NSImageSymbolConfiguration::configurationPreferringMonochrome(),
                );
                (image, config)
            }).clone()
        });
        self.view.setImage(entry.0.as_deref());
        self.view.setSymbolConfiguration(Some(&entry.1));
        self.view.setContentTintColor(Some(&color));
    }
}

impl NativeComponent for SymbolIcon {
    fn view(&self) -> Retained<NSView> {
        self.view
            .clone()
            .into_super()
            .into_super()
            .into_super()
    }
    fn set_prop(&mut self, name: &str, value: Option<&JsonValue>) {
        // The host re-applies props on every surface tick; without the
        // change check every icon re-resolves its symbol configuration
        // per frame and the main queue never catches up (the window
        // beaches while idle).
        let changed;
        match name {
            "name" => {
                let next = value.and_then(JsonValue::as_str).unwrap_or("").to_owned();
                changed = next != self.name;
                self.name = next;
            }
            "size" => {
                let next =
                    value.and_then(JsonValue::as_f64).filter(|v| *v > 0.0).unwrap_or(16.0);
                changed = (next - self.size).abs() > f64::EPSILON;
                self.size = next;
            }
            "color" => {
                let next = value.and_then(JsonValue::as_str).unwrap_or("#ffffff").to_owned();
                changed = next != self.color;
                self.color = next;
            }
            "weight" => {
                let next = value.and_then(JsonValue::as_str).unwrap_or("").to_owned();
                changed = next != self.weight;
                self.weight = next;
            }
            "scale" => {
                let next = value.and_then(JsonValue::as_str).unwrap_or("").to_owned();
                changed = next != self.scale;
                self.scale = next;
            }
            _ => return,
        }
        if changed {
            self.update();
        }
    }
}

/// An extension the app loaded; `WebExtensions.list` reports these.
#[derive(Clone, Serialize)]
struct ExtensionInfo {
    /// The context's stable identifier (its storage origin).
    identifier: String,
    name: String,
    version: String,
    permissions: Vec<String>,
    hosts: Vec<String>,
    /// The manifest's `update_url`, when declared.
    #[serde(skip_serializing_if = "String::is_empty")]
    update_url: String,
    /// The action icon as a PNG data URI, when the manifest has one.
    #[serde(skip_serializing_if = "String::is_empty")]
    icon: String,
    /// The manifest version (2 or 3), when WebKit parsed one.
    #[serde(skip_serializing_if = "is_zero_f64")]
    manifest_version: f64,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    has_options_page: bool,
    /// The action declares a popup page (`action.default_popup`).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    has_popup: bool,
    /// Honest compatibility notes: permissions or manifest features
    /// WKWebExtension does not support, so the frame can warn instead
    /// of silently loading a half-working extension.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    warnings: Vec<String>,
}

fn is_zero_f64(value: &f64) -> bool {
    *value == 0.0
}

static LOADED: Mutex<Vec<ExtensionInfo>> = Mutex::new(Vec::new());

/// The loopback SOCKS port `apply_proxy` last installed on the web
/// views (0 = no proxy). `fetch_bytes` routes through the same tunnel
/// so store installs and update checks go through the proxy instead
/// of leaking direct past the kill switch.
static ACTIVE_PROXY_PORT: std::sync::atomic::AtomicU16 =
    std::sync::atomic::AtomicU16::new(0);

// WebKit's classes are main-thread only (not `Send`), and everything here
// runs on the main thread, so the shared state is thread-local.
thread_local! {
    /// The app's shared website data store: every tab's web view
    /// configuration points at it, so the SSH proxy applies to all of them
    /// and to tabs created later. (One per profile in the real product; the
    /// PoC has one profile.)
    static DATA_STORE: RefCell<Option<Retained<WKWebsiteDataStore>>> =
        const { RefCell::new(None) };
    /// One non-persistent store per private tab, so private tabs do not
    /// share cookies or cache with each other (or with the shared store).
    static PRIVATE_DATA_STORES: RefCell<Vec<Retained<WKWebsiteDataStore>>> =
        const { RefCell::new(Vec::new()) };
    static POPUP_VIEWS: RefCell<HashMap<u64, Retained<WKWebView>>> = RefCell::new(HashMap::new());
    /// The compiled ad-block rules, once they are.
    static RULES: RefCell<Option<Retained<WKContentRuleList>>> = const { RefCell::new(None) };
    /// Live controllers, so toggles and async compilation reach all open tabs.
    static LIVE_CONTROLLERS: RefCell<Vec<Retained<WKUserContentController>>> =
        const { RefCell::new(Vec::new()) };
    static BLOCKING_ENABLED: Cell<bool> = const { Cell::new(true) };
    static RULES_COMPILING: Cell<bool> = const { Cell::new(false) };
}

fn shared_data_store(mtm: MainThreadMarker) -> Retained<WKWebsiteDataStore> {
    DATA_STORE.with(|store| {
        store
            .borrow_mut()
            .get_or_insert_with(|| unsafe { WKWebsiteDataStore::defaultDataStore(mtm) })
            .clone()
    })
}

/// A fresh non-persistent store for one private tab, registered so
/// `apply_proxy` can route it through the tunnel like every other store.
fn new_private_data_store(mtm: MainThreadMarker) -> Retained<WKWebsiteDataStore> {
    let store = unsafe { WKWebsiteDataStore::nonPersistentDataStore(mtm) };
    PRIVATE_DATA_STORES.with(|stores| stores.borrow_mut().push(store.clone()));
    store
}

fn private_data_stores() -> Vec<Retained<WKWebsiteDataStore>> {
    PRIVATE_DATA_STORES.with(|stores| stores.borrow().clone())
}

// Network.framework's nw_*_t types are Objective-C objects on macOS.
// Both create functions return an owning reference.
#[link(name = "Network", kind = "framework")]
unsafe extern "C" {
    fn nw_endpoint_create_host(host: *const c_char, port: *const c_char) -> *mut AnyObject;
    fn nw_proxy_config_create_socksv5(endpoint: &AnyObject) -> *mut AnyObject;
    fn nw_proxy_config_set_failover_allowed(config: &AnyObject, allowed: bool);
    fn nw_proxy_config_add_excluded_domain(config: &AnyObject, domain: *const c_char);
}

/// Loopback never leaves the machine: Electron's kill switch exempts it
/// (`isKillSwitchExemptUrl`), and the native excluded-domain mechanism
/// carries that exemption here — a loopback page loads even while the
/// tunnel is down.
const LOOPBACK_EXCLUSIONS: [&str; 3] = ["localhost", "127.0.0.1", "::1"];

/// Changes the shared store in place, so existing and newly created tabs agree.
/// `exclusions` are the site routes' Direct hosts (domain suffixes): they
/// bypass the proxy, as Electron's per-site Direct rules keep working while
/// the kill switch blocks. Failover stays off, so a request never leaks
/// direct past a dead proxy.
pub fn apply_proxy(port: Option<u16>, exclusions: &[String]) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("WebKit proxy changes require the main thread")?;
    ACTIVE_PROXY_PORT.store(port.unwrap_or(0), std::sync::atomic::Ordering::Relaxed);
    let mut stores = vec![shared_data_store(mtm)];
    stores.extend(private_data_stores());
    if stores.iter().any(|store| !store.respondsToSelector(sel!(setProxyConfigurations:))) {
        return Err("WebKit SOCKS configuration requires macOS 14 or later".to_owned());
    }
    // SAFETY: the receiver supports WebKit's NSArray<nw_proxy_config_t>
    // setter. The array retains the Network objects and WebKit copies it.
    unsafe {
        let configs = if let Some(port) = port {
            let port = CString::new(port.to_string()).expect("a numeric port has no NUL");
            let endpoint =
                Retained::from_raw(nw_endpoint_create_host(c"127.0.0.1".as_ptr(), port.as_ptr()))
                    .ok_or("Could not create the WebKit proxy endpoint")?;
            let config = Retained::from_raw(nw_proxy_config_create_socksv5(&endpoint))
                .ok_or("Could not create the WebKit SOCKS5 configuration")?;
            nw_proxy_config_set_failover_allowed(&config, false);
            for domain in LOOPBACK_EXCLUSIONS {
                let domain = CString::new(domain).expect("a constant has no NUL");
                nw_proxy_config_add_excluded_domain(&config, domain.as_ptr());
            }
            for host in exclusions {
                if host.is_empty() {
                    continue;
                }
                if let Ok(domain) = CString::new(host.as_str()) {
                    nw_proxy_config_add_excluded_domain(&config, domain.as_ptr());
                }
            }
            NSArray::from_retained_slice(&[config])
        } else {
            NSArray::<AnyObject>::new()
        };
        for store in &stores {
            let _: () = msg_send![&**store, setProxyConfigurations: &*configs];
        }
    }
    Ok(())
}

const AD_BLOCK_RULES_ID: &str = "surffish-adblock-v2";
const AD_BLOCK_RULES_JSON: &str = include_str!("../adblock.json");

/// Registers a tab's user content controller and gives it the rules, now or
/// once compiled.
fn attach_rules(user_content_controller: &WKUserContentController) {
    LIVE_CONTROLLERS.with(|controllers| {
        controllers
            .borrow_mut()
            .push(user_content_controller.retain());
    });
    if !BLOCKING_ENABLED.get() {
        return;
    }
    let compiled = RULES.with(|rules| rules.borrow().clone());
    match compiled {
        Some(list) => unsafe { user_content_controller.addContentRuleList(&list) },
        None => {
            let json = ACTIVE_RULES_JSON.with(|json| json.borrow().clone());
            compile_rules_with(&json);
        }
    }
}

fn compile_rules() {
    let json = ACTIVE_RULES_JSON.with(|json| json.borrow().clone());
    compile_rules_with(&json);
}

fn compile_rules_with(encoded_rules: &str) {
    if RULES_COMPILING.replace(true) {
        return;
    }
    let mtm = MainThreadMarker::new().expect("tabs are made on the main thread");
    let Some(store) = (unsafe { WKContentRuleListStore::defaultStore(mtm) }) else {
        RULES_COMPILING.set(false);
        return;
    };
    let block: block2::RcBlock<dyn Fn(*mut WKContentRuleList, *mut NSError)> =
        block2::RcBlock::new(|list: *mut WKContentRuleList, error: *mut NSError| {
            RULES_COMPILING.set(false);
            let Some(list) = (unsafe { list.as_ref() }) else {
                if let Some(error) = unsafe { error.as_ref() } {
                    eprintln!("[adblock] {}", error.localizedDescription());
                }
                return;
            };
            let list = list.retain();
            RULES.with(|rules| *rules.borrow_mut() = Some(list.clone()));
            if BLOCKING_ENABLED.get() {
                apply_rules(&list, true);
            }
        });
    let identifier = NSString::from_str(AD_BLOCK_RULES_ID);
    let encoded = NSString::from_str(encoded_rules);
    // SAFETY: the store and both strings outlive the call; WebKit keeps the
    // block until it answers.
    unsafe {
        store.compileContentRuleListForIdentifier_encodedContentRuleList_completionHandler(
            Some(&identifier),
            Some(&encoded),
            Some(&*block),
        );
    }
}

fn apply_rules(list: &WKContentRuleList, enabled: bool) {
    LIVE_CONTROLLERS.with(|controllers| {
        for controller in controllers.borrow().iter() {
            unsafe {
                if enabled {
                    controller.addContentRuleList(list);
                } else {
                    controller.removeContentRuleList(list);
                }
            }
        }
    });
}

fn set_blocking(enabled: bool) {
    if BLOCKING_ENABLED.replace(enabled) == enabled {
        return;
    }
    let compiled = RULES.with(|rules| rules.borrow().clone());
    if let Some(list) = compiled {
        apply_rules(&list, enabled);
    } else if enabled {
        compile_rules();
    }
}

/// What a tab reports to its app on every navigation change.
fn navigation_json(web_view: &WKWebView, loading: bool, title: Option<&str>) -> JsonValue {
    // SAFETY: the web view is alive for the call.
    unsafe {
        json!({
            "url": web_view
                .URL()
                .and_then(|url| url.absoluteString())
                .map(|url| url.to_string())
                .unwrap_or_default(),
            "title": title.unwrap_or_default(),
            "loading": loading,
            "canGoBack": web_view.canGoBack(),
            "canGoForward": web_view.canGoForward(),
            "progress": web_view.estimatedProgress(),
        })
    }
}

/// Whether this app currently opens http/https links: LaunchServices'
/// handler for `https:` is our own bundle.
fn is_default_browser() -> bool {
    let workspace = NSWorkspace::sharedWorkspace();
    let handler = NSURL::URLWithString(&*NSString::from_str("https://"))
        .and_then(|url| workspace.URLForApplicationToOpenURL(&url));
    let path_of = |url: &Option<Retained<NSURL>>| -> String {
        url.as_ref()
            .and_then(|u| u.path())
            .map(|path| path.to_string())
            .unwrap_or_default()
    };
    let handler_path = path_of(&handler);
    let mine = path_of(&Some(NSBundle::mainBundle().bundleURL()));
    !handler_path.is_empty() && handler_path == mine
}

/// The back/forward lists for the navigation-history menus.
fn history_json(web_view: &WKWebView) -> JsonValue {
    // SAFETY: the web view is alive for the call.
    unsafe {
        let list = |items: &NSArray<WKBackForwardListItem>| -> Vec<JsonValue> {
            let count = items.count();
            (0..count)
                .map(|index| {
                    let item = items.objectAtIndex(index);
                    json!({
                        "url": item
                            .URL()
                            .absoluteString()
                            .map(|url| url.to_string())
                            .unwrap_or_default(),
                        "title": item.title().map(|title| title.to_string()).unwrap_or_default(),
                    })
                })
                .collect()
        };
        let back_forward = web_view.backForwardList();
        json!({
            "back": list(&back_forward.backList()),
            "forward": list(&back_forward.forwardList()),
        })
    }
}

/// Reads a JavaScript string result out of an evaluate completion handler.
fn js_string(result: *mut AnyObject) -> String {
    if result.is_null() {
        return "{}".to_owned();
    }
    // SAFETY: WebKit hands the completion a retained NSString for a string
    // result; UTF8String is a standard NSString method.
    let ns = unsafe { &*(result as *const NSString) };
    let bytes: *const std::ffi::c_char = unsafe { msg_send![ns, UTF8String] };
    if bytes.is_null() {
        return "{}".to_owned();
    }
    unsafe { std::ffi::CStr::from_ptr(bytes) }
        .to_string_lossy()
        .into_owned()
}

/// Find-in-page: wrap every match in a `<mark>`, keep the list on `window`,
/// and answer with `{count,index}`. A step script moves the current mark.
const FIND_JS: &str = r##"(function(){
  var q = %QUERY%;
  var old = document.querySelectorAll("mark.surf-find");
  for (var i = 0; i < old.length; i++) {
    var m = old[i]; var p = m.parentNode;
    p.replaceChild(document.createTextNode(m.textContent), m); p.normalize();
  }
  window.__surfFindMarks = []; window.__surfFindIndex = -1;
  if (!q) return JSON.stringify({ count: 0, index: -1 });
  var needle = q.toLowerCase(); var nodes = [];
  var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
  while (walker.nextNode()) nodes.push(walker.currentNode);
  var marks = [];
  for (var n = 0; n < nodes.length; n++) {
    var node = nodes[n]; var hay = node.nodeValue.toLowerCase();
    var idx = hay.indexOf(needle);
    while (idx !== -1) {
      var range = document.createRange();
      range.setStart(node, idx); range.setEnd(node, idx + q.length);
      var mark = document.createElement("mark"); mark.className = "surf-find";
      range.surroundContents(mark); marks.push(mark);
      idx = hay.indexOf(needle, idx + q.length);
    }
  }
  window.__surfFindMarks = marks;
  if (marks.length) {
    window.__surfFindIndex = 0;
    marks[0].style.backgroundColor = "#f59e0b";
    marks[0].scrollIntoView({ block: "center" });
  }
  return JSON.stringify({ count: marks.length, index: window.__surfFindIndex });
})()"##;

const STEP_JS: &str = r##"(function(){
  var delta = %DELTA%;
  var marks = window.__surfFindMarks || []; var len = marks.length;
  if (!len) return JSON.stringify({ count: 0, index: -1 });
  var cur = window.__surfFindIndex == null ? -1 : window.__surfFindIndex;
  if (cur >= 0) { marks[cur].style.backgroundColor = "#fde68a"; marks[cur].classList.remove("surf-find-current"); }
  var next = ((cur + delta) % len + len) % len;
  window.__surfFindIndex = next;
  marks[next].classList.add("surf-find-current");
  marks[next].style.backgroundColor = "#f59e0b";
  marks[next].scrollIntoView({ block: "center" });
  return JSON.stringify({ count: len, index: next });
})()"##;

/// Reader mode: mark the body child that holds the article (the
/// `<article>`/`main`/`role=main` with the most text), hide its siblings
/// and lay the rest out as a centered serif column on paper.
const READER_JS: &str = r##"(function(on){
  var root = document.documentElement;
  var style = document.getElementById("surf-reader-style");
  if (!on) {
    root.classList.remove("surf-reader-on");
    if (style) style.remove();
    return "off";
  }
  root.classList.add("surf-reader-on");
  if (!style) {
    style = document.createElement("style");
    style.id = "surf-reader-style";
    document.head.appendChild(style);
  }
  style.textContent =
    "html.surf-reader-on, html.surf-reader-on body { background: #fdfcf8; }" +
    "html.surf-reader-on body > *:not(.surf-reader-main) { display: none; }" +
    "html.surf-reader-on .surf-reader-main { max-width: 680px; margin: 0 auto; padding: 48px 20px; font-family: Georgia, 'Times New Roman', serif; font-size: 18px; line-height: 1.75; color: #1f2328; }" +
    "html.surf-reader-on .surf-reader-main * { max-width: 100%; height: auto; }";
  var previous = root.querySelector(".surf-reader-main");
  if (previous) previous.classList.remove("surf-reader-main");
  var text = function(el) { return el.innerText || el.textContent || ""; };
  var best = null; var bestScore = 0;
  var candidates = Array.prototype.slice.call(document.querySelectorAll("article, [role=main], main"));
  for (var i = 0; i < candidates.length; i++) {
    if (text(candidates[i]).length > bestScore) { bestScore = text(candidates[i]).length; best = candidates[i]; }
  }
  if (!best) {
    var kids = Array.prototype.slice.call(document.body.children);
    for (var j = 0; j < kids.length; j++) {
      if (text(kids[j]).length > bestScore) { bestScore = text(kids[j]).length; best = kids[j]; }
    }
  }
  if (best) {
    var target = best;
    while (target.parentElement && target.parentElement !== document.body) target = target.parentElement;
    target.classList.add("surf-reader-main");
  }
  window.scrollTo(0, 0);
  return "on";
})("%ON%")"##;

/// Read aloud: the reader column's text (or the page's), whitespace
/// folded and capped, as JSON.
const SPEAK_JS: &str = r##"(function(){
  var main = document.querySelector(".surf-reader-main");
  var el = main || document.body;
  var text = (el.innerText || "").replace(/\s+/g, " ").trim();
  if (text.length > 20000) text = text.slice(0, 20000);
  return JSON.stringify(text);
})()"##;

const FAVICON_JS: &str = concat!(
    include_str!("favicon.js"),
    "\nconst value = await readFavicon();\ninstallFaviconWatcher();\nif (value) document.documentElement.dataset.surffishFavicon = value;\nreturn value;"
);

/// The wake snapshot's capture (src/shared/wake-snapshot.ts's page state:
/// Chromium's pageState is the scroll position plus the form data): the
/// window's scroll position and the form fields the user edited away from
/// their defaults, keyed by each field's name or id. Answers a JSON string,
/// or null when the page cannot answer (a dead process, a PDF).
const CAPTURE_STATE_JS: &str = r##"(function(){
  try {
    var fields = [];
    var els = document.querySelectorAll("input, textarea, select");
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var key = el.name || el.id;
      if (!key) continue;
      var type = (el.type || "").toLowerCase();
      if (type === "checkbox" || type === "radio") {
        if (el.checked !== el.defaultChecked)
          fields.push({ key: key, checked: el.checked ? true : false });
        continue;
      }
      if (type === "file" || type === "hidden") continue;
      if (el.value !== el.defaultValue && el.value !== "")
        fields.push({ key: key, value: el.value });
    }
    return JSON.stringify({
      x: window.scrollX || 0,
      y: window.scrollY || 0,
      fields: fields
    });
  } catch (e) { return null; }
})()"##;

/// The wake snapshot's restore: put the captured fields back (matched by
/// name or id) and scroll the page back to where it was. The frame sends
/// the captured JSON as the `restoreState` command's `state` arg, and it is
/// appended to this script as its argument (JSON is a valid JS literal).
const RESTORE_STATE_JS: &str = r##"(function(s){
  try {
    if (!s) return false;
    var els = document.querySelectorAll("input, textarea, select");
    var fields = s.fields || [];
    for (var f = 0; f < fields.length; f++) {
      var field = fields[f];
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        if ((el.name || el.id) !== field.key) continue;
        if (typeof field.checked === "boolean") el.checked = field.checked;
        else if (typeof field.value === "string") el.value = field.value;
        break;
      }
    }
    window.scrollTo(s.x || 0, s.y || 0);
    return true;
  } catch (e) { return false; }
})"##;

/// What one tab's navigation delegate carries: the frame's event sink,
/// and the generation counter the tab's in-flight favicon reads guard
/// against.
struct TabNavIvars {
    context: ComponentContext,
    /// Bumped on every navigation commit: a favicon read scheduled for an
    /// older generation is discarded when it answers.
    favicon_generation: Cell<u64>,
    /// The page zoom a pinch gesture started from: the running gesture's
    /// `magnification` is a factor of it, so every change multiplies the
    /// start instead of compounding.
    magnify_start: Cell<f64>,
}

impl TabNavDelegate {
    fn new(mtm: MainThreadMarker, context: ComponentContext) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(TabNavIvars {
            context,
            favicon_generation: Cell::new(0),
            magnify_start: Cell::new(1.0),
        });
        // SAFETY: NSObject's designated initializer.
        unsafe { msg_send![super(this), init] }
    }

    /// Rasterize the finished page's icon inside WebKit. Discard the result
    /// if another navigation committed or the URL changed while decoding.
    fn emit_favicon(&self, web_view: &WKWebView) {
        let delegate = self.retain();
        let generation = delegate.ivars().favicon_generation.get();
        // SAFETY: the web view is alive for the call.
        let page_url = unsafe {
            web_view
                .URL()
                .and_then(|url| url.absoluteString())
                .map(|url| url.to_string())
                .unwrap_or_default()
        };
        let context = delegate.ivars().context.clone();
        let kept_web_view = web_view.retain();
        let block: block2::RcBlock<dyn Fn(*mut AnyObject, *mut NSError)> =
            block2::RcBlock::new(move |value: *mut AnyObject, _error: *mut NSError| {
                if delegate.ivars().favicon_generation.get() != generation {
                    return;
                }
                // SAFETY: the web view is alive for the call.
                let current_url = unsafe {
                    kept_web_view
                        .URL()
                        .and_then(|url| url.absoluteString())
                        .map(|url| url.to_string())
                        .unwrap_or_default()
                };
                if current_url != page_url {
                    return;
                }
                // A null answer (no icon link) reports the empty string.
                let url = unsafe { value.as_ref() }
                    .and_then(|value| value.downcast_ref::<NSString>())
                    .map(|url| url.to_string())
                    .unwrap_or_default();
                context.emit("favicon", json!({ "url": url }));
            });
        let script = NSString::from_str(FAVICON_JS);
        // SAFETY: the web view outlives the call; WebKit keeps the block.
        unsafe {
            let world = WKContentWorld::defaultClientWorld(web_view.mtm());
            web_view.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
                &script, None, None, &world, Some(&*block),
            );
        }
    }
}

define_class!(
    /// Reports one tab's navigations to its app: WebKit holds it weakly, the
    /// component owns it.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = TabNavIvars]
    #[name = "SurffishTabNavigationDelegate"]
    struct TabNavDelegate;

    unsafe impl NSObjectProtocol for TabNavDelegate {}

    impl TabNavDelegate {
        /// The trackpad pinch: WKWebView has no built-in pinch zoom, so
        /// the page zooms live on the web view and the finished factor
        /// goes to the frame, which persists the per-origin zoom. Not a
        /// `WKNavigationDelegate` method — the magnification gesture
        /// recognizer on the web view targets this delegate directly.
        #[unsafe(method(magnifyGesture:))]
        unsafe fn magnify_gesture(&self, gesture: &NSMagnificationGestureRecognizer) {
            let Some(view) = gesture.view() else {
                return;
            };
            let Ok(web_view) = view.downcast::<WKWebView>() else {
                return;
            };
            let state = gesture.state();
            if state == NSGestureRecognizerState::Began {
                let start = unsafe { f64::from(web_view.pageZoom()) };
                self.ivars().magnify_start.set(start);
                self.ivars().context.emit(
                    "magnify",
                    json!({
                        "factor": start,
                        "phase": "begin",
                    }),
                );
            }
            let factor = (self.ivars().magnify_start.get()
                * f64::from(gesture.magnification()))
            .clamp(0.25, 3.0);
            unsafe { web_view.setPageZoom(factor) };
            if state == NSGestureRecognizerState::Ended
                || state == NSGestureRecognizerState::Cancelled
            {
                self.ivars()
                    .context
                    .emit("magnify", json!({ "factor": factor, "phase": "end" }));
            }
        }
    }

    unsafe impl WKNavigationDelegate for TabNavDelegate {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        unsafe fn decide_policy(
            &self,
            _web_view: &WKWebView,
            navigation_action: &WKNavigationAction,
            decision_handler: &block2::DynBlock<dyn Fn(WKNavigationActionPolicy)>,
        ) {
            // ⌘+click opens the link behind the current tab: report the
            // request to the frame and keep this page where it is. The
            // same modifier on a `target=_blank` link arrives through
            // `create_web_view` instead.
            let modifiers = unsafe { navigation_action.modifierFlags() };
            if modifiers.contains(NSEventModifierFlags::Command) {
                let url = unsafe { navigation_action.request().URL() };
                let scheme = url
                    .as_ref()
                    .and_then(|url| url.scheme())
                    .map(|scheme| scheme.to_string().to_lowercase())
                    .unwrap_or_default();
                if matches!(
                    scheme.as_str(),
                    "http" | "https" | "file" | "about" | "data" | "blob"
                ) {
                    let target = url
                        .and_then(|url| url.absoluteString())
                        .map(|url| url.to_string())
                        .unwrap_or_default();
                    self.ivars().context.emit(
                        "openTab",
                        json!({
                            "url": target,
                            "active": false,
                            "request": 0,
                            "background": true,
                        }),
                    );
                    decision_handler.call((WKNavigationActionPolicy::Cancel,));
                    return;
                }
            }
            // The page schemes load in the tab (WebKit also loads data:,
            // blob: and javascript: itself). `webkit-extension:` is an
            // extension's own page — its options page, for instance —
            // which only loads inside a tab. Every other scheme is an
            // external-app candidate — mailto:, tel:, magnet:, a chat or
            // meeting deep link: report it to the frame, which applies the
            // per-scheme policy (src/shared/navigation.ts's external
            // routing) and hands the OS what is allowed; the tab stays
            // where it is either way.
            let url = unsafe { navigation_action.request().URL() };
            let scheme = url
                .as_ref()
                .and_then(|url| url.scheme())
                .map(|scheme| scheme.to_string().to_lowercase())
                .unwrap_or_default();
            if matches!(
                scheme.as_str(),
                "http" | "https" | "file" | "about" | "data" | "blob" | "javascript"
                    | "webkit-extension"
            ) {
                decision_handler.call((WKNavigationActionPolicy::Allow,));
                return;
            }
            let target = url
                .and_then(|url| url.absoluteString())
                .map(|url| url.to_string())
                .unwrap_or_default();
            self.ivars()
                .context
                .emit("externalLink", json!({ "url": target, "scheme": scheme }));
            decision_handler.call((WKNavigationActionPolicy::Cancel,));
        }

        #[unsafe(method(webView:didCommitNavigation:))]
        fn did_commit(&self, web_view: &WKWebView, _navigation: &WKNavigation) {
            extensions::tab_navigated(web_view);
            // A new navigation supersedes any favicon read still in
            // flight for the previous page.
            let generation = self.ivars().favicon_generation.get();
            self.ivars().favicon_generation.set(generation + 1);
            self.ivars().context.emit("favicon", json!({ "url": "" }));
            self.ivars()
                .context
                .emit("navigation", navigation_json(web_view, true, None));
            self.ivars()
                .context
                .emit("history", history_json(web_view));
        }

        #[unsafe(method(webView:navigationAction:didBecomeDownload:))]
        fn did_become_download(
            &self,
            _web_view: &WKWebView,
            _navigation_action: &WKNavigationAction,
            download: &WKDownload,
        ) {
            let mtm =
                MainThreadMarker::new().expect("surffish.tab is updated on the main thread");
            let id = NEXT_DOWNLOAD_ID.with(|counter| {
                let next = counter.get();
                counter.set(next + 1);
                next
            });
            let delegate =
                DownloadDelegate::new(mtm, id, self.ivars().context.clone());
            // SAFETY: the download outlives the call; WebKit keeps the delegate.
            unsafe { download.setDelegate(Some(ProtocolObject::from_ref(&*delegate))) };
            ACTIVE_DOWNLOADS.with(|active| {
                active.borrow_mut().insert(id, download.retain());
            });
        }

        #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
        fn did_fail_provisional(
            &self,
            web_view: &WKWebView,
            _navigation: Option<&WKNavigation>,
            error: &NSError,
        ) {
            // SAFETY: the web view is alive for the call.
            unsafe {
                self.ivars().context.emit(
                    "failed",
                    json!({
                        "url": web_view
                            .URL()
                            .and_then(|url| url.absoluteString())
                            .map(|url| url.to_string())
                            .unwrap_or_default(),
                        "message": error.localizedDescription().to_string(),
                    }),
                );
            }
        }

        #[unsafe(method(webView:didFinishNavigation:))]
        fn did_finish(&self, web_view: &WKWebView, _navigation: &WKNavigation) {
            extensions::tab_navigated(web_view);
            self.emit_favicon(web_view);
            let context = self.ivars().context.clone();
            let title = unsafe { web_view.title() }.map(|title| title.to_string());
            context.emit(
                "navigation",
                navigation_json(web_view, false, title.as_deref()),
            );
            // The title usually lands after didFinish: fetch it, and report
            // again with it.
            let kept_web_view = web_view.retain();
            let block: block2::RcBlock<dyn Fn(*mut AnyObject, *mut NSError)> =
                block2::RcBlock::new(move |value: *mut AnyObject, _error: *mut NSError| {
                    let title = unsafe { value.as_ref() }
                        .and_then(|value| value.downcast_ref::<NSString>())
                        .map(|title| title.to_string());
                    context.emit(
                        "navigation",
                        navigation_json(&kept_web_view, false, title.as_deref()),
                    );
                });
            let script = NSString::from_str("document.title");
            // SAFETY: the web view outlives the call; WebKit keeps the block.
            unsafe {
                web_view.evaluateJavaScript_completionHandler(&*script, Some(&*block));
            }
        }

        #[unsafe(method(webViewWebContentProcessDidTerminate:))]
        fn did_terminate(&self, web_view: &WKWebView) {
            self.ivars()
                .context
                .emit("navigation", navigation_json(web_view, false, None));
            // The content process is gone: the frame marks the tab crashed
            // and draws its recovery surface (src/shared/tab-crash.ts).
            // WebKit reports no reason with the termination, so every crash
            // carries the bare "crashed" reason.
            self.ivars()
                .context
                .emit("crashed", json!({ "reason": "crashed" }));
        }
    }
);

/// What one tab's fullscreen observer carries: the frame's event sink.
struct TabFSIvars {
    context: ComponentContext,
}

define_class!(
    /// Observes a tab's URL and HTML5 fullscreen flips: the web view's own
    /// `fullscreenState` property is the documented observation point (the
    /// SDK carries no `WKFullScreenDelegate`), and WebKit flips it when the
    /// page's video goes fullscreen — WebKit then replaces the web view
    /// with a placeholder and moves it into a fullscreen window. The frame
    /// tracks the state and clears its overlays out of an expanded page's
    /// way — Electron's page-fullscreen chrome half
    /// (src/shared/page-fullscreen.ts).
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = TabFSIvars]
    #[name = "SurffishTabFullScreenObserver"]
    struct TabFSObserver;

    unsafe impl NSObjectProtocol for TabFSObserver {}

    impl TabFSObserver {
        #[unsafe(method(observeValueForKeyPath:ofObject:change:context:))]
        unsafe fn observe(
            &self,
            key_path: Option<&NSString>,
            object: Option<&AnyObject>,
            _change: Option<&AnyObject>,
            _context: *mut std::ffi::c_void,
        ) {
            // The observed object's own state answers: entering or in
            // fullscreen reads as fullscreen, exiting or out as not; the
            // intermediate flips dedupe in the frame.
            let Some(web_view) =
                object.and_then(|object| object.downcast_ref::<WKWebView>())
            else {
                return;
            };
            // Store search results often navigate with history.pushState.
            // Read WebKit's URL directly, including Back and Forward changes.
            if key_path.is_some_and(|key| key.to_string() == "URL") {
                let url = unsafe { web_view.URL() }.and_then(|url| url.absoluteString());
                if let Some(url) = url {
                    self.ivars().context.emit("locationChange", json!({ "url": url.to_string() }));
                }
                return;
            }
            let state = unsafe { web_view.fullscreenState() };
            let entering = state == WKFullscreenState::EnteringFullscreen
                || state == WKFullscreenState::InFullscreen;
            self.ivars()
                .context
                .emit("fullscreen", json!({ "entering": entering }));
        }
    }
);

impl TabFSObserver {
    fn new(mtm: MainThreadMarker, context: ComponentContext) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(TabFSIvars { context });
        // SAFETY: NSObject's designated initializer.
        unsafe { msg_send![super(this), init] }
    }
}

// ---- trackpad swipes (src/preload/mac-trackpad-swipe.ts) -------------------

/// A two-finger horizontal swipe over a page navigates its history, as
/// Electron's native module does (src/native/macos/mac-trackpad-swipe.mm):
/// a scroll-event monitor accumulates the gesture, a pre-filter and an
/// intent check (src/shared/swipe-intent.ts's defaults) decide whether it
/// is a history swipe, and AppKit's swipe tracking then reports the
/// progress until the gesture ends. The frame shows the edge hint while
/// the gesture runs and navigates on a committed swipe.
///
/// The gesture's state, shared by the tab's scroll monitor and its
/// tracking handler.
#[derive(Default)]
struct SwipeGesture {
    /// The running horizontal/vertical deltas since the fingers went down
    /// and the moment they went down (the event's timestamp), while the
    /// intent check decides; `pending_refused` marks a gesture the check
    /// has already refused (a scroll — it stays the page's until the
    /// fingers lift).
    pending_dx: f64,
    pending_dy: f64,
    pending_began_at: f64,
    pending_refused: bool,
    /// The tracked gesture: its direction (back when the deltas run
    /// positive, as the natural-scrolling trackpad reports them), the peak
    /// progress, when tracking started (the lost-gesture timeout) and
    /// whether its end was already reported.
    tracking: bool,
    direction_back: bool,
    peak: f64,
    started_at: Option<Instant>,
    release_reported: bool,
    /// Bumped when a tracking is dropped or finished: a stale tracking
    /// handler stops reporting.
    generation: u64,
}

/// The native pre-filter's thresholds (the .mm's constants): the
/// sideways travel a gesture must cover before the intent check runs.
const SWIPE_MIN_HORIZONTAL_POINTS: f64 = 3.0;
const SWIPE_HORIZONTAL_RATIO: f64 = 1.35;
const SWIPE_MAX_VERTICAL_POINTS: f64 = 18.0;
/// A committed swipe AppKit reports as complete counts when it reached at
/// least this progress; a lost gesture times out after this.
const SWIPE_COMPLETION_FALLBACK: f64 = 0.995;
const SWIPE_LOST_GESTURE: Duration = Duration::from_secs(12);

/// The intent check's thresholds — src/shared/swipe-intent.ts's
/// `DEFAULT_SWIPE_INTENT`, tuned to keep deliberate swipes easy: a real
/// two-finger swipe covers 10pt in roughly 30–80ms; reading drift and
/// scroll wobble are well under it.
const SWIPE_INTENT_MIN_DISTANCE: f64 = 10.0;
const SWIPE_INTENT_MIN_RATIO: f64 = 2.0;
const SWIPE_INTENT_MIN_VELOCITY: f64 = 0.08;
const SWIPE_INTENT_MAX_VERTICAL: f64 = 14.0;
const SWIPE_INTENT_MAX_MS: f64 = 450.0;

#[derive(PartialEq, Eq)]
enum SwipeIntent {
    /// Not enough intent yet: keep watching the gesture.
    Wait,
    /// A deliberate swipe: start tracking it.
    Accept,
    /// A scroll or a drift: leave it to the page.
    Refuse,
}

fn classify_swipe_intent(dx: f64, dy: f64, elapsed_ms: f64) -> SwipeIntent {
    let horizontal = dx.abs();
    let vertical = dy.abs();
    let elapsed = elapsed_ms.max(0.0);
    if vertical > SWIPE_INTENT_MAX_VERTICAL {
        return SwipeIntent::Refuse;
    }
    if horizontal >= SWIPE_INTENT_MIN_DISTANCE
        && horizontal >= vertical * SWIPE_INTENT_MIN_RATIO
    {
        // The first event of a gesture can arrive with ~0ms elapsed;
        // count it as one frame.
        let velocity = horizontal / elapsed.max(16.0);
        if velocity >= SWIPE_INTENT_MIN_VELOCITY {
            return SwipeIntent::Accept;
        }
    }
    if elapsed > SWIPE_INTENT_MAX_MS {
        SwipeIntent::Refuse
    } else {
        SwipeIntent::Wait
    }
}

/// One scroll event of one tab's gesture, answered with whether the tab
/// swallowed it (a tracked swipe consumes the events AppKit would
/// otherwise scroll the page with).
fn handle_swipe_event(
    event: &NSEvent,
    gesture: &Rc<RefCell<SwipeGesture>>,
    context: &ComponentContext,
    web_view: &WKWebView,
) -> bool {
    let Some(mtm) = MainThreadMarker::new() else {
        return false;
    };
    // The gesture belongs to the tab whose page is under the fingers:
    // another tab's page (or the toolbar) keeps the events.
    let Some(window) = event.window(mtm) else {
        return false;
    };
    let Some(view_window) = web_view.window() else {
        return false;
    };
    if window.windowNumber() != view_window.windowNumber() {
        return false;
    }
    let point = web_view.convertPoint_fromView(event.locationInWindow(), None);
    let bounds = web_view.bounds();
    if point.x < bounds.origin.x
        || point.x > bounds.origin.x + bounds.size.width
        || point.y < bounds.origin.y
        || point.y > bounds.origin.y + bounds.size.height
    {
        return false;
    }

    let phase = event.phase();
    let began = phase.contains(NSEventPhase::Began);
    let mut state = gesture.borrow_mut();

    if state.tracking {
        let timed_out = state
            .started_at
            .is_some_and(|started| started.elapsed() > SWIPE_LOST_GESTURE);
        if !began && !timed_out {
            // Once AppKit owns the swipe, don't second-guess it: the
            // tracking handler advances it.
            return true;
        }
        // A new gesture (or a stale tracking): the old one ends
        // uncommitted.
        if !state.release_reported {
            state.release_reported = true;
            emit_swipe_end(context, state.direction_back, false, state.peak);
        }
        state.tracking = false;
        state.peak = 0.0;
        state.release_reported = false;
        state.pending_dx = 0.0;
        state.pending_dy = 0.0;
        state.pending_refused = false;
        if timed_out && !began {
            state.pending_refused = true;
            return false;
        }
    }

    if began {
        state.pending_dx = 0.0;
        state.pending_dy = 0.0;
        state.pending_refused = false;
        state.pending_began_at = event.timestamp();
        return false;
    }

    if state.pending_refused
        || !phase.contains(NSEventPhase::Changed)
        || event.momentumPhase() != NSEventPhase::None
        || !event.hasPreciseScrollingDeltas()
    {
        return false;
    }

    state.pending_dx += event.scrollingDeltaX();
    state.pending_dy += event.scrollingDeltaY();

    if state.pending_dy.abs() > SWIPE_MAX_VERTICAL_POINTS {
        state.pending_refused = true;
        return false;
    }

    let horizontal = state.pending_dx.abs();
    let vertical = state.pending_dy.abs();
    if horizontal < SWIPE_MIN_HORIZONTAL_POINTS
        || horizontal <= vertical * SWIPE_HORIZONTAL_RATIO
    {
        return false;
    }

    let elapsed_ms = if state.pending_began_at > 0.0 {
        ((event.timestamp() - state.pending_began_at) * 1000.0).max(0.0)
    } else {
        0.0
    };
    match classify_swipe_intent(state.pending_dx, state.pending_dy, elapsed_ms) {
        SwipeIntent::Wait => return false,
        SwipeIntent::Refuse => {
            state.pending_refused = true;
            return false;
        }
        SwipeIntent::Accept => {}
    }

    // Natural scrolling: the deltas run positive going back. A tab with no
    // history in that direction keeps the gesture (Electron refuses the
    // same way before tracking).
    let back = state.pending_dx > 0.0;
    let can_navigate = unsafe {
        if back {
            web_view.canGoBack()
        } else {
            web_view.canGoForward()
        }
    };
    if !can_navigate {
        state.pending_refused = true;
        return false;
    }

    state.tracking = true;
    state.direction_back = back;
    state.peak = 0.0;
    state.release_reported = false;
    state.started_at = Some(Instant::now());
    state.generation += 1;
    let generation = state.generation;
    let direction = if back { "back" } else { "forward" };
    drop(state);

    context.emit(
        "swipe",
        json!({ "direction": direction, "phase": "begin" }),
    );

    // AppKit takes the gesture over: the handler reports the running
    // progress until the fingers lift (ended/cancelled) or the gesture
    // completes.
    let tracked_gesture = gesture.clone();
    let tracked_context = context.clone();
    let handler: block2::RcBlock<dyn Fn(f64, NSEventPhase, Bool, std::ptr::NonNull<Bool>)> =
        block2::RcBlock::new(
            move |amount: f64,
                  phase: NSEventPhase,
                  complete: Bool,
                  stop: std::ptr::NonNull<Bool>| {
                let mut tracked = tracked_gesture.borrow_mut();
                if !tracked.tracking || tracked.generation != generation {
                    // SAFETY: the stop flag outlives the call.
                    unsafe { *stop.as_ptr() = Bool::from(true) };
                    return;
                }
                let progress = amount.abs().clamp(0.0, 1.0);
                if progress > tracked.peak {
                    tracked.peak = progress;
                }
                if !tracked.release_reported {
                    tracked_context.emit(
                        "swipe",
                        json!({
                            "direction": if tracked.direction_back { "back" } else { "forward" },
                            "phase": "progress",
                            "progress": progress,
                        }),
                    );
                }
                let ended = phase.contains(NSEventPhase::Ended);
                let cancelled = phase.contains(NSEventPhase::Cancelled);
                if (ended || cancelled) && !tracked.release_reported {
                    tracked.release_reported = true;
                    emit_swipe_end(
                        &tracked_context,
                        tracked.direction_back,
                        ended,
                        tracked.peak,
                    );
                }
                if !complete.as_bool() {
                    return;
                }
                if !tracked.release_reported {
                    tracked.release_reported = true;
                    emit_swipe_end(
                        &tracked_context,
                        tracked.direction_back,
                        progress >= SWIPE_COMPLETION_FALLBACK,
                        tracked.peak,
                    );
                }
                tracked.tracking = false;
                tracked.release_reported = false;
                tracked.peak = 0.0;
                tracked.pending_dx = 0.0;
                tracked.pending_dy = 0.0;
                tracked.pending_refused = false;
            },
        );
    // SAFETY: the event outlives the call; AppKit keeps the handler until
    // the gesture ends.
    event.trackSwipeEventWithOptions_dampenAmountThresholdMin_max_usingHandler(
        NSEventSwipeTrackingOptions::LockDirection,
        -1.0,
        1.0,
        &handler,
    );
    true
}

/// Reports a gesture's end: `committed` when AppKit ended it as a swipe
/// (or completed it far enough), with the peak progress the frame's
/// minimum-commit check reads.
fn emit_swipe_end(context: &ComponentContext, back: bool, committed: bool, peak: f64) {
    context.emit(
        "swipe",
        json!({
            "direction": if back { "back" } else { "forward" },
            "phase": "end",
            "committed": committed,
            "peak": peak,
        }),
    );
}

/// One tab: a `WKWebView` with the shared extension controller and the
/// ad-block rules. `surffish.tab` in TSX.
struct Page {
    extension_tab: Retained<extensions::BrowserTab>,
    web_view: Retained<WKWebView>,
    rules_controller: Option<Retained<WKUserContentController>>,
    _delegate: Retained<TabNavDelegate>,
    ui_delegate: Retained<TabUIDelegate>,
    _fullscreen_observer: Retained<TabFSObserver>,
    /// The tab's getDisplayMedia bridge, kept alive for the page's life.
    _screen_bridge: Retained<ScreenShareBridge>,
    /// The tab's read-aloud synthesizer, kept alive across speaks.
    speech: Arc<RefCell<Option<Retained<AnyObject>>>>,
    /// Last audio/progress states reported by the playbackState poll, so
    /// an unchanged tick emits nothing and the frame does not re-render.
    last_audio: Arc<Cell<bool>>,
    last_progress: Cell<f64>,
}

pub struct TabWebView {
    container: Retained<NSView>,
    context: ComponentContext,
    page: Option<Page>,
    active: bool,
    /// The tab's scroll monitor (its trackpad swipe) and the gesture's
    /// state, shared with the monitor's block.
    swipe_monitor: Option<Retained<AnyObject>>,
    swipe_gesture: Rc<RefCell<SwipeGesture>>,
}

impl TabWebView {
    pub fn new(context: ComponentContext) -> Self {
        let mtm = MainThreadMarker::new().expect("surffish.tab is made on the main thread");
        let container = NSView::initWithFrame(NSView::alloc(mtm), NSRect::ZERO);
        Self {
            container,
            context,
            page: None,
            active: false,
            swipe_monitor: None,
            swipe_gesture: Rc::new(RefCell::new(SwipeGesture::default())),
        }
    }

    fn create_page(&mut self, url: &str, request: Option<u64>, private: bool) {
        let mtm = MainThreadMarker::new().expect("surffish.tab is updated on the main thread");
        // SAFETY: every call below is on the main thread, and the objects
        // outlive the web view.
        unsafe {
            let controller = extensions::controller();
            // Private tabs each get their own non-persistent store, so
            // they share nothing with each other; normal tabs share the
            // app's store (the one the SSH proxy routes).
            let store = if private {
                new_private_data_store(mtm)
            } else {
                shared_data_store(mtm)
            };
            let pending = request.and_then(|id| POPUP_VIEWS.with(|views| views.borrow_mut().remove(&id)));
            let extension_configuration = if pending.is_none() {
                NSURL::URLWithString(&NSString::from_str(url))
                    .and_then(|url| controller.extensionContextForURL(&url))
                    .and_then(|context| context.webViewConfiguration())
            } else { None };
            let (configuration, rules_controller) = if let Some(view) = &pending {
                    (view.configuration(), None)
                } else if let Some(configuration) = extension_configuration {
                    configuration.setWebsiteDataStore(&store);
                    (configuration, None)
                } else {
                    let configuration = WKWebViewConfiguration::new(mtm);
                    configuration.setWebExtensionController(Some(&controller));
                    configuration.setWebsiteDataStore(&store);
                    let rules_controller = configuration.userContentController();
                    attach_rules(&rules_controller);
                    (configuration, Some(rules_controller))
                };
            let is_popup = pending.is_some();
            // The getDisplayMedia wrapper and its message handler ride the
            // tab's user content controller, whatever branch built it.
            let screen_bridge =
                attach_screen_sharing(&configuration.userContentController(), &self.context);
            attach_tab_volume(&configuration.userContentController());
            let web_view = pending.unwrap_or_else(|| WKWebView::initWithFrame_configuration(
                WKWebView::alloc(mtm), self.container.bounds(), &configuration,
            ));
            web_view.setFrame(self.container.bounds());
            if web_view.respondsToSelector(sel!(setUnderPageBackgroundColor:)) {
                let color = nsh_platform_macos::objc2_app_kit::NSColor::colorWithSRGBRed_green_blue_alpha(
                    17.0 / 255.0, 30.0 / 255.0, 49.0 / 255.0, 1.0,
                );
                let _: () = msg_send![&*web_view, setUnderPageBackgroundColor: &*color];
            }
            web_view.setAutoresizingMask(
                NSAutoresizingMaskOptions::ViewWidthSizable
                    | NSAutoresizingMaskOptions::ViewHeightSizable,
            );
            self.container.addSubview(&web_view);
            // WKWebView's default UA carries no Safari tail, so sites like
            // Google serve their legacy layouts to it. Send Safari's UA
            // shape — the version follows the OS major, as Safari's does.
            let os_version = NSProcessInfo::processInfo().operatingSystemVersion();
            let user_agent = NSString::from_str(&format!(
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/{major}.0 Safari/605.1.15",
                major = os_version.majorVersion,
            ));
            web_view.setCustomUserAgent(Some(&*user_agent));
            let delegate = TabNavDelegate::new(mtm, self.context.clone());
            web_view.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
            let ui_delegate = TabUIDelegate::new(mtm, self.context.clone());
            // The web view outlives the call; WebKit keeps the delegate.
            web_view.setUIDelegate(Some(ProtocolObject::from_ref(&*ui_delegate)));
            // The trackpad pinch: the navigation delegate (made per tab,
            // above) answers the gesture and reports the finished factor.
            let magnify = NSMagnificationGestureRecognizer::initWithTarget_action(
                NSMagnificationGestureRecognizer::alloc(mtm),
                Some(&**delegate),
                Some(sel!(magnifyGesture:)),
            );
            web_view.addGestureRecognizer(&magnify);
            // The HTML5 fullscreen state (the page's videos going
            // fullscreen): the web view's `fullscreenState` property is the
            // documented observation point, and the frame hears every flip.
            let fullscreen_observer = TabFSObserver::new(mtm, self.context.clone());
            for key in ["fullscreenState", "URL"] {
                web_view.addObserver_forKeyPath_options_context(
                    &fullscreen_observer,
                    &NSString::from_str(key),
                    NSKeyValueObservingOptions::New,
                    std::ptr::null_mut(),
                );
            }
            // The trackpad swipe: a scroll monitor over the app's windows
            // watches this tab's page (src/preload/mac-trackpad-swipe.ts's
            // gesture half). The gesture's state is shared with the block.
            let gesture = self.swipe_gesture.clone();
            let swipe_context = self.context.clone();
            let tracked_web_view = web_view.retain();
            let swipe_block: block2::RcBlock<dyn Fn(std::ptr::NonNull<NSEvent>) -> *mut NSEvent> =
                block2::RcBlock::new(move |event: std::ptr::NonNull<NSEvent>| -> *mut NSEvent {
                    // The monitor's block is called with a valid event
                    // pointer for the duration of the call; returning it
                    // passes the event on, null swallows it.
                    let handled =
                        handle_swipe_event(event.as_ref(), &gesture, &swipe_context, &tracked_web_view);
                    if handled {
                        std::ptr::null_mut()
                    } else {
                        event.as_ptr()
                    }
                });
            let monitor =
                NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::ScrollWheel, &swipe_block);
            self.swipe_monitor = monitor;
            let extension_tab = extensions::open_tab(&web_view, self.context.clone());
            if self.active {
                extensions::activate_tab(&extension_tab);
            }
            if !is_popup {
                Self::load(&web_view, url);
            }
            if let Some(request) = request {
                extensions::acknowledge_open(request, &extension_tab);
            }
            self.page = Some(Page {
                extension_tab,
                web_view,
                rules_controller,
                _delegate: delegate,
                ui_delegate,
                _fullscreen_observer: fullscreen_observer,
                _screen_bridge: screen_bridge,
                speech: Arc::new(RefCell::new(None)),
                last_audio: Arc::new(Cell::new(false)),
                last_progress: Cell::new(-1.0),
            });
        }
    }

    fn load(web_view: &WKWebView, url: &str) {
        let trimmed = url.trim();
        if trimmed.is_empty() {
            return;
        }
        // The PoC has no search engine yet: bare words become https:// hosts.
        let absolute = if trimmed.contains("://") || trimmed.starts_with("about:") {
            trimmed.to_owned()
        } else {
            format!("https://{trimmed}")
        };
        let ns_url = NSString::from_str(&absolute);
        // SAFETY: the URL parses or not; the request and web view outlive the call.
        unsafe {
            if let Some(ns_url) = NSURL::URLWithString(&*ns_url) {
                let request = NSURLRequest::requestWithURL(&ns_url);
                web_view.loadRequest(&request);
            }
        }
    }
}

impl Drop for TabWebView {
    fn drop(&mut self) {
        if let Some(monitor) = self.swipe_monitor.take() {
            // SAFETY: the monitor is the object the add returned.
            unsafe { NSEvent::removeMonitor(&monitor) };
        }
        if let Some(page) = &self.page {
            extensions::close_tab(&page.extension_tab);
            if let Some(controller) = &page.rules_controller {
                LIVE_CONTROLLERS.with(|controllers| {
                    controllers
                        .borrow_mut()
                        .retain(|entry| !std::ptr::eq(&**entry, &**controller))
                });
            }
        }
    }
}

// ---- downloads -------------------------------------------------------------

thread_local! {
    static NEXT_DOWNLOAD_ID: Cell<u64> = const { Cell::new(1) };
    /// Live downloads by id, so a frame `cancelDownload` command can reach
    /// the `WKDownload` WebKit handed us.
    static ACTIVE_DOWNLOADS: RefCell<HashMap<u64, Retained<WKDownload>>> =
        RefCell::new(HashMap::new());
    /// The rules JSON new tabs compile from: the curated default until a
    /// frame `setRules` command swaps in a managed subset.
    static ACTIVE_RULES_JSON: RefCell<String> =
        RefCell::new(AD_BLOCK_RULES_JSON.to_string());
}

struct DownloadIvars {
    id: u64,
    context: ComponentContext,
    name: RefCell<Option<String>>,
    path: RefCell<Option<String>>,
}

define_class!(
    /// Tracks one WebKit download: picks `~/Downloads/<name>`, records the
    /// path and reports `download` events (`downloading` / `done` / `failed`)
    /// to the frame so a panel can list them.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = DownloadIvars]
    #[name = "SurffishDownloadDelegate"]
    struct DownloadDelegate;

    unsafe impl NSObjectProtocol for DownloadDelegate {}

    unsafe impl WKDownloadDelegate for DownloadDelegate {
        #[unsafe(method(download:decideDestinationUsingResponse:suggestedFilename:completionHandler:))]
        unsafe fn decide_destination(
            &self,
            _download: &WKDownload,
            _response: &NSURLResponse,
            suggested_filename: &NSString,
            completion_handler: &block2::DynBlock<dyn Fn(*mut NSURL)>,
        ) {
            let name = suggested_filename.to_string();
            let path = unique_download_path(&name);
            self.ivars().name.replace(Some(name.clone()));
            self.ivars().path.replace(Some(path.clone()));
            self.ivars().context.emit(
                "download",
                json!({
                    "id": self.ivars().id,
                    "name": name,
                    "state": "downloading",
                    "path": path,
                }),
            );
            let url = NSURL::fileURLWithPath(&NSString::from_str(&path));
            completion_handler.call((Retained::into_raw(url) as *mut NSURL,));
        }

        #[unsafe(method(downloadDidFinish:))]
        unsafe fn did_finish_download(&self, _download: &WKDownload) {
            let id = self.ivars().id;
            ACTIVE_DOWNLOADS.with(|active| {
                active.borrow_mut().remove(&id);
            });
            let path = self.ivars().path.borrow().clone();
            self.ivars().context.emit(
                "download",
                json!({
                    "id": self.ivars().id,
                    "name": self.ivars().name.borrow().clone().unwrap_or_default(),
                    "state": "done",
                    "path": path.unwrap_or_default(),
                }),
            );
        }

        #[unsafe(method(download:didFailWithError:resumeData:))]
        unsafe fn did_fail_download(
            &self,
            _download: &WKDownload,
            error: &NSError,
            _resume_data: Option<&NSData>,
        ) {
            let id = self.ivars().id;
            ACTIVE_DOWNLOADS.with(|active| {
                active.borrow_mut().remove(&id);
            });
            self.ivars().context.emit(
                "download",
                json!({
                    "id": self.ivars().id,
                    "name": self.ivars().name.borrow().clone().unwrap_or_default(),
                    "state": "failed",
                    "path": error.localizedDescription().to_string(),
                }),
            );
        }
    }
);

impl DownloadDelegate {
    fn new(
        mtm: MainThreadMarker,
        id: u64,
        context: ComponentContext,
    ) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(DownloadIvars {
            id,
            context,
            name: RefCell::new(None),
            path: RefCell::new(None),
        });
        // SAFETY: NSObject's designated initializer.
        unsafe { msg_send![super(this), init] }
    }
}

/// `~/Downloads/<name>`, deduplicated with a numeric suffix.
fn unique_download_path(name: &str) -> String {
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
    let dir = format!("{home}/Downloads");
    let _ = std::fs::create_dir_all(&dir);
    let clean = name.replace('/', "_");
    let base = format!("{dir}/{clean}");
    if !std::path::Path::new(&base).exists() {
        return base;
    }
    let (stem, ext) = match clean.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => (stem.to_owned(), format!(".{ext}")),
        _ => (clean.clone(), String::new()),
    };
    for suffix in 1..1000 {
        let candidate = format!("{dir}/{stem} ({suffix}){ext}");
        if !std::path::Path::new(&candidate).exists() {
            return candidate;
        }
    }
    base
}

/// Takes one viewport snapshot at `width` device pixels, handing the
/// `NSImage` (or the error) to `on_done` on the main thread.
fn take_snapshot(
    web_view: &WKWebView,
    width: f64,
    on_done: block2::RcBlock<dyn Fn(*mut NSImage, *mut NSError)>,
) {
    unsafe {
        let mtm = MainThreadMarker::new().expect("surffish.tab is updated on the main thread");
        let config = WKSnapshotConfiguration::new(mtm);
        config.setAfterScreenUpdates(true);
        config.setSnapshotWidth(Some(&NSNumber::new_cgfloat(width)));
        web_view.takeSnapshotWithConfiguration_completionHandler(Some(&config), &*on_done);
    }
}

/// The scroll-and-stitch state for one full-page screenshot: the page is
/// scrolled tile by tile (instant scrolls, one snapshot per tile) and the
/// tiles are composited into a single PNG. `WKSnapshotConfiguration`
/// has no capture rect, so this tiling is the WKWebView equivalent of
/// Electron's `captureBeyondViewport` clip.
struct ScrollStitch {
    web_view: Retained<WKWebView>,
    context: ComponentContext,
    /// Snapshot width in device pixels (2× the view's width, as the
    /// viewport shot).
    width: f64,
    /// CSS `scrollTop` for each tile, top to bottom.
    positions: Vec<f64>,
    index: usize,
    tiles: Vec<Retained<NSImage>>,
    /// The page was taller than the 16,384-device-pixel side limit.
    truncated: bool,
}

fn stitch_fail(context: &ComponentContext, message: impl Into<String>) {
    context.emit("screenshot", json!({ "saved": false, "path": message.into() }));
}

fn finish_stitch(state: &Rc<RefCell<ScrollStitch>>) {
    let (context, tiles, truncated) = {
        let state = state.borrow();
        (state.context.clone(), state.tiles.clone(), state.truncated)
    };
    let Some(png) = stitch_tiles_png(&tiles) else {
        stitch_fail(&context, "stitching the tiles failed");
        return;
    };
    let millis = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    let path = unique_download_path(&format!("surffish-shot-{millis}.png"));
    let saved = std::fs::write(&path, &png).is_ok();
    context.emit(
        "screenshot",
        json!({ "saved": saved, "path": path, "truncated": truncated }),
    );
}

/// One tile: scroll the page to the next position, snapshot it, and
/// continue (or finish) on the snapshot's completion.
fn stitch_step(state: &Rc<RefCell<ScrollStitch>>) {
    let (web_view, width, position) = {
        let guard = state.borrow();
        if guard.index >= guard.positions.len() {
            drop(guard);
            finish_stitch(state);
            return;
        }
        (
            guard.web_view.clone(),
            guard.width,
            guard.positions[guard.index],
        )
    };
    let script = NSString::from_str(&format!(
        "document.scrollingElement?.scrollTo({{ top: {position}, left: 0, behavior: 'instant' }});"
    ));
    let step = state.clone();
    let scroll_target = web_view.clone();
    let scroll_block: block2::RcBlock<dyn Fn(*mut AnyObject, *mut NSError)> =
        block2::RcBlock::new(
            move |_value: *mut AnyObject, _error: *mut NSError| {
                let next = step.clone();
                let snapshot_block: block2::RcBlock<dyn Fn(*mut NSImage, *mut NSError)> =
                    block2::RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
                        if image.is_null() {
                            let message = if error.is_null() {
                                "snapshot failed".to_owned()
                            } else {
                                unsafe { (&*error).localizedDescription().to_string() }
                            };
                            let context = next.borrow().context.clone();
                            stitch_fail(&context, message);
                            return;
                        }
                        // The handler hands over a retained image.
                        {
                            let mut guard = next.borrow_mut();
                            let retained = unsafe { Retained::from_raw(image) }
                                .expect("snapshot image was retained");
                            guard.tiles.push(retained);
                            guard.index += 1;
                        }
                        stitch_step(&next);
                    });
                take_snapshot(&web_view, width, snapshot_block);
            },
        );
    unsafe {
        scroll_target.evaluateJavaScript_completionHandler(&script, Some(&*scroll_block));
    }
}

/// Composites the tiles top-to-bottom into one PNG byte string.
fn stitch_tiles_png(tiles: &[Retained<NSImage>]) -> Option<Vec<u8>> {
    if tiles.is_empty() {
        return None;
    }
    let width = tiles[0].size().width.round() as usize;
    let heights: Vec<usize> = tiles
        .iter()
        .map(|tile| tile.size().height.round() as usize)
        .collect();
    let total: usize = heights.iter().sum();
    if width == 0 || total == 0 {
        return None;
    }
    // A data-backed bitmap rep to draw the tiles into. A null planes
    // pointer lets AppKit allocate the backing store.
    let planes: *mut *mut std::ffi::c_uchar = std::ptr::null_mut();
    let color_space = NSString::from_str("NSCalibratedRGBColorSpace");
    let rep = unsafe {
        NSBitmapImageRep::initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel(
            NSBitmapImageRep::alloc(),
            planes,
            width as isize,
            total as isize,
            8,
            4,
            true,
            false,
            &color_space,
            width as isize * 4,
            32,
        )
    }?;
    let context = NSGraphicsContext::graphicsContextWithBitmapImageRep(&rep)?;
    NSGraphicsContext::setCurrentContext(Some(&context));
    // The context's origin is bottom-left, so the first (top) tile is
    // drawn highest.
    let mut drawn = 0usize;
    for (tile, height) in tiles.iter().zip(&heights) {
        let rect = NSRect::new(
            NSPoint::new(0.0, (total - drawn - height) as f64),
            NSSize::new(width as f64, *height as f64),
        );
        tile.drawInRect(rect);
        drawn += height;
    }
    NSGraphicsContext::setCurrentContext(None);
    let properties = NSDictionary::<NSBitmapImageRepPropertyKey, AnyObject>::new();
    let png = unsafe {
        rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &properties)
    }?;
    // `bytes` returns a `const void*`: annotating it as `*const u8`
    // makes the runtime reject the send on inline data.
    let (len, bytes): (usize, *const std::ffi::c_void) = unsafe {
        (msg_send![&*png, length], msg_send![&*png, bytes])
    };
    if bytes.is_null() || len == 0 {
        return None;
    }
    Some(unsafe {
        std::slice::from_raw_parts(bytes as *const u8, len).to_vec()
    })
}

define_class!(
    /// A preconnect's session delegate: the connection (DNS + TCP + TLS)
    /// is made, then the task is cancelled at the first response, so no
    /// page content is fetched — the socket is simply warm.
    #[unsafe(super(NSObject))]
    #[thread_kind = AnyThread]
    struct PreconnectDelegate;

    unsafe impl NSObjectProtocol for PreconnectDelegate {}

    unsafe impl NSURLSessionDelegate for PreconnectDelegate {}

    unsafe impl NSURLSessionTaskDelegate for PreconnectDelegate {}

    unsafe impl NSURLSessionDataDelegate for PreconnectDelegate {
        #[unsafe(method(URLSession:dataTask:didReceiveResponse:completionHandler:))]
        unsafe fn urlsession_data_task_did_receive_response_completion_handler(
            &self,
            _session: &NSURLSession,
            data_task: &NSURLSessionDataTask,
            _response: &NSURLResponse,
            completion_handler: &block2::DynBlock<dyn Fn(NSURLSessionResponseDisposition)>,
        ) {
            data_task.cancel();
            completion_handler.call((NSURLSessionResponseDisposition::Cancel,));
        }
    }
);

fn preconnect(origin: &str) {
    use nsh_platform_macos::objc2::AnyThread as _;
    let Some(url) = NSURL::initWithString(NSURL::alloc(), &NSString::from_str(origin)) else {
        return;
    };
    let delegate: Retained<PreconnectDelegate> =
        unsafe { msg_send![<PreconnectDelegate as AnyThread>::alloc(), init] };
    let config = NSURLSessionConfiguration::ephemeralSessionConfiguration();
    let session = unsafe {
        NSURLSession::sessionWithConfiguration_delegate_delegateQueue(
            &config,
            Some(&ProtocolObject::from_ref(&*delegate)),
            None,
        )
    };
    let task = session.dataTaskWithURL(&url);
    // Keep the delegate alive until the task answers or is cancelled.
    let _keep = delegate;
    task.resume();
    // A fallback: never let a stalled warm-up linger.
    let fallback: block2::RcBlock<dyn Fn(std::ptr::NonNull<nsh_platform_macos::objc2_foundation::NSTimer>)> =
        block2::RcBlock::new(move |_| {
            task.cancel();
        });
    unsafe {
        nsh_platform_macos::objc2_foundation::NSTimer::scheduledTimerWithTimeInterval_repeats_block(
            3.0, false, &fallback,
        )
    };
}

define_class!(
    /// Native panels for the web content's JS dialogs and media-capture
    /// requests: alert/confirm/prompt become NSAlerts (prompt gets a text
    /// field), camera/microphone requests are granted — the PoC has no
    /// per-site permission UI yet.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = TabUIIvars]
    struct TabUIDelegate;

    unsafe impl NSObjectProtocol for TabUIDelegate {}

    unsafe impl WKUIDelegate for TabUIDelegate {
        #[unsafe(method_id(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
        unsafe fn create_web_view(
            &self,
            _web_view: &WKWebView,
            configuration: &WKWebViewConfiguration,
            action: &WKNavigationAction,
            _features: &WKWindowFeatures,
        ) -> Option<Retained<WKWebView>> {
            let mtm = MainThreadMarker::new().expect("WebKit UI runs on the main thread");
            let view = unsafe { WKWebView::initWithFrame_configuration(WKWebView::alloc(mtm), NSRect::ZERO, configuration) };
            let request = extensions::next_request();
            POPUP_VIEWS.with(|views| views.borrow_mut().insert(request, view.clone()));
            let timeout: block2::RcBlock<dyn Fn(std::ptr::NonNull<nsh_platform_macos::objc2_foundation::NSTimer>)> =
                block2::RcBlock::new(move |_| {
                    POPUP_VIEWS.with(|views| views.borrow_mut().remove(&request));
                });
            unsafe { nsh_platform_macos::objc2_foundation::NSTimer::scheduledTimerWithTimeInterval_repeats_block(10.0, false, &timeout) };
            let url = unsafe { action.request().URL() }
                .and_then(|url| url.absoluteString())
                .map(|url| url.to_string())
                .unwrap_or_else(|| "about:blank".to_owned());
            // ⌘+click on a `target=_blank` link: a background tab, like
            // the browser's own cmd-click; without it the frame's Glance
            // sheet decides.
            let command = unsafe { action.modifierFlags() }
                .contains(NSEventModifierFlags::Command);
            self.ivars().context.emit("openTab", json!({ "request": request, "url": url, "active": true, "background": command }));
            Some(view)
        }

        #[unsafe(method(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:))]
        unsafe fn run_alert(
            &self,
            _web_view: &WKWebView,
            message: &NSString,
            _frame: &WKFrameInfo,
            completion_handler: &block2::DynBlock<dyn Fn()>,
        ) {
            let mtm =
                MainThreadMarker::new().expect("surffish.tab is updated on the main thread");
            let alert = NSAlert::new(mtm);
            alert.setMessageText(message);
            alert.addButtonWithTitle(&NSString::from_str("OK"));
            alert.runModal();
            completion_handler.call(());
        }

        #[unsafe(method(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:))]
        unsafe fn run_confirm(
            &self,
            _web_view: &WKWebView,
            message: &NSString,
            _frame: &WKFrameInfo,
            completion_handler: &block2::DynBlock<dyn Fn(Bool)>,
        ) {
            let mtm =
                MainThreadMarker::new().expect("surffish.tab is updated on the main thread");
            let alert = NSAlert::new(mtm);
            alert.setMessageText(message);
            alert.addButtonWithTitle(&NSString::from_str("OK"));
            alert.addButtonWithTitle(&NSString::from_str("Cancel"));
            let confirmed = alert.runModal() == NSAlertFirstButtonReturn;
            completion_handler.call((Bool::from(confirmed),));
        }

        #[unsafe(method(webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:))]
        unsafe fn run_prompt(
            &self,
            _web_view: &WKWebView,
            prompt: &NSString,
            default_text: Option<&NSString>,
            _frame: &WKFrameInfo,
            completion_handler: &block2::DynBlock<dyn Fn(*mut NSString)>,
        ) {
            let mtm =
                MainThreadMarker::new().expect("surffish.tab is updated on the main thread");
            let alert = NSAlert::new(mtm);
            alert.setMessageText(prompt);
            let field = NSTextField::new(mtm);
            if let Some(default_text) = default_text {
                field.setStringValue(default_text);
            }
            alert.setAccessoryView(Some(&field));
            alert.addButtonWithTitle(&NSString::from_str("OK"));
            alert.addButtonWithTitle(&NSString::from_str("Cancel"));
            if alert.runModal() == NSAlertFirstButtonReturn {
                let value = field.stringValue();
                completion_handler.call((Retained::into_raw(value) as *mut NSString,));
            } else {
                completion_handler.call((std::ptr::null_mut(),));
            }
        }

        #[unsafe(method(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:))]
        unsafe fn decide_media_capture(
            &self,
            _web_view: &WKWebView,
            origin: &WKSecurityOrigin,
            _frame: &WKFrameInfo,
            media_type: WKMediaCaptureType,
            decision_handler: &block2::DynBlock<dyn Fn(WKPermissionDecision)>,
        ) {
            // Hold the decision: the frame asks the user first and answers
            // with the permissionDecision command.
            let id = NEXT_PERMISSION_ID.with(|counter| {
                let next = counter.get();
                counter.set(next + 1);
                next
            });
            let kind = if media_type == WKMediaCaptureType::Camera {
                "camera"
            } else if media_type == WKMediaCaptureType::Microphone {
                "microphone"
            } else {
                "camera and microphone"
            };
            let host = unsafe { origin.host().to_string() };
            self.ivars()
                .pending
                .borrow_mut()
                .push(PendingPermission {
                    id,
                    handler: decision_handler.copy(),
                });
            self.ivars().context.emit(
                "permission",
                json!({
                    "id": id,
                    "host": host,
                    "kind": kind,
                }),
            );
        }
    }
);

thread_local! {
    static NEXT_PERMISSION_ID: Cell<u64> = const { Cell::new(1) };
}

struct PendingPermission {
    id: u64,
    handler: block2::RcBlock<dyn Fn(WKPermissionDecision)>,
}

struct TabUIIvars {
    context: ComponentContext,
    pending: RefCell<Vec<PendingPermission>>,
}

impl TabUIDelegate {
    fn new(mtm: MainThreadMarker, context: ComponentContext) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(TabUIIvars {
            context,
            pending: RefCell::new(Vec::new()),
        });
        // SAFETY: NSObject's designated initializer.
        unsafe { msg_send![super(this), init] }
    }
}

// ---- screen sharing (getDisplayMedia) ---------------------------------------
//
// WebKit carries no UI-delegate hook for getDisplayMedia: the page's request
// goes straight to ScreenCaptureKit's system picker (the picker is the
// consent, as in Electron on macOS 15+). A document-start script wraps
// `navigator.mediaDevices.getDisplayMedia` so the frame can apply its half of
// Electron's flow — the secure-origin site policy (`screenShareAllowedFor`)
// and a per-prompt Allow/Deny bar — and report when sharing starts and ends.
// The frame's answer comes back as a `screenShareDecision` command, which
// evaluates `window.__surffishScreenAnswer` on the page.

const SCREEN_SHARE_JS: &str = r#"(() => {
  const handlers = window.webkit && window.webkit.messageHandlers;
  if (!handlers || !handlers.surffishScreen) return;
  const post = (payload) => {
    try { handlers.surffishScreen.postMessage(JSON.stringify(payload)); } catch {}
  };
  const pending = new Map();
  let nextId = 1;
  window.__surffishScreenAnswer = (id, allow) => {
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    entry.resolve(allow);
  };
  const media = navigator.mediaDevices;
  if (!media || typeof media.getDisplayMedia !== "function") return;
  const original = media.getDisplayMedia.bind(media);
  media.getDisplayMedia = (constraints) => {
    const host = location.hostname;
    // Electron's screenShareAllowedFor: secure origins only.
    const secure =
      location.protocol === "https:" ||
      (location.protocol === "http:" &&
        (host === "localhost" || host === "127.0.0.1" || host === "[::1]" ||
          host.endsWith(".localhost")));
    if (!secure) {
      return Promise.reject(
        new DOMException("Screen capture needs a secure origin.", "NotAllowedError"),
      );
    }
    const id = nextId++;
    return new Promise((resolve) => {
      pending.set(id, { resolve: resolve });
      post({ phase: "ask", host: host, id: id });
    }).then((allow) => {
      if (!allow) {
        throw new DOMException("Screen sharing was denied.", "NotAllowedError");
      }
      return original(constraints).then((stream) => {
        const track = stream.getVideoTracks()[0];
        if (track) {
          track.addEventListener("ended", () => post({ phase: "ended", host: host }));
        }
        post({ phase: "sharing", host: host });
        return stream;
      });
    });
  };
})();
"#;

#[derive(Clone)]
struct ScreenBridgeIvars {
    context: ComponentContext,
}

define_class!(
    /// The page's `surffishScreen` messages: the getDisplayMedia wrapper's
    /// asks and capture state, relayed to the frame as `screenShare` events.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = ScreenBridgeIvars]
    struct ScreenShareBridge;

    unsafe impl NSObjectProtocol for ScreenShareBridge {}

    unsafe impl WKScriptMessageHandler for ScreenShareBridge {
        #[unsafe(method(userContentController:didReceiveScriptMessage:))]
        unsafe fn did_receive_script_message(
            &self,
            _controller: &WKUserContentController,
            message: &WKScriptMessage,
        ) {
            // SAFETY: the message's body is the wrapper's JSON string.
            let body = unsafe { message.body() };
            let Some(text) = body
                .downcast_ref::<NSString>()
                .map(|string| string.to_string())
            else {
                return;
            };
            let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&text) else {
                return;
            };
            let phase = parsed
                .get("phase")
                .and_then(|value| value.as_str())
                .unwrap_or_default();
            let host = parsed
                .get("host")
                .and_then(|value| value.as_str())
                .unwrap_or_default();
            let id = parsed.get("id").and_then(|value| value.as_u64()).unwrap_or(0);
            self.ivars()
                .context
                .emit("screenShare", json!({ "host": host, "phase": phase, "id": id }));
        }
    }
);

impl ScreenShareBridge {
    fn new(mtm: MainThreadMarker, context: ComponentContext) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(ScreenBridgeIvars { context });
        // SAFETY: NSObject's designated initializer.
        unsafe { msg_send![super(this), init] }
    }
}

/// Per-tab volume (Electron's `preload/tab-volume-frame.cjs`, in the page's
/// own world): wraps `HTMLMediaElement.prototype.volume` so each element
/// plays at page volume × tab factor while the page still reads and sets
/// its own value. The native `setTabVolume` command moves the factor by
/// dispatching `surffish:tab-volume`; every frame of the tab carries the
/// script, so iframe media is turned down too.
const TAB_VOLUME_JS: &str = r#"(() => {
  if (window.__surffishTabVolumeInstalled) return;
  window.__surffishTabVolumeInstalled = true;
  let factor = 1;
  const desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "volume");
  if (!desc || !desc.get || !desc.set) return;
  const rawGet = desc.get;
  const rawSet = desc.set;
  const stored = new WeakMap();
  const apply = (el) => {
    const page = stored.has(el) ? stored.get(el) : rawGet.call(el);
    rawSet.call(el, Math.min(1, Math.max(0, page * factor)));
  };
  const applyAll = () => {
    if (document.querySelectorAll) {
      document.querySelectorAll("video, audio").forEach(apply);
    }
  };
  Object.defineProperty(HTMLMediaElement.prototype, "volume", {
    configurable: true,
    enumerable: desc.enumerable,
    get() {
      return stored.has(this) ? stored.get(this) : rawGet.call(this);
    },
    set(value) {
      stored.set(this, value);
      apply(this);
    },
  });
  window.addEventListener("surffish:tab-volume", (event) => {
    if (typeof event.detail === "number" && Number.isFinite(event.detail)) {
      factor = Math.min(1, Math.max(0, event.detail));
      applyAll();
    }
  });
  const initial = parseFloat(document.documentElement?.dataset?.surffishTabVolume || "");
  if (Number.isFinite(initial)) factor = Math.min(1, Math.max(0, initial));
  const startWatching = () => {
    if (document.documentElement) {
      new MutationObserver(applyAll).observe(document.documentElement, {
        childList: true,
        subtree: true,
      });
      applyAll();
    }
  };
  if (document.documentElement) startWatching();
  else document.addEventListener("DOMContentLoaded", startWatching, { once: true });
})();"#;

/// Puts the per-tab volume script on a tab's user content controller.
fn attach_tab_volume(controller: &WKUserContentController) {
    let mtm = MainThreadMarker::new().expect("WebKit runs on the main thread");
    // SAFETY: the controller and the script's source outlive the call;
    // WebKit keeps the script.
    unsafe {
        let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly(
            WKUserScript::alloc(mtm),
            &NSString::from_str(TAB_VOLUME_JS),
            WKUserScriptInjectionTime::AtDocumentStart,
            false,
        );
        controller.addUserScript(&script);
    }
}

/// Puts the getDisplayMedia wrapper and its message handler on a tab's user
/// content controller. The bridge is retained by the caller (WebKit keeps
/// the handler, the page outlives neither reliably).
fn attach_screen_sharing(
    controller: &WKUserContentController,
    context: &ComponentContext,
) -> Retained<ScreenShareBridge> {
    let mtm = MainThreadMarker::new().expect("WebKit runs on the main thread");
    let bridge = ScreenShareBridge::new(mtm, context.clone());
    // SAFETY: the controller, the script's source and the handler outlive
    // the call; WebKit keeps the script and the handler.
    unsafe {
        let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly(
            WKUserScript::alloc(mtm),
            &NSString::from_str(SCREEN_SHARE_JS),
            WKUserScriptInjectionTime::AtDocumentStart,
            true,
        );
        controller.addUserScript(&script);
        // A reused configuration (a popup's own, or an extension context's)
        // can already carry the handler from an earlier mount of the same
        // tab; WebKit throws on a second add of the same name, so clear it
        // first and let the fresh bridge take the slot.
        if controller.respondsToSelector(sel!(removeScriptMessageHandlerForName:)) {
            let _: () = msg_send![
                controller,
                removeScriptMessageHandlerForName: &*NSString::from_str("surffishScreen")
            ];
        }
        controller.addScriptMessageHandler_name(
            &ProtocolObject::from_ref(&*bridge),
            &NSString::from_str("surffishScreen"),
        );
    }
    bridge
}

impl NativeComponent for TabWebView {
    fn view(&self) -> Retained<NSView> {
        self.container.clone()
    }

    fn set_prop(&mut self, name: &str, value: Option<&JsonValue>) {
        match name {
            "initial" if self.page.is_none() => {
                if let Some(url) = value
                    .and_then(|value| value.get("url"))
                    .and_then(JsonValue::as_str)
                {
                    let request = value
                        .and_then(|value| value.get("request"))
                        .and_then(JsonValue::as_u64);
                    let private = value
                        .and_then(|value| value.get("private"))
                        .and_then(JsonValue::as_bool)
                        .unwrap_or(false);
                    self.create_page(url, request, private);
                }
            }
            "active" => {
                self.active = value.and_then(JsonValue::as_bool).unwrap_or(false);
                if self.active
                    && let Some(page) = &self.page
                {
                    extensions::activate_tab(&page.extension_tab);
                }
            }
            _ => {}
        }
    }

    #[allow(unused_unsafe)] // one outer unsafe block covers the handler
    fn command(&mut self, name: &str, args: &JsonValue) {
        let Some(page) = &self.page else { return };
        // SAFETY: the web view outlives the call.
        unsafe {
            match name {
                "load" => {
                    if let Some(url) = args.get("url").and_then(|url| url.as_str()) {
                        Self::load(&page.web_view, url);
                    }
                }
                "back" => {
                    page.web_view.goBack();
                }
                "forward" => {
                    page.web_view.goForward();
                }
                "reload" => {
                    page.web_view.reload();
                }
                "stop" => {
                    page.web_view.stopLoading();
                }
                "extensionAction" => {
                    if let Some(identifier) = args.get("identifier").and_then(JsonValue::as_str) {
                        extensions::perform_action(identifier, None);
                    }
                }
                "extensionOptions" => {
                    if let Some(identifier) = args.get("identifier").and_then(JsonValue::as_str)
                    {
                        if let Some(url) = extensions::options_page_url(identifier) {
                            // Extension pages only load in a web view
                            // built from the context's own configuration
                            // (create_page's extension branch), so open
                            // a fresh tab for it instead of loading into
                            // this web view.
                            self.context.emit("openExtensionPage", json!({ "url": url }));
                        }
                    }
                }
                "setBlocking" => {
                    if let Some(enabled) = args.get("enabled").and_then(JsonValue::as_bool) {
                        set_blocking(enabled);
                        page.web_view.reload();
                    }
                }
                "setSiteBlocking" => {
                    if let Some(enabled) = args.get("enabled").and_then(JsonValue::as_bool) {
                        let compiled = RULES.with(|rules| rules.borrow().clone());
                        if let Some(list) = compiled {
                            if let Some(controller) = page.rules_controller.as_ref() {
                                if enabled {
                                    controller.addContentRuleList(&list);
                                } else {
                                    controller.removeContentRuleList(&list);
                                }
                            }
                        }
                        page.web_view.reload();
                    }
                }
                "cancelDownload" => {
                    if let Some(id) = args.get("id").and_then(JsonValue::as_i64) {
                        let download = ACTIVE_DOWNLOADS.with(|active| {
                            active.borrow().get(&(id as u64)).cloned()
                        });
                        if let Some(download) = download {
                            download.cancel(None);
                        }
                    }
                }
                "setRules" => {
                    // A managed rule subset: swap it in, drop the old list
                    // from every live controller and recompile.
                    if let Some(rules) = args.get("rules").and_then(JsonValue::as_str) {
                        ACTIVE_RULES_JSON.with(|json| {
                            *json.borrow_mut() = rules.to_string();
                        });
                        let old = RULES.with(|rules| rules.borrow_mut().take());
                        if let Some(list) = old {
                            apply_rules(&list, false);
                        }
                        compile_rules_with(rules);
                    }
                }
                "defaultBrowser" => {
                    self.context
                        .emit("defaultBrowser", json!({ "isDefault": is_default_browser() }));
                }
                "setMuted" => {
                    // The Cast half: mute the tab's media elements.
                    if let Some(muted) = args.get("muted").and_then(JsonValue::as_bool) {
                        let flag = if muted { "true" } else { "false" };
                        let script = NSString::from_str(&format!(
                            "document.querySelectorAll(\"video, audio\").forEach((el) => {{ el.muted = {flag}; }});"
                        ));
                        page.web_view
                            .evaluateJavaScript_completionHandler(&script, None);
                    }
                }
                "setTabVolume" => {
                    // Per-tab volume: move the factor the volume script
                    // applies (page volume × factor) in every frame.
                    if let Some(volume) = args.get("volume").and_then(JsonValue::as_f64) {
                        let clamped = volume.clamp(0.0, 1.0);
                        let script = NSString::from_str(&format!(
                            "document.documentElement.dataset.surffishTabVolume = \"{clamped:.2}\"; \
                             window.dispatchEvent(new CustomEvent(\"surffish:tab-volume\", {{ detail: {clamped:.2} }}));"
                        ));
                        page.web_view
                            .evaluateJavaScript_completionHandler(&script, None);
                    }
                }
                "pageDigest" => {
                    // The watcher's tiny digest of the page: its text
                    // length plus its title.
                    let context = self.context.clone();
                    let block: block2::RcBlock<dyn Fn(*mut AnyObject, *mut NSError)> =
                        block2::RcBlock::new(
                            move |value: *mut AnyObject, _error: *mut NSError| {
                                let digest = value
                                    .as_ref()
                                    .and_then(|value| value.downcast_ref::<NSString>())
                                    .map(|digest| digest.to_string())
                                    .unwrap_or_default();
                                context.emit("pageDigest", json!({ "digest": digest }));
                            },
                        );
                    let script = NSString::from_str(
                        "(document.body ? String(document.body.innerText.length) : \"0\") + \"|\" + document.title",
                    );
                    // The web view outlives the call; WebKit keeps the
                    // block until it answers.
                    page.web_view
                        .evaluateJavaScript_completionHandler(&*script, Some(&*block));
                }
                "pageExpanded" => {
                    // DOM "theater" expansion (X-style videos stretched to
                    // cover the viewport): no fullscreen event fires, so the
                    // frame polls this on the active tab and steps the rail
                    // aside exactly like HTML5 fullscreen.
                    let context = self.context.clone();
                    let block: block2::RcBlock<dyn Fn(*mut AnyObject, *mut NSError)> =
                        block2::RcBlock::new(
                            move |value: *mut AnyObject, _error: *mut NSError| {
                                let expanded = value
                                    .as_ref()
                                    .and_then(|value| value.downcast_ref::<NSNumber>())
                                    .is_some_and(|number| number.boolValue());
                                context.emit("pageExpanded", json!({ "expanded": expanded }));
                            },
                        );
                    let script = NSString::from_str(
                        "(() => { if (document.fullscreenElement) return 1; const w = innerWidth, h = innerHeight; if (!w || !h) return 0; for (const v of document.querySelectorAll('video')) { const r = v.getBoundingClientRect(); if (r.x <= 16 && r.y <= 16 && r.x + r.width >= w - 16 && r.y + r.height >= h - 16) return 1; } return 0; })()",
                    );
                    // The web view outlives the call; WebKit keeps the block.
                    page.web_view
                        .evaluateJavaScript_completionHandler(&*script, Some(&*block));
                }
                "storageEstimate" => {
                    // The site-data row's storage figure: the page's own
                    // navigator.storage.estimate, like Electron's call for
                    // the page behind Settings. callAsyncJavaScript awaits
                    // the promise — a plain evaluateJavaScript hands a
                    // promise back as nil.
                    let context = self.context.clone();
                    let block: block2::RcBlock<dyn Fn(*mut AnyObject, *mut NSError)> =
                        block2::RcBlock::new(
                            move |value: *mut AnyObject, _error: *mut NSError| {
                                let usage = value
                                    .as_ref()
                                    .and_then(|value| value.downcast_ref::<NSString>())
                                    .and_then(|usage| usage.to_string().parse::<f64>().ok());
                                context.emit("storageEstimate", json!({ "usage": usage }));
                            },
                        );
                    let mtm = MainThreadMarker::new()
                        .expect("the web view lives on the main thread");
                    let world = WKContentWorld::pageWorld(mtm);
                    let script = NSString::from_str(
                        "if (!navigator.storage || !navigator.storage.estimate) return \"\";\nconst estimate = await navigator.storage.estimate();\nreturn String(estimate.usage ?? \"\");",
                    );
                    // The web view outlives the call; WebKit keeps the
                    // block until it answers.
                    page.web_view
                        .callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
                            &script,
                            None,
                            None,
                            &world,
                            Some(&*block),
                        );
                }
                "exportLibrary" => {
                    // The frame's library as one JSON file in ~/Downloads.
                    if let Some(payload) = args.get("json").and_then(JsonValue::as_str) {
                        let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
                        let dir = format!("{home}/Downloads");
                        let _ = std::fs::create_dir_all(&dir);
                        let path = format!("{dir}/surffish-library.json");
                        let _ = std::fs::write(&path, payload);
                        self.context
                            .emit("libraryExported", json!({ "path": path }));
                    }
                }
                "exportBookmarksHtml" => {
                    // A Netscape bookmark file in ~/Downloads, for other
                    // browsers' importers.
                    if let Some(payload) = args.get("html").and_then(JsonValue::as_str) {
                        let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
                        let dir = format!("{home}/Downloads");
                        let _ = std::fs::create_dir_all(&dir);
                        let path = format!("{dir}/surffish-bookmarks.html");
                        let _ = std::fs::write(&path, payload);
                        self.context
                            .emit("libraryExported", json!({ "path": path }));
                    }
                }
                "exportHar" => {
                    // The navigation log as a HAR 1.2 file in ~/Downloads.
                    if let Some(payload) = args.get("har").and_then(JsonValue::as_str) {
                        let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
                        let dir = format!("{home}/Downloads");
                        let _ = std::fs::create_dir_all(&dir);
                        let path = format!("{dir}/surffish.har");
                        let _ = std::fs::write(&path, payload);
                        self.context
                            .emit("libraryExported", json!({ "path": path }));
                    }
                }
                "makeDefaultBrowser" => {
                    // macOS 14's workspace API: register this app for the
                    // web schemes; the system confirms via LaunchServices.
                    let workspace = NSWorkspace::sharedWorkspace();
                    let bundle = NSBundle::mainBundle().bundleURL();
                    for scheme in ["https", "http"] {
                        let name = NSString::from_str(scheme);
                        workspace.setDefaultApplicationAtURL_toOpenURLsWithScheme_completionHandler(
                            &bundle,
                            &name,
                            None,
                        );
                    }
                    self.context
                        .emit("defaultBrowser", json!({ "isDefault": is_default_browser() }));
                }
                "find" => {
                    if let Some(query) = args.get("query").and_then(JsonValue::as_str) {
                        let web_view = page.web_view.clone();
                        self.run_find(&web_view, query);
                    }
                }
                "findStep" => {
                    let delta = args
                        .get("delta")
                        .and_then(JsonValue::as_i64)
                        .unwrap_or(1);
                    let web_view = page.web_view.clone();
                    self.step_find(&web_view, delta);
                }
                "zoom" => {
                    if let Some(factor) = args.get("factor").and_then(JsonValue::as_f64) {
                        page.web_view.setPageZoom(factor);
                    }
                }
                "preconnect" => {
                    // Warm the origin's connection only (see PreconnectDelegate).
                    if let Some(origin) = args.get("origin").and_then(JsonValue::as_str) {
                        preconnect(origin);
                    }
                }
                "openPath" => {
                    if let Some(path) = args.get("path").and_then(JsonValue::as_str) {
                        let url = NSURL::fileURLWithPath(&NSString::from_str(path));
                        let _ = NSWorkspace::sharedWorkspace().openURL(&url);
                    }
                }
                "openDownloadsFolder" => {
                    let home = NSFileManager::defaultManager()
                        .homeDirectoryForCurrentUser()
                        .path()
                        .map(|path| path.to_string())
                        .unwrap_or_default();
                    let path = format!("{home}/Downloads");
                    let url = NSURL::fileURLWithPath(&NSString::from_str(&path));
                    let _ = NSWorkspace::sharedWorkspace().openURL(&url);
                }
                "playbackState" => {
                    let context = self.context.clone();
                    let last_audio = page.last_audio.clone();
                    let block: block2::RcBlock<dyn Fn(WKMediaPlaybackState)> =
                        block2::RcBlock::new(move |state: WKMediaPlaybackState| {
                            let playing = state == WKMediaPlaybackState::Playing;
                            // Only a change is worth a frame re-render.
                            if playing != last_audio.get() {
                                last_audio.set(playing);
                                context.emit(
                                    "audio",
                                    json!({ "playing": playing }),
                                );
                            }
                        });
                    // The web view outlives the call; WebKit keeps the
                    // block until it answers.
                    page.web_view
                        .requestMediaPlaybackStateWithCompletionHandler(&*block);
                    // Report the load progress too, so the frame's bar keeps
                    // tracking while a page loads between navigation events.
                    // Only meaningful steps (or the finish) are emitted.
                    let progress = page.web_view.estimatedProgress();
                    let previous = page.last_progress.get();
                    if (progress - previous).abs() >= 0.02
                        || (previous < 1.0 && progress >= 1.0)
                    {
                        page.last_progress.set(progress);
                        self.context
                            .emit("progress", json!({ "progress": progress }));
                    }
                    // Report live downloads' progress too, so the downloads
                    // panel's percentage tracks while files download.
                    let reports: Vec<(u64, f64)> = ACTIVE_DOWNLOADS.with(|active| {
                        active
                            .borrow()
                            .iter()
                            .map(|(id, download)| {
                                (*id, download.progress().fractionCompleted())
                            })
                            .filter(|(_, fraction)| fraction.is_finite())
                            .collect()
                    });
                    for (id, fraction) in reports {
                        self.context.emit(
                            "downloadProgress",
                            json!({ "id": id, "progress": fraction }),
                        );
                    }
                }
                "reader" => {
                    if let Some(on) = args.get("on").and_then(JsonValue::as_bool) {
                        let script = READER_JS.replace(
                            "%ON%",
                            if on { "true" } else { "false" },
                        );
                        let js = NSString::from_str(&script);
                        // The web view outlives the call.
                        page.web_view
                            .evaluateJavaScript_completionHandler(&js, None);
                    }
                }
                "captureState" => {
                    // The wake snapshot (src/shared/wake-snapshot.ts's page
                    // state): read the page's scroll position and edited form
                    // fields before it sleeps or unmounts, and report them to
                    // the frame as a `wakeState` event.
                    let context = self.context.clone();
                    let kept_web_view = page.web_view.clone();
                    let block: block2::RcBlock<dyn Fn(*mut AnyObject, *mut NSError)> =
                        block2::RcBlock::new(
                            move |value: *mut AnyObject, _error: *mut NSError| {
                                // SAFETY: the web view is alive for the call.
                                let url = kept_web_view
                                    .URL()
                                    .and_then(|url| url.absoluteString())
                                    .map(|url| url.to_string())
                                    .unwrap_or_default();
                                let state = value
                                    .as_ref()
                                    .and_then(|value| value.downcast_ref::<NSString>())
                                    .map(|text| text.to_string())
                                    .and_then(|text| {
                                        serde_json::from_str::<JsonValue>(&text).ok()
                                    });
                                context.emit(
                                    "wakeState",
                                    json!({ "url": url, "state": state }),
                                );
                            },
                        );
                    let script = NSString::from_str(CAPTURE_STATE_JS);
                    // The web view outlives the call; WebKit keeps the
                    // block until it answers.
                    page.web_view
                        .evaluateJavaScript_completionHandler(&script, Some(&*block));
                }
                "restoreState" => {
                    // The wake snapshot's other half: put the captured scroll
                    // position and form fields back after the page reloads.
                    if let Some(state) = args.get("state") {
                        let js =
                            NSString::from_str(&format!("{}({})", RESTORE_STATE_JS, state));
                        // The web view outlives the call.
                        page.web_view
                            .evaluateJavaScript_completionHandler(&js, None);
                    }
                }
                "goBackForward" => {
                    if let (Some(which), Some(index)) = (
                        args.get("list").and_then(JsonValue::as_str),
                        args.get("index").and_then(JsonValue::as_u64),
                    ) {
                        let back_forward = page.web_view.backForwardList();
                        let items = if which == "back" {
                            back_forward.backList()
                        } else {
                            back_forward.forwardList()
                        };
                        if index < items.count() as u64 {
                            let item = items.objectAtIndex(index as usize);
                            page.web_view.goToBackForwardListItem(&item);
                        }
                    }
                }
                "permissionDecision" => {
                    if let (Some(id), Some(allow)) = (
                        args.get("id").and_then(JsonValue::as_u64),
                        args.get("allow").and_then(JsonValue::as_bool),
                    ) {
                        let mut pending = page.ui_delegate.ivars().pending.borrow_mut();
                        if let Some(position) = pending
                            .iter()
                            .position(|entry| entry.id == id)
                        {
                            let handler = pending.remove(position).handler;
                            handler.call((if allow {
                                WKPermissionDecision::Grant
                            } else {
                                WKPermissionDecision::Deny
                            },));
                        }
                    }
                }
                "screenShareDecision" => {
                    // The frame's answer to the tab's getDisplayMedia ask:
                    // the page's wrapper resolves and the system picker
                    // takes over (its choice is the consent).
                    if let (Some(id), Some(allow)) = (
                        args.get("id").and_then(JsonValue::as_u64),
                        args.get("allow").and_then(JsonValue::as_bool),
                    ) {
                        let script = NSString::from_str(&format!(
                            "if (window.__surffishScreenAnswer) window.__surffishScreenAnswer({id}, {allow});"
                        ));
                        page.web_view
                            .evaluateJavaScript_completionHandler(&script, None);
                    }
                }
                "certificate" => {
                    // The typed serverTrust binding (objc2-security) — the
                    // raw send's return type didn't match SecTrustRef's
                    // encoding, which the runtime checked at send time.
                    let web_view = &*page.web_view;
                    if let Some(trust) = web_view.serverTrust() {
                        let trust_ref: *mut __SecTrust =
                            &*trust as *const SecTrust as *mut __SecTrust;
                        let count = SecTrustGetCertificateCount(trust_ref);
                        let mut chain: Vec<String> = Vec::new();
                        #[allow(deprecated)]
                        for index in 0..count {
                            let cert = SecTrustGetCertificateAtIndex(trust_ref, index);
                            if cert.is_null() {
                                continue;
                            }
                            let summary = SecCertificateCopySubjectSummary(cert);
                            if summary.is_null() {
                                continue;
                            }
                            let ns = &*(summary as *const NSString);
                            let bytes: *const std::ffi::c_char = msg_send![ns, UTF8String];
                            if !bytes.is_null() {
                                chain.push(
                                    std::ffi::CStr::from_ptr(bytes)
                                        .to_string_lossy()
                                        .into_owned(),
                                );
                            }
                        }
                        let mut error = std::ptr::null_mut();
                        let valid = SecTrustEvaluateWithError(trust_ref, &mut error);
                        let url = page
                            .web_view
                            .URL()
                            .and_then(|url| url.absoluteString())
                            .map(|url| url.to_string())
                            .unwrap_or_default();
                        self.context.emit(
                            "certificate",
                            json!({ "url": url, "valid": valid, "chain": chain }),
                        );
                    }
                }
                "speechVoices" => {
                    // The system's voices for the read-aloud picker.
                    let voices_ptr: Option<Retained<NSArray>> = unsafe {
                        msg_send![class!(AVSpeechSynthesisVoice), speechVoices]
                    };
                    let mut voices = Vec::new();
                    if let Some(array) = voices_ptr {
                        for i in 0..array.count() {
                            let voice: Retained<AnyObject> =
                                unsafe { msg_send![&*array, objectAtIndex: i] };
                            let get_str = |value: Option<Retained<NSString>>| -> String {
                                value.as_deref().map(ns_string).unwrap_or_default()
                            };
                            let identifier: Option<Retained<NSString>> =
                                unsafe { msg_send![&*voice, identifier] };
                            let name: Option<Retained<NSString>> =
                                unsafe { msg_send![&*voice, name] };
                            let language: Option<Retained<NSString>> =
                                unsafe { msg_send![&*voice, language] };
                            voices.push(json!({
                                "identifier": get_str(identifier),
                                "name": get_str(name),
                                "language": get_str(language),
                            }));
                        }
                    }
                    self.context.emit("speechVoices", json!({ "voices": voices }));
                }
                "reduceTransparency" => {
                    // The system's Reduce Transparency accessibility
                    // setting: the frame renders its translucent
                    // surfaces opaque while it is on.
                    let enabled =
                        unsafe { nsh_platform_macos::objc2_app_kit::NSWorkspace::sharedWorkspace() }
                            .accessibilityDisplayShouldReduceTransparency();
                    self.context
                        .emit("reduceTransparency", json!({ "enabled": enabled }));
                }
                "speak" => {
                    let context = self.context.clone();
                    let speech = page.speech.clone();
                    let voice_id = args
                        .get("voice")
                        .and_then(JsonValue::as_str)
                        .filter(|id| !id.is_empty())
                        .map(str::to_owned);
                    let rate = args.get("rate").and_then(JsonValue::as_f64);
                    let block: block2::RcBlock<dyn Fn(*mut AnyObject, *mut NSError)> =
                        block2::RcBlock::new(
                            move |result: *mut AnyObject, _error: *mut NSError| {
                                let text =
                                    serde_json::from_str::<String>(&js_string(result))
                                        .unwrap_or_default();
                                if text.is_empty() {
                                    context.emit("speech", json!({ "speaking": false }));
                                    return;
                                }
                                let ns_text = NSString::from_str(&text);
                                let utterance_cls = class!(AVSpeechUtterance);
                                let alloc: *mut AnyObject = msg_send![utterance_cls, alloc];
                                let utterance_ptr: *mut AnyObject =
                                    msg_send![alloc, initWithString: &*ns_text];
                                let utterance = Retained::from_raw(utterance_ptr)
                                    .expect("AVSpeechUtterance init returned null");
                                // Voice + rate (Electron's read-aloud
                                // settings): an explicit voice identifier
                                // and a 0.5–2× rate multiplier on the
                                // 175 wpm default.
                                if let Some(voice_id) = &voice_id {
                                    let voice_ptr: *mut AnyObject = unsafe {
                                        msg_send![
                                            class!(AVSpeechSynthesisVoice),
                                            voiceWithIdentifier: &*NSString::from_str(voice_id)
                                        ]
                                    };
                                    if !voice_ptr.is_null() {
                                        let voice = Retained::from_raw(voice_ptr)
                                            .expect("AVSpeechSynthesisVoice returned null");
                                        let _: () =
                                            unsafe { msg_send![&*utterance, setVoice: &*voice] };
                                    }
                                }
                                if let Some(rate) = rate {
                                    let clamped = rate.clamp(0.5, 2.0);
                                    let _: () =
                                        unsafe { msg_send![&*utterance, setRate: 175.0 * clamped] };
                                }
                                let synthesizer_cls = class!(AVSpeechSynthesizer);
                                let mut slot = speech.borrow_mut();
                                let synthesizer: Retained<AnyObject> =
                                    match slot.as_ref() {
                                        Some(existing) => Retained::clone(existing),
                                        None => {
                                            let fresh_ptr: *mut AnyObject =
                                                msg_send![synthesizer_cls, new];
                                            let fresh = Retained::from_raw(fresh_ptr)
                                                .expect(
                                                    "AVSpeechSynthesizer init returned null",
                                                );
                                            *slot = Some(Retained::clone(&fresh));
                                            fresh
                                        }
                                    };
                                let _: () =
                                    msg_send![&*synthesizer, speakUtterance: &*utterance];
                                context.emit("speech", json!({ "speaking": true }));
                            },
                        );
                    let script = NSString::from_str(SPEAK_JS);
                    page.web_view
                        .evaluateJavaScript_completionHandler(&script, Some(&*block));
                }
                "stopSpeak" => {
                    if let Some(synthesizer) = page.speech.borrow().as_ref() {
                        let _: Bool = msg_send![&**synthesizer, stopSpeakingAtBoundary: 0isize];
                    }
                    self.context.emit("speech", json!({ "speaking": false }));
                }
                "screenshot" => {
                    let context = self.context.clone();
                    let mtm =
                        MainThreadMarker::new().expect("surffish.tab is updated on the main thread");
                    let config = WKSnapshotConfiguration::new(mtm);
                    config.setAfterScreenUpdates(true);
                    // 2× the view's width keeps the shot crisp.
                    let width = page.web_view.bounds().size.width * 2.0;
                    config.setSnapshotWidth(Some(&NSNumber::new_cgfloat(width)));
                    let block: block2::RcBlock<dyn Fn(*mut NSImage, *mut NSError)> =
                        block2::RcBlock::new(
                            move |image: *mut NSImage, error: *mut NSError| {
                                if image.is_null() {
                                    let message = if error.is_null() {
                                        "snapshot failed".to_owned()
                                    } else {
                                        (&*error).localizedDescription().to_string()
                                    };
                                    context.emit(
                                        "screenshot",
                                        json!({ "saved": false, "path": message }),
                                    );
                                    return;
                                }
                                // The first representation PNG-encoded (the
                                // bitmap rep of a fresh web-view snapshot).
                                let representations: *mut AnyObject =
                                    msg_send![image, representations];
                                let count: usize = msg_send![representations, count];
                                if count == 0 {
                                    context.emit(
                                        "screenshot",
                                        json!({
                                            "saved": false,
                                            "path": "snapshot had no representation",
                                        }),
                                    );
                                    return;
                                }
                                let rep: *mut AnyObject =
                                    msg_send![representations, objectAtIndex: 0];
                                let is_bitmap: Bool = msg_send![rep, respondsToSelector: sel!(representationUsingType:properties:)];
                                if !is_bitmap.as_bool() {
                                    context.emit("screenshot", json!({ "saved": false, "path": "snapshot is not a bitmap" }));
                                    return;
                                }
                                let properties = nsh_platform_macos::objc2_foundation::NSDictionary::<NSString, AnyObject>::new();
                                let png: Option<Retained<NSData>> =
                                    msg_send![rep, representationUsingType: 4usize, properties: &*properties];
                                let Some(png) = png else {
                                    context.emit("screenshot", json!({ "saved": false, "path": "PNG encoding failed" }));
                                    return;
                                };
                                let len: usize = msg_send![&*png, length];
                                // `bytes` returns a `const void*` (see
                                // stitch_tiles_png).
                                let bytes: *const std::ffi::c_void =
                                    msg_send![&*png, bytes];
                                let millis = std::time::SystemTime::now()
                                    .duration_since(std::time::UNIX_EPOCH)
                                    .map(|duration| duration.as_millis())
                                    .unwrap_or(0);
                                let path = unique_download_path(&format!(
                                    "surffish-shot-{millis}.png"
                                ));
                                let saved = if !bytes.is_null() {
                                    std::fs::write(
                                        &path,
                                        std::slice::from_raw_parts(bytes as *const u8, len),
                                    ).is_ok()
                                } else { false };
                                context.emit(
                                    "screenshot",
                                    json!({ "saved": saved, "path": path }),
                                );
                            },
                        );
                    page.web_view.takeSnapshotWithConfiguration_completionHandler(
                        Some(&config),
                        &*block,
                    );
                }
                "snapshotBitmap" => {
                    // The wake-snapshot "last picture": a PNG of the
                    // viewport as a base64 data URI, for the slept tab's
                    // placeholder (no file is written).
                    let context = self.context.clone();
                    let block: block2::RcBlock<dyn Fn(*mut NSImage, *mut NSError)> =
                        block2::RcBlock::new(
                            move |image: *mut NSImage, _error: *mut NSError| {
                                if image.is_null() {
                                    return;
                                }
                                let representations: *mut AnyObject =
                                    msg_send![image, representations];
                                let count: usize = msg_send![representations, count];
                                if count == 0 {
                                    return;
                                }
                                let rep: *mut AnyObject =
                                    msg_send![representations, objectAtIndex: 0];
                                let is_bitmap: Bool = msg_send![rep, respondsToSelector: sel!(representationUsingType:properties:)];
                                if !is_bitmap.as_bool() {
                                    return;
                                }
                                let properties = nsh_platform_macos::objc2_foundation::NSDictionary::<NSString, AnyObject>::new();
                                let png: Option<Retained<NSData>> = msg_send![
                                    rep,
                                    representationUsingType: 4usize,
                                    properties: &*properties
                                ];
                                let Some(png) = png else { return };
                                let data: *mut NSString = msg_send![
                                    &*png,
                                    base64EncodedStringWithOptions: 0usize
                                ];
                                if !data.is_null() {
                                    context.emit(
                                        "bitmap",
                                        json!({
                                            "data": format!(
                                                "data:image/png;base64,{}",
                                                (&*data).to_string()
                                            ),
                                        }),
                                    );
                                }
                            },
                        );
                    take_snapshot(
                        &page.web_view,
                        page.web_view.bounds().size.width,
                        block,
                    );
                }
                "faviconCached" => {
                    // Cheap read of the dataset the favicon watcher's
                    // MutationObserver maintains; empty means no icon yet.
                    let context = self.context.clone();
                    let block: block2::RcBlock<dyn Fn(*mut AnyObject, *mut NSError)> =
                        block2::RcBlock::new(move |value: *mut AnyObject, _error: *mut NSError| {
                            let url = unsafe { value.as_ref() }
                                .and_then(|value| value.downcast_ref::<NSString>())
                                .map(|url| url.to_string())
                                .unwrap_or_default();
                            if !url.is_empty() {
                                context.emit("favicon", json!({ "url": url }));
                            }
                        });
                    let script = NSString::from_str(
                        "return document.documentElement?.dataset?.surffishFavicon ?? \"\";",
                    );
                    // SAFETY: the web view outlives the call; WebKit keeps the block.
                    unsafe {
                        let world = WKContentWorld::defaultClientWorld(page.web_view.mtm());
                        page.web_view.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
                            &script, None, None, &world, Some(&*block),
                        );
                    }
                }
                "selectionText" => {
                    // The page's current text selection (for translate
                    // selection); empty when nothing is selected.
                    let context = self.context.clone();
                    let block: block2::RcBlock<dyn Fn(*mut AnyObject, *mut NSError)> =
                        block2::RcBlock::new(move |value: *mut AnyObject, _error: *mut NSError| {
                            let text = unsafe { value.as_ref() }
                                .and_then(|value| value.downcast_ref::<NSString>())
                                .map(|text| text.to_string())
                                .unwrap_or_default();
                            context.emit("selectionText", json!({ "text": text }));
                        });
                    let script = NSString::from_str(
                        "return String(window.getSelection() || \"\");",
                    );
                    // SAFETY: the web view outlives the call; WebKit keeps the block.
                    unsafe {
                        let world = WKContentWorld::defaultClientWorld(page.web_view.mtm());
                        page.web_view.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
                            &script, None, None, &world, Some(&*block),
                        );
                    }
                }
                "proxyTest" => {
                    // Probe the local SOCKS listener the SSH proxy
                    // installs: connect, then exchange a SOCKS5 greeting.
                    // Verifies the tunnel's entry point speaks SOCKS5
                    // (a plain NSURLSession fetch would go direct, not
                    // through the per-store proxy configuration).
                    let port: u16 = args
                        .get("port")
                        .and_then(JsonValue::as_u64)
                        .and_then(|value| u16::try_from(value).ok())
                        .unwrap_or(1080);
                    let context = self.context.clone();
                    let started = std::time::Instant::now();
                    let probe = std::net::TcpStream::connect_timeout(
                        &std::net::SocketAddr::from(([127, 0, 0, 1], port)),
                        std::time::Duration::from_millis(1500),
                    );
                    let (ok, error) = match probe {
                        Ok(mut stream) => {
                            let _ = stream.set_read_timeout(Some(
                                std::time::Duration::from_millis(1000),
                            ));
                            let _ = stream.set_write_timeout(Some(
                                std::time::Duration::from_millis(1000),
                            ));
                            use std::io::{Read as _, Write as _};
                            let greeting: [u8; 3] = [0x05, 0x01, 0x00];
                            match stream.write_all(&greeting).and_then(|()| {
                                let mut reply = [0u8; 2];
                                stream.read_exact(&mut reply)
                            }) {
                                Ok(()) => (true, None),
                                Err(err) => (false, Some(err.to_string())),
                            }
                        }
                        Err(err) => (false, Some(err.to_string())),
                    };
                    context.emit(
                        "proxyTest",
                        json!({ "ok": ok, "ms": started.elapsed().as_millis() as u64, "error": error }),
                    );
                }
                "scrollingScreenshot" => {
                    // A full-page shot, stitched from viewport tiles:
                    // probe the scroller's metrics, then scroll and
                    // snapshot tile by tile (see ScrollStitch). The
                    // 16,384-device-pixel side limit (Electron's
                    // MAX_SCREENSHOT_SIDE_PX) caps the capture at 2×.
                    let web_view = page.web_view.clone();
                    let context = self.context.clone();
                    let metrics_web_view = web_view.clone();
                    let block: block2::RcBlock<dyn Fn(*mut AnyObject, *mut NSError)> =
                        block2::RcBlock::new(
                            move |value: *mut AnyObject, _error: *mut NSError| {
                                let Some(text) = value
                                    .as_ref()
                                    .and_then(|value| value.downcast_ref::<NSString>())
                                    .map(|text| text.to_string())
                                else {
                                    stitch_fail(&context, "scroll metrics unavailable");
                                    return;
                                };
                                let Ok(metrics) = serde_json::from_str::<JsonValue>(&text)
                                else {
                                    stitch_fail(&context, "scroll metrics unavailable");
                                    return;
                                };
                                let number = |key: &str| {
                                    metrics
                                        .get(key)
                                        .and_then(JsonValue::as_f64)
                                        .unwrap_or(0.0)
                                };
                                let height = number("h");
                                let viewport = number("v");
                                let max_scroll = number("max");
                                if height <= 0.0 || viewport <= 0.0 {
                                    stitch_fail(&context, "page has no scrollable height");
                                    return;
                                }
                                let max_css = 16_384.0 / 2.0;
                                let truncated = height > max_css;
                                let cap = height.min(max_css);
                                let step = viewport.max(1.0);
                                let mut positions = Vec::new();
                                let mut position = 0.0;
                                loop {
                                    positions.push(position);
                                    if position >= max_scroll
                                        || position + step >= cap
                                        || positions.len() >= 64
                                    {
                                        break;
                                    }
                                    position = (position + step).min(max_scroll);
                                }
                                let state = Rc::new(RefCell::new(ScrollStitch {
                                    web_view: metrics_web_view.clone(),
                                    context: context.clone(),
                                    width: metrics_web_view.bounds().size.width * 2.0,
                                    positions,
                                    index: 0,
                                    tiles: Vec::new(),
                                    truncated,
                                }));
                                stitch_step(&state);
                            },
                        );
                    let script = NSString::from_str(
                        "const el = document.scrollingElement || document.documentElement; \
                         JSON.stringify({ h: el.scrollHeight, v: el.clientHeight, \
                         max: Math.max(0, el.scrollHeight - el.clientHeight) });",
                    );
                    web_view.evaluateJavaScript_completionHandler(&script, Some(&*block));
                }
                _ => {}
            }
        }
    }
}

impl TabWebView {
    /// Runs the find script (search or step) and emits its `{count,index}`
    /// result to the frame as a `find` event.
    fn run_find(&self, web_view: &WKWebView, query: &str) {
        let query = serde_json::to_string(query).unwrap_or_else(|_| "\"\"".to_owned());
        self.eval_find(web_view, &FIND_JS.replace("%QUERY%", &query));
    }

    fn step_find(&self, web_view: &WKWebView, delta: i64) {
        self.eval_find(web_view, &STEP_JS.replace("%DELTA%", &delta.to_string()));
    }

    fn eval_find(&self, web_view: &WKWebView, script: &str) {
        let js = NSString::from_str(script);
        let context = self.context.clone();
        let block: block2::RcBlock<dyn Fn(*mut AnyObject, *mut NSError)> =
            block2::RcBlock::new(move |result: *mut AnyObject, _error: *mut NSError| {
                if let Ok(value) = serde_json::from_str::<JsonValue>(&js_string(result)) {
                    context.emit("find", value);
                }
            });
        // SAFETY: the web view outlives the call and WebKit keeps the block
        // until the script answers (or drops it).
        unsafe {
            web_view.evaluateJavaScript_completionHandler(&js, Some(&*block));
        }
    }
}

/// Loads the extension at `path` (resolved against the working directory
/// when relative) into the shared controller. The WebKit initializer answers
/// through its completion handler on the main thread; this waits for it
/// without blocking the main thread.
pub async fn load_extension(path: String) -> Result<String, String> {
    load_extension_as(path, None).await
}

/// Load `path`, pinning the context's unique identifier to `identifier`
/// when given (a Chrome Web Store ID, so storage and update checks key
/// on the ID the store knows, not a slug of the display name).
pub async fn load_extension_as(
    path: String,
    identifier: Option<String>,
) -> Result<String, String> {
    load_checked(path, identifier, Vec::new()).await
}

#[derive(serde::Deserialize, Clone)]
struct InstalledName {
    identifier: String,
    name: String,
}

fn check_duplicate(installed: &[InstalledName], id: &str, name: &str) -> Result<(), String> {
    if installed.iter().any(|entry| {
        entry.identifier != id && entry.name.trim().to_lowercase() == name.trim().to_lowercase()
    }) {
        return Err(format!("{name} is already installed under another ID. Check Installed extensions before switching sources."));
    }
    Ok(())
}

// WebKit can return a WKNSError proxy. objc2's debug checks panic before
// Objective-C forwarding if the class has no concrete method for the selector.
fn extension_error_message(error: &NSError, fallback: &str) -> String {
    let object: &AnyObject = error;
    if object.class().instance_method(sel!(localizedDescription)).is_some() {
        error.localizedDescription().to_string()
    } else {
        fallback.to_owned()
    }
}

fn check_extension_folder(path: &std::path::Path) -> Result<(), String> {
    // WebKit handles archives itself. An unpacked extension must have a
    // manifest directly inside the selected folder.
    if path.is_dir() && !path.join("manifest.json").is_file() {
        return Err(format!(
            "No manifest.json in {}. Choose the extension folder containing manifest.json.",
            path.display()
        ));
    }
    Ok(())
}

async fn load_checked(
    path: String,
    identifier: Option<String>,
    installed: Vec<InstalledName>,
) -> Result<String, String> {
    let resolved = resolve_path(&path);
    let stage = bramble_local::prepare(&resolved, identifier.as_deref());
    let receiver = run_on_main_thread(move || {
        let (sender, receiver) = std::sync::mpsc::channel();
        let Some(mtm) = MainThreadMarker::new() else {
            let _ = sender.send(Err("extension load needs the main thread".to_owned()));
            return receiver;
        };
        if let Err(message) = check_extension_folder(std::path::Path::new(&resolved)) {
            let _ = sender.send(Err(message));
            return receiver;
        }
        eprintln!("[extensions] loading {path} from {resolved}");
        let Some(resources) = stage.as_ref().map_or(Some(resolved.as_str()), |stage| stage.0.to_str()) else {
            let _ = sender.send(Err("Invalid Bramble staging path".to_owned()));
            return receiver;
        };
        let url = NSURL::fileURLWithPath(&NSString::from_str(resources));
        let stage = RefCell::new(stage);
        let block: block2::RcBlock<dyn Fn(*mut WKWebExtension, *mut NSError)> =
            block2::RcBlock::new(move |extension: *mut WKWebExtension, error: *mut NSError| {
                let result = match unsafe { extension.as_ref() } {
                    Some(extension) => load_context(extension, identifier.as_deref(), &installed, stage.take()),
                    None => {
                        let fallback = format!("WebKit rejected {resolved}. Check the manifest and extension files.");
                        Err(unsafe { error.as_ref() }
                            .map(|error| extension_error_message(error, &fallback))
                            .unwrap_or(fallback))
                    }
                };
                let _ = sender.send(result);
            });
        // SAFETY: the URL outlives the call; WebKit keeps the block until it
        // answers (or drops it).
        unsafe {
            WKWebExtension::extensionWithResourceBaseURL_completionHandler(&url, &*block, mtm);
        }
        receiver
    })
    .await
    .map_err(|error| error.to_string())?;

    let result = receiver
        .recv_timeout(std::time::Duration::from_secs(20))
        .map_err(|_| "the extension load timed out".to_owned())?;
    result.map(|info| serde_json::to_string(&info).unwrap_or_else(|_| "{}".to_owned()))
}

/// Whether the manifest's `key` object (`action` or `browser_action`)
/// declares a `default_popup` page.
fn manifest_has_popup(extension: &WKWebExtension, key: &str) -> bool {
    unsafe {
        extension
            .manifest()
            .objectForKey(&*NSString::from_str(key))
            .and_then(|value| value.downcast::<NSDictionary>().ok())
            .and_then(|object| {
                object
                    .objectForKey(&*NSString::from_str("default_popup"))
                    .map(|value| value.downcast::<NSString>().is_ok())
            })
            .unwrap_or(false)
    }
}

fn load_context(
    extension: &WKWebExtension,
    identifier_override: Option<&str>,
    installed: &[InstalledName],
    stage: Option<bramble_local::Stage>,
) -> Result<ExtensionInfo, String> {
    // SAFETY: the extension and context are alive for the calls.
    unsafe {
        let controller = extensions::controller();
        let context = WKWebExtensionContext::contextForExtension(extension);
        context.setInspectable(stage.is_none());
        let name = extension
            .displayName()
            .map(|name| name.to_string())
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| "extension".to_owned());
        let version = extension
            .manifest()
            .objectForKey(&*NSString::from_str("version"))
            .and_then(|value| value.downcast::<NSString>().ok())
            .map(|version| version.to_string())
            .unwrap_or_default();
        // A stable identifier keeps the extension's origin — and its storage
        // — across launches, as the Electron app does for Bramble's vault.
        let slug: String = name
            .to_lowercase()
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
            .collect();
        let identifier = match identifier_override {
            Some(id) if !id.is_empty() => id.to_owned(),
            _ if name.to_lowercase().contains("bramble") => extensions::BRAMBLE_ID.to_owned(),
            _ if slug.is_empty() => "surffish-extension".to_owned(),
            _ => slug,
        };
        check_duplicate(installed, &identifier, &name)?;
        context.setUniqueIdentifier(&*NSString::from_str(&identifier));
        let update_url = extension
            .manifest()
            .objectForKey(&*NSString::from_str("update_url"))
            .and_then(|value| value.downcast::<NSString>().ok())
            .map(|value| value.to_string())
            .unwrap_or_default();
        let icon = extension_icon_png(extension);
        // Bramble is staged explicitly for the PoC. Required grants are
        // reported in the frame; optional requests go to the delegate.
        let mut permissions = Vec::new();
        let mut hosts = Vec::new();
        for permission in extension.requestedPermissions().iter() {
            context.setPermissionStatus_forPermission(
                WKWebExtensionContextPermissionStatus::GrantedExplicitly,
                &*permission,
            );
            permissions.push(permission.to_string());
        }
        for pattern in extension.requestedPermissionMatchPatterns().iter() {
            context.setPermissionStatus_forMatchPattern(
                WKWebExtensionContextPermissionStatus::GrantedExplicitly,
                &*pattern,
            );
            hosts.push(pattern.string().to_string());
        }
        // Compatibility notes, from the manifest and permission set.
        // WKWebExtension supports a large part of the Chrome surface but
        // not all of it; say so where the manifest asks for the missing
        // parts instead of loading silently half-broken.
        let mut warnings = Vec::new();
        let manifest_version = extension.manifestVersion();
        if manifest_version != 0.0 && manifest_version < 2.0 {
            warnings.push(format!(
                "manifest version {manifest_version} is not supported (2 or 3)"
            ));
        }
        const UNSUPPORTED_PERMISSIONS: &[&str] = &[
            "debugger",
            "nativeMessaging",
            "proxy",
            "ttsEngine",
            "readingList",
            "accessibilityFeatures",
            // WebKit exposes webRequest events. Blocking is a separate permission.
            "webRequestBlocking",
        ];
        for permission in &permissions {
            if permission == "nativeMessaging" && stage.is_some() {
                warnings.push("Surffish local Touch ID enabled for This device. Keep master-password recovery.".to_owned());
                continue;
            }
            if UNSUPPORTED_PERMISSIONS.contains(&permission.as_str()) {
                warnings.push(format!(
                    "permission \"{permission}\" is not supported by WKWebExtension"
                ));
            }
        }
        let has_popup = ["action", "browser_action"]
            .iter()
            .any(|key| manifest_has_popup(extension, key));
        let has_options_page = extension.hasOptionsPage();
        // Re-loading an identifier replaces the live context rather
        // than stacking a second one (unload prunes LOADED too).
        if extensions::context_exists(&identifier) {
            extensions::unload_extension(&identifier)?;
            LOADED
                .lock()
                .expect("loaded lock")
                .retain(|entry| entry.identifier != identifier);
        }
        controller
            .loadExtensionContext_error(&context)
            .map_err(|error| extension_error_message(&error, "WebKit could not load the extension context"))?;
        if let Some(stage) = stage {
            bramble_local::register(context.clone(), stage);
        }
        let background: block2::RcBlock<dyn Fn(*mut NSError)> =
            block2::RcBlock::new(|error: *mut NSError| {
                if let Some(error) = error.as_ref() {
                    eprintln!("[extensions] background: {}", extension_error_message(error, "WebKit could not start the extension background page"));
                }
            });
        if extension.hasBackgroundContent() {
            context.loadBackgroundContentWithCompletionHandler(&background);
        }
        permissions.sort_unstable();
        hosts.sort_unstable();
        let info = ExtensionInfo {
            identifier,
            name,
            version,
            permissions,
            hosts,
            update_url,
            icon,
            manifest_version,
            has_options_page,
            has_popup,
            warnings,
        };
        LOADED.lock().expect("loaded lock").push(info.clone());
        Ok(info)
    }
}

pub fn list_extensions() -> String {
    let loaded = LOADED.lock().expect("loaded lock");
    serde_json::to_string(&*loaded).unwrap_or_else(|_| "[]".to_owned())
}

/// The extension's action icon (falling back to its plain icon) as a PNG
/// data URI, for the toolbar button. Empty when the manifest has none.
fn extension_icon_png(extension: &WKWebExtension) -> String {
    let Some(image) = (unsafe {
        extension
            .actionIconForSize(NSSize::new(32.0, 32.0))
            .or_else(|| extension.iconForSize(NSSize::new(32.0, 32.0)))
    }) else {
        return String::new();
    };
    // Re-encode the first bitmap representation as PNG. SVG action icons
    // (Bramble's `icon-themed.svg`) arrive as a vector representation, so
    // rasterize through TIFF when there is no bitmap rep to reuse.
    let representations = image.representations();
    let bitmap_rep = representations
        .iter()
        .find(|rep| rep.isKindOfClass(NSBitmapImageRep::class()))
        .map(|rep| unsafe { &*(&*rep as *const _ as *const NSBitmapImageRep) });
    let rasterized: Option<Retained<NSBitmapImageRep>> = if bitmap_rep.is_none() {
        let tiff: Option<Retained<NSData>> =
            unsafe { msg_send![&*image, TIFFRepresentation] };
        tiff.and_then(|data| NSBitmapImageRep::imageRepWithData(&data))
    } else {
        None
    };
    let Some(rep) = bitmap_rep.or_else(|| rasterized.as_deref()) else {
        return String::new();
    };
    let Some(png) = (unsafe {
        rep.representationUsingType_properties(
            NSBitmapImageFileType::PNG,
            &NSDictionary::<NSBitmapImageRepPropertyKey, AnyObject>::new(),
        )
    }) else {
        return String::new();
    };
    format!(
        "data:image/png;base64,{}",
        png.base64EncodedStringWithOptions(NSDataBase64EncodingOptions(0))
    )
}

/// Unload an extension by identifier and drop it from the loaded list.
pub async fn unload_extension(identifier: String) -> Result<String, String> {
    let result = run_on_main_thread({
        let identifier = identifier.clone();
        move || {
            if MainThreadMarker::new().is_none() {
                return Err("extension unload needs the main thread".to_owned());
            }
            extensions::unload_extension(&identifier)
        }
    })
    .await
    .map_err(|error| error.to_string())?;
    result?;
    LOADED
        .lock()
        .expect("loaded lock")
        .retain(|entry| entry.identifier != identifier);
    Ok("{\"unloaded\":true}".to_owned())
}

/// Perform an extension's toolbar action (its popup) for the active
/// tab. Callable directly from JS, so a press works from the New Tab
/// page too, where no TabWeb exists to carry a command.
pub async fn perform_action(identifier: String, x: f64, y: f64) -> Result<String, String> {
    run_on_main_thread(move || {
        if MainThreadMarker::new().is_some() {
            let position = (x >= 0.0 && y >= 0.0).then_some((x, y));
            extensions::perform_action(&identifier, position);
        }
        Ok::<(), String>(())
    })
    .await
    .map(|_| "ok".to_owned())
    .map_err(|error| error.to_string())
}

/// Ask the user for an extension folder or ZIP archive with the system
/// open panel. Resolves with the chosen path, or "" when cancelled.
pub async fn pick_extension() -> Result<String, String> {
    let receiver = run_on_main_thread(|| {
        let mtm = MainThreadMarker::new().expect("main thread");
        let app = NSApplication::sharedApplication(mtm);
        let window = app.mainWindow().or_else(|| app.keyWindow())
            .ok_or("No browser window available for the extension picker")?;
        let panel = NSOpenPanel::openPanel(mtm);
        panel.setCanChooseDirectories(true);
        panel.setCanChooseFiles(true);
        panel.setAllowsMultipleSelection(false);
        // Return control to the NSH event loop while the sheet is visible.
        let (sender, receiver) = tokio::sync::oneshot::channel();
        let sender = RefCell::new(Some(sender));
        let picker = panel.clone();
        let reply = block2::RcBlock::new(move |response: isize| {
            let Some(sender) = sender.borrow_mut().take() else { return };
            let result = match response {
                1 => picker.URLs().firstObject().and_then(|url| url.path())
                    .map(|path| path.to_string())
                    .ok_or_else(|| "The selection has no local path".to_owned()),
                0 => Ok(String::new()),
                _ => Err("macOS could not present the extension picker".to_owned()),
            };
            let _ = sender.send(result);
        });
        panel.beginSheetModalForWindow_completionHandler(&window, &reply);
        Ok::<_, String>(receiver)
    })
    .await
    .map_err(|error| error.to_string())??;
    receiver.await.map_err(|_| "Extension picker closed unexpectedly".to_owned())?
}

/// The host part of an `https://host[:port][/path]` URL, lower-cased.
fn url_host(url: &str) -> Option<String> {
    let rest = url.strip_prefix("https://")?;
    let authority = rest.split(['/', '?', '#']).next()?;
    let host = authority.rsplit_once('@').map_or(authority, |(_, host)| host);
    let host = host.strip_suffix(":443").unwrap_or(host);
    Some(host.to_lowercase())
}

/// Fetch an HTTPS URL through a local SOCKS5 proxy, resolving the
/// host remotely (SOCKS5h) and doing TLS over the tunnelled stream.
/// Blocking; callers run it on a worker thread.
#[allow(deprecated)] // rustls's ring provider is the offline-cached one
fn fetch_via_socks(url: &str, proxy_port: u16) -> Result<Vec<u8>, String> {
    use std::io::{Read, Write};
    use std::net::{TcpStream, ToSocketAddrs};
    use std::time::Duration;

    let rest = url.strip_prefix("https://").ok_or("only HTTPS URLs go through the proxy")?;
    let (authority, path) = match rest.split_once('/') {
        Some((authority, path)) => (authority, format!("/{path}")),
        None => (rest, "/".to_owned()),
    };
    let (host, port) = match authority.rsplit_once(':') {
        Some((host, port)) if port.chars().all(|c| c.is_ascii_digit()) => {
            (host.to_owned(), port.parse().map_err(|_| "bad port in URL")?)
        }
        _ => (authority.to_owned(), 443u16),
    };
    let mut stream = TcpStream::connect_timeout(
        &("127.0.0.1", proxy_port).to_socket_addrs().map_err(|e| e.to_string())?.next().ok_or("no proxy address")?,
        Duration::from_secs(10),
    )
    .map_err(|e| format!("proxy connect failed: {e}"))?;
    stream.set_read_timeout(Some(Duration::from_secs(30))).ok();
    stream.set_write_timeout(Some(Duration::from_secs(30))).ok();
    // SOCKS5, no auth.
    stream.write_all(&[0x05, 0x01, 0x00]).map_err(|e| e.to_string())?;
    let mut reply = [0u8; 2];
    stream.read_exact(&mut reply).map_err(|e| e.to_string())?;
    if reply != [0x05, 0x00] {
        return Err("proxy refused the SOCKS greeting".to_owned());
    }
    // CONNECT, domain form: the proxy resolves the host.
    let mut request = vec![0x05, 0x01, 0x00, 0x03, host.len() as u8];
    request.extend_from_slice(host.as_bytes());
    request.extend_from_slice(&port.to_be_bytes());
    stream.write_all(&request).map_err(|e| e.to_string())?;
    let mut header = [0u8; 4];
    stream.read_exact(&mut header).map_err(|e| e.to_string())?;
    if header[0] != 0x05 || header[1] != 0x00 {
        return Err(format!("proxy refused the connection (reply {})", header[1]));
    }
    let addr_len = match header[3] {
        0x01 => 4,
        0x04 => 16,
        0x03 => {
            let mut len = [0u8; 1];
            stream.read_exact(&mut len).map_err(|e| e.to_string())?;
            len[0] as usize
        }
        _ => return Err("proxy sent an unknown address type".to_owned()),
    };
    let mut tail = vec![0u8; addr_len + 2];
    stream.read_exact(&mut tail).map_err(|e| e.to_string())?;

    let mut roots = rustls::RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let config = rustls::ClientConfig::builder_with_provider(Arc::new(
        rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .map_err(|e| e.to_string())?
    .with_root_certificates(roots)
    .with_no_client_auth();
    let server_name = rustls::pki_types::ServerName::try_from(host.clone())
        .map_err(|_| "invalid host for TLS".to_string())?;
    let mut tls = rustls::StreamOwned::new(
        rustls::client::ClientConnection::new(Arc::new(config), server_name)
            .map_err(|e| e.to_string())?,
        stream,
    );
    let host_header = if port == 443 { host.clone() } else { format!("{host}:{port}") };
    let request = format!(
        "GET {path} HTTP/1.1\r\nHost: {host_header}\r\nUser-Agent: Surffish\r\nAccept: */*\r\nConnection: close\r\n\r\n"
    );
    tls.write_all(request.as_bytes()).map_err(|e| e.to_string())?;
    // Read in chunks rather than read_to_end: many servers (Google's
    // update2 endpoint included, via the tunnel) close the TCP connection
    // after the body without sending a TLS close_notify, and rustls
    // reports that as an UnexpectedEof error that would discard an
    // otherwise complete response. Salvage what arrived and let the
    // header checks below judge completeness.
    let mut raw = Vec::new();
    let mut buf = [0u8; 16384];
    loop {
        match tls.read(&mut buf) {
            Ok(0) => break,
            Ok(read) => raw.extend_from_slice(&buf[..read]),
            Err(error) if error.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(error) => return Err(error.to_string()),
        }
    }
    let split = raw
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .ok_or("malformed HTTP response from proxy")?;
    let head = String::from_utf8_lossy(&raw[..split]).to_string();
    let status: u16 = head
        .split_whitespace()
        .nth(1)
        .and_then(|code| code.parse().ok())
        .ok_or("malformed HTTP status")?;
    if (300..400).contains(&status) {
        if let Some(location) = head.lines().find_map(|line| {
            line.to_ascii_lowercase()
                .strip_prefix("location:")
                .map(|value| value.to_owned())
        }) {
            let location = location.trim().to_owned();
            if location.starts_with("https://") {
                return fetch_via_socks(&location, proxy_port);
            }
        }
        return Err(format!("HTTP {status} from {host}"));
    }
    if !(200..300).contains(&status) {
        return Err(format!("HTTP {status} from {host}"));
    }
    let body = &raw[split + 4..];
    if !head.to_ascii_lowercase().contains("transfer-encoding: chunked") {
        if let Some(length) = head.lines().find_map(|line| {
            line.to_ascii_lowercase()
                .strip_prefix("content-length:")
                .and_then(|value| value.trim().parse::<usize>().ok())
        }) {
            if body.len() < length {
                return Err(format!(
                    "truncated response from {host}: {}/{} bytes",
                    body.len(),
                    length
                ));
            }
        }
    }
    if head.to_ascii_lowercase().contains("transfer-encoding: chunked") {
        let mut decoded = Vec::new();
        let mut rest = body;
        loop {
            let end = rest
                .windows(2)
                .position(|window| window == b"\r\n")
                .ok_or("truncated chunked response")?;
            let size = usize::from_str_radix(
                std::str::from_utf8(&rest[..end]).map_err(|_| "bad chunk size")?.trim(),
                16,
            )
            .map_err(|_| "bad chunk size")?;
            if size == 0 {
                break;
            }
            decoded.extend_from_slice(&rest[end + 2..end + 2 + size]);
            rest = &rest[end + 2 + size + 2..];
        }
        return Ok(decoded);
    }
    Ok(body.to_vec())
}

/// Fetch a URL's bytes, bounded by a timeout. Used for update metadata
/// and package downloads.
///
/// Through the SSH tunnel, Foundation's `connectionProxyDictionary`
/// cannot be used: it resolves DNS locally (no SOCKS5h), so on a
/// machine whose local resolver is broken the request never reaches
/// the proxy. That path does the SOCKS5 handshake and TLS itself.
/// Direct fetches use a delegate-free `NSURLSession` task.
async fn fetch_bytes(url: &str) -> Result<Vec<u8>, String> {
    let proxy_port = ACTIVE_PROXY_PORT.load(std::sync::atomic::Ordering::Relaxed);
    let host = url_host(url).unwrap_or_default();
    if proxy_port != 0 && !LOOPBACK_EXCLUSIONS.contains(&host.as_str()) {
        let (sender, receiver) = std::sync::mpsc::channel();
        let thread_url = url.to_owned();
        std::thread::spawn(move || {
            let _ = sender.send(fetch_via_socks(&thread_url, proxy_port));
        });
        return receiver
            .recv_timeout(Duration::from_secs(60))
            .map_err(|_| format!("fetch of {url} timed out"))?;
    }
    let result = run_on_main_thread({
        let url = url.to_owned();
        move || -> Result<std::sync::mpsc::Receiver<Result<Vec<u8>, String>>, String> {
            let Some(ns_url) = NSURL::initWithString(NSURL::alloc(), &NSString::from_str(&url))
            else {
                return Err(format!("invalid URL {url}"));
            };
            let config = NSURLSessionConfiguration::ephemeralSessionConfiguration();
            let session = unsafe {
                NSURLSession::sessionWithConfiguration_delegate_delegateQueue(
                    &config,
                    None,
                    None,
                )
            };
            let (sender, receiver) = std::sync::mpsc::channel();
            let block: block2::RcBlock<
                dyn Fn(*mut NSData, *mut NSURLResponse, *mut NSError),
            > = block2::RcBlock::new(
                move |data: *mut NSData, _response: *mut NSURLResponse, error: *mut NSError| {
                    let result = if let Some(error) = unsafe { error.as_ref() } {
                        Err(error.localizedDescription().to_string())
                    } else if let Some(data) = unsafe { data.as_ref() } {
                        let mut bytes = vec![0u8; data.length()];
                        // `bytes` is not in the generated bindings, and its
                        // return type code is `^v` (const void *), not a
                        // char pointer — annotating it as one makes the
                        // runtime reject the send.
                        let ptr: *const std::ffi::c_void =
                            unsafe { msg_send![&*data, bytes] };
                        // SAFETY: `bytes` is exactly the data's length.
                        unsafe {
                            std::ptr::copy_nonoverlapping(
                                ptr as *const u8,
                                bytes.as_mut_ptr(),
                                data.length(),
                            );
                        }
                        Ok(bytes)
                    } else {
                        Err("empty response".to_owned())
                    };
                    let _ = sender.send(result);
                },
            );
            let task = unsafe { session.dataTaskWithURL_completionHandler(&ns_url, &*block) };
            task.resume();
            // Return the receiver at once: waiting here would block the
            // main thread the session's callback needs.
            Ok(receiver)
        }
    })
    .await
    .map_err(|error| error.to_string())?;
    result?
        .recv_timeout(Duration::from_secs(60))
        .map_err(|_| format!("fetch of {url} timed out"))?
}

/// Pull the first `version`/`codebase` pair out of an OMSA update
/// document (`<gupdate><app><target version="…"><package codebase="…"/>`).
/// Returns None when the document offers no package. Scoped to the
/// `<app appid="…">` block for `appid` when given
/// — the Chrome update server answers with one block per requested ID,
/// and the first is not necessarily ours. The store's current format
/// carries `version`/`codebase` on one `<updatecheck>` element; older
/// OMSA documents use a nested `<target>`/`<package>` pair.
fn parse_omsa_update_for(xml: &str, appid: Option<&str>) -> Option<(String, String)> {
    let scope = match appid {
        Some(id) => {
            let needle = format!("appid=\"{id}\"");
            let start = xml.find(&needle)?;
            let end = xml[start..].find("</app>")? + start;
            &xml[start..end]
        }
        None => xml,
    };
    if let (Some(version), Some(codebase)) = (
        attr_after(scope, "<updatecheck", "version"),
        attr_after(scope, "<updatecheck", "codebase"),
    ) {
        return Some((version, codebase));
    }
    let version = attr_after(scope, "<target", "version")?;
    let codebase = attr_after(scope, "<package", "codebase")?;
    Some((version, codebase))
}

/// A Chrome Web Store extension's update metadata URL for `identifier`.
/// The bare `update_url` a store manifest declares needs this query to
/// answer at all.
fn store_update_url(identifier: &str, version: &str) -> String {
    let mut url = format!(
        "https://clients2.google.com/service/update2/crx?response=xml&prodversion=150.0&acceptformat=crx3&x=id%3D{identifier}%26installsource%3Dchromewebstore%26uc"
    );
    if !version.is_empty() {
        url.push_str(&format!("&version={version}"));
    }
    url
}

/// Whether `update_url` is the Chrome Web Store's update server, whose
/// query form (and CRX packages) differ from a plain OMSA feed.
fn is_store_update_url(update_url: &str) -> bool {
    update_url.contains("clients2.google.com/service/update2/crx")
}

/// The URL to fetch update metadata from for a loaded extension: the
/// store's query form when its manifest points at the store server.
fn update_url_for(entry: &ExtensionInfo) -> String {
    if is_store_update_url(&entry.update_url) {
        store_update_url(&entry.identifier, &entry.version)
    } else {
        entry.update_url.clone()
    }
}

/// Strip a CRX package down to the ZIP WebKit loads. CRX3 carries a
/// protobuf header after a 12-byte prefix; CRX2 carries a public key
/// and signature. Anything else is rejected.
fn strip_crx(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let u32_at = |offset: usize| -> Option<u32> {
        bytes.get(offset..offset + 4).map(|chunk| u32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]))
    };
    if bytes.len() < 12 || &bytes[0..4] != b"Cr24" {
        return Err("not a CRX package".to_owned());
    }
    let version = u32_at(4).ok_or("truncated CRX header")?;
    let offset = match version {
        3 => 12 + u32_at(8).ok_or("truncated CRX header")? as usize,
        2 => {
            let key_end = 12 + u32_at(8).ok_or("truncated CRX header")? as usize;
            let sig_len = u32_at(key_end).ok_or("truncated CRX header")? as usize;
            key_end + 4 + sig_len
        }
        other => return Err(format!("unsupported CRX version {other}")),
    };
    let zip = bytes.get(offset..).ok_or("truncated CRX package")?;
    if !zip.starts_with(b"PK\x03\x04") && !zip.starts_with(b"PK\x05\x06") {
        return Err("CRX package does not contain a ZIP archive".to_owned());
    }
    Ok(zip.to_vec())
}

fn attr_after(xml: &str, tag: &str, attr: &str) -> Option<String> {
    let start = xml.find(tag)? + tag.len();
    let end = xml[start..].find('>')? + start;
    let tag_text = &xml[start..end];
    let needle = format!("{attr}=\"");
    let value_start = tag_text.find(&needle)? + needle.len();
    let value_end = tag_text[value_start..].find('"')? + value_start;
    Some(tag_text[value_start..value_end].to_owned())
}

/// Whether `candidate` is a newer dotted-numeric version than `current`.
fn version_newer(candidate: &str, current: &str) -> bool {
    let parts = |value: &str| -> Vec<u64> {
        value
            .split('.')
            .map(|part| {
                part.chars()
                    .take_while(|c| c.is_ascii_digit())
                    .collect::<String>()
                    .parse()
                    .unwrap_or(0)
            })
            .collect()
    };
    let (a, b) = (parts(candidate), parts(current));
    for i in 0..a.len().max(b.len()) {
        let (x, y) = (a.get(i).copied().unwrap_or(0), b.get(i).copied().unwrap_or(0));
        if x != y {
            return x > y;
        }
    }
    false
}

/// Whether `identifier` has the Chrome Web Store's 32-char `[a-p]` shape.
fn is_store_id(identifier: &str) -> bool {
    identifier.len() == 32 && identifier.bytes().all(|byte| (b'a'..=b'p').contains(&byte))
}

/// The `update_url` declared by a local folder's `manifest.json`, if any.
fn manifest_update_url(source_path: &str) -> String {
    let manifest = std::path::Path::new(source_path).join("manifest.json");
    let Ok(text) = std::fs::read_to_string(&manifest) else {
        return String::new();
    };
    serde_json::from_str::<serde_json::Value>(&text)
        .ok()
        .and_then(|value| value.get("update_url").and_then(serde_json::Value::as_str).map(str::to_owned))
        .unwrap_or_default()
}

/// Check Bramble's stable Firefox channel and extension feeds for a newer
/// version — loaded ones, plus registered-but-disabled ones passed in
/// `installed` (the registry JSON) — returning a JSON array of
/// per-extension results.
pub async fn check_updates(installed: String) -> String {
    let loaded: Vec<ExtensionInfo> = LOADED.lock().expect("loaded lock").clone();
    let mut entries = loaded.clone();
    if let Ok(list) = serde_json::from_str::<Vec<serde_json::Value>>(&installed) {
        for item in list {
            let Some(identifier) = item.get("identifier").and_then(serde_json::Value::as_str) else {
                continue;
            };
            if loaded.iter().any(|entry| entry.identifier == identifier) {
                continue;
            }
            let version = item.get("version").and_then(serde_json::Value::as_str).unwrap_or_default();
            let update_url = if is_store_id(identifier) {
                store_update_url(identifier, version)
            } else {
                item.get("sourcePath")
                    .and_then(serde_json::Value::as_str)
                    .map(manifest_update_url)
                    .unwrap_or_default()
            };
            if update_url.is_empty() && identifier != extensions::BRAMBLE_ID && !identifier.starts_with("amo:") {
                continue;
            }
            entries.push(ExtensionInfo {
                identifier: identifier.to_owned(),
                name: item.get("name").and_then(serde_json::Value::as_str).unwrap_or_default().to_owned(),
                version: version.to_owned(),
                permissions: Vec::new(),
                hosts: Vec::new(),
                update_url,
                icon: String::new(),
                manifest_version: 0.0,
                has_options_page: false,
                has_popup: false,
                warnings: Vec::new(),
            });
        }
    }
    let mut results = Vec::new();
    for mut entry in entries {
        if is_store_id(&entry.identifier) {
            entry.update_url = store_update_url(&entry.identifier, &entry.version);
        }
        if entry.update_url.is_empty() && entry.identifier != extensions::BRAMBLE_ID && !entry.identifier.starts_with("amo:") {
            continue;
        }
        let mut result = json!({
            "identifier": entry.identifier,
            "name": entry.name,
            "installed": entry.version,
        });
        if entry.identifier == extensions::BRAMBLE_ID || entry.identifier.starts_with("amo:") {
            let latest = if entry.identifier == extensions::BRAMBLE_ID {
                bramble_release::latest().await.map(|item| item.version)
            } else {
                firefox_store::lookup(&entry.identifier).await.map(|item| item.version)
            };
            match latest {
                Ok(version) => {
                    result["latest"] = json!(version);
                    result["updateAvailable"] = json!(version_newer(&version, &entry.version));
                }
                Err(error) => result["error"] = json!(error),
            }
            results.push(result);
            continue;
        }
        match fetch_bytes(&update_url_for(&entry)).await {
            Ok(bytes) => {
                let xml = String::from_utf8_lossy(&bytes);
                let appid = is_store_update_url(&entry.update_url).then_some(entry.identifier.as_str());
                match parse_omsa_update_for(&xml, appid) {
                    Some((latest, codebase)) => {
                        result["latest"] = json!(latest);
                        result["codebase"] = json!(codebase);
                        result["updateAvailable"] = json!(version_newer(&latest, &entry.version));
                    }
                    None => {
                        result["error"] = json!("no package offered");
                    }
                }
            }
            Err(error) => {
                result["error"] = json!(error);
            }
        }
        results.push(result);
    }
    serde_json::to_string(&results).unwrap_or_else(|_| "[]".to_owned())
}

/// Pull the newest version of one extension: fetch its update metadata,
/// download the offered ZIP into the app's extension cache, and swap the
/// loaded context over to it. Resolves with the new load result.
pub async fn update_extension(identifier: String) -> Result<String, String> {
    let mut entry = LOADED
        .lock()
        .expect("loaded lock")
        .iter()
        .find(|entry| entry.identifier == identifier)
        .cloned()
        .ok_or_else(|| format!("extension {identifier} is not loaded"))?;
    if identifier.starts_with("amo:") {
        let package = firefox_store::lookup(&identifier).await?;
        if !version_newer(&package.version, &entry.version) {
            return Err(format!("{} is up to date", entry.name));
        }
        return package.install(&[]).await;
    }
    if is_store_id(&identifier) {
        entry.update_url = store_update_url(&identifier, &entry.version);
    }
    if identifier == extensions::BRAMBLE_ID {
        let release = bramble_release::latest().await?;
        if !version_newer(&release.version, &entry.version) {
            return Err(format!("Bramble {} is up to date", entry.version));
        }
        let bytes = release.download().await?;
        return install_update(identifier, release.version, bytes).await;
    }
    if entry.update_url.is_empty() {
        return Err("extension declares no update_url".to_owned());
    }
    let store = is_store_update_url(&entry.update_url);
    let xml = String::from_utf8(
        fetch_bytes(&update_url_for(&entry))
            .await
            .map_err(|error| format!("update check failed: {error}"))?,
    )
    .map_err(|_| "update document is not UTF-8".to_owned())?;
    let (latest, codebase) = parse_omsa_update_for(&xml, store.then_some(identifier.as_str()))
        .ok_or_else(|| "update document offers no package".to_owned())?;
    if !version_newer(&latest, &entry.version) {
        return Err(format!("already on the latest version ({})", entry.version));
    }
    let bytes = fetch_bytes(&codebase)
        .await
        .map_err(|error| format!("package download failed: {error}"))?;
    // Store packages arrive as CRX; plain feeds ship a ZIP already.
    let bytes = if bytes.starts_with(b"Cr24") {
        strip_crx(&bytes)?
    } else {
        bytes
    };
    install_update(identifier, latest, bytes).await
}

async fn install_update(identifier: String, latest: String, bytes: Vec<u8>) -> Result<String, String> {
    let filename = format!("{identifier}-{latest}.zip");
    load_store_package(identifier, filename, bytes, &[]).await
}

async fn load_store_package(
    identifier: String,
    filename: String,
    bytes: Vec<u8>,
    installed: &[InstalledName],
) -> Result<String, String> {
    if filename.contains('/') || filename.contains('\\') {
        return Err("Invalid package filename".to_owned());
    }
    let home = std::env::home_dir().ok_or_else(|| "no home directory".to_owned())?;
    let dir = home.join("Library/Application Support/Surffish/extensions");
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let target = dir.join(filename);
    std::fs::write(&target, bytes).map_err(|error| error.to_string())?;
    let result = load_checked(target.to_string_lossy().into_owned(), Some(identifier), installed.to_vec()).await?;
    // The registry must point at the new package, not the old one.
    let mut value: serde_json::Value =
        serde_json::from_str(&result).map_err(|_| "load result was not JSON".to_owned())?;
    value["sourcePath"] = serde_json::Value::String(target.to_string_lossy().into_owned());
    Ok(value.to_string())
}

pub async fn install_from_store(identifier: String, installed: String) -> Result<String, String> {
    let installed: Vec<InstalledName> = serde_json::from_str(&installed)
        .map_err(|_| "Could not read installed extensions")?;
    if identifier.starts_with("amo:") || identifier.starts_with("amo-slug:") {
        return firefox_store::lookup(&identifier).await?.install(&installed).await;
    }
    if !is_store_id(&identifier) {
        return Err(format!("\"{identifier}\" is not a Chrome Web Store extension ID"));
    }
    let xml = String::from_utf8(
        fetch_bytes(&store_update_url(&identifier, ""))
            .await
            .map_err(|error| format!("store lookup failed: {error}"))?,
    )
    .map_err(|_| "store response is not UTF-8".to_owned())?;
    let (_latest, codebase) = parse_omsa_update_for(&xml, Some(&identifier))
        .ok_or_else(|| format!("no package offered for extension {identifier}"))?;
    let bytes = fetch_bytes(&codebase)
        .await
        .map_err(|error| format!("package download failed: {error}"))?;
    let filename = format!("{identifier}.zip");
    load_store_package(identifier, filename, strip_crx(&bytes)?, &installed).await
}

/// Percent-encode a query for a URL path segment.
fn url_encode_query(query: &str) -> String {
    let mut encoded = String::new();
    for byte in query.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                encoded.push(byte as char);
            }
            b' ' => encoded.push_str("%20"),
            _ => encoded.push_str(&format!("%{byte:02X}")),
        }
    }
    encoded
}

/// Relative paths resolve against the app bundle's Resources first
/// (the bundled extension folder, found however the app was launched),
/// then the working directory (`nsh run` from the app's directory);
/// absolute ones are used as they are.
fn resolve_path(path: &str) -> String {
    let candidate = std::path::Path::new(path);
    if candidate.is_absolute() {
        return path.to_owned();
    }
    if let Some(resource_path) = NSBundle::mainBundle().resourcePath() {
        let joined = std::path::Path::new(&*resource_path.to_string()).join(candidate);
        if joined.exists() {
            return joined.to_string_lossy().into_owned();
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        let joined = cwd.join(candidate);
        if joined.exists() {
            return joined.to_string_lossy().into_owned();
        }
    }
    path.to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extension_folder_requires_a_manifest_at_the_selected_level() {
        let fixtures = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures");
        let error = check_extension_folder(&fixtures).unwrap_err();
        assert!(error.contains("No manifest.json"));
        assert!(check_extension_folder(&fixtures.join("test-ext")).is_ok());
    }

    /// The embedded Dock icon is the product's PNG — the include path and
    /// the file's identity, so a moved or renamed icon fails here rather
    /// than in the Dock.
    #[test]
    fn the_embedded_app_icon_is_the_products_png() {
        assert_eq!(&APP_ICON_PNG[..8], b"\x89PNG\r\n\x1a\n");
        assert!(APP_ICON_PNG.len() > 1024, "the icon is too small to be real");
    }

    #[test]
    fn omsa_update_parses_the_offered_package() {
        let xml = r#"<gupdate xmlns="http://www.google.com/update2/protocol">
  <app appid="bramble"><target version="2.1.0">
    <package codebase="https://example.com/bramble-2.1.0.zip" />
  </target></app></gupdate>"#;
        assert_eq!(
            parse_omsa_update_for(xml, None),
            Some(("2.1.0".to_owned(), "https://example.com/bramble-2.1.0.zip".to_owned()))
        );
    }

    #[test]
    fn omsa_update_without_a_package_is_none() {
        assert_eq!(parse_omsa_update_for("<gupdate><app appid=\"x\"/></gupdate>", None), None);
        assert_eq!(parse_omsa_update_for("not xml", None), None);
    }

    #[test]
    fn omsa_update_for_parses_the_current_updatecheck_format() {
        let xml = r#"<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0" server="prod">
  <app appid="ddkjiahejlhfcafbddmgiahcphecmpfh" status="ok">
    <updatecheck codebase="https://clients2.googleusercontent.com/crx/blobs/x.crx" version="2026.1218.1630" status="ok"/>
  </app>
</gupdate>"#;
        assert_eq!(
            parse_omsa_update_for(xml, Some("ddkjiahejlhfcafbddmgiahcphecmpfh")),
            Some((
                "2026.1218.1630".to_owned(),
                "https://clients2.googleusercontent.com/crx/blobs/x.crx".to_owned()
            ))
        );
    }

    #[test]
    fn omsa_update_for_scopes_to_the_requested_appid() {
        let xml = r#"<gupdate><app appid="other"><updatecheck codebase="https://example.com/other.crx" version="1"/></app>
<app appid="wanted"><updatecheck codebase="https://example.com/wanted.crx" version="2"/></app></gupdate>"#;
        assert_eq!(
            parse_omsa_update_for(xml, Some("wanted")),
            Some(("2".to_owned(), "https://example.com/wanted.crx".to_owned()))
        );
    }

    #[test]
    fn omsa_update_for_noupdate_is_none() {
        let xml = r#"<gupdate><app appid="x" status="ok"><updatecheck status="noupdate"/></app></gupdate>"#;
        assert_eq!(parse_omsa_update_for(xml, Some("x")), None);
    }

    #[test]
    fn store_update_url_queries_the_store_for_the_id() {
        let url = store_update_url("dabkegjlekdcmefifaolmdhnhdcplklo", "1.14");
        assert!(url.contains("clients2.google.com/service/update2/crx"));
        assert!(url.contains("id%3Ddabkegjlekdcmefifaolmdhnhdcplklo"));
        assert!(url.contains("version=1.14"));
        assert!(!url.contains("prodversion=120.0"));
    }

    #[test]
    fn disabled_extension_update_url_derives_from_id_or_manifest() {
        assert!(is_store_id("dabkegjlekdcmefifaolmdhnhdcplklo"));
        assert!(!is_store_id("localprobe"));
        let dir = std::env::temp_dir().join(format!("surffish-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("manifest.json"),
            r#"{"name":"Local","update_url":"https://example.com/updates.xml"}"#,
        )
        .unwrap();
        assert_eq!(
            manifest_update_url(dir.to_str().unwrap()),
            "https://example.com/updates.xml"
        );
        let _ = std::fs::remove_dir_all(&dir);
        assert!(manifest_update_url("/nonexistent/dir").is_empty());
    }

    #[test]
    fn store_install_checks_other_ids_before_loading() {
        let entries = [InstalledName {
            identifier: "amo:reader@example.org".to_owned(),
            name: "Reader".to_owned(),
        }];
        assert!(check_duplicate(&entries, "amo:reader@example.org", "Reader").is_ok());
        assert!(check_duplicate(&entries, "dabkegjlekdcmefifaolmdhnhdcplklo", " reader ").is_err());
        assert!(check_duplicate(&entries, "another", "Other").is_ok());
    }

    #[test]
    fn omsa_update_reads_the_store_updatecheck_format() {
        let xml = r#"<gupdate><app appid="mine" status="ok"><updatecheck codebase="https://example.com/mine.crx" version="1.14" status="ok"/></app></gupdate>"#;
        assert_eq!(
            parse_omsa_update_for(xml, Some("mine")),
            Some(("1.14".to_owned(), "https://example.com/mine.crx".to_owned()))
        );
    }

    #[test]
    fn omsa_update_scopes_to_the_requested_appid() {
        let xml = r#"<gupdate><app appid="other"><target version="9.9"><package codebase="https://example.com/other.zip"/></target></app><app appid="mine"><target version="1.2"><package codebase="https://example.com/mine.zip"/></target></app></gupdate>"#;
        assert_eq!(
            parse_omsa_update_for(xml, Some("mine")),
            Some(("1.2".to_owned(), "https://example.com/mine.zip".to_owned()))
        );
        assert_eq!(parse_omsa_update_for(xml, Some("absent")), None);
    }

    #[test]
    fn strip_crx3_returns_the_zip() {
        let mut crx = b"Cr24".to_vec();
        crx.extend_from_slice(&3u32.to_le_bytes());
        crx.extend_from_slice(&4u32.to_le_bytes());
        crx.extend_from_slice(b"hdr!");
        crx.extend_from_slice(b"PK\x03\x04zip-bytes");
        assert_eq!(strip_crx(&crx).unwrap(), b"PK\x03\x04zip-bytes".to_vec());
    }

    #[test]
    fn strip_crx2_skips_key_and_signature() {
        let mut crx = b"Cr24".to_vec();
        crx.extend_from_slice(&2u32.to_le_bytes());
        crx.extend_from_slice(&3u32.to_le_bytes());
        crx.extend_from_slice(b"key");
        crx.extend_from_slice(&2u32.to_le_bytes());
        crx.extend_from_slice(b"sg");
        crx.extend_from_slice(b"PK\x03\x04zip-bytes");
        assert_eq!(strip_crx(&crx).unwrap(), b"PK\x03\x04zip-bytes".to_vec());
    }

    #[test]
    fn strip_crx_rejects_non_packages() {
        assert!(strip_crx(b"not a crx").is_err());
        assert!(strip_crx(&[b'C', b'r', b'2', b'4', 9, 0, 0, 0, 0, 0, 0, 0]).is_err());
        let mut bad_zip = b"Cr24".to_vec();
        bad_zip.extend_from_slice(&3u32.to_le_bytes());
        bad_zip.extend_from_slice(&0u32.to_le_bytes());
        bad_zip.extend_from_slice(b"not a zip");
        assert!(strip_crx(&bad_zip).is_err());
    }

    #[test]
    fn newer_version_compares_dotted_numerics() {
        assert!(version_newer("2.1.0", "2.0.9"));
        assert!(version_newer("2.1", "2.0.9"));
        assert!(!version_newer("2.1.0", "2.1.0"));
        assert!(!version_newer("1.9.9", "2.0"));
        assert!(version_newer("3", "2.9.9"));
    }

    /// A solid-colour `NSImage` of the given size, for stitch tests.
    fn solid_image(width: usize, height: usize, rgba: [u8; 4]) -> Retained<NSImage> {
        let planes: *mut *mut std::ffi::c_uchar = std::ptr::null_mut();
        let color_space = NSString::from_str("NSCalibratedRGBColorSpace");
        let rep = unsafe {
            NSBitmapImageRep::initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel(
                NSBitmapImageRep::alloc(),
                planes,
                width as isize,
                height as isize,
                8,
                4,
                true,
                false,
                &color_space,
                width as isize * 4,
                32,
            )
        }
        .expect("bitmap rep for a solid tile");
        let data = rep.bitmapData();
        assert!(!data.is_null());
        unsafe {
            for row in 0..height {
                for col in 0..width {
                    let offset = (row * width + col) * 4;
                    std::ptr::copy_nonoverlapping(rgba.as_ptr(), data.add(offset), 4);
                }
            }
        }
        let image = NSImage::initWithSize(NSImage::alloc(), NSSize::new(width as f64, height as f64));
        image.addRepresentation(&rep);
        image
    }

    /// Two tiles stitch into one PNG whose height is the sum and whose
    /// first (top) tile stays on top — the geometry the scroll capture
    /// depends on.
    #[test]
    fn stitch_tiles_stack_top_to_bottom() {
        let top = solid_image(4, 2, [255, 0, 0, 255]);
        let bottom = solid_image(4, 3, [0, 0, 255, 255]);
        let png = stitch_tiles_png(&[top, bottom]).expect("stitching two tiles");
        assert_eq!(&png[..8], b"\x89PNG\r\n\x1a\n");
        let decoded = NSBitmapImageRep::imageRepWithData(&NSData::with_bytes(&png))
            .expect("the stitched PNG decodes");
        assert_eq!(decoded.pixelsWide(), 4);
        assert_eq!(decoded.pixelsHigh(), 5);
        // Memory rows run bottom-up: offset 0 is the bottom tile and the
        // last row is the top tile. The byte order (RGBA vs BGRA) is
        // unspecified, so compare which channel dominates in each half.
        let data = decoded.bitmapData();
        assert!(!data.is_null());
        let bottom_pixel = unsafe { std::slice::from_raw_parts(data, 4) };
        let top_pixel = unsafe {
            std::slice::from_raw_parts(data.add(4 * 4 * 4), 4)
        };
        let dominant = |pixel: &[u8]| {
            pixel[..3]
                .iter()
                .enumerate()
                .max_by_key(|(_, channel)| **channel)
                .map(|(index, _)| index)
        };
        assert_ne!(dominant(bottom_pixel), dominant(top_pixel));
        assert_eq!(*bottom_pixel.iter().max().unwrap(), 255);
        assert_eq!(*top_pixel.iter().max().unwrap(), 255);
    }
}
