//! Adapts the NSH frame's single window and mounted tabs to WebKit.

use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    ptr::{self, NonNull},
    sync::atomic::{AtomicBool, Ordering},
};

use block2::{DynBlock, RcBlock};
use nsh_platform_macos::{
    ComponentContext,
    objc2::{
        ClassType, DefinedClass, MainThreadMarker, MainThreadOnly, Message, define_class, msg_send,
        rc::Retained,
        runtime::{AnyObject, NSObject, ProtocolObject},
    },
    objc2_app_kit::{
        NSAlert, NSAlertSecondButtonReturn, NSApplication, NSPopover, NSPopoverBehavior,
        NSPopoverDelegate, NSView,
    },
    objc2_foundation::{
        NSArray, NSDate, NSDictionary, NSError, NSLocalizedDescriptionKey, NSNotification,
        NSObjectProtocol, NSPoint, NSRect, NSRectEdge, NSSet, NSSize, NSString, NSTimer, NSURL,
        NSURLRequest,
    },
};
use objc2_web_kit::{
    WKUserScript, WKUserScriptInjectionTime,
    WKWebExtensionAction, WKWebExtensionContext, WKWebExtensionController,
    WKWebExtensionControllerDelegate,
    WKWebExtensionMatchPattern, WKWebExtensionMessagePort, WKWebExtensionPermission,
    WKWebExtensionTab, WKWebExtensionTabChangedProperties, WKWebExtensionTabConfiguration,
    WKWebExtensionWindow, WKWebView, WKWebViewConfiguration,
};
use serde_json::json;

pub const BRAMBLE_ID: &str = "bramble-extension-vault-stable";
type Window = ProtocolObject<dyn WKWebExtensionWindow>;
type Tab = ProtocolObject<dyn WKWebExtensionTab>;
type OpenCompletion = Box<dyn FnOnce(Option<&Tab>, *mut NSError)>;

thread_local! {
    static CONTROLLER: Retained<WKWebExtensionController> = make_controller();
    static DELEGATE: Retained<ControllerDelegate> = ControllerDelegate::new(main_thread());
    static WINDOW: Retained<BrowserWindow> = BrowserWindow::new(main_thread());
    static TABS: RefCell<Vec<Retained<BrowserTab>>> = const { RefCell::new(Vec::new()) };
    static ACTIVE: RefCell<Option<Retained<BrowserTab>>> = const { RefCell::new(None) };
    static HOST_TAB: RefCell<Option<Retained<BrowserTab>>> = const { RefCell::new(None) };
    static POPUP: RefCell<Option<Retained<NSPopover>>> = const { RefCell::new(None) };
    // WebKit asks for the popover asynchronously, after performActionForTab.
    static BUTTON_POSITIONS: RefCell<HashMap<String, (f64, f64)>> = RefCell::new(HashMap::new());
    static NEXT_REQUEST: Cell<u64> = const { Cell::new(1) };
    static OPEN_REQUESTS: RefCell<HashMap<u64, OpenCompletion>> = RefCell::new(HashMap::new());
}

fn main_thread() -> MainThreadMarker {
    MainThreadMarker::new().expect("WebKit runs on the main thread")
}

/// WebAuthn from an extension page: WebKit authorizes only an RP ID the
/// document's own origin covers, and an extension page's origin is its
/// `chrome-extension://` ID — so a page registering `rp.id = "bramble.sh"`
/// (Bramble's vault key) was refused. At document start, retry a refused
/// `create`/`get` without the relying-party ID, which WebKit then defaults
/// to the caller's domain.
const EXTENSION_WEBAUTHN_RELAX_JS: &str = r#"
(() => {
  const credentials = navigator.credentials;
  if (!credentials) return;
  const refused = (error) =>
    /RP ID|relying party/i.test(String(error && error.message ? error.message : error));
  const withoutRp = (options) => {
    if (!options || !options.publicKey || !options.publicKey.rp) return options;
    const publicKey = { ...options.publicKey };
    delete publicKey.rp.id;
    return { ...options, publicKey };
  };
  const retry = async (name, options) => {
    try {
      return await credentials[name].call(credentials, options);
    } catch (error) {
      if (!refused(error)) throw error;
      return await credentials[name].call(credentials, withoutRp(options));
    }
  };
  const create = credentials.create.bind(credentials);
  const get = credentials.get.bind(credentials);
  credentials.create = (options) => retry("create", options);
  credentials.get = (options) => retry("get", options);
})();
"#;

