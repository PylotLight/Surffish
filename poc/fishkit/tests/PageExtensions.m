// F12: headless FishWindow extension probe. Compiles the real native
// adapter (window/PageHost.m) with stubbed Blood ui seams, attaches a real
// NSWindow and drives the extension registry through its C surface: load,
// state bits, content markers and run nonces, the worker round trip, both
// app channels, the action popup, options navigation with its latch, the
// profile-switch reload and unload. Every assertion compares an identity, a
// nonce or a counter; the waits pump the run loop, never sleep on a delay.
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#include "../.blood/pkgs/96a58ec2fc01365c7fe0c7a4bc1cd568c806d6e071a1ae2245d0eb0c44297d7d/mac/ui_types.h"

uint32_t fish_attach(uint64_t host);
void fish_detach(uint64_t host);
void fish_layout(uint64_t host, uint32_t left, uint32_t right, uint32_t count,
                 uint32_t i0, uint32_t i1, uint32_t i2, uint32_t i3,
                 uint32_t i4, uint32_t i5, uint32_t i6, uint32_t i7,
                 uint32_t selected, uint32_t material, uint32_t profile, uint32_t shield,
                 uint64_t e0, uint64_t e1, uint64_t e2, uint64_t e3);
uint32_t fish_session_count(uint64_t host, uint32_t persistent);
uint32_t fish_find_toggle(uint64_t host);
void fish_find_set(uint64_t host, const char *query);
uint32_t fish_find_run(uint64_t host, uint32_t backwards);
uint32_t fish_find_settled(uint64_t host);
uint32_t fish_find_hit(uint64_t host);
uint32_t fish_zoom(uint64_t host, uint32_t direction);
uint32_t fish_zoom_percent(uint64_t host);
uint32_t fish_extension_load(uint64_t host, uint32_t persistent);
uint32_t fish_extension_state(uint64_t host);
uint32_t fish_extension_perform(uint64_t host);
uint32_t fish_extension_options(uint64_t host);
uint32_t fish_extension_tabs(uint64_t host);
uint32_t fish_extension_loads(uint64_t host);
uint32_t fish_extension_opened_tabs(uint64_t host);
const char *fish_extension_identifier(uint64_t host);
WKWebView *fish_extension_page(uint64_t host, uint32_t slot);
WKWebView *fish_extension_popup(uint64_t host);
void fish_extension_unload(uint64_t host);

static NSWindow *probeWindow;

// Stubbed seams: the probe never draws a scene, only reconciles tabs.
void *blood_mac_nswindow(uint64_t host) {
    (void)host;
    return (__bridge void *)probeWindow;
}

uint64_t blood_ui_set_glass(uint64_t host, const GlassKnobs *knobs, uint64_t count) {
    (void)host;
    (void)knobs;
    (void)count;
    return 0;
}

uint64_t blood_ui_post_event(uint64_t host, uint64_t kind, uint64_t mods, int64_t a, int64_t b) {
    (void)host; (void)kind; (void)mods; (void)a; (void)b;
    return 0;
}

#define CHECK(expr, code)                     \
    do {                                     \
        if (!(expr)) {                       \
            printf("failed %d at %s\n", (code), #expr); \
            return code;                     \
        }                                    \
    } while (0)

// Pump the main run loop so WebKit delivers its callbacks; this is the
// probe's only wait primitive.
static void pump(void) {
    [[NSRunLoop currentRunLoop] runMode:NSDefaultRunLoopMode
                             beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.02]];
}

static BOOL settle(NSString *what, NSTimeInterval timeout, BOOL (^check)(void)) {
    (void)what;
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:timeout];
    while (!check()) {
        if ([deadline timeIntervalSinceNow] <= 0) return NO;
        pump();
    }
    return YES;
}

static NSString *dataset(NSString *name) {
    return [NSString stringWithFormat:@"document.documentElement.dataset.%@ ?? \"\"", name];
}

static NSString *statusText = @"document.getElementById(\"status\")?.textContent ?? \"\"";

// Re-issues the JavaScript expression until `done` accepts the value or the
// timeout passes; the last value (possibly nil) is returned either way.
static NSString *waitText(WKWebView *view, NSString *expr, NSTimeInterval timeout,
                          BOOL (^done)(NSString *)) {
    __block NSString *value = nil;
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:timeout];
    while ([deadline timeIntervalSinceNow] > 0) {
        if (value && done(value)) return value;
        [view evaluateJavaScript:expr completionHandler:^(id result, NSError *error) {
            (void)error;
            value = [result isKindOfClass:NSString.class] ? result : nil;
        }];
        pump();
    }
    return value;
}

