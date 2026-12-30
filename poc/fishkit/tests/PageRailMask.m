// Overlay-sidebar rail mask probe: the page clip keeps its rect and WebKit
// layout width while a layer mask follows the animated rail width, hiding the
// page under the rail so the window's own glass frame shows through. Push
// mode removes the mask and re-insets the clip. Also checks the rail grip
// stays driven from the animated width.
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <QuartzCore/QuartzCore.h>
#include "mac/ui_types.h"

uint32_t fish_attach(uint64_t host);
void fish_detach(uint64_t host);
void fish_sync_tabs(uint64_t host, uint32_t left, uint32_t right,
                    const uint32_t *ids, uint64_t count,
                    uint32_t selected, uint32_t material, uint32_t profile, uint32_t shield,
                    const uint64_t *excs, uint64_t exc_count,
                    uint32_t split, uint32_t companion,
                    const uint32_t *all_ids, uint64_t all_count);
void fish_set_insets_anim(uint64_t host, uint32_t left, uint32_t right,
                          uint32_t target_left, uint32_t target_right, uint32_t animating);
void fish_set_rail_grip(uint64_t host, uint32_t x, uint32_t visible);
void fish_set_rail_mask(uint64_t host, uint32_t x, uint32_t visible);
void fish_open_url(uint64_t host, uint32_t identity, const uint8_t *urlBytes, uint64_t len);
WKWebView *fish_extension_page(uint64_t host, uint32_t slot);

static NSWindow *probeWindow;

void *blood_mac_nswindow(uint64_t host) {
    (void)host;
    return (__bridge void *)probeWindow;
}

uint64_t blood_ui_set_glass(uint64_t host, const GlassKnobs *knobs, uint64_t count) {
    (void)host; (void)knobs; (void)count;
    return 0;
}

uint64_t blood_ui_post_event(uint64_t host, uint64_t kind, uint64_t mods, int64_t a, int64_t b) {
    (void)host; (void)kind; (void)mods; (void)a; (void)b;
    return 0;
}

static void pump(double secs) {
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:secs];
    while ([deadline timeIntervalSinceNow] > 0) {
        [[NSRunLoop mainRunLoop] runMode:NSDefaultRunLoopMode
                             beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
    }
}

static NSString *evalJS(WKWebView *web, NSString *js) {
    if (!web) return @"<nil>";
    __block NSString *out = nil;
    __block BOOL done = NO;
    [web evaluateJavaScript:js completionHandler:^(id result, NSError *error) {
        (void)error;
        out = [NSString stringWithFormat:@"%@", result];
        done = YES;
    }];
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:2.0];
    while (!done && [deadline timeIntervalSinceNow] > 0) {
        [[NSRunLoop mainRunLoop] runMode:NSDefaultRunLoopMode
                             beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
    }
    return out ?: @"<timeout>";
}

static void syncTabs(uint32_t left, uint32_t right, uint32_t selected) {
    const uint32_t ids[1] = {11u};
    fish_sync_tabs(1, left, right, ids, 1u, selected, 0u, 0u, 1u, NULL, 0u, 0u, 0u, ids, 1u);
}