fn make_controller() -> Retained<WKWebExtensionController> {
    // WebKit holds its delegate weakly. The main-thread DELEGATE owns it.
    unsafe {
        let mtm = main_thread();
        let controller = WKWebExtensionController::new(mtm);
        // The controller's own configuration carries the extension
        // pages' web configuration: give its user content controller the
        // document-start WebAuthn retry script. Mutating it in place
        // avoids the configuration's copy-on-set path, which traps on
        // this SDK.
        let configuration = controller.configuration();
        let web_configuration = configuration.webViewConfiguration();
        let scripts = web_configuration.userContentController();
        let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly(
            WKUserScript::alloc(mtm),
            &NSString::from_str(EXTENSION_WEBAUTHN_RELAX_JS),
            WKUserScriptInjectionTime::AtDocumentStart,
            false,
        );
        scripts.addUserScript(&script);
        DELEGATE
            .with(|delegate| controller.setDelegate(Some(ProtocolObject::from_ref(&**delegate))));
        controller
    }
}

pub fn controller() -> Retained<WKWebExtensionController> {
    CONTROLLER.with(Clone::clone)
}

fn window() -> Retained<Window> {
    WINDOW.with(|window| ProtocolObject::from_retained(window.clone()))
}

pub fn open_tab(web_view: &WKWebView, frame: ComponentContext) -> Retained<BrowserTab> {
    let tab = BrowserTab::new(
        main_thread(),
        TabState {
            web_view: web_view.retain(),
            frame: Some(frame),
        },
    );
    TABS.with(|tabs| tabs.borrow_mut().push(tab.clone()));
    let protocol_tab = ProtocolObject::from_ref(&*tab);
    unsafe { controller().didOpenTab(protocol_tab) };
    tab
}

pub fn acknowledge_open(request: u64, tab: &BrowserTab) {
    finish_open(
        request,
        Some(ProtocolObject::from_ref(tab)),
        ptr::null_mut(),
    );
}

pub fn next_request() -> u64 {
    NEXT_REQUEST.with(|next| {
        let id = next.get();
        next.set(id + 1);
        id
    })
}

pub fn tab_navigated(web_view: &WKWebView) {
    let tab = TABS.with(|tabs| {
        tabs.borrow()
            .iter()
            .find(|tab| ptr::eq(&*tab.ivars().web_view, web_view))
            .cloned()
    });
    if let Some(tab) = tab {
        unsafe {
            controller().didChangeTabProperties_forTab(
                WKWebExtensionTabChangedProperties::URL
                    | WKWebExtensionTabChangedProperties::Title
                    | WKWebExtensionTabChangedProperties::Loading,
                ProtocolObject::from_ref(&*tab),
            );
        }
    }
}

pub fn activate_tab(tab: &BrowserTab) {
    let previous = ACTIVE.with(|active| active.replace(Some(tab.retain())));
    if previous
        .as_deref()
        .is_some_and(|previous| ptr::eq(previous, tab))
    {
        return;
    }
    close_popup();
    unsafe {
        controller().didActivateTab_previousActiveTab(
            ProtocolObject::from_ref(tab),
            previous.as_deref().map(ProtocolObject::from_ref),
        );
    }
}

pub fn close_tab(tab: &BrowserTab) {
    TABS.with(|tabs| tabs.borrow_mut().retain(|entry| !ptr::eq(&**entry, tab)));
    let was_active = ACTIVE.with(|active| {
        if active
            .borrow()
            .as_deref()
            .is_some_and(|active| ptr::eq(active, tab))
        {
            active.replace(None);
            true
        } else {
            false
        }
    });
    if was_active {
        close_popup();
    }
    unsafe { controller().didCloseTab_windowIsClosing(ProtocolObject::from_ref(tab), false) };
}

fn context_for_identifier(identifier: &str) -> Option<Retained<WKWebExtensionContext>> {
    unsafe {
        controller()
            .extensionContexts()
            .iter()
            .find(|context| context.uniqueIdentifier().to_string() == identifier)
            .map(|context| context.clone())
    }
}

/// The loaded extension context for `identifier`, if any.
pub fn context_exists(identifier: &str) -> bool {
    context_for_identifier(identifier).is_some()
}

