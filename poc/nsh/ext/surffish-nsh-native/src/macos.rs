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

use std::cell::RefCell;
use std::ffi::{CString, c_char};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use nsh_core::prelude::*;
use nsh_core::JsonValue;
use nsh_platform_macos::{
    ComponentContext, NativeComponent,
    objc2::{
        Message, msg_send, sel,
        rc::Retained,
        runtime::{AnyObject, NSObject, ProtocolObject},
        DefinedClass, MainThreadMarker, MainThreadOnly, define_class,
    },
    objc2_app_kit::NSView,
    objc2_foundation::{
        NSArray, NSError, NSProcessInfo, NSObjectProtocol, NSString, NSURL, NSURLRequest, NSRect,
    },
};
use objc2_web_kit::{
    WKContentRuleList, WKContentRuleListStore, WKNavigation, WKNavigationDelegate,
    WKUserContentController, WKWebView, WKWebViewConfiguration, WKWebExtension,
    WKWebExtensionContext, WKWebExtensionContextPermissionStatus, WKWebExtensionController,
    WKWebsiteDataStore,
};
use serde::Serialize;
use serde_json::json;

/// An extension the app loaded; `WebExtensions.list` reports these.
#[derive(Clone, Serialize)]
struct ExtensionInfo {
    name: String,
    version: String,
}

static LOADED: Mutex<Vec<ExtensionInfo>> = Mutex::new(Vec::new());

// WebKit's classes are main-thread only (not `Send`), and everything here
// runs on the main thread, so the shared state is thread-local.
thread_local! {
    /// The app's one extension controller: every tab's web view
    /// configuration points at it, so one load serves every tab. (One per
    /// profile in the real product; the PoC has one profile.)
    static CONTROLLER: RefCell<Option<Retained<WKWebExtensionController>>> =
        const { RefCell::new(None) };
    static DATA_STORE: RefCell<Option<Retained<WKWebsiteDataStore>>> =
        const { RefCell::new(None) };
    /// The compiled ad-block rules, once they are.
    static RULES: RefCell<Option<Retained<WKContentRuleList>>> = const { RefCell::new(None) };
    /// Live controllers, so a list compiled after a tab exists still reaches
    /// it. (A PoC leak: components have no destroy hook to drop entries.)
    static LIVE_CONTROLLERS: RefCell<Vec<Retained<WKUserContentController>>> =
        const { RefCell::new(Vec::new()) };
}

fn shared_data_store(mtm: MainThreadMarker) -> Retained<WKWebsiteDataStore> {
    DATA_STORE.with(|store| {
        store.borrow_mut()
            .get_or_insert_with(|| unsafe { WKWebsiteDataStore::defaultDataStore(mtm) })
            .clone()
    })
}

// Network.framework's nw_*_t types are Objective-C objects on macOS.
// Both create functions return an owning reference.
#[link(name = "Network", kind = "framework")]
unsafe extern "C" {
    fn nw_endpoint_create_host(host: *const c_char, port: *const c_char) -> *mut AnyObject;
    fn nw_proxy_config_create_socksv5(endpoint: &AnyObject) -> *mut AnyObject;
    fn nw_proxy_config_set_failover_allowed(config: &AnyObject, allowed: bool);
}

/// Changes the shared store in place, so existing and newly created tabs agree.
pub fn apply_proxy(port: Option<u16>) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("WebKit proxy changes require the main thread")?;
    let store = shared_data_store(mtm);
    if !store.respondsToSelector(sel!(setProxyConfigurations:)) {
        return Err("WebKit SOCKS configuration requires macOS 14 or later".to_owned());
    }
    // SAFETY: the receiver supports WebKit's NSArray<nw_proxy_config_t>
    // setter. The array retains the Network objects and WebKit copies it.
    unsafe {
        let configs = if let Some(port) = port {
            let port = CString::new(port.to_string()).expect("a numeric port has no NUL");
            let endpoint = Retained::from_raw(nw_endpoint_create_host(c"127.0.0.1".as_ptr(), port.as_ptr()))
                .ok_or("Could not create the WebKit proxy endpoint")?;
            let config = Retained::from_raw(nw_proxy_config_create_socksv5(&endpoint))
                .ok_or("Could not create the WebKit SOCKS5 configuration")?;
            nw_proxy_config_set_failover_allowed(&config, false);
            NSArray::from_retained_slice(&[config])
        } else {
            NSArray::<AnyObject>::new()
        };
        let _: () = msg_send![&*store, setProxyConfigurations: &*configs];
    }
    Ok(())
}

