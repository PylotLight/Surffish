// C-only native window accessor from the exact ui revision in package.lock.
// A package update must revalidate this seam against the new header.
#include "../.blood/pkgs/84fe0229f1c499e7d82c6bcb2eace217255bcaef76dc6e74a8d611dbf3e2dd1f/mac/ui_abi.h"
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <WebKit/WebKit.h>
#import "ShieldRules.h"

static BOOL allowsHTTP(NSURL *url) {
    return url.host.length && !url.user && !url.password &&
        (!url.port || (url.port.integerValue > 0 && url.port.integerValue <= UINT16_MAX)) &&
        [@[@"http", @"https"] containsObject:url.scheme.lowercaseString];
}

static NSTimeInterval fishStart;
static BOOL fishLayoutMarked;
static BOOL fishUsableMarked;

static void fishPerf(NSString *name) {
    if (!NSProcessInfo.processInfo.environment[@"FISHKIT_PERF"]) return;
    printf("FISHKIT_PERF %s=%f\n", name.UTF8String, NSProcessInfo.processInfo.systemUptime - fishStart);
    fflush(stdout);
}

@interface FishPage : WKWebView
@property(nonatomic, strong) WKNavigation *pending;
@property(nonatomic, strong) NSURL *retryURL;
@property(nonatomic, copy) NSString *failure;
@property(nonatomic, copy) NSString *fixture;
@end
@implementation FishPage
@end

@interface FishPages : NSObject <WKNavigationDelegate, NSTextFieldDelegate> {
    // Ordered tab identities in rail order, reconciled on every layout call.
    uint32_t _order[8];
}
@property(nonatomic) uint64_t host;
@property(nonatomic) uint32_t material;
@property(nonatomic) uint32_t selected;
@property(nonatomic, strong) NSMutableDictionary<NSNumber *, FishPage *> *pages;
@property(nonatomic, strong) WKWebsiteDataStore *store;
@property(nonatomic, strong) WKWebsiteDataStore *clearing;
@property(nonatomic) uint32_t orderCount;
@property(nonatomic) BOOL detached;
@property(nonatomic, strong) FishRuleManager *rules;
@property(nonatomic, strong) FishShieldSettings *settings;
@property(nonatomic) BOOL shield;
@property(nonatomic, strong) NSMutableSet<NSNumber *> *exceptions;
@property(nonatomic, strong) NSButton *retry;
@property(nonatomic, strong) NSView *clip;
@property(nonatomic, strong) NSTextField *address;
@property(nonatomic, strong) NSLayoutConstraint *left;
@property(nonatomic, strong) NSLayoutConstraint *right;
@property(nonatomic, strong) NSMenuItem *browserMenu;
@property(nonatomic, strong) NSPopover *details;
@property(nonatomic, strong) NSArray<NSString *> *restoreQueue;
@property(nonatomic, copy) NSString *backdropName;
@end

@implementation FishPages
- (void)refreshBackdrop:(NSNotification *)note {
    GlassKnobs knobs = { .corner_radius = 16.0f };
    if (!NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceTransparency) {
        if (_material == 0) knobs.glass_opacity = 1;
        if (_material == 1) knobs.frost_opacity = 1;
    }
    blood_ui_set_glass(_host, &knobs, 1);
    NSWindow *window = _clip.window;
    window.opaque = !knobs.glass_opacity && !knobs.frost_opacity;
    window.backgroundColor = window.opaque ? NSColor.windowBackgroundColor : NSColor.clearColor;
    if (window.opaque) {
        _backdropName = NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceTransparency
            ? @"Opaque · Reduce Transparency" : @"Opaque";
    } else if (knobs.frost_opacity) {
        _backdropName = @"NSVisualEffectView · frost";
    } else if (@available(macOS 26.0, *)) {
        _backdropName = @"NSGlassEffectView";
    } else {
        _backdropName = @"NSVisualEffectView · fallback";
    }
}

