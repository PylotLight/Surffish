// F15: headless PageHost probe for the certificate and permission mirrors.
// Compiles the real native adapter with stubbed Blood ui seams and drives the
// fixture's /challenge (401 without an automatic credential) and /capture
// navigations. The media-capture query parks headlessly (its TCC context needs
// a real window), so /capture pins the committed page and the zero mirror.
// F18 adds the /media fixture: the playback mirror through the host's poll
// and the fullscreen mirror through the web view's fullscreenState KVO.
// Every assertion compares a counter or a committed identity; the waits pump
// the run loop.
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>
#include "mac/ui_types.h"

uint32_t fish_attach(uint64_t host);
void fish_detach(uint64_t host);
void fish_layout(uint64_t host, uint32_t left, uint32_t right, uint32_t count,
                 uint32_t i0, uint32_t i1, uint32_t i2, uint32_t i3,
                 uint32_t i4, uint32_t i5, uint32_t i6, uint32_t i7,
                 uint32_t selected, uint32_t material, uint32_t profile, uint32_t shield,
                 const uint64_t *excs, uint64_t exc_count,
                 uint32_t split, uint32_t companion);
uint32_t fish_session_count(uint64_t host, uint32_t persistent);
WKWebView *fish_extension_page(uint64_t host, uint32_t slot);
uint32_t fish_challenge_count(uint64_t host);
uint32_t fish_permission_count(uint64_t host);
uint32_t fish_geolocation_count(uint64_t host);
uint32_t fish_audio_count(uint64_t host);
uint32_t fish_reader_toggle(uint64_t host);
uint32_t fish_reader_active(uint64_t host);
uint32_t fish_reader_ready(uint64_t host);
uint32_t fish_screenshot(uint64_t host);
uint32_t fish_screenshot_saved(uint64_t host);
uint32_t fish_read_aloud_start(uint64_t host);
uint32_t fish_read_aloud_stop(uint64_t host);
uint32_t fish_read_aloud_active(uint64_t host);
uint64_t fish_read_aloud_progress(uint64_t host);
uint32_t fish_check_updates(uint64_t host);
uint64_t fish_update_status(uint64_t host, uint8_t *dst, uint64_t cap);
uint32_t fish_fullscreen_count(uint64_t host);
uint32_t fish_broker_configure(uint64_t host, uint32_t port, uint32_t direct_fallback, uint32_t kill_switch);
uint32_t fish_ssh_phase(uint64_t host);

static uint32_t pick_free_port(void) {
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) return 0;
    struct sockaddr_in addr = {0};
    addr.sin_len = sizeof(addr);
    addr.sin_family = AF_INET;
    addr.sin_port = 0;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (bind(fd, (struct sockaddr *)&addr, sizeof(addr)) != 0) {
        close(fd);
        return 0;
    }
    socklen_t len = sizeof(addr);
    uint32_t port = 0;
    if (getsockname(fd, (struct sockaddr *)&addr, &len) == 0) {
        port = (uint32_t)ntohs(addr.sin_port);
    }
    close(fd);
    return port;
}

static int socks5_connect_loopback(uint32_t proxyPort, uint16_t dstPort, uint8_t *outRep) {
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) return -1;
    struct sockaddr_in addr = {0};
    addr.sin_len = sizeof(addr);
    addr.sin_family = AF_INET;
    addr.sin_port = htons((uint16_t)proxyPort);
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (connect(fd, (struct sockaddr *)&addr, sizeof(addr)) != 0) {
        close(fd);
        return -1;
    }
    struct timeval tv = { .tv_sec = 5, .tv_usec = 0 };
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
    const uint8_t greet[3] = {0x05, 0x01, 0x00};
    uint8_t gresp[2] = {0};
    if (send(fd, greet, 3, 0) != 3 || recv(fd, gresp, 2, MSG_WAITALL) != 2 ||
        gresp[0] != 0x05 || gresp[1] != 0x00) {
        close(fd);
        return -1;
    }
    uint8_t req[10] = {
        0x05, 0x01, 0x00, 0x01,
        127, 0, 0, 1,
        (uint8_t)((dstPort >> 8) & 0xFF),
        (uint8_t)(dstPort & 0xFF),
    };
    uint8_t reply[10] = {0};
    if (send(fd, req, 10, 0) != 10 || recv(fd, reply, 10, MSG_WAITALL) != 10) {
        close(fd);
        return -1;
    }
    if (outRep) *outRep = reply[1];
    if (reply[0] != 0x05 || reply[1] != 0x00) {
        close(fd);
        return -1;
    }
    return fd;
}