fn shared_controller(mtm: MainThreadMarker) -> Retained<WKWebExtensionController> {
    CONTROLLER.with(|controller| {
        let mut slot = controller.borrow_mut();
        slot.get_or_insert_with(|| unsafe { msg_send![WKWebExtensionController::alloc(mtm), init] })
            .clone()
    })
}

/// The starter ad block: WebKit content-rule JSON, compiled once and attached
/// to every tab's user content controller. A placeholder for the real list
/// pipeline — Electron runs the ten-list Ghostery engine; the PoC's question
/// is the mechanism (layer 1 of the concept: `WKContentRuleList`).
const AD_BLOCK_RULES_ID: &str = "surffish-adblock";
const AD_BLOCK_RULES_JSON: &str = r#"[
  { "trigger": { "url-filter": ".*doubleclick\\.net.*" }, "action": { "type": "block" } },
  { "trigger": { "url-filter": ".*googlesyndication\\.com.*" }, "action": { "type": "block" } },
  { "trigger": { "url-filter": ".*adservice\\.google\\.com.*" }, "action": { "type": "block" } },
  { "trigger": { "url-filter": ".*adnxs\\.com.*" }, "action": { "type": "block" } },
  { "trigger": { "url-filter": ".*criteo\\.net.*" }, "action": { "type": "block" } },
  { "trigger": { "url-filter": ".*amazon-adsystem\\.com.*" }, "action": { "type": "block" } },
  { "trigger": { "url-filter": ".*moatads\\.com.*" }, "action": { "type": "block" } },
  { "trigger": { "url-filter": ".*taboola\\.com.*" }, "action": { "type": "block" } },
  { "trigger": { "url-filter": ".*outbrain\\.com.*" }, "action": { "type": "block" } },
  { "trigger": { "url-filter": ".*scorecardresearch\\.com.*" }, "action": { "type": "block" } },
  {
    "trigger": { "url-filter": ".*" },
    "action": {
      "type": "css-display-none",
      "selector": ".ad, .ads, .ad-banner, .advertisement, [id^='google_ads_'], div[class*='sponsored'], iframe[src*='doubleclick']"
    }
  }
]"#;

static RULES_COMPILING: AtomicBool = AtomicBool::new(false);

/// Registers a tab's user content controller and gives it the rules, now or
/// once compiled.
fn attach_rules(user_content_controller: &WKUserContentController) {
    LIVE_CONTROLLERS.with(|controllers| {
        controllers
            .borrow_mut()
            .push(user_content_controller.retain());
    });
    let compiled = RULES.with(|rules| rules.borrow().clone());
    match compiled {
        Some(list) => unsafe { user_content_controller.addContentRuleList(&list) },
        None => compile_rules(),
    }
}