static BOOL waitAttr(WKWebView *view, NSString *name, NSString *want) {
    return [waitText(view, dataset(name), 30, ^BOOL(NSString *value) {
        return [value isEqualToString:want];
    }) isEqualToString:want];
}

static BOOL waitContains(WKWebView *view, NSString *name, NSArray<NSString *> *needs) {
    NSString *value = waitText(view, dataset(name), 30, ^BOOL(NSString *v) {
        for (NSString *need in needs)
            if (![v containsString:need]) return NO;
        return YES;
    });
    for (NSString *need in needs)
        if (![value containsString:need]) return NO;
    return YES;
}

int main(void) {
    @autoreleasepool {
        NSArray<NSString *> *arguments = NSProcessInfo.processInfo.arguments;
        if (arguments.count < 2) {
            printf("Usage: check-window-extensions BASE_URL\n");
            return 2;
        }
        NSString *base = arguments[1];
        NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
        for (NSString *key in @[@"fishkit.session.ephemeral", @"fishkit.session.persistent",
                                @"fishkit.history.ephemeral", @"fishkit.history.persistent"]) {
            [defaults removeObjectForKey:key];
        }

        probeWindow = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 800, 480)
                                                  styleMask:NSWindowStyleMaskTitled
                                                    backing:NSBackingStoreBuffered
                                                      defer:YES];
        CHECK(fish_attach(1) == 1, 1);
        CHECK(fish_extension_loads(1) == 0, 2);

        // --- load: one fixture, one minted identifier, granted natively.
        CHECK(fish_extension_load(1, 0) == 0, 3);
        CHECK(fish_extension_loads(1) == 1, 4);
        CHECK([[NSString stringWithUTF8String:fish_extension_identifier(1)] isEqual:@"fishwindow-1"], 5);
        CHECK(settle(@"loaded", 30, ^BOOL { return (fish_extension_state(1) & 1u) != 0; }), 6);
        CHECK((fish_extension_state(1) & 6u) == 0, 7);

        // --- two pages on the permitted origin. The session record arms the
        // restore latch, so ensurePage loads the loopback pages itself.
        [defaults setObject:@{
            @"urls": @[ [base stringByAppendingString:@"/ext/allowed?run=alpha"],
                        [base stringByAppendingString:@"/ext/allowed?run=beta"] ],
            @"selected": @0,
        } forKey:@"fishkit.session.ephemeral"];
        CHECK(fish_session_count(1, 0) == 2, 8);
        fish_layout(1, 58, 8, 2, 11, 22, 0, 0, 0, 0, 0, 0, 11, 0, 0, 1, 0, 0, 0, 0);
        CHECK(fish_extension_tabs(1) == 2, 9);
        WKWebView *first = fish_extension_page(1, 0);
        WKWebView *second = fish_extension_page(1, 1);
        CHECK(first != nil && second != nil, 10);

        // --- content script: marker, run nonce and the worker round trip.
        CHECK(waitAttr(first, @"fishkitMarker", @"content"), 11);
        CHECK(waitAttr(first, @"fishkitRun", @"alpha"), 12);
        CHECK(waitContains(first, @"fishkitReply", @[@"marker-ack", @"\"run\":\"alpha\""]), 13);
        CHECK(waitAttr(second, @"fishkitMarker", @"content"), 14);
        CHECK(waitAttr(second, @"fishkitRun", @"beta"), 15);
        CHECK(waitContains(second, @"fishkitReply", @[@"marker-ack", @"\"run\":\"beta\""]), 16);
        // --- both app channels: the native-messaging one-shot and the port.
        CHECK(waitContains(first, @"fishkitNotify", @[@"app-reply", @"port-reply"]), 17);
        CHECK(waitContains(second, @"fishkitNotify", @[@"app-reply", @"port-reply"]), 18);
        // --- the worker's tabs.create reaches the app through the delegate.
        CHECK(settle(@"opened tab", 30, ^BOOL { return fish_extension_opened_tabs(1) >= 1; }), 19);
        // --- the worker's badge/title update lands on the registry.
        CHECK(settle(@"action update", 30, ^BOOL { return (fish_extension_state(1) & 4u) != 0; }), 20);

        // --- perform: the action popup is requested and reports identity.
        (void)fish_extension_perform(1);
        CHECK(settle(@"popup request", 30, ^BOOL { return (fish_extension_state(1) & 2u) != 0; }), 21);
        CHECK(settle(@"popup web view", 30, ^BOOL { return fish_extension_popup(1) != nil; }), 22);
        WKWebView *popup = fish_extension_popup(1);
        NSString *popupText = waitText(popup, statusText, 30, ^BOOL(NSString *v) {
            return [v hasPrefix:@"popup:fishwindow-"];
        });
        CHECK([popupText hasPrefix:[@"popup:" stringByAppendingString:
                                      [NSString stringWithUTF8String:fish_extension_identifier(1)]]], 23);
        CHECK([popupText containsString:@"FishKit Extension Probe"], 24);
        CHECK(fish_extension_perform(1) == 1, 25);

        // --- options: navigate the selected page, then latch for the next.
        // The selected tab's view swaps to the context's configuration, so
        // re-fetch the page before reading its options text.
        CHECK(fish_extension_options(1) == 1, 26);
        first = fish_extension_page(1, 0);
        CHECK(first != nil, 27);
        NSString *optionsText = waitText(first, statusText, 30, ^BOOL(NSString *v) {
            return [v hasPrefix:@"options:fishwindow-"];
        });
        CHECK([optionsText hasPrefix:[@"options:" stringByAppendingString:
                                        [NSString stringWithUTF8String:fish_extension_identifier(1)]]], 28);
        CHECK([optionsText containsString:@"1.0.0"], 29);
        fish_layout(1, 58, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0);
        CHECK(fish_extension_options(1) == 0, 30);
        fish_layout(1, 58, 8, 1, 33, 0, 0, 0, 0, 0, 0, 0, 33, 0, 0, 1, 0, 0, 0, 0);
        WKWebView *latched = fish_extension_page(1, 0);
        CHECK(latched != nil, 31);
        NSString *latchText = waitText(latched, statusText, 30, ^BOOL(NSString *v) {
            return [v hasPrefix:@"options:fishwindow-"];
        });
        CHECK([latchText hasPrefix:@"options:"], 32);

        // --- profile switch: a fresh identifier and a re-injecting context.
        uint32_t loads = fish_extension_loads(1);
        NSString *oldIdentifier = [NSString stringWithUTF8String:fish_extension_identifier(1)];
        [defaults setObject:@{
            @"urls": @[ [base stringByAppendingString:@"/ext/allowed?run=gama"],
                        [base stringByAppendingString:@"/ext/allowed?run=delta"] ],
            @"selected": @0,
        } forKey:@"fishkit.session.persistent"];
        CHECK(fish_session_count(1, 1) == 2, 33);
        fish_layout(1, 58, 8, 2, 44, 55, 0, 0, 0, 0, 0, 0, 44, 0, 1, 1, 0, 0, 0, 0);
        CHECK(fish_extension_loads(1) == loads + 1, 34);
        NSString *freshIdentifier = [NSString stringWithUTF8String:fish_extension_identifier(1)];
        CHECK(freshIdentifier.length && ![freshIdentifier isEqual:oldIdentifier], 35);
        CHECK(fish_extension_tabs(1) == 2, 36);
        CHECK(settle(@"reloaded", 30, ^BOOL { return (fish_extension_state(1) & 1u) != 0; }), 37);
        WKWebView *gama = fish_extension_page(1, 0);
        CHECK(gama != nil, 38);
        CHECK(waitAttr(gama, @"fishkitMarker", @"content"), 39);
        CHECK(waitAttr(gama, @"fishkitRun", @"gama"), 40);
        // F13: find-in-page and page zoom act on the selected page.
        CHECK(fish_find_toggle(1) == 1, 45);
        fish_find_set(1, "Allowed");
        fish_find_run(1, 0);
        CHECK(settle(@"find forward", 10, ^BOOL { return fish_find_settled(1) != 0; }), 46);
        CHECK(fish_find_hit(1) == 1, 47);
        fish_find_run(1, 1);
        CHECK(settle(@"find backward", 10, ^BOOL { return fish_find_settled(1) != 0; }), 48);
        CHECK(fish_find_hit(1) == 1, 49);
        CHECK(fish_find_toggle(1) == 0, 50);
        CHECK(fish_zoom(1, 1) == 120, 51);
        CHECK(fish_zoom(1, 1) == 144, 52);
        CHECK(fish_zoom(1, 0) == 120, 53);

        // --- unload retires the registry; the detached host refuses loads.
        fish_extension_unload(1);
        CHECK(fish_extension_state(1) == 0, 41);
        CHECK(fish_extension_tabs(1) == 0, 42);
        CHECK(fish_extension_options(1) == 2, 43);
        fish_detach(1);
        CHECK(fish_extension_load(1, 0) == 1, 44);
        printf("Passed PageHost extension registry: load, markers, app channels, popup, options, switch and unload\n");
        return 0;
    }
}