static NSWindow *probeWindow;
static NSWindow *probeWindow2;

// Stubbed seams: the probe never draws a scene, only reconciles tabs.
void *blood_mac_nswindow(uint64_t host) {
    if (host == 2 && probeWindow2) return (__bridge void *)probeWindow2;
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
        // F26: the screenshot save reveals in Finder; keep the probe quiet
        // like the downloads probe so it never flashes the user's desktop.
        setenv("FISHKIT_DOWNLOADS_QUIET", "1", 1);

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
        // challenge. Any Authorization header would commit "Challenged" instead.
        [defaults setObject:@{ @"urls": @[ [base stringByAppendingString:@"/challenge"] ],
                              @"selected": @0 }
                      forKey:@"fishkit.session.ephemeral"];
        CHECK(fish_session_count(1, 0) == 1, 3);
        fish_layout(1, 58, 8, 1, 11, 0, 0, 0, 0, 0, 0, 0, 11, 0, 0, 1, 0, 0, 0, 0);
        WKWebView *page = fish_extension_page(1, 0);
        CHECK(page != nil, 4);
        CHECK(settle(@"challenge without a synthetic credential", 30, ^BOOL {
            return fish_challenge_count(1) == 1 &&
                [page.URL.lastPathComponent isEqual:@"challenge"] &&
                [page.title isEqual:@"Authentication required"];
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

        // Inline widgets must be able to initialise a child document. Only
        // the child script can mark the parent ready, even if the iframe
        // fires a load event after a cancelled navigation.
        [page loadHTMLString:@"<title>Waiting</title>"
                              "<iframe srcdoc=\"<script>parent.document.title='Frame ready'</script>\"></iframe>"
                     baseURL:[NSURL URLWithString:base]];
        CHECK(settle(@"inline frame runs", 10, ^BOOL {
            return [page.title isEqual:@"Frame ready"];
        }), 45);

        // --- F18: the media fixture. The muted looping video is not audible,
        // so the host's audibility check keeps the mirror at zero; unmuting
        // it lets the poll report it. The ?fs=1 fullscreen request stays
        // pending while the page reports hidden visibility — the probe's
        // window has no screen session, the same park as /capture's TCC
        // query — so the fullscreen mirror pins its zero state here; the flip
        // is manual W-case evidence.
        [page evaluateJavaScript:[NSString stringWithFormat:@"location.href = \"%@\"",
                                                          [base stringByAppendingString:@"/media?fs=1&run=f18"]]
                completionHandler:nil];
        CHECK(settle(@"media commits", 30, ^BOOL {
            return [page.title isEqual:@"Media"];
        }), 9);
        // Let at least one playback poll run while the video is still muted.
        NSDate *mutedDeadline = [NSDate dateWithTimeIntervalSinceNow:4.0];
        while ([mutedDeadline timeIntervalSinceNow] > 0) pump();
        CHECK(fish_audio_count(1) == 0, 101);
        [page evaluateJavaScript:@"document.getElementById('player').muted = false"
                completionHandler:nil];
        CHECK(settle(@"audio playing", 25, ^BOOL {
            return fish_audio_count(1) >= 1;
        }), 10);
        CHECK(fish_fullscreen_count(1) == 0, 11);
        // A paused sibling media session makes WebKit report the page as
        // Paused even while the player is audible (YouTube keeps paused
        // preview/ad elements around); the mirror must still count it.
        [page evaluateJavaScript:[NSString stringWithFormat:@"location.href = \"%@\"",
                                                          [base stringByAppendingString:@"/media?paused=1&run=f18b"]]
                completionHandler:nil];
        __block BOOL pausedSiblingReady = NO;
        CHECK(settle(@"paused-sibling media commits", 30, ^BOOL {
            if (pausedSiblingReady) return YES;
            [page evaluateJavaScript:@"document.documentElement.dataset.paused === '1'"
                    completionHandler:^(id value, NSError *error) {
                pausedSiblingReady = [value respondsToSelector:@selector(boolValue)] && [value boolValue];
            }];
            return pausedSiblingReady;
        }), 102);
        [page evaluateJavaScript:@"document.getElementById('player').muted = false"
                completionHandler:nil];
        CHECK(settle(@"paused-sibling audio playing", 25, ^BOOL {
            return fish_audio_count(1) >= 1;
        }), 103);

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

        // --- Dynamic shared SOCKS5 broker: direct passthrough when SSH is stopped,
        // fail-closed when Kill Switch is armed, cleanly closed when disabled.
        NSURL *baseURL = [NSURL URLWithString:base];
        uint16_t fixturePort = (uint16_t)baseURL.port.unsignedShortValue;
        uint32_t brokerPort = pick_free_port();
        CHECK(fixturePort > 0 && brokerPort >= 1024, 14);
        CHECK(fish_ssh_phase(1) == 0, 15);
        CHECK(fish_broker_configure(1, brokerPort, 1, 0) == 1, 16);

        uint8_t rep = 0xFF;
        int tunFD = socks5_connect_loopback(brokerPort, fixturePort, &rep);
        CHECK(tunFD >= 0 && rep == 0x00, 17);
        char httpReq[128] = {0};
        snprintf(httpReq, sizeof(httpReq), "GET /lagoon HTTP/1.1\r\nHost: 127.0.0.1:%u\r\nConnection: close\r\n\r\n", fixturePort);
        CHECK(send(tunFD, httpReq, strlen(httpReq), 0) == (ssize_t)strlen(httpReq), 18);
        char httpResp[256] = {0};
        ssize_t got = recv(tunFD, httpResp, sizeof(httpResp) - 1, 0);
        close(tunFD);
        CHECK(got > 12 && strstr(httpResp, "200") != NULL, 19);

        // Kill Switch armed while SSH disconnected must fail closed (REP != 0x00).
        CHECK(fish_broker_configure(1, brokerPort, 1, 1) == 1, 20);
        uint8_t ksRep = 0x00;
        int ksFD = socks5_connect_loopback(brokerPort, fixturePort, &ksRep);
        CHECK(ksFD < 0 && ksRep != 0x00, 21);

        // Disabling fallback closes the broker socket cleanly.
        CHECK(fish_broker_configure(1, brokerPort, 0, 0) == 0, 22);

        // --- F25: the reader view. /lagoon carries a <main> article: the
        // toggle opens the extracted-article overlay (ready mirrors the
        // reader document's own didFinishNavigation), a second toggle and
        // a fresh navigation both close it.
        [page evaluateJavaScript:[NSString stringWithFormat:@"location.href = \"%@\"",
                                                          [base stringByAppendingString:@"/lagoon"]]
                completionHandler:nil];
        CHECK(settle(@"lagoon commits", 30, ^BOOL {
            return [page.title isEqual:@"Lagoon"];
        }), 23);
        CHECK(fish_reader_toggle(1) == 1, 24);
        CHECK(settle(@"reader document ready", 30, ^BOOL {
            return fish_reader_ready(1) == 1;
        }), 25);
        CHECK(fish_reader_active(1) == 1, 26);
        CHECK(fish_reader_toggle(1) == 0 && fish_reader_active(1) == 0, 27);
        // Navigation away from the page closes the reader too.
        CHECK(fish_reader_toggle(1) == 1, 28);
        [page evaluateJavaScript:[NSString stringWithFormat:@"location.href = \"%@\"",
                                                          [base stringByAppendingString:@"/reef"]]
                completionHandler:nil];
        CHECK(settle(@"reader closed by navigation", 30, ^BOOL {
            return fish_reader_active(1) == 0 && [page.title isEqual:@"Reef"];
        }), 29);

        // --- F26: the screenshot. The probe window is off-screen and
        // alpha-zero, so this pins whether WebKit rasterises it at all: the
        // saved counter advancing proves the PNG reached the quiet
        // downloads folder; a park here is the manual W14 evidence.
        CHECK(fish_screenshot(1) == 1, 31);
        CHECK(settle(@"screenshot saved", 30, ^BOOL {
            return fish_screenshot_saved(1) >= 1;
        }), 32);

        // --- F27: read aloud. The page's speech state machine posts its
        // first progress synchronously with the injected script, so the
        // total mirror advances even when headless speechSynthesis never
        // fires onend; the stop check pins the cancel path.
        CHECK(fish_read_aloud_start(1) == 1, 33);
        CHECK(settle(@"read aloud progress", 30, ^BOOL {
            return (fish_read_aloud_progress(1) & 0xFFFFFFFFull) >= 1;
        }), 34);
        CHECK(fish_read_aloud_stop(1) == 1, 35);
        CHECK(settle(@"read aloud stopped", 30, ^BOOL {
            return fish_read_aloud_active(1) == 0;
        }), 36);

        // --- F28: the update check. The probe machine may or may not reach
        // api.github.com; any terminal status (up-to-date / available /
        // error) proves the fetch-and-parse path ran to completion.
        CHECK(fish_check_updates(1) == 1, 37);
        CHECK(settle(@"update status terminal", 30, ^BOOL {
            char buf[128] = {0};
            uint64_t n = fish_update_status(1, (uint8_t *)buf, 127);
            if (!n) return NO;
            NSString *status = [NSString stringWithUTF8String:buf];
            return [status isEqual:@"up-to-date"] || [status hasPrefix:@"available:"] ||
                   [status hasPrefix:@"error:"];
        }), 38);

        // --- F29: multi-window. The host registry replaces the old
        // single-`active` slot: host 2 attaches while host 1 is live and runs
        // its own update check independently; detaching host 1 frees its slot
        // so it can re-attach, a double attach of host 2 is refused, and
        // host 2 keeps serving FFI as the fallback active window.
        probeWindow2 = [[NSWindow alloc] initWithContentRect:NSMakeRect(-10000, -10800, 800, 480)
                                                  styleMask:NSWindowStyleMaskBorderless
                                                    backing:NSBackingStoreBuffered
                                                      defer:YES];
        probeWindow2.alphaValue = 0.0;
        probeWindow2.ignoresMouseEvents = YES;
        [probeWindow2 orderBack:nil];
        CHECK(fish_attach(2) == 1, 39);
        CHECK(fish_check_updates(2) == 1, 40);
        CHECK(settle(@"second window update status", 30, ^BOOL {
            char buf[128] = {0};
            uint64_t n = fish_update_status(2, (uint8_t *)buf, 127);
            if (!n) return NO;
            NSString *status = [NSString stringWithUTF8String:buf];
            return [status isEqual:@"up-to-date"] || [status hasPrefix:@"available:"] ||
                   [status hasPrefix:@"error:"];
        }), 41);
        fish_detach(1);
        CHECK(fish_attach(1) == 1, 42);
        CHECK(fish_attach(2) == 0, 43);
        char status_buf[128] = {0};
        CHECK(fish_update_status(2, (uint8_t *)status_buf, 127) > 0, 44);
        fish_detach(2);

        fish_detach(1);
        printf("Passed PageHost diagnostics: Basic challenge, media playback mirror, "
               "geolocation/fullscreen parked, dynamic SOCKS5 direct passthrough + Kill "
               "Switch, and the multi-window host registry\n");
        return 0;
    }
}
