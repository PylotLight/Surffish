//! Adapts the NSH frame's single window and mounted tabs to WebKit.

use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    ptr::{self, NonNull},
};

use block2::{DynBlock, RcBlock};
use nsh_platform_macos::{
    ComponentContext,
    objc2::{
        ClassType, DefinedClass, MainThreadMarker, MainThreadOnly, Message, define_class, msg_send,
        rc::Retained,
        runtime::{AnyObject, NSObject, ProtocolObject},
    },
    objc2_app_kit::{NSAlert, NSAlertSecondButtonReturn, NSPopover, NSPopoverBehavior, NSView},
    objc2_foundation::{
        NSArray, NSDate, NSDictionary, NSError, NSLocalizedDescriptionKey, NSObjectProtocol,
        NSPoint, NSRect, NSRectEdge, NSSet, NSSize, NSString, NSTimer, NSURL,
    },
};
use objc2_web_kit::{
    WKWebExtensionAction, WKWebExtensionContext, WKWebExtensionController,
    WKWebExtensionControllerDelegate, WKWebExtensionMatchPattern, WKWebExtensionMessagePort,
    WKWebExtensionPermission, WKWebExtensionTab, WKWebExtensionTabChangedProperties,
    WKWebExtensionTabConfiguration, WKWebExtensionWindow, WKWebView,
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
    static POPUP: RefCell<Option<Retained<NSPopover>>> = const { RefCell::new(None) };
    static NEXT_REQUEST: Cell<u64> = const { Cell::new(1) };
    static OPEN_REQUESTS: RefCell<HashMap<u64, OpenCompletion>> = RefCell::new(HashMap::new());
}

fn main_thread() -> MainThreadMarker {
    MainThreadMarker::new().expect("WebKit runs on the main thread")
}

fn make_controller() -> Retained<WKWebExtensionController> {
    // WebKit holds its delegate weakly. The main-thread DELEGATE owns it.
    unsafe {
        let controller = WKWebExtensionController::new(main_thread());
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
            frame,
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

pub fn perform_bramble_action(tab: &BrowserTab) {
    let controller = controller();
    unsafe {
        if let Some(context) = controller
            .extensionContexts()
            .iter()
            .find(|context| context.uniqueIdentifier().to_string() == BRAMBLE_ID)
        {
            context.performActionForTab(Some(ProtocolObject::from_ref(tab)));
        }
    }
}

fn close_popup() {
    let popup = POPUP.with(|popup| popup.take());
    if let Some(popover) = popup {
        popover.close();
    }
}

fn find_web_view(view: &NSView) -> Option<Retained<WKWebView>> {
    if view.isKindOfClass(WKWebView::class()) {
        // SAFETY: isKindOfClass checked the dynamic type.
        return Some(unsafe { (&*(view as *const NSView as *const WKWebView)).retain() });
    }
    view.subviews().iter().find_map(|child| find_web_view(&child))
}

async fn popup_script(script: String) -> Result<Option<String>, String> {
    let receiver = nsh_core::prelude::run_on_main_thread(move || {
        let (sender, receiver) = tokio::sync::oneshot::channel();
        let view = POPUP.with(|popup| {
            popup.borrow().as_ref().filter(|popup| popup.isShown())
                .and_then(|popup| popup.contentViewController())
                .and_then(|controller| find_web_view(&controller.view()))
        });
        if let Some(view) = view {
            let sender = RefCell::new(Some(sender));
            let block: RcBlock<dyn Fn(*mut AnyObject, *mut NSError)> = RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
                if let Some(sender) = sender.borrow_mut().take() {
                    let answer = if !error.is_null() { None } else { Some(super::js_string(value)) };
                    let _ = sender.send(answer);
                }
            });
            unsafe { view.evaluateJavaScript_completionHandler(&NSString::from_str(&script), Some(&block)) };
        } else {
            let _ = sender.send(None);
        }
        receiver
    }).await.map_err(|error| error.to_string())?;
    tokio::time::timeout(std::time::Duration::from_secs(3), receiver).await
        .map_err(|_| "Bramble popup evaluation timed out".to_owned())?
        .map_err(|_| "Bramble popup evaluation was cancelled".to_owned())
}