/// A tab bound to a hidden WKWebView inside the window, created on
/// first use. It exists only so extension actions pressed before any
/// web tab has been mounted (a fresh New Tab launch) still have a
/// tab to act on and a view to anchor a popup to.
/// Give the host view real bounds inside the window (full-size but
/// behind the surface view, so it never draws). A 1×1 or windowless
/// view sizes extension popovers to nothing, so popups refuse it.
/// Bring the host view to the front of the window so a popover can
/// present from it (showRelativeToRect refuses occluded views).
fn raise_host_view(web_view: &WKWebView) {
    let Some(window) = NSApplication::sharedApplication(main_thread())
        .windows()
        .firstObject()
    else {
        return;
    };
    let Some(content) = window.contentView() else {
        return;
    };
    // Frame the host view to the surface view's pane (below the
    // toolbar), not the whole window: its top edge must sit inside
    // the window or showRelativeToRect places the popover entirely
    // off-screen and refuses (shown=false).
    let pane_frame = content
        .subviews()
        .iter()
        .find(|view| !ptr::eq(&**view, web_view as *const WKWebView as *const NSView))
        .map(|view| view.frame())
        .unwrap_or_else(|| content.bounds());
    web_view.setFrame(pane_frame);
    content.addSubview(web_view);
}

/// Lower the host view back behind the surface view shortly after a
/// popover anchored to it has been presented. Only z-order changes;
/// the popover lives in its own window and stays open.
fn schedule_lower_host_view(web_view: Retained<WKWebView>) {
    let timer: RcBlock<dyn Fn(NonNull<NSTimer>)> = RcBlock::new(move |_| {
        if let Some(window) = NSApplication::sharedApplication(main_thread())
            .windows()
            .firstObject()
        {
            if let Some(content) = window.contentView() {
                content.addSubview_positioned_relativeTo(
                    &web_view,
                    objc2_app_kit::NSWindowOrderingMode::Below,
                    None,
                );
            }
        }
    });
    unsafe { NSTimer::scheduledTimerWithTimeInterval_repeats_block(0.25, false, &timer) };
}

fn attach_host_view(web_view: &WKWebView) {
    let Some(window) = NSApplication::sharedApplication(main_thread())
        .windows()
        .firstObject()
    else {
        return;
    };
    let Some(content) = window.contentView() else {
        return;
    };
    let bounds = content.bounds();
    unsafe {
        web_view.setFrame(bounds);
        let already_child = web_view
            .superview()
            .as_deref()
            .is_some_and(|parent| ptr::eq(parent, &*content));
        if !already_child {
            content.addSubview_positioned_relativeTo(
                web_view,
                objc2_app_kit::NSWindowOrderingMode::Below,
                None,
            );
        }
    }
}

fn host_tab() -> Retained<BrowserTab> {
    if let Some(tab) = HOST_TAB.with(|host| host.borrow().clone()) {
        // A host tab created before any window existed is a cached
        // 0×0 view no window ever adopted; re-attach it instead of
        // anchoring popups to a view that can never present one.
        let view = tab.ivars().web_view.clone();
        if MainThreadMarker::new().is_some()
            && (view.window().is_none() || view.bounds().size.width <= 0.0)
        {
            attach_host_view(&view);
        }
        return tab;
    }
    let Some(mtm) = MainThreadMarker::new() else {
        return HOST_TAB.with(|host| host.borrow().clone()).expect("host tab off the main thread");
    };
    let configuration = unsafe { WKWebViewConfiguration::new(mtm) };
    let web_view = unsafe {
        WKWebView::initWithFrame_configuration(
            WKWebView::alloc(mtm),
            NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(0.0, 0.0)),
            &configuration,
        )
    };
    // Transparent, so raising it to the front for a popup anchor
    // does not cover the app with a blank page.
    let _: () = unsafe { msg_send![&*web_view, setOpaque: false] };
    attach_host_view(&web_view);
    // A committed navigation makes the view a first-class anchor
    // for popovers, where a never-loaded one is refused. Load a real
    // about:blank request like a TabWeb, not a loadHTMLString.
    unsafe {
        if let Some(ns_url) = NSURL::URLWithString(&*NSString::from_str("about:blank")) {
            let request = NSURLRequest::requestWithURL(&ns_url);
            web_view.loadRequest(&request);
        }
    };
    let tab = BrowserTab::new(
        mtm,
        TabState {
            web_view,
            frame: None,
        },
    );
    HOST_TAB.with(|host| host.replace(Some(tab.clone())));
    // Register with WebKit like a real tab (but never activate it):
    // unregistered, tabsForWebExtensionContext never reports it, so
    // a popup's tabs.create() fails on a fresh launch.
    TABS.with(|tabs| tabs.borrow_mut().push(tab.clone()));
    unsafe { controller().didOpenTab(ProtocolObject::from_ref(&*tab)) };
    tab
}