fn compile_rules() {
    if RULES_COMPILING.swap(true, Ordering::SeqCst) {
        return;
    }
    let mtm = MainThreadMarker::new().expect("tabs are made on the main thread");
    let Some(store) = (unsafe { WKContentRuleListStore::defaultStore(mtm) }) else {
        RULES_COMPILING.store(false, Ordering::SeqCst);
        return;
    };
    let block: block2::RcBlock<dyn Fn(*mut WKContentRuleList, *mut NSError)> =
        block2::RcBlock::new(|list: *mut WKContentRuleList, _error: *mut NSError| {
            let Some(list) = (unsafe { list.as_ref() }) else { return };
            let list = list.retain();
            RULES.with(|rules| *rules.borrow_mut() = Some(list.clone()));
            LIVE_CONTROLLERS.with(|controllers| {
                for controller in controllers.borrow().iter() {
                    unsafe { controller.addContentRuleList(&list) };
                }
            });
        });
    let identifier = NSString::from_str(AD_BLOCK_RULES_ID);
    let encoded = NSString::from_str(AD_BLOCK_RULES_JSON);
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
        })
    }
}

impl TabNavDelegate {
    fn new(mtm: MainThreadMarker, context: ComponentContext) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(context);
        // SAFETY: NSObject's designated initializer.
        unsafe { msg_send![super(this), init] }
    }
}

define_class!(
    /// Reports one tab's navigations to its app: WebKit holds it weakly, the
    /// component owns it.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = ComponentContext]
    #[name = "SurffishTabNavigationDelegate"]
    struct TabNavDelegate;

    unsafe impl NSObjectProtocol for TabNavDelegate {}

    unsafe impl WKNavigationDelegate for TabNavDelegate {
        #[unsafe(method(webView:didCommitNavigation:))]
        fn did_commit(&self, web_view: &WKWebView, _navigation: &WKNavigation) {
            self.ivars()
                .emit("navigation", navigation_json(web_view, true, None));
        }

        #[unsafe(method(webView:didFinishNavigation:))]
        fn did_finish(&self, web_view: &WKWebView, _navigation: &WKNavigation) {
            let context = self.ivars().clone();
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
                .emit("navigation", navigation_json(web_view, false, None));
        }
    }
);

/// One tab: a `WKWebView` with the shared extension controller and the
/// starter ad-block rules. `surffish.tab` in TSX.
pub struct TabWebView {
    web_view: Retained<WKWebView>,
    /// WebKit holds the navigation delegate weakly; the component owns it.
    /// Never read — keeping it alive is its whole job.
    #[allow(dead_code)]
    delegate: Retained<TabNavDelegate>,
}

impl TabWebView {
    pub fn new(context: ComponentContext) -> Self {
        let mtm = MainThreadMarker::new().expect("surffish.tab is made on the main thread");
        // SAFETY: every call below is on the main thread, and the objects
        // outlive the web view.
        unsafe {
            // The controller must be on the configuration before the web
            // view exists — the concept's gotcha, and WebKit's.
            let configuration = WKWebViewConfiguration::new(mtm);
            configuration.setWebExtensionController(Some(&*shared_controller(mtm)));
            configuration.setWebsiteDataStore(&shared_data_store(mtm));
            attach_rules(&configuration.userContentController());
            let web_view = WKWebView::initWithFrame_configuration(
                WKWebView::alloc(mtm),
                NSRect::ZERO,
                &configuration,
            );
            // WKWebView's default UA carries no Safari tail, so sites like
            // Google serve their legacy layouts to it. Send Safari's UA
            // shape — the version follows the OS major, as Safari's does.
            let os_version = NSProcessInfo::processInfo().operatingSystemVersion();
            let user_agent = NSString::from_str(&format!(
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/{major}.0 Safari/605.1.15",
                major = os_version.majorVersion,
            ));
            web_view.setCustomUserAgent(Some(&*user_agent));
            let delegate = TabNavDelegate::new(mtm, context);
            web_view.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
            Self { web_view, delegate }
        }
    }

    fn load(&self, url: &str) {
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
                self.web_view.loadRequest(&request);
            }
        }
    }
}

impl NativeComponent for TabWebView {
    fn view(&self) -> Retained<NSView> {
        Retained::into_super(self.web_view.clone())
    }

    fn set_prop(&mut self, name: &str, value: Option<&JsonValue>) {
        if name == "url" {
            if let Some(url) = value.and_then(|value| value.as_str()) {
                self.load(url);
            }
        }
    }