- (void)showDetails:(id)sender {
    if (_details.isShown) {
        [_details close];
        return;
    }
    NSViewController *controller = [NSViewController new];
    controller.view = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 300, 190)];
    NSTextField *label = [NSTextField wrappingLabelWithString:[NSString stringWithFormat:
        @"Blood UI  /  Metal\n%@\nPage ID %u · %.0f × %.0f pt\n%@ · %lu live views\nShield: %@\nRules: %@ · rev %lu\nSite exception: %@",
        _backdropName, _selected, _clip.bounds.size.width, _clip.bounds.size.height,
        _store.isPersistent ? @"Persistent" : @"Ephemeral", (unsigned long)_pages.count,
        _shield ? @"On" : @"Off",
        _rules.ruleList ? @"Ready" : @"Unavailable", (unsigned long)_rules.revision,
        _rules.diagnostic ?: (self.current.URL.host.length && [self protectedHost:self.current.URL.host] ? @"Protected" : @"None")]];
    label.frame = NSInsetRect(controller.view.bounds, 16, 16);
    label.selectable = YES;
    [controller.view addSubview:label];
    _details = [NSPopover new];
    _details.behavior = NSPopoverBehaviorTransient;
    _details.contentViewController = controller;
    _details.animates = !NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
    [_details showRelativeToRect:_address.bounds ofView:_address preferredEdge:NSRectEdgeMinY];
}

- (void)installMenu {
    _browserMenu = [NSApp.mainMenu addItemWithTitle:@"Browser" action:nil keyEquivalent:@""];
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"Browser"];
    _browserMenu.submenu = menu;
    [menu addItemWithTitle:@"Open Location" action:@selector(focus:) keyEquivalent:@"l"].target = self;
    [menu addItemWithTitle:@"Reload" action:@selector(reload:) keyEquivalent:@"r"].target = self;
    [menu addItemWithTitle:@"Back" action:@selector(back:) keyEquivalent:@"["].target = self;
    [menu addItemWithTitle:@"Forward" action:@selector(forward:) keyEquivalent:@"]"].target = self;
    [menu addItemWithTitle:@"Page Details" action:@selector(showDetails:) keyEquivalent:@"i"].target = self;
    [menu addItemWithTitle:@"Clear Test Site Data (close all tabs first)" action:@selector(clearData:) keyEquivalent:@""].target = self;
}

- (BOOL)validateMenuItem:(NSMenuItem *)item {
    if (item.action == @selector(clearData:)) return !_orderCount && !_clearing && _store;
    if (item.action == @selector(back:)) return self.current.canGoBack;
    if (item.action == @selector(forward:)) return self.current.canGoForward;
    return self.current != nil;
}

- (void)clearData:(id)sender {
    if (_orderCount || _clearing || !_store) return;
    _clearing = _store;
    [self refresh];
    __weak FishPages *weakSelf = self;
    [_store removeDataOfTypes:WKWebsiteDataStore.allWebsiteDataTypes modifiedSince:NSDate.distantPast completionHandler:^{
        FishPages *owner = weakSelf;
        if (!owner || owner.detached) return;
        owner.clearing = nil;
        [owner syncOrder:owner->_order count:owner.orderCount selected:owner.selected persistent:owner.store.isPersistent];
    }];
}

- (FishPage *)current { return _pages[@(_selected)]; }

- (BOOL)protectedHost:(NSString *)host {
    if (!host.length) return _shield;
    return _shield && ![_exceptions containsObject:@(FishHostID(host))];
}

- (void)setShield:(BOOL)shield exceptions:(NSArray<NSNumber *> *)exceptions {
    _shield = shield;
    _exceptions = [NSMutableSet set];
    for (NSNumber *id in exceptions) {
        if (id.unsignedLongLongValue) [_exceptions addObject:id];
    }
}

- (void)applyShield {
    for (FishPage *page in _pages.allValues) {
        [_rules applyToController:page.configuration.userContentController protected:[self protectedHost:page.URL.host]];
    }
}

- (void)focus:(id)sender { if (self.current) [_address selectText:nil]; }
- (void)back:(id)sender { [self.current goBack]; }
- (void)forward:(id)sender { [self.current goForward]; }
- (void)reload:(id)sender {
    FishPage *page = self.current;
    if (page.retryURL) [page loadRequest:[NSURLRequest requestWithURL:page.retryURL]];
    else if (!page.URL || [page.URL.scheme isEqual:@"about"]) [page loadHTMLString:page.fixture baseURL:nil];
    else [page reload];
}