/// Whether a web view can actually anchor a popover: windowed,
/// positive-width, and neither the view nor any ancestor hidden
/// (a background tab's pane is display:none, which leaves its view
/// windowed and full-size but hidden up the superview chain).
fn view_is_visible(view: &WKWebView) -> bool {
    if view.window().is_none() || view.bounds().size.width <= 0.0 || view.isHidden() {
        return false;
    }
    let mut ancestor = unsafe { view.superview() };
    while let Some(parent) = ancestor {
        if parent.isHidden() {
            return false;
        }
        ancestor = unsafe { parent.superview() };
    }
    true
}

/// Perform an extension's action (its toolbar-button press), preferring
/// the active tab and then any known tab, falling back to the host tab,
/// so a press from a page with no TabWeb of its own (the New Tab page)
/// still acts on a real tab.
pub fn perform_action(identifier: &str, position: Option<(f64, f64)>) {
    // Page commands run on the main thread; without it, WebKit's
    // controller cannot be touched safely, so the press is a no-op.
    if MainThreadMarker::new().is_none() {
        return;
    }
    if let Some(context) = context_for_identifier(identifier) {
        // Prefer the active tab; on a page with no web view of its own
        // (the New Tab page), fall back to the first real tab (skipping
        // the host tab, which may already be registered first), then
        // to the host tab itself.
        // A tab whose view is hidden or windowless (e.g. a background
        // tab while the New Tab page is active) cannot anchor a popup,
        // so only consider tabs with a real, windowed view; fall back
        // to the host tab when none qualifies.
        let is_visible = |entry: &BrowserTab| view_is_visible(&entry.ivars().web_view);
        let known = ACTIVE
            .with(|active| active.borrow().clone())
            .filter(|entry| is_visible(entry));
        let known = known.or_else(|| {
            let host = HOST_TAB.with(|host| host.borrow().clone());
            TABS.with(|tabs| {
                tabs.borrow()
                    .iter()
                    .find(|entry| {
                        is_visible(entry)
                            && host
                                .as_deref()
                                .is_none_or(|host| !ptr::eq(host, &***entry))
                    })
                    .cloned()
            })
        });
        let known = known.unwrap_or_else(|| {
            // Activate the host tab so WebKit treats it as the active
            // tab for the action's popup; an unactivated tab's
            // popupPopover() presents but showRelativeToRect refuses.
            let host = host_tab();
            activate_tab(&host);
            host
        });
        BUTTON_POSITIONS.with_borrow_mut(|positions| {
            positions.remove(identifier);
            if let Some(point) = position {
                positions.insert(identifier.to_owned(), point);
            }
        });
        unsafe {
            context.performActionForTab(Some(ProtocolObject::from_ref(&*known)));
        }
    }
}

/// Unload an extension's context by identifier.
pub fn unload_extension(identifier: &str) -> Result<(), String> {
    let Some(context) = context_for_identifier(identifier) else {
        return Err(format!("extension {identifier} is not loaded"));
    };
    if identifier == BRAMBLE_ID {
        forget_bramble();
    }
    unsafe { controller().unloadExtensionContext_error(&context) }
        .map_err(|error| super::extension_error_message(&error, "WebKit could not unload the extension"))?;
    super::bramble_local::unload(&context);
    Ok(())
}

/// The extension's options page URL, if its manifest declares one.
pub fn options_page_url(identifier: &str) -> Option<String> {
    context_for_identifier(identifier)
        .and_then(|context| unsafe { context.optionsPageURL() })
        .and_then(|url| url.absoluteString())
        .map(|url| url.to_string())
}

fn close_popup() {
    let popup = POPUP.with(|popup| popup.take());
    if let Some(popover) = popup {
        popover.close();
    }
    POPUP_ACTIVE.store(false, Ordering::SeqCst);
}

/// Whether a popup popover is on screen right now (a transient popover
/// reports `shown` false once it dismisses), for the frame's cleanup of
/// the blank tab it materialised as the popover's anchor.
pub fn popup_shown() -> bool {
    // The flag, not the popover's TLS: module calls arrive on whatever
    // thread the runtime asks them on, and the popover lives on main.
    POPUP_ACTIVE.load(Ordering::SeqCst)
}

static POPUP_ACTIVE: AtomicBool = AtomicBool::new(false);

define_class!(
    /// Clears the popup flag when the transient popover dismisses.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "SurffishExtensionPopupCloser"]
    struct PopupCloseDelegate;

    unsafe impl NSObjectProtocol for PopupCloseDelegate {}

    unsafe impl NSPopoverDelegate for PopupCloseDelegate {
        #[unsafe(method(popoverDidClose:))]
        fn popover_did_close(&self, _notification: &NSNotification) {
            POPUP_ACTIVE.store(false, Ordering::SeqCst);
        }
    }
);