pub async fn bramble_fill(secret: String) -> Result<String, String> {
    let secret = serde_json::to_string(&secret).map_err(|error| error.to_string())?;
    let script = format!(r#"JSON.stringify((() => {{
      const secret = {secret};
      const input = Array.from(document.querySelectorAll('input[name="masterPassword"]')).find(e => e.isConnected && e.form);
      if (!input || input.disabled || input.readOnly) return {{filled:false}};
      const form = input.form;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, secret);
      input.dispatchEvent(new Event('input', {{bubbles:true}}));
      input.dispatchEvent(new Event('change', {{bubbles:true}}));
      const submit = form.querySelector('button[type="submit"], input[type="submit"]');
      if (submit && submit.disabled) return {{filled:false}};
      if (form.requestSubmit) form.requestSubmit(submit || undefined); else form.submit();
      return {{filled:true}};
    }})())"#);
    for attempt in 0..11 {
        if let Some(result) = popup_script(script.clone()).await? {
            if serde_json::from_str::<serde_json::Value>(&result).ok()
                .and_then(|value| value.get("filled").and_then(|v| v.as_bool())) == Some(true) {
                return Ok(result);
            }
        }
        if attempt < 10 { tokio::time::sleep(std::time::Duration::from_millis(150)).await; }
    }
    Ok("{\"filled\":false}".to_owned())
}

pub async fn bramble_capture() -> Result<String, String> {
    let script = r#"JSON.stringify((() => {
      const state = globalThis.__surffishQuickUnlockCapture || (globalThis.__surffishQuickUnlockCapture = {value:null, active:false, installed:false});
      state.active = true;
      if (!state.installed) {
        state.installed = true;
        document.addEventListener('submit', event => {
          if (!state.active) return;
          const form = event.target;
          if (!form || typeof form.querySelectorAll !== 'function') return;
          const fields = form.querySelectorAll('input[type="password"], input[name="masterPassword"]');
          if (fields.length !== 1 || fields[0].name !== 'masterPassword') return;
          const value = fields[0].value;
          if (typeof value === 'string' && value) state.value = value;
        }, true);
      }
      return true;
    })())"#;
    Ok(popup_script(script.to_owned()).await?.unwrap_or_else(|| "false".to_owned()))
}

pub async fn bramble_captured() -> Result<String, String> {
    let script = r#"JSON.stringify((() => {
      const state = globalThis.__surffishQuickUnlockCapture;
      if (!state || typeof state.value !== 'string') return null;
      const value = state.value; state.value = null; return value;
    })())"#;
    Ok(popup_script(script.to_owned()).await?.unwrap_or_else(|| "null".to_owned()))
}

pub(super) struct TabState {
    web_view: Retained<WKWebView>,
    frame: ComponentContext,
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
    let frame = ACTIVE.with(|tab| tab.borrow().as_ref().map(|tab| tab.ivars().frame.clone()));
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
            let action_tab = unsafe { action.associatedTab() };
            let anchor = ACTIVE.with(|tab| {
                tab.borrow()
                    .as_ref()
                    .filter(|tab| {
                        action_tab.as_deref().is_none_or(|action_tab| {
                            ptr::eq(action_tab, ProtocolObject::from_ref(&***tab))
                        })
                    })
                    .map(|tab| tab.ivars().web_view.clone())
            });
            let result = anchor
                .filter(|view| view.window().is_some())
                .and_then(|anchor| {
                    close_popup();
                    unsafe { action.popupPopover() }.map(|popover| (anchor, popover))
                });
            if let Some((anchor, popover)) = result {
                let bounds = anchor.bounds();
                let y = if anchor.isFlipped() {
                    bounds.origin.y
                } else {
                    bounds.origin.y + bounds.size.height
                };
                let rect = NSRect::new(
                    NSPoint::new(bounds.origin.x + bounds.size.width - 36.0, y),
                    NSSize::new(1.0, 1.0),
                );
                let edge = if anchor.isFlipped() {
                    NSRectEdge::MaxY
                } else {
                    NSRectEdge::MinY
                };
                popover.setBehavior(NSPopoverBehavior::Transient);
                popover.showRelativeToRect_ofView_preferredEdge(rect, &anchor, edge);
                POPUP.with(|popup| popup.replace(Some(popover)));
                completion.call((ptr::null_mut(),));
            } else {
                let error = extension_error("There is no popup or visible tab to anchor it to");
                eprintln!(
                    "[extensions] {}: {}",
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
            _message: &AnyObject,
            _application: Option<&NSString>,
            _context: &WKWebExtensionContext,
            reply: &DynBlock<dyn Fn(*mut AnyObject, *mut NSError)>,
        ) {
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