- (void)refresh {
    FishPage *page = self.current;
    _clip.hidden = !page;
    _address.enabled = page != nil;
    _address.placeholderString = _clearing ? @"Clearing test site data…" : @"Enter a URL";
    if (!_address.currentEditor) _address.stringValue = (page.retryURL ?: page.URL).absoluteString ?: @"";
    _retry.hidden = !page.failure;
    _retry.toolTip = page.failure;
    for (FishPage *item in _pages.allValues) item.hidden = item != page || item.failure != nil;
}

- (void)attach:(NSView *)root {
    _clip = [NSView new];
    _clip.wantsLayer = YES;
    _clip.layer.cornerRadius = 12;
    _clip.layer.masksToBounds = YES;
    _address = [NSTextField textFieldWithString:@""];
    _address.bezelStyle = NSTextFieldRoundedBezel;
    _address.placeholderString = @"Enter a URL";
    _address.target = self;
    _address.action = @selector(navigate:);
    _address.delegate = self;
    [_address setAccessibilityLabel:@"Address"];
    for (NSView *child in @[_clip, _address]) {
        child.translatesAutoresizingMaskIntoConstraints = NO;
        [root addSubview:child];
    }
    _left = [_clip.leadingAnchor constraintEqualToAnchor:root.leadingAnchor];
    _right = [_clip.trailingAnchor constraintEqualToAnchor:root.trailingAnchor];
    [NSLayoutConstraint activateConstraints:@[
        _left, _right, [_clip.topAnchor constraintEqualToAnchor:root.topAnchor constant:37],
        [_clip.bottomAnchor constraintEqualToAnchor:root.bottomAnchor constant:-8],
        [_address.centerXAnchor constraintEqualToAnchor:root.centerXAnchor],
        [_address.topAnchor constraintEqualToAnchor:root.topAnchor constant:5],
        [_address.heightAnchor constraintEqualToConstant:27],
        [_address.widthAnchor constraintEqualToConstant:380]
    ]];
    _pages = [NSMutableDictionary dictionary];
    _settings = [[FishShieldSettings alloc] initWithDefaults:NSUserDefaults.standardUserDefaults];
    _rules = [FishRuleManager new];
    _shield = _settings.enabled;
    _exceptions = [NSMutableSet set];
    for (NSNumber *id in _settings.exceptions) {
        if (id.unsignedLongLongValue) [_exceptions addObject:id];
    }
    __weak FishPages *weakSelf = self;
    [_rules compileRulesJSON:FishDefaultShieldJSON() completion:^(BOOL installed) {
        FishPages *owner = weakSelf;
        (void)installed;
        if (!owner || owner.detached) return;
        [owner applyShield];
    }];
    _retry = [NSButton buttonWithTitle:@"Page unavailable — Retry" target:self action:@selector(reload:)];
    _retry.translatesAutoresizingMaskIntoConstraints = NO;
    [_clip addSubview:_retry];
    [_retry.centerXAnchor constraintEqualToAnchor:_clip.centerXAnchor].active = YES;
    [_retry.centerYAnchor constraintEqualToAnchor:_clip.centerYAnchor].active = YES;
    [self installMenu];
    [NSWorkspace.sharedWorkspace.notificationCenter addObserver:self
        selector:@selector(refreshBackdrop:) name:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification object:nil];
}

- (void)removePage:(NSNumber *)key {
    FishPage *page = _pages[key];
    [_pages removeObjectForKey:key];
    page.navigationDelegate = nil;
    page.pending = nil;
    [page stopLoading];
    [page removeFromSuperview];
}

static NSString *fishFixtureName(NSUInteger index) {
    if (index == 0) return @"Lagoon";
    if (index == 1) return @"Reef";
    return [NSString stringWithFormat:@"Tab %lu", (unsigned long)(index + 1)];
}

static NSString *fishFixtureColor(NSUInteger index) {
    static NSString *const colors[8] = {@"257179", @"9e4271", @"54683a", @"7d5a3c",
                                        @"4a5568", @"6b4a63", @"375a5f", @"7a4f2e"};
    return colors[index % 8];
}