impl PopupCloseDelegate {
    fn new(mtm: MainThreadMarker) -> Retained<Self> {
        unsafe { msg_send![super(Self::alloc(mtm).set_ivars(())), init] }
    }
}

thread_local! {
    static POPUP_DELEGATE: RefCell<Option<Retained<PopupCloseDelegate>>> =
        const { RefCell::new(None) };
}

/// Temporarily prevent the transient extension popover from auto-closing
/// while a system Touch ID sheet steals focus from the popup.
pub(super) fn set_popup_pinned(pinned: bool) {
    POPUP.with(|popup| {
        if let Some(popover) = popup.borrow().as_ref() {
            popover.setBehavior(if pinned {
                NSPopoverBehavior::ApplicationDefined
            } else {
                NSPopoverBehavior::Transient
            });
        }
    });
}

fn find_web_view(view: &NSView) -> Option<Retained<WKWebView>> {
    if view.isKindOfClass(WKWebView::class()) {
        // SAFETY: isKindOfClass checked the dynamic type.
        return Some(unsafe { (&*(view as *const NSView as *const WKWebView)).retain() });
    }
    view.subviews().iter().find_map(|child| find_web_view(&child))
}

#[path = "bramble_unlock.rs"]
mod quick_unlock;
pub use quick_unlock::{bramble_unlock, forget_bramble};

pub(super) struct TabState {
    web_view: Retained<WKWebView>,
    /// The owning TabWeb's frame, for `openTab` events. The host tab
    /// has none (it exists only to anchor extension actions).
    frame: Option<ComponentContext>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "SurffishExtensionTab"]
    #[ivars = TabState]
    pub(super) struct BrowserTab;

    unsafe impl NSObjectProtocol for BrowserTab {}

    unsafe impl WKWebExtensionTab for BrowserTab {
        #[unsafe(method_id(windowForWebExtensionContext:))]
        fn browser_window(&self, _context: &WKWebExtensionContext) -> Option<Retained<Window>> {
            Some(window())
        }

        #[unsafe(method_id(webViewForWebExtensionContext:))]
        fn web_view(&self, _context: &WKWebExtensionContext) -> Option<Retained<WKWebView>> {
            Some(self.ivars().web_view.clone())
        }
    }
);

impl BrowserTab {
    fn new(mtm: MainThreadMarker, state: TabState) -> Retained<Self> {
        unsafe { msg_send![super(Self::alloc(mtm).set_ivars(state)), init] }
    }
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "SurffishExtensionWindow"]
    struct BrowserWindow;

    unsafe impl NSObjectProtocol for BrowserWindow {}

    unsafe impl WKWebExtensionWindow for BrowserWindow {
        #[unsafe(method_id(tabsForWebExtensionContext:))]
        fn tabs(&self, _context: &WKWebExtensionContext) -> Retained<NSArray<Tab>> {
            TABS.with(|tabs| {
                let tabs: Vec<_> = tabs
                    .borrow()
                    .iter()
                    .cloned()
                    .map(ProtocolObject::from_retained)
                    .collect();
                NSArray::from_retained_slice(&tabs)
            })
        }

        #[unsafe(method_id(activeTabForWebExtensionContext:))]
        fn active(&self, _context: &WKWebExtensionContext) -> Option<Retained<Tab>> {
            ACTIVE.with(|tab| tab.borrow().clone().map(ProtocolObject::from_retained))
        }
    }
);

impl BrowserWindow {
    fn new(mtm: MainThreadMarker) -> Retained<Self> {
        unsafe { msg_send![super(Self::alloc(mtm).set_ivars(())), init] }
    }
}

fn extension_error(message: &str) -> Retained<NSError> {
    let description = NSString::from_str(message);
    let info = NSDictionary::from_slices(
        &[unsafe { NSLocalizedDescriptionKey }],
        &[description.as_ref()],
    );
    unsafe {
        NSError::errorWithDomain_code_userInfo(
            &NSString::from_str("Surffish.WebExtensions"),
            1,
            Some(&info),
        )
    }
}

fn finish_open(request: u64, tab: Option<&Tab>, error: *mut NSError) {
    let completion = OPEN_REQUESTS.with(|requests| requests.borrow_mut().remove(&request));
    if let Some(completion) = completion {
        completion(tab, error);
    }
}