    fn command(&mut self, name: &str, args: &JsonValue) {
        // SAFETY: the web view outlives the call.
        unsafe {
            match name {
                "load" => {
                    if let Some(url) = args.get("url").and_then(|url| url.as_str()) {
                        self.load(url);
                    }
                }
                "back" => {
                    self.web_view.goBack();
                }
                "forward" => {
                    self.web_view.goForward();
                }
                "reload" => {
                    self.web_view.reload();
                }
                "stop" => {
                    self.web_view.stopLoading();
                }
                _ => {}
            }
        }
    }
}

/// Loads the extension at `path` (resolved against the working directory
/// when relative) into the shared controller. The WebKit initializer answers
/// through its completion handler on the main thread; this waits for it
/// without blocking the main thread.
pub async fn load_extension(path: String) -> Result<String, String> {
    let receiver = run_on_main_thread(move || {
        let (sender, receiver) = std::sync::mpsc::channel();
        let mtm = MainThreadMarker::new()
            .expect("run_on_main_thread runs on the platform's main thread");
        let resolved = resolve_path(&path);
        let url = NSURL::fileURLWithPath(&NSString::from_str(&resolved));
        let block: block2::RcBlock<dyn Fn(*mut WKWebExtension, *mut NSError)> =
            block2::RcBlock::new(move |extension: *mut WKWebExtension, error: *mut NSError| {
                let result = match unsafe { extension.as_ref() } {
                    Some(extension) => load_context(extension, mtm),
                    None => Err(unsafe { error.as_ref() }
                        .map(|error| error.localizedDescription().to_string())
                        .unwrap_or_else(|| format!("could not load {resolved}"))),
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

fn load_context(
    extension: &WKWebExtension,
    mtm: MainThreadMarker,
) -> Result<ExtensionInfo, String> {
    // SAFETY: the extension and context are alive for the calls.
    unsafe {
        let controller = shared_controller(mtm);
        let context = WKWebExtensionContext::contextForExtension(extension);
        context.setInspectable(true);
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
        let identifier = if name.to_lowercase().contains("bramble") {
            "bramble-extension-vault-stable".to_owned()
        } else if slug.is_empty() {
            "surffish-extension".to_owned()
        } else {
            slug
        };
        context.setUniqueIdentifier(&*NSString::from_str(&identifier));
        // WebKit asks before loading; grant what the extension declared, as
        // the Electron app's PoC does. A permission prompt arrives with the
        // controller delegate later.
        for permission in extension.requestedPermissions().iter() {
            context.setPermissionStatus_forPermission(
                WKWebExtensionContextPermissionStatus::GrantedExplicitly,
                &*permission,
            );
        }
        for pattern in extension.requestedPermissionMatchPatterns().iter() {
            context.setPermissionStatus_forMatchPattern(
                WKWebExtensionContextPermissionStatus::GrantedExplicitly,
                &*pattern,
            );
        }
        controller
            .loadExtensionContext_error(&context)
            .map_err(|error| error.localizedDescription().to_string())?;
        let info = ExtensionInfo { name, version };
        LOADED.lock().expect("loaded lock").push(info.clone());
        Ok(info)
    }
}

pub fn list_extensions() -> String {
    let loaded = LOADED.lock().expect("loaded lock");
    serde_json::to_string(&*loaded).unwrap_or_else(|_| "[]".to_owned())
}

/// Relative paths resolve against the working directory (`nsh run` from the
/// app's directory); absolute ones are used as they are.
fn resolve_path(path: &str) -> String {
    let candidate = std::path::Path::new(path);
    if candidate.is_absolute() {
        return path.to_owned();
    }
    if let Ok(cwd) = std::env::current_dir() {
        let joined = cwd.join(candidate);
        if joined.exists() {
            return joined.to_string_lossy().into_owned();
        }
    }
    path.to_owned()
}