// F10: per-profile omnibox history for this host — finished http(s)
// navigations recorded most-recent-first, one entry per URL, capped at 200;
// prefix completion offers at most eight matches (mirrors lab/History.swift).
static NSString *fishHistoryKey(BOOL persistent) {
    return persistent ? @"fishkit.history.persistent" : @"fishkit.history.ephemeral";
}

// F10: per-profile session record for this host: ordered URL strings (empty
// until a tab commits an http(s) URL), the selected slot index and the tab
// count. Value-only JSON in UserDefaults, written on every settled layout and
// finished navigation so a crash keeps the last known state.
static NSString *fishSessionKey(BOOL persistent) {
    return persistent ? @"fishkit.session.persistent" : @"fishkit.session.ephemeral";
}

- (void)ensurePage:(uint32_t)identity atIndex:(NSUInteger)index {
    if (!identity || _pages[@(identity)]) return;
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    config.websiteDataStore = _store;
    [_rules applyToController:config.userContentController protected:_shield];
    FishPage *page = [[FishPage alloc] initWithFrame:_clip.bounds configuration:config];
    page.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    page.navigationDelegate = self;
    _pages[@(identity)] = page;
    [_clip addSubview:page];
    // F10: a restored tab consumes its persisted URL before falling back to
    // the bundled fixture; non-http or empty entries keep the fixture.
    if (_restoreQueue.count) {
        NSString *next = _restoreQueue.firstObject;
        _restoreQueue = [_restoreQueue subarrayWithRange:NSMakeRange(1, _restoreQueue.count - 1)];
        NSURL *url = [NSURL URLWithString:next];
        if (url && allowsHTTP(url)) {
            [page loadRequest:[NSURLRequest requestWithURL:url]];
            return;
        }
    }
    NSURL *file = [NSBundle.mainBundle URLForResource:@"page" withExtension:@"html"];
    NSString *source = file ? [NSString stringWithContentsOfURL:file encoding:NSUTF8StringEncoding error:nil] : nil;
    source = [source stringByReplacingOccurrencesOfString:@"{{links}}" withString:@"<a href='#end'>Dive deeper ↓</a>"];
    source = [source stringByReplacingOccurrencesOfString:@"{{name}}" withString:fishFixtureName(index)];
    page.fixture = [source stringByReplacingOccurrencesOfString:@"{{color}}" withString:fishFixtureColor(index)] ?: @"Missing page.html";
    [page loadHTMLString:page.fixture baseURL:nil];
}

- (void)syncOrder:(const uint32_t *)order count:(uint32_t)count selected:(uint32_t)selected persistent:(BOOL)persistent {
    if (count > 8) count = 8;
    BOOL switching = !_store || _store.isPersistent != persistent;
    // The outgoing profile's record must survive the wipe and store swap.
    if (switching && _orderCount) [self saveSession:_store.isPersistent];
    // Detect an order change before overwriting, so subviews are re-stacked
    // only when the rail actually moved a tab.
    BOOL reordered = count != _orderCount;
    for (uint32_t i = 0; !reordered && i < count; i++) reordered = order[i] != _order[i];
    NSMutableSet<NSNumber *> *live = [NSMutableSet setWithCapacity:count];
    for (uint32_t i = 0; i < count; i++) {
        _order[i] = order[i];
        [live addObject:@(order[i])];
    }
    for (uint32_t i = count; i < 8; i++) _order[i] = 0;
    _orderCount = count;
    BOOL changed = _selected != selected || (selected && !self.current);
    if (changed) {
        [_details close];
        [_clip.window makeFirstResponder:nil];
    }
    for (NSNumber *key in _pages.allKeys) {
        if (switching || ![live containsObject:key]) [self removePage:key];
    }
    if (switching) {
        NSUUID *uuid = [[NSUUID alloc] initWithUUIDString:@"57326589-2196-4FC1-A8B3-47AF9650011B"];
        _store = persistent ? [WKWebsiteDataStore dataStoreForIdentifier:uuid] : WKWebsiteDataStore.nonPersistentDataStore;
    }
    _selected = selected;
    // Do not create views during deletion, even if the user switches
    // profiles twice. On completion reconcile only the latest Blood IDs.
    if (_clearing) {
        [self saveSession:_store.isPersistent];
        [self refresh];
        return;
    }
    for (uint32_t i = 0; i < count; i++) [self ensurePage:order[i] atIndex:i];
    if (reordered) {
        // Keep stacking in tab order; visibility alone selects the current page.
        for (NSNumber *key in _pages.allKeys) [_pages[key] removeFromSuperview];
        for (uint32_t i = 0; i < count; i++) [_clip addSubview:_pages[@(order[i])]];
    }
    [self applyShield];
    [self refresh];
    [self saveSession:_store.isPersistent];
    if (changed && self.current) [_clip.window makeFirstResponder:self.current.failure ? (NSResponder *)_retry : self.current];
}

