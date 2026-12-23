// C-only native window accessor from the exact ui revision in package.lock.
// A package update must revalidate this seam against the new header.
#include ".blood/pkgs/84fe0229f1c499e7d82c6bcb2eace217255bcaef76dc6e74a8d611dbf3e2dd1f/mac/ui_abi.h"
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <WebKit/WebKit.h>

static BOOL allowsHTTP(NSURL *url) {
    return url.host.length && !url.user && !url.password &&
        (!url.port || (url.port.integerValue > 0 && url.port.integerValue <= UINT16_MAX)) &&
        [@[@"http", @"https"] containsObject:url.scheme.lowercaseString];
}

@interface FishPages : NSObject <WKNavigationDelegate, NSTextFieldDelegate>
@property(nonatomic) uint64_t host;
@property(nonatomic) uint32_t material;
@property(nonatomic) NSUInteger selected;
@property(nonatomic, strong) NSArray<WKWebView *> *pages;
@property(nonatomic, strong) NSView *clip;
@property(nonatomic, strong) NSTextField *address;
@property(nonatomic, strong) NSLayoutConstraint *left;
@property(nonatomic, strong) NSLayoutConstraint *right;
@property(nonatomic, strong) NSMenuItem *browserMenu;
@property(nonatomic, strong) NSPopover *details;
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
    controller.view = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 300, 126)];
    NSTextField *label = [NSTextField wrappingLabelWithString:[NSString stringWithFormat:
        @"Blood UI  /  Metal\n%@\nPage %lu · %.0f × %.0f pt\nEphemeral WebKit store",
        _backdropName, (unsigned long)_selected + 1, _clip.bounds.size.width, _clip.bounds.size.height]];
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
}

- (void)focus:(id)sender { [_address selectText:nil]; }
- (void)back:(id)sender { [_pages[_selected] goBack]; }
- (void)forward:(id)sender { [_pages[_selected] goForward]; }
- (void)reload:(id)sender { [_pages[_selected] reload]; }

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
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    config.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
    NSURL *file = [NSBundle.mainBundle URLForResource:@"page" withExtension:@"html"];
    NSString *source = file ? [NSString stringWithContentsOfURL:file encoding:NSUTF8StringEncoding error:nil] : nil;
    source = [source stringByReplacingOccurrencesOfString:@"{{links}}" withString:@"<a href='#end'>Dive deeper ↓</a>"];
    NSMutableArray *views = [NSMutableArray array];
    for (NSString *name in @[@"Lagoon", @"Reef"]) {
        WKWebView *page = [[WKWebView alloc] initWithFrame:_clip.bounds configuration:config];
        page.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        page.navigationDelegate = self;
        [_clip addSubview:page];
        [views addObject:page];
        NSString *html = [source stringByReplacingOccurrencesOfString:@"{{name}}" withString:name];
        html = [html stringByReplacingOccurrencesOfString:@"{{color}}" withString:views.count == 1 ? @"257179" : @"9e4271"];
        [page loadHTMLString:html ?: @"Missing page.html" baseURL:nil];
    }
    _pages = views;
    [self installMenu];
    [NSWorkspace.sharedWorkspace.notificationCenter addObserver:self
        selector:@selector(refreshBackdrop:) name:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification object:nil];
}

- (void)navigate:(NSTextField *)sender {
    NSString *s = [sender.stringValue stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    NSURL *url = [NSURL URLWithString:[s containsString:@"://"] ? s : [@"https://" stringByAppendingString:s]];
    if (allowsHTTP(url) && ![s containsString:@"\\"] &&
        [s rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location == NSNotFound) {
        [_pages[_selected] loadRequest:[NSURLRequest requestWithURL:url]];
        [_clip.window makeFirstResponder:_pages[_selected]];
    } else {
        sender.stringValue = _pages[_selected].URL.absoluteString ?: @"";
    }
}

- (void)webView:(WKWebView *)page decidePolicyForNavigationAction:(WKNavigationAction *)action
        decisionHandler:(void (^)(WKNavigationActionPolicy))reply {
    NSURL *url = action.request.URL;
    BOOL allowed = [url.absoluteString isEqual:@"about:blank"] || [url.absoluteString hasPrefix:@"about:blank#"] ||
        allowsHTTP(url);
    reply(allowed ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView *)page didFinishNavigation:(WKNavigation *)navigation {
    if (page == _pages[_selected] && !_address.currentEditor) _address.stringValue = page.URL.absoluteString ?: @"";
}

- (void)webView:(WKWebView *)page didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    if (page == _pages[_selected] && !_address.currentEditor) _address.stringValue = page.URL.absoluteString ?: @"";
}

- (void)detach {
    [NSWorkspace.sharedWorkspace.notificationCenter removeObserver:self];
    [_details close];
    [_browserMenu.menu removeItem:_browserMenu];
    for (WKWebView *page in _pages) {
        page.navigationDelegate = nil;
        [page stopLoading];
        [page removeFromSuperview];
    }
    [_address removeFromSuperview];
    [_clip removeFromSuperview];
}
@end

// Deliberately one host in this probe. No window lookup by title or key status.
static FishPages *active;

uint32_t fish_attach(uint64_t host) {
    if (![NSThread isMainThread] || !host || active) return 0;
    @autoreleasepool {
        NSWindow *window = (__bridge NSWindow *)blood_mac_nswindow(host);
        if (!window.contentView) return 0;
        active = [FishPages new];
        active.host = host;
        active.material = UINT32_MAX;
        [active attach:window.contentView];
        return 1;
    }
}

void fish_layout(uint64_t host, uint32_t left, uint32_t right, uint32_t tab, uint32_t material) {
    if (![NSThread isMainThread] || !active || active.host != host || tab >= active.pages.count) return;
    @autoreleasepool {
        active.left.constant = left;
        active.right.constant = -(CGFloat)right;
        BOOL changed = active.selected != tab;
        active.selected = tab;
        for (NSUInteger i = 0; i < active.pages.count; i++) active.pages[i].hidden = i != tab;
        if (changed) {
            [active.clip.window makeFirstResponder:active.pages[tab]];
            active.address.stringValue = active.pages[tab].URL.absoluteString ?: @"";
        }
        if (material != active.material) {
            active.material = material;
            [active refreshBackdrop:nil];
        }
        [active.clip.superview layoutSubtreeIfNeeded];
    }
}

void fish_detach(uint64_t host) {
    if (![NSThread isMainThread] || active.host != host) return;
    @autoreleasepool {
        [active detach];
        active = nil;
    }
}