#define CHECK(expr, code)                     \
    do {                                     \
        if (!(expr)) {                       \
            printf("failed %d at %s\n", (code), #expr); \
            return code;                     \
        }                                    \
    } while (0)

int main(void) {
    @autoreleasepool {
        NSApplication *app = [NSApplication sharedApplication];
        app.activationPolicy = NSApplicationActivationPolicyProhibited;
        probeWindow = [[NSWindow alloc] initWithContentRect:NSMakeRect(-10000, -10000, 1100, 760)
                                                  styleMask:NSWindowStyleMaskBorderless
                                                    backing:NSBackingStoreBuffered
                                                      defer:YES];
        probeWindow.alphaValue = 0.0;
        probeWindow.ignoresMouseEvents = YES;
        [probeWindow orderBack:nil];
        CHECK(fish_attach(1) == 1, 1);
        syncTabs(56, 8, 11);
        NSString *url = @"data:text/html,<meta name=viewport content='width=device-width'><body style='margin:0;width:100%'>rail mask probe</body>";
        fish_open_url(1, 11, (const uint8_t *)url.UTF8String, url.length);
        WKWebView *page = fish_extension_page(1, 0);
        CHECK(page != nil, 2);
        id owner = page.navigationDelegate;
        CHECK(owner != nil, 3);
        NSView *clip = [owner valueForKey:@"clip"];
        NSView *grip = [owner valueForKey:@"railGrip"];
        CHECK(clip != nil && grip != nil, 4);
        pump(0.4);

        // Overlay collapsed: no mask, clip pinned at the collapsed-rail inset.
        fish_set_rail_mask(1, 56, 1);
        pump(0.05);
        CHECK(clip.layer.mask == nil, 5);
        CGRect clipFrame0 = clip.frame;
        CHECK(fabs(clipFrame0.origin.x - 56.0) < 0.51, 6);
        CHECK(fabs(clipFrame0.size.width - (1100.0 - 56.0 - 8.0)) < 0.51, 7);
        CGRect pageFrame0 = page.frame;
        NSString *inner0 = evalJS(page, @"window.innerWidth");

        // Overlay expanded: mask covers the clip from the rail edge rightwards,
        // with rounded leading corners matching the page card, while the clip
        // and the WebKit page keep their rect and layout width.
        fish_set_rail_mask(1, 140, 1);
        pump(0.05);
        CALayer *mask = clip.layer.mask;
        CHECK(mask != nil, 8);
        CHECK(fabs(mask.frame.origin.x - (140.0 - 56.0)) < 0.51, 9);
        CHECK(fabs(mask.frame.size.width - (clipFrame0.size.width - (140.0 - 56.0))) < 0.51, 10);
        CHECK(fabs(mask.frame.size.height - clipFrame0.size.height) < 0.51, 11);
        CHECK(fabs(mask.cornerRadius - 12.0) < 0.01, 12);
        CHECK((mask.maskedCorners & (kCALayerMinXMinYCorner | kCALayerMinXMaxYCorner)) ==
              (kCALayerMinXMinYCorner | kCALayerMinXMaxYCorner), 13);
        CHECK(CGRectEqualToRect(clip.frame, clipFrame0), 14);
        CHECK(fabs(page.frame.size.width - pageFrame0.size.width) < 0.51, 15);
        CHECK([evalJS(page, @"window.innerWidth") isEqualToString:inner0], 16);

        // Slide frames: only the mask edge moves; the page never reflows.
        const uint32_t widths[] = {160u, 190u, 220u};
        for (int i = 0; i < 3; i++) {
            uint32_t w = widths[i];
            fish_set_insets_anim(1, 56, 8, 56, 8, i < 2 ? 1u : 0u);
            fish_set_rail_mask(1, w, 1);
            pump(0.03);
            CHECK(clip.layer.mask == mask, 17);
            CHECK(fabs(mask.frame.origin.x - (w - 56.0)) < 0.51, 18);
            CHECK(fabs(mask.frame.size.width - (clipFrame0.size.width - (w - 56.0))) < 0.51, 19);
            CHECK(CGRectEqualToRect(clip.frame, clipFrame0), 20);
            CHECK(fabs(page.frame.size.width - pageFrame0.size.width) < 0.51, 21);
            CHECK([evalJS(page, @"window.innerWidth") isEqualToString:inner0], 22);
        }

        // Window resize: the mask frame tracks the new clip width.
        [probeWindow setContentSize:NSMakeSize(900.0, 700.0)];
        pump(0.15);
        [clip.superview layoutSubtreeIfNeeded];
        pump(0.05);
        CGRect resized = clip.frame;
        CHECK(fabs(resized.origin.x - 56.0) < 0.51, 23);
        CHECK(fabs(resized.size.width - (900.0 - 56.0 - 8.0)) < 0.51, 24);
        CHECK(clip.layer.mask != nil, 25);
        CHECK(fabs(clip.layer.mask.frame.origin.x - (220.0 - 56.0)) < 0.51, 26);
        CHECK(fabs(clip.layer.mask.frame.size.width - (resized.size.width - (220.0 - 56.0))) < 0.51, 27);
        CHECK(fabs(clip.layer.mask.frame.size.height - resized.size.height) < 0.51, 28);

        // Push mode: the mask is removed and the clip re-insets with the rail.
        syncTabs(220, 8, 11);
        fish_set_rail_mask(1, 220, 0);
        pump(0.1);
        CHECK(clip.layer.mask == nil, 29);
        CHECK(fabs(clip.frame.origin.x - 220.0) < 0.51, 30);
        CHECK(fabs(clip.frame.size.width - (900.0 - 220.0 - 8.0)) < 0.51, 31);

        // Rail grip still tracks the animated width pushed by Blood.
        fish_set_rail_grip(1, 222, 1);
        pump(0.05);
        NSLayoutConstraint *gripX = [owner valueForKey:@"gripX"];
        CHECK(gripX != nil && fabs(gripX.constant - 222.0) < 0.01, 32);
        CHECK(grip.hidden == NO, 33);
        fish_set_rail_grip(1, 58, 0);
        pump(0.05);
        CHECK(grip.hidden == YES, 34);

        fish_detach(1);
        printf("Passed PageHost rail mask probe\n");
        return 0;
    }
}