fn request_tab(
    url: Option<&NSURL>,
    active: bool,
    context: &WKWebExtensionContext,
    completion: OpenCompletion,
) {
    let frame = ACTIVE
        .with(|tab| tab.borrow().as_ref().and_then(|tab| tab.ivars().frame.clone()));
    let Some(frame) = frame else {
        let error = extension_error("The browser has no active tab");
        completion(None, Retained::as_ptr(&error).cast_mut());
        return;
    };
    let target = url
        .and_then(|url| url.absoluteString())
        .map(|url| url.to_string());
    if let Some(url) = url {
        let scheme = url.scheme().map(|scheme| scheme.to_string());
        let own_page = unsafe { controller().extensionContextForURL(url) }
            .as_deref()
            .is_some_and(|owner| ptr::eq(owner, context));
        if !own_page
            && !matches!(scheme.as_deref(), Some("http" | "https"))
            && target.as_deref() != Some("about:blank")
        {
            let error = extension_error("Unsupported extension tab URL");
            completion(None, Retained::as_ptr(&error).cast_mut());
            return;
        }
    }
    close_popup();
    let request = next_request();
    OPEN_REQUESTS.with(|requests| requests.borrow_mut().insert(request, completion));
    let timeout: RcBlock<dyn Fn(NonNull<NSTimer>)> = RcBlock::new(move |_| {
        let error = extension_error("The frame did not open the requested tab");
        finish_open(request, None, Retained::as_ptr(&error).cast_mut());
    });
    unsafe { NSTimer::scheduledTimerWithTimeInterval_repeats_block(10.0, false, &timeout) };
    frame.emit("openTab", json!({ "request": request, "url": target.as_deref().unwrap_or("about:blank"), "active": active }));
}

fn confirm_access(context: &WKWebExtensionContext, kind: &str, mut items: Vec<String>) -> bool {
    items.sort_unstable();
    let name = unsafe { context.webExtension().displayName() }
        .map(|name| name.to_string())
        .unwrap_or_else(|| "Extension".to_owned());
    let alert = NSAlert::new(main_thread());
    alert.setMessageText(&NSString::from_str(&format!("{name} requests {kind}")));
    alert.setInformativeText(&NSString::from_str(&items.join("\n")));
    alert.addButtonWithTitle(&NSString::from_str("Don't Allow"));
    alert.addButtonWithTitle(&NSString::from_str("Allow"));
    alert.runModal() == NSAlertSecondButtonReturn
}

