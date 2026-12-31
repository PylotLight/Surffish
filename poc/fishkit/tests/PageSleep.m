// Sleep/wake probe: compiles the real native adapter with stubbed Blood ui
// seams and verifies that a sleeping tab restores its URL, content and scroll
// offset, while a tab holding unsaved form input refuses to sleep.
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#include "mac/ui_types.h"

uint32_t fish_attach(uint64_t host);
void fish_detach(uint64_t host);
void fish_layout(uint64_t host, uint32_t left, uint32_t right, uint32_t count,
                 uint32_t i0, uint32_t i1, uint32_t i2, uint32_t i3,
                 uint32_t i4, uint32_t i5, uint32_t i6, uint32_t i7,
                 uint32_t selected, uint32_t material, uint32_t profile, uint32_t shield,
                 const uint64_t *excs, uint64_t exc_count,
                 uint32_t split, uint32_t companion);
void fish_open_url(uint64_t host, uint32_t identity, const uint8_t *urlBytes, uint64_t len);
void fish_sleep_tab(uint64_t host, uint32_t identity);
uint64_t fish_tab_title(uint64_t host, uint32_t identity, uint8_t *dst, uint64_t cap);
uint32_t fish_audio_count(uint64_t host);
WKWebView *fish_extension_page(uint64_t host, uint32_t slot);

static NSWindow *probeWindow;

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

static void pump(double secs) {
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:secs];
    while ([deadline timeIntervalSinceNow] > 0) {
        [[NSRunLoop mainRunLoop] runMode:NSDefaultRunLoopMode
                             beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.02]];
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
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:3.0];
    while (!done && [deadline timeIntervalSinceNow] > 0) {
        [[NSRunLoop mainRunLoop] runMode:NSDefaultRunLoopMode
                             beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.02]];
    }
    return out ?: @"<timeout>";
}

static void layout(uint32_t a, uint32_t b, uint32_t selected) {
    uint32_t count = a == 0 ? (b == 0 ? 0 : 1) : (b == 0 ? 1 : 2);
    fish_layout(1, 58, 8, count, a, b, 0, 0, 0, 0, 0, 0, selected, 0, 0, 1, 0, 0, 0, 0);
}

static uint64_t titleLen(uint32_t id) {
    uint8_t buf[256] = {0};
    return fish_tab_title(1, id, buf, sizeof(buf) - 1);
}

static BOOL waitForJS(WKWebView *web, NSString *js, NSString *expected, double secs) {
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:secs];
    while ([deadline timeIntervalSinceNow] > 0) {
        if ([evalJS(web, js) isEqualToString:expected]) return YES;
        pump(0.1);
    }
    return NO;
}

