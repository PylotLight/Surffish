// F13: headless PageHost download probe. Compiles the real native adapter
// with stubbed Blood ui seams, attaches a real NSWindow and drives two
// attachment downloads through the fixture server: the first via the session
// restore latch, the second via a page navigation. Every assertion compares a
// counter, the suggested filename or the written file; the waits pump the run
// loop, never sleep on a delay.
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
uint32_t fish_download_total(uint64_t host);
uint32_t fish_download_running(uint64_t host);
uint32_t fish_download_done(uint64_t host);
uint32_t fish_download_failed(uint64_t host);
const char *fish_download_suggested(uint64_t host);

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
            printf("Usage: check-page-downloads BASE_URL\n");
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
        CHECK(fish_download_total(1) == 0, 2);

        // --- the restore latch loads /download; the attachment becomes a
        // WKDownload instead of a committed page.
        [defaults setObject:@{ @"urls": @[ [base stringByAppendingString:@"/download"] ],
                              @"selected": @0 }
                      forKey:@"fishkit.session.ephemeral"];
        CHECK(fish_session_count(1, 0) == 1, 3);
        fish_layout(1, 58, 8, 1, 11, 0, 0, 0, 0, 0, 0, 0, 11, 0, 0, 1, 0, 0, 0, 0);
        CHECK(settle(@"download starts", 30, ^BOOL {
            return fish_download_total(1) == 1 && fish_download_running(1) == 1;
        }), 4);
        CHECK([[NSString stringWithUTF8String:fish_download_suggested(1)]
                  isEqual:@"fishkit-catch.txt"], 5);

        // --- it settles as done and the destination file holds the body.
        CHECK(settle(@"download completes", 30, ^BOOL {
            return fish_download_done(1) == 1 && fish_download_running(1) == 0;
        }), 6);
        CHECK(fish_download_failed(1) == 0, 7);
        NSString *folder =
            [NSTemporaryDirectory() stringByAppendingPathComponent:@"fishkit-downloads"];
        NSURL *destination = [NSURL fileURLWithPath:[folder stringByAppendingPathComponent:@"fishkit-catch.txt"]];
        NSString *body = [NSString stringWithContentsOfURL:destination
                                                  encoding:NSUTF8StringEncoding error:nil];
        CHECK([body isEqual:@"Caught in a FishKit net.\n"], 8);

        // --- a second download through a page navigation counts independently.
        WKWebView *page = fish_extension_page(1, 0);
        CHECK(page != nil, 9);
        [page evaluateJavaScript:[NSString stringWithFormat:@"location.href = \"%@\"",
                                                          [base stringByAppendingString:@"/download"]]
                completionHandler:nil];
        CHECK(settle(@"second download", 30, ^BOOL {
            return fish_download_total(1) == 2 && fish_download_done(1) == 2;
        }), 10);
        CHECK(fish_download_running(1) == 0 && fish_download_failed(1) == 0, 11);

        fish_detach(1);
        printf("Passed PageHost downloads: restore-latch and navigation starts, "
               "suggested filename, destination body and independent counts\n");
        return 0;
    }
}