fn answer_permission<T: Message>(
    allowed: bool,
    requested: &NSSet<T>,
    completion: &DynBlock<dyn Fn(NonNull<NSSet<T>>, *mut NSDate)>,
) {
    let empty = NSSet::new();
    completion.call((
        NonNull::from(if allowed { requested } else { &*empty }),
        ptr::null_mut(),
    ));
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "SurffishExtensionControllerDelegate"]
    struct ControllerDelegate;

    unsafe impl NSObjectProtocol for ControllerDelegate {}

    unsafe impl WKWebExtensionControllerDelegate for ControllerDelegate {
        #[unsafe(method_id(webExtensionController:openWindowsForExtensionContext:))]
        fn open_windows(
            &self,
            _controller: &WKWebExtensionController,
            _context: &WKWebExtensionContext,
        ) -> Retained<NSArray<Window>> {
            NSArray::from_retained_slice(&[window()])
        }

        #[unsafe(method_id(webExtensionController:focusedWindowForExtensionContext:))]
        fn focused_window(
            &self,
            _controller: &WKWebExtensionController,
            _context: &WKWebExtensionContext,
        ) -> Option<Retained<Window>> {
            Some(window())
        }

        #[unsafe(method(webExtensionController:presentPopupForAction:forExtensionContext:completionHandler:))]
        fn present_popup(
            &self,
            _controller: &WKWebExtensionController,
            action: &WKWebExtensionAction,
            context: &WKWebExtensionContext,
            completion: &DynBlock<dyn Fn(*mut NSError)>,
        ) {
            // Anchor to a real WKWebView: popovers refuse to present
            // from transparent, display:none, occluded, or plain
            // NSView anchors (verified: shown=false). Scan like
            // `perform_action`: the active tab, then the first
            // non-host tab in TABS, then the host tab. The TABS scan
            // is required because ACTIVE can still point at a
            // background web tab (0x0 and hidden) while the New Tab
            // page — which has no TabWeb — is showing. The host tab's
            // view sits *below* the surface view, so it is raised to
            // the front for presentation and lowered again shortly
            // after (it is opaque=false, so it shows through).
            let anchor: Option<Retained<WKWebView>> = ACTIVE
                .with(|tab| tab.borrow().as_ref().map(|tab| tab.ivars().web_view.clone()))
                .filter(|view| view_is_visible(view))
                .or_else(|| {
                    let host = HOST_TAB.with(|host| host.borrow().clone());
                    TABS.with(|tabs| {
                        tabs.borrow()
                            .iter()
                            .find(|entry| {
                                view_is_visible(&entry.ivars().web_view)
                                    && host
                                        .as_deref()
                                        .is_none_or(|host| !ptr::eq(host, &***entry))
                            })
                            .map(|entry| entry.ivars().web_view.clone())
                    })
                })
                .or_else(|| {
                    let host_view = HOST_TAB
                        .with(|host| host.borrow().clone())
                        .and_then(|host| {
                            let view = host.ivars().web_view.clone();
                            view_is_visible(&view).then_some(view)
                        });
                    host_view.or_else(|| {
                        MainThreadMarker::new().is_some().then(|| {
                            let host = host_tab();
                            activate_tab(&host);
                            host.ivars().web_view.clone()
                        })
                    })
                });
            let result = anchor.and_then(|view| {
                close_popup();
                unsafe { action.popupPopover() }.map(|popover| (view, popover))
            });
            if let Some((anchor, popover)) = result {
                // The anchor may be the host view via any branch
                // (perform_action activates it on fallback), so test
                // by pointer rather than by which branch picked it.
                let anchor_is_host = HOST_TAB
                    .with(|host| host.borrow().clone())
                    .is_some_and(|host| ptr::eq(&*host.ivars().web_view, &*anchor));
                if anchor_is_host {
                    raise_host_view(&anchor);
                }
                let bounds = anchor.bounds();
                let id = unsafe { context.uniqueIdentifier() }.to_string();
                let button = BUTTON_POSITIONS.with_borrow_mut(|positions| positions.remove(&id));
                // NSH measures from the surface's top left. Convert the button's
                // bottom centre into the actual WKWebView, including sidebar offsets.
                let point = button.and_then(|(x, y)| {
                    let content = anchor.window()?.contentView()?;
                    let frame = content.bounds();
                    let y = if content.isFlipped() { y } else { frame.size.height - y };
                    let point = NSPoint::new(frame.origin.x + x, frame.origin.y + y);
                    Some(anchor.convertPoint_fromView(point, Some(&content)))
                });
                // A page begins below the toolbar. Keep the anchor inside the
                // visible view and let AppKit fit the popover to the screen.
                let width = (bounds.size.width - 1.0).max(0.0);
                let height = (bounds.size.height - 1.0).max(0.0);
                let x = point.map_or(width - 90.0, |p| p.x - bounds.origin.x);
                let inset = if anchor_is_host { 37.0 } else { 0.0 };
                let (top, edge) = if anchor.isFlipped() {
                    (inset, NSRectEdge::MaxY)
                } else {
                    (height - inset, NSRectEdge::MinY)
                };
                let y = point.map_or(top, |p| p.y - bounds.origin.y);
                let rect = NSRect::new(
                    NSPoint::new(
                        bounds.origin.x + x.clamp(0.0, width),
                        bounds.origin.y + y.clamp(0.0, height),
                    ),
                    NSSize::new(1.0, 1.0),
                );
                popover.setBehavior(NSPopoverBehavior::Transient);
                // The delegate clears the popup flag when the transient
                // popover dismisses; this thread's TLS holds it alive.
                let closer = PopupCloseDelegate::new(main_thread());
                let closer_proto = ProtocolObject::from_retained(closer.clone());
                popover.setDelegate(Some(&closer_proto));
                POPUP_DELEGATE.with(|held| *held.borrow_mut() = Some(closer));
                popover.showRelativeToRect_ofView_preferredEdge(rect, &anchor, edge);
                POPUP_ACTIVE.store(true, Ordering::SeqCst);
                if anchor_is_host {
                    schedule_lower_host_view(anchor.clone());
                }
                POPUP.with(|popup| popup.replace(Some(popover)));
                completion.call((ptr::null_mut(),));
            } else {
                let error = extension_error("There is no popup or visible tab to anchor it to");
                eprintln!(
                    "[extensions] popup failed for {}: {}",
                    unsafe { context.uniqueIdentifier() },
                    error.localizedDescription()
                );
                completion.call((Retained::as_ptr(&error).cast_mut(),));
            }
        }

        #[unsafe(method(webExtensionController:openNewTabUsingConfiguration:forExtensionContext:completionHandler:))]
        fn open_new_tab(
            &self,
            _controller: &WKWebExtensionController,
            configuration: &WKWebExtensionTabConfiguration,
            context: &WKWebExtensionContext,
            completion: &DynBlock<dyn Fn(*mut Tab, *mut NSError)>,
        ) {
            let completion = completion.copy();
            let url = unsafe { configuration.url() };
            request_tab(
                url.as_deref(),
                unsafe { configuration.shouldBeActive() },
                context,
                Box::new(move |tab, error| {
                    completion.call((
                        tab.map_or(ptr::null_mut(), |tab| ptr::from_ref(tab).cast_mut()),
                        error,
                    ))
                }),
            );
        }

        #[unsafe(method(webExtensionController:openOptionsPageForExtensionContext:completionHandler:))]
        fn open_options(
            &self,
            _controller: &WKWebExtensionController,
            context: &WKWebExtensionContext,
            completion: &DynBlock<dyn Fn(*mut NSError)>,
        ) {
            let Some(url) = (unsafe { context.optionsPageURL() }) else {
                let error = extension_error("This extension has no options page");
                completion.call((Retained::as_ptr(&error).cast_mut(),));
                return;
            };
            let completion = completion.copy();
            request_tab(
                Some(&url),
                true,
                context,
                Box::new(move |_, error| completion.call((error,))),
            );
        }

        #[unsafe(method(webExtensionController:promptForPermissions:inTab:forExtensionContext:completionHandler:))]
        fn prompt_permissions(
            &self,
            _controller: &WKWebExtensionController,
            permissions: &NSSet<WKWebExtensionPermission>,
            _tab: Option<&Tab>,
            context: &WKWebExtensionContext,
            completion: &DynBlock<dyn Fn(NonNull<NSSet<WKWebExtensionPermission>>, *mut NSDate)>,
        ) {
            let allowed = confirm_access(
                context,
                "permissions",
                permissions.iter().map(|value| value.to_string()).collect(),
            );
            answer_permission(allowed, permissions, completion);
        }

        #[unsafe(method(webExtensionController:promptForPermissionToAccessURLs:inTab:forExtensionContext:completionHandler:))]
        fn prompt_urls(
            &self,
            _controller: &WKWebExtensionController,
            urls: &NSSet<NSURL>,
            _tab: Option<&Tab>,
            context: &WKWebExtensionContext,
            completion: &DynBlock<dyn Fn(NonNull<NSSet<NSURL>>, *mut NSDate)>,
        ) {
            let allowed = confirm_access(
                context,
                "access to URLs",
                urls.iter()
                    .filter_map(|url| url.absoluteString())
                    .map(|url| url.to_string())
                    .collect(),
            );
            answer_permission(allowed, urls, completion);
        }

        #[unsafe(method(webExtensionController:promptForPermissionMatchPatterns:inTab:forExtensionContext:completionHandler:))]
        fn prompt_patterns(
            &self,
            _controller: &WKWebExtensionController,
            patterns: &NSSet<WKWebExtensionMatchPattern>,
            _tab: Option<&Tab>,
            context: &WKWebExtensionContext,
            completion: &DynBlock<dyn Fn(NonNull<NSSet<WKWebExtensionMatchPattern>>, *mut NSDate)>,
        ) {
            let allowed = confirm_access(
                context,
                "access to sites",
                patterns
                    .iter()
                    .map(|pattern| unsafe { pattern.string() }.to_string())
                    .collect(),
            );
            answer_permission(allowed, patterns, completion);
        }

        #[unsafe(method(webExtensionController:sendMessage:toApplicationWithIdentifier:forExtensionContext:replyHandler:))]
        fn native_message(
            &self,
            _controller: &WKWebExtensionController,
            message: &AnyObject,
            application: Option<&NSString>,
            context: &WKWebExtensionContext,
            reply: &DynBlock<dyn Fn(*mut AnyObject, *mut NSError)>,
        ) {
            if super::bramble_local::handle(application, context, message, reply) {
                return;
            }
            let error = extension_error("Surffish NSH does not host native messaging applications");
            reply.call((ptr::null_mut(), Retained::as_ptr(&error).cast_mut()));
        }

        #[unsafe(method(webExtensionController:connectUsingMessagePort:forExtensionContext:completionHandler:))]
        fn native_port(
            &self,
            _controller: &WKWebExtensionController,
            _port: &WKWebExtensionMessagePort,
            _context: &WKWebExtensionContext,
            completion: &DynBlock<dyn Fn(*mut NSError)>,
        ) {
            let error = extension_error("Surffish NSH does not host native messaging applications");
            completion.call((Retained::as_ptr(&error).cast_mut(),));
        }
    }
);

impl ControllerDelegate {
    fn new(mtm: MainThreadMarker) -> Retained<Self> {
        unsafe { msg_send![super(Self::alloc(mtm).set_ivars(())), init] }
    }
}