#define CHECK(expr, code)                     \
    do {                                     \
        if (!(expr)) {                       \
            printf("failed %d at %s\n", (code), #expr); \
            return code;                     \
        }                                    \
    } while (0)

int main(int argc, char **argv) {
    @autoreleasepool {
        if (argc < 2) {
            printf("usage: check-page-sleep URL\n");
            return 2;
        }
        NSString *urlStr = [NSString stringWithUTF8String:argv[1]];
        // Shorten the audio silence grace so the probe can cover both the
        // abort inside the window and eligibility after it expires.
        setenv("FISHKIT_AUDIO_GRACE_SECS", "2", 1);
        // Keep the probe invisible and non-activating: no Dock icon, no focus
        // steal, and no window flash while still letting WebKit load offscreen.
        NSApplication *app = [NSApplication sharedApplication];
        app.activationPolicy = NSApplicationActivationPolicyProhibited;
        probeWindow = [[NSWindow alloc] initWithContentRect:NSMakeRect(-10000, -10000, 800, 480)
                                                  styleMask:NSWindowStyleMaskBorderless
                                                    backing:NSBackingStoreBuffered
                                                      defer:YES];
        probeWindow.alphaValue = 0.0;
        probeWindow.ignoresMouseEvents = YES;
        [probeWindow orderBack:nil];
        CHECK(fish_attach(1) == 1, 1);
        layout(11, 22, 11);
        fish_open_url(1, 11, (const uint8_t *)urlStr.UTF8String, urlStr.length);
        WKWebView *page = fish_extension_page(1, 0);
        CHECK(page != nil, 2);
        CHECK(waitForJS(page,
                        @"document.getElementById('heading') ? document.getElementById('heading').textContent : ''",
                        @"Content survives sleep", 10.0), 3);

        // Unsaved input must keep the tab alive and preserve the typed text.
        evalJS(page, @"document.getElementById('field').value = 'typed draft'");
        layout(11, 22, 22);
        fish_sleep_tab(1, 11);
        pump(1.2);
        CHECK(titleLen(11) > 0, 4);
        WKWebView *still = fish_extension_page(1, 0);
        CHECK(still != nil, 5);
        CHECK([evalJS(still, @"document.getElementById('field').value")
               isEqualToString:@"typed draft"], 6);

        // A clean tab sleeps, then wakes with its content and scroll restored.
        evalJS(still, @"document.getElementById('field').value = ''; window.scrollTo(0, 500);");
        pump(0.2);
        // Reselect while the WebKit probe is outstanding. The old callback
        // must not retire this live page or publish a stale scroll position.
        fish_sleep_tab(1, 11);
        layout(11, 22, 11);
        pump(0.2);
        CHECK(fish_extension_page(1, 0) == still && !still.hidden, 22);
        id owner = still.navigationDelegate;
        CHECK(![[owner valueForKey:@"savedScrollPositions"] objectForKey:@11], 23);
        layout(11, 22, 22);
        fish_sleep_tab(1, 11);
        layout(22, 0, 22);
        NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:8.0];
        while ([deadline timeIntervalSinceNow] > 0 && titleLen(11) > 0) pump(0.05);
        CHECK(titleLen(11) == 0, 7);

        NSTimeInterval wakeStart = NSProcessInfo.processInfo.systemUptime;
        layout(11, 22, 11);
        WKWebView *woken = fish_extension_page(1, 0);
        CHECK(woken != nil, 8);
        CHECK(waitForJS(woken,
                        @"document.getElementById('heading') ? document.getElementById('heading').textContent : ''",
                        @"Content survives sleep", 10.0), 9);
        double scrollY = 0.0;
        NSDate *scrollDeadline = [NSDate dateWithTimeIntervalSinceNow:5.0];
        while ([scrollDeadline timeIntervalSinceNow] > 0) {
            scrollY = [evalJS(woken, @"window.scrollY") doubleValue];
            if (scrollY > 300.0) break;
            pump(0.1);
        }
        CHECK(scrollY > 300.0, 10);
        // The fixture deliberately holds one image open. The document
        // should be scrolled and usable before the load event.
        NSImageView *overlay = [owner valueForKey:@"wakeOverlay"];
        while (!overlay.hidden && woken.loading && [scrollDeadline timeIntervalSinceNow] > 0) pump(0.01);
        CHECK(overlay.hidden && woken.loading, 24);
        printf("Wake to restored scroll and visible content: %.0f ms\n",
               (NSProcessInfo.processInfo.systemUptime - wakeStart) * 1000);
        layout(11, 22, 22);
        layout(11, 22, 11);
        CHECK(overlay.hidden && !woken.hidden && fish_extension_page(1, 0) == woken, 25);

        // A background tab playing audible media must never sleep.
        NSString *base = [urlStr hasSuffix:@"/sleep"] ? [urlStr substringToIndex:urlStr.length - 6] : urlStr;
        NSString *mediaURL = [base stringByAppendingString:@"/media?run=audio"];
        layout(11, 22, 11);
        fish_open_url(1, 22, (const uint8_t *)mediaURL.UTF8String, mediaURL.length);
        WKWebView *media = fish_extension_page(1, 1);
        CHECK(media != nil, 11);
        CHECK(waitForJS(media,
                        @"document.getElementById('player') && !document.getElementById('player').paused && document.getElementById('player').readyState >= 2 ? '1' : '0'",
                        @"1", 10.0), 12);
        // Unmute the muted autoplay fixture so WebKit reports audible playback.
        evalJS(media, @"document.getElementById('player').muted = false");
        NSDate *audioDeadline = [NSDate dateWithTimeIntervalSinceNow:5.0];
        while ([audioDeadline timeIntervalSinceNow] > 0 && fish_audio_count(1) == 0) pump(0.05);
        CHECK(fish_audio_count(1) >= 1, 13);
        // The sleep request must abort and leave the playing tab alive.
        fish_sleep_tab(1, 22);
        pump(1.2);
        CHECK(titleLen(22) > 0, 14);
        CHECK(fish_audio_count(1) >= 1, 15);
        WKWebView *mediaStill = fish_extension_page(1, 1);
        CHECK(mediaStill != nil, 16);
        CHECK([evalJS(mediaStill, @"document.getElementById('player').paused") isEqualToString:@"0"], 17);

        // A momentary audio gap (track change/ad transition: paused with the
        // player reset to the start) must not let the sleep path unload a tab
        // that was just audible.
        evalJS(mediaStill, @"(()=>{const p=document.getElementById('player');p.pause();p.currentTime=0;return 'gap';})()");
        NSDate *gapDeadline = [NSDate dateWithTimeIntervalSinceNow:5.0];
        while ([gapDeadline timeIntervalSinceNow] > 0 && fish_audio_count(1) != 0) pump(0.05);
        CHECK(fish_audio_count(1) == 0, 18);
        fish_sleep_tab(1, 22);
        pump(1.2);
        CHECK(titleLen(22) > 0, 19);
        WKWebView *gapStill = fish_extension_page(1, 1);
        CHECK(gapStill != nil, 20);
        // Once the silence grace window has elapsed the tab may sleep again.
        pump(2.5);
        fish_sleep_tab(1, 22);
        NSDate *sleepDeadline = [NSDate dateWithTimeIntervalSinceNow:8.0];
        while ([sleepDeadline timeIntervalSinceNow] > 0 && titleLen(22) > 0) pump(0.05);
        CHECK(titleLen(22) == 0, 21);
        fish_detach(1);
        printf("Passed PageHost sleep/wake content, scroll, dirty-form, audio and audio-gap grace preservation\n");
        return 0;
    }
}
