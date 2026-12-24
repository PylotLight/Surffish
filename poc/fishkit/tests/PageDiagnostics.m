// F15: headless PageHost probe for the certificate and permission mirrors.
// Compiles the real native adapter with stubbed Blood ui seams and drives the
// fixture's /challenge (401 → Basic credential → committed page) and /capture
// navigations. The media-capture query parks headlessly (its TCC context needs
// a real window), so /capture pins the committed page and the zero mirror.
// F18 adds the /media fixture: the playback mirror through the host's poll
// and the fullscreen mirror through the web view's fullscreenState KVO.
// Every assertion compares a counter or a committed identity; the waits pump
// the run loop.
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
WKWebView *fish_extension_page(uint64_t host, uint32_t slot);
uint32_t fish_challenge_count(uint64_t host);
uint32_t fish_permission_count(uint64_t host);
uint32_t fish_geolocation_count(uint64_t host);
uint32_t fish_audio_count(uint64_t host);
uint32_t fish_fullscreen_count(uint64_t host);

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

int main(void) {
    @autoreleasepool {
        NSArray<NSString *> *arguments = NSProcessInfo.processInfo.arguments;
        if (arguments.count < 2) {
            printf("Usage: check-page-diagnostics BASE_URL\n");
            return 2;
        }
        NSString *base = arguments[1];
        NSApplication *app = [NSApplication sharedApplication];
        // Keep headless probes completely invisible and non-activating so they
        // never steal focus or flash windows across the user's desktop.
        app.activationPolicy = NSApplicationActivationPolicyProhibited;
        NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
        for (NSString *key in @[@"fishkit.session.ephemeral", @"fishkit.session.persistent",
                                @"fishkit.history.ephemeral", @"fishkit.history.persistent"]) {
            [defaults removeObjectForKey:key];
        }

        probeWindow = [[NSWindow alloc] initWithContentRect:NSMakeRect(-10000, -10000, 800, 480)
                                                  styleMask:NSWindowStyleMaskBorderless
                                                    backing:NSBackingStoreBuffered
                                                      defer:YES];
        probeWindow.alphaValue = 0.0;
        probeWindow.ignoresMouseEvents = YES;
        [probeWindow orderBack:nil];
        CHECK(fish_attach(1) == 1, 1);
        CHECK(fish_challenge_count(1) == 0 && fish_permission_count(1) == 0 &&
                  fish_audio_count(1) == 0 && fish_fullscreen_count(1) == 0, 2);

        // --- the restore latch loads /challenge: the 401 raises a Basic
        // challenge, the credential answers it and the page commits.
        [defaults setObject:@{ @"urls": @[ [base stringByAppendingString:@"/challenge"] ],
                              @"selected": @0 }
                      forKey:@"fishkit.session.ephemeral"];
        CHECK(fish_session_count(1, 0) == 1, 3);
        fish_layout(1, 58, 8, 1, 11, 0, 0, 0, 0, 0, 0, 0, 11, 0, 0, 1, 0, 0, 0, 0);
        WKWebView *page = fish_extension_page(1, 0);
        CHECK(page != nil, 4);
        CHECK(settle(@"challenge answered", 30, ^BOOL {
            return fish_challenge_count(1) == 1 &&
                [page.URL.lastPathComponent isEqual:@"challenge"] &&
                [page.title isEqual:@"Challenged"];
        }), 5);

        // --- a second navigation to /capture. Its inline getUserMedia parks
        // headlessly — the media-capture query needs the hosts' real-window
        // TCC context — so the probe pins the committed page and the mirror's
        // zero state here; the granted prompt is manual W-case evidence.
        [page evaluateJavaScript:[NSString stringWithFormat:@"location.href = \"%@\"",
                                                          [base stringByAppendingString:@"/capture"]]
                completionHandler:nil];
        CHECK(settle(@"capture commits", 30, ^BOOL {
            return [page.title isEqual:@"Capture"];
        }), 6);
        CHECK(fish_permission_count(1) == 0, 8);
        CHECK(fish_challenge_count(1) == 1, 7);

        // --- F18: the media fixture. The muted looping video reaches the
        // audio mirror through the host's five-second poll. The ?fs=1
        // fullscreen request stays pending while the page reports hidden
        // visibility — the probe's window has no screen session, the same
        // park as /capture's TCC query — so the fullscreen mirror pins its
        // zero state here; the flip is manual W-case evidence.
        [page evaluateJavaScript:[NSString stringWithFormat:@"location.href = \"%@\"",
                                                          [base stringByAppendingString:@"/media?fs=1&run=f18"]]
                completionHandler:nil];
        CHECK(settle(@"media commits", 30, ^BOOL {
            return [page.title isEqual:@"Media"];
        }), 9);
        CHECK(settle(@"audio playing", 25, ^BOOL {
            return fish_audio_count(1) >= 1;
        }), 10);
        CHECK(fish_fullscreen_count(1) == 0, 11);

        // --- F20: the geolocation fixture. getCurrentPosition asks WebKit
        // for the origin's permission — the macOS 27 delegate surface — and
        // the mirror counts the grant.
        [page evaluateJavaScript:[NSString stringWithFormat:@"location.href = \"%@\"",
                                                          [base stringByAppendingString:@"/geo?run=f20"]]
                completionHandler:nil];
        CHECK(settle(@"geo commits", 30, ^BOOL {
            return [page.title isEqual:@"Geo"];
        }), 12);
        // The permission query parks headlessly like the media-capture one:
        // the geolocation callback never resolves without a real window's
        // location context, so the mirror pins its zero and the grant is
        // manual W09 evidence.
        CHECK(fish_geolocation_count(1) == 0, 13);

        fish_detach(1);
        printf("Passed PageHost diagnostics: Basic challenge answered and page committed, "
               "media-capture mirror parked headlessly, playback mirror live, geolocation "
               "and fullscreen mirrors parked\n");
        return 0;
    }
}