- (void)navigate:(NSTextField *)sender {
    NSString *s = [sender.stringValue stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    NSURL *url = [NSURL URLWithString:[s containsString:@"://"] ? s : [@"https://" stringByAppendingString:s]];
    if (allowsHTTP(url) && ![s containsString:@"\\"] &&
        [s rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location == NSNotFound) {
        [self.current loadRequest:[NSURLRequest requestWithURL:url]];
        [_clip.window makeFirstResponder:self.current];
    } else {
        sender.stringValue = self.current.URL.absoluteString ?: @"";
    }
}

- (void)recordHistory:(NSURL *)url {
    if (!url.host.length || ![@[@"http", @"https"] containsObject:url.scheme.lowercaseString]) return;
    NSString *key = fishHistoryKey(_store.isPersistent);
    NSArray<NSString *> *stored = [[NSUserDefaults standardUserDefaults] arrayForKey:key];
    NSMutableArray<NSString *> *entries = stored ? [stored mutableCopy] : [NSMutableArray array];
    [entries removeObject:url.absoluteString];
    [entries insertObject:url.absoluteString atIndex:0];
    if (entries.count > 200) [entries removeObjectsInRange:NSMakeRange(200, entries.count - 200)];
    [[NSUserDefaults standardUserDefaults] setObject:entries forKey:key];
    [self saveSession:_store.isPersistent];
}

// F10: ordered URL strings in rail order plus the selected slot index.
// Uncommitted or non-http pages record an empty string; the restore side
// falls back to the bundled fixture for those.
- (NSDictionary<NSString *, id> *)sessionRecord {
    NSMutableArray<NSString *> *urls = [NSMutableArray arrayWithCapacity:_orderCount];
    for (uint32_t i = 0; i < _orderCount; i++) {
        FishPage *page = _pages[@(_order[i])];
        [urls addObject:page.URL && allowsHTTP(page.URL) ? page.URL.absoluteString : @""];
    }
    uint32_t selected = 0;
    for (uint32_t i = 0; i < _orderCount; i++) {
        if (_order[i] == _selected) {
            selected = i;
            break;
        }
    }
    return @{ @"urls": urls, @"selected": @(selected) };
}

- (void)saveSession:(BOOL)persistent {
    [[NSUserDefaults standardUserDefaults] setObject:[self sessionRecord] forKey:fishSessionKey(persistent)];
}

- (NSArray<NSString *> *)sessionURLs:(BOOL)persistent {
    NSDictionary *record = [[NSUserDefaults standardUserDefaults] dictionaryForKey:fishSessionKey(persistent)];
    NSArray *urls = record[@"urls"];
    return [urls isKindOfClass:NSArray.class] ? urls : nil;
}

- (uint32_t)sessionSelected:(BOOL)persistent {
    NSDictionary *record = [[NSUserDefaults standardUserDefaults] dictionaryForKey:fishSessionKey(persistent)];
    NSNumber *selected = record[@"selected"];
    return [selected isKindOfClass:NSNumber.class] ? selected.unsignedIntValue : 0;
}

- (NSArray<NSString *> *)suggestHistory:(NSString *)input {
    NSString *prefix = [input stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceCharacterSet].lowercaseString;
    if (!prefix.length) return @[];
    NSMutableArray<NSString *> *out = [NSMutableArray array];
    for (NSString *entry in (NSArray<NSString *> *)[[NSUserDefaults standardUserDefaults] arrayForKey:fishHistoryKey(_store.isPersistent)]) {
        NSURL *url = [NSURL URLWithString:entry];
        if (url && ([url.absoluteString.lowercaseString hasPrefix:prefix] ||
                    (url.host.length && [url.host.lowercaseString hasPrefix:prefix]))) {
            [out addObject:entry];
            if (out.count == 8) break;
        }
    }
    return out;
}

- (void)controlTextDidChange:(NSNotification *)note {
    if (note.object != _address) return;
    NSArray<NSString *> *matches = [self suggestHistory:_address.stringValue];
    if (!matches.count) return;
    NSMenu *menu = [[NSMenu alloc] init];
    for (NSString *match in matches) {
        NSMenuItem *item = [menu addItemWithTitle:match action:@selector(chooseSuggestion:) keyEquivalent:@""];
        item.target = self;
        item.representedObject = match;
    }
    [menu popUpMenuPositioningItem:nil atLocation:NSMakePoint(0, _address.bounds.size.height + 4) inView:_address];
}

- (void)chooseSuggestion:(NSMenuItem *)item {
    if (![item.representedObject isKindOfClass:NSString.class]) return;
    _address.stringValue = item.representedObject;
    [self navigate:_address];
}

- (void)webView:(WKWebView *)page decidePolicyForNavigationAction:(WKNavigationAction *)action
        decisionHandler:(void (^)(WKNavigationActionPolicy))reply {
    NSURL *url = action.request.URL;
    BOOL allowed = [url.absoluteString isEqual:@"about:blank"] || [url.absoluteString hasPrefix:@"about:blank#"] ||
        allowsHTTP(url);
    if (allowed) {
        [_rules applyToController:((FishPage *)page).configuration.userContentController
                        protected:[self protectedHost:url.host.length ? url.host : nil]];
    }
    reply(allowed ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView *)view didStartProvisionalNavigation:(WKNavigation *)navigation {
    FishPage *page = (FishPage *)view;
    page.pending = navigation;
    page.failure = nil;
    page.retryURL = nil;
    if (page == self.current) [self refresh];
}

- (void)finish:(FishPage *)page navigation:(WKNavigation *)navigation error:(NSError *)error {
    if (!navigation || page.pending != navigation) return;
    page.pending = nil;
    if (error && !([error.domain isEqual:NSURLErrorDomain] && error.code == NSURLErrorCancelled)) {
        page.failure = error.localizedDescription;
        NSURL *failed = error.userInfo[NSURLErrorFailingURLErrorKey];
        if ([failed isKindOfClass:NSURL.class] && allowsHTTP(failed)) page.retryURL = failed;
    }
    if (page == self.current) [self refresh];
}
- (void)webView:(WKWebView *)page didFinishNavigation:(WKNavigation *)navigation {
    if (!fishUsableMarked) { fishUsableMarked = YES; fishPerf(@"first-usable"); }
    [self recordHistory:page.URL];
    [self finish:(FishPage *)page navigation:navigation error:nil];
}
- (void)webView:(WKWebView *)page didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [self finish:(FishPage *)page navigation:navigation error:error];
}
- (void)webView:(WKWebView *)page didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [self finish:(FishPage *)page navigation:navigation error:error];
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)view {
    FishPage *page = (FishPage *)view;
    page.pending = nil;
    page.failure = @"Web content process stopped";
    if (page == self.current) [self refresh];
}

- (void)detach {
    _detached = YES;
    [NSWorkspace.sharedWorkspace.notificationCenter removeObserver:self];
    [_details close];
    [_browserMenu.menu removeItem:_browserMenu];
    for (NSNumber *key in _pages.allKeys) [self removePage:key];
    [_address removeFromSuperview];
    [_clip removeFromSuperview];
}
@end

// Deliberately one host in this probe. No window lookup by title or key status.
static FishPages *active;

uint32_t fish_attach(uint64_t host) {
    if (![NSThread isMainThread] || !host || active) return 0;
    @autoreleasepool {
        if (!fishStart) fishStart = NSProcessInfo.processInfo.systemUptime;
        NSWindow *window = (__bridge NSWindow *)blood_mac_nswindow(host);
        if (!window.contentView) return 0;
        active = [FishPages new];
        active.host = host;
        active.material = UINT32_MAX;
        [active attach:window.contentView];
        fishPerf(@"attach");
        return 1;
    }
}

void fish_navigate(uint64_t host, uint32_t identity, uint32_t action) {
    if (![NSThread isMainThread] || !identity || active.host != host || active.selected != identity) return;
    switch (action) {
        case 1: [active back:nil]; break;
        case 2: [active forward:nil]; break;
        case 3: [active reload:nil]; break;
        case 4: active.current.pending = nil; [active.current stopLoading]; [active refresh]; break;
    }
}

uint32_t fish_enabled(uint64_t host) {
    return ![NSThread isMainThread] || !active || active.host != host ? 0 : (active.settings.enabled ? 1 : 0);
}

uint64_t fish_exception(uint64_t host, uint32_t slot) {
    if (![NSThread isMainThread] || !active || active.host != host || slot >= active.settings.exceptions.count) return 0;
    return active.settings.exceptions[slot].unsignedLongLongValue;
}

void fish_save(uint64_t host, uint32_t enabled, uint64_t e0, uint64_t e1, uint64_t e2, uint64_t e3) {
    if (![NSThread isMainThread] || !active || active.host != host) return;
    NSArray *exceptions = @[@(e0), @(e1), @(e2), @(e3)];
    active.settings.enabled = enabled != 0;
    [active.settings setExceptions:exceptions];
    [active setShield:enabled != 0 exceptions:exceptions];
    [active applyShield];
}

uint64_t fish_host_id(uint64_t host, uint32_t identity) {
    if (![NSThread isMainThread] || !active || active.host != host) return 0;
    FishPage *page = active.pages[@(identity)];
    return page.URL.host.length ? FishHostID(page.URL.host) : 0;
}

uint32_t fish_rule_state(uint64_t host) {
    if (![NSThread isMainThread] || !active || active.host != host) return 0;
    return (active.rules.ruleList ? 1 : 0) | (active.rules.diagnostic ? 2 : 0);
}

// F10: FishWindow session restore. fish_session_count arms the URL latch in
// rail order and reports how many tabs Blood must replay; a missing record
// clears the latch so the default launch stays intact.
uint32_t fish_session_count(uint64_t host, uint32_t persistent) {
    if (![NSThread isMainThread] || !active || active.host != host) return 0;
    NSArray<NSString *> *urls = [active sessionURLs:persistent != 0];
    if (!urls) {
        active.restoreQueue = nil;
        return 0;
    }
    if (urls.count > 8) urls = [urls subarrayWithRange:NSMakeRange(0, 8)];
    active.restoreQueue = urls;
    return (uint32_t)urls.count;
}

uint32_t fish_session_selected(uint64_t host, uint32_t persistent) {
    if (![NSThread isMainThread] || !active || active.host != host) return 0;
    return [active sessionSelected:persistent != 0];
}

void fish_layout(uint64_t host, uint32_t left, uint32_t right, uint32_t count,
                 uint32_t i0, uint32_t i1, uint32_t i2, uint32_t i3,
                 uint32_t i4, uint32_t i5, uint32_t i6, uint32_t i7,
                 uint32_t selected, uint32_t material, uint32_t profile, uint32_t shield,
                 uint64_t e0, uint64_t e1, uint64_t e2, uint64_t e3) {
    if (![NSThread isMainThread] || !active || active.host != host) return;
    @autoreleasepool {
        active.left.constant = left;
        active.right.constant = -(CGFloat)right;
        [active setShield:shield != 0 exceptions:@[@(e0), @(e1), @(e2), @(e3)]];
        const uint32_t ids[8] = {i0, i1, i2, i3, i4, i5, i6, i7};
        [active syncOrder:ids count:count selected:selected persistent:profile != 0];
        [active applyShield];
        if (material != active.material) {
            active.material = material;
            [active refreshBackdrop:nil];
        }
        [active.clip.superview layoutSubtreeIfNeeded];
        if (!fishLayoutMarked) { fishLayoutMarked = YES; fishPerf(@"first-layout"); }
    }
}

void fish_detach(uint64_t host) {
    if (![NSThread isMainThread] || active.host != host) return;
    @autoreleasepool {
        [active detach];
        active = nil;
    }
}
