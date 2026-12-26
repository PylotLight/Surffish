// F13: headless PageHost download probe. Compiles the real native adapter
// with stubbed Blood ui seams, attaches a real NSWindow and drives two
// attachment downloads through the fixture server: the first via the session
// restore latch, the second via a page navigation. Every assertion compares a
// counter, the suggested filename or the written file; the waits pump the run
// loop, never sleep on a delay.
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#include <stdlib.h>
#include <string.h>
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
uint32_t fish_download_total(uint64_t host);
uint32_t fish_download_running(uint64_t host);
uint32_t fish_download_done(uint64_t host);
uint32_t fish_download_failed(uint64_t host);
uint32_t fish_download_cancelled(uint64_t host);
uint32_t fish_download_state(uint64_t host, uint32_t index);
uint64_t fish_download_received(uint64_t host, uint32_t index);
uint64_t fish_download_expected(uint64_t host, uint32_t index);
uint32_t fish_download_reveal(uint64_t host, uint32_t index);
uint32_t fish_download_cancel(uint64_t host, uint32_t index);
uint64_t fish_tab_url(uint64_t host, uint32_t identity, uint8_t *dst, uint64_t cap);
uint32_t fish_download_remove(uint64_t host, uint32_t index);
uint32_t fish_download_clear_finished(uint64_t host);
void fish_download_set_dir(uint64_t host, const uint8_t *bytes, uint64_t len);
uint32_t fish_download_url(uint64_t host, const uint8_t *bytes, uint64_t len);
void fish_clamp_window(uint64_t host);
const char *fish_download_suggested(uint64_t host);
void fish_open_url(uint64_t host, uint32_t identity, const uint8_t *urlBytes, uint64_t len);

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
        // Quiet seam: the probe owns the screen, so reveal/open must not pop
        // Finder or LaunchServices windows over it.
        setenv("FISHKIT_DOWNLOADS_QUIET", "1", 1);
        NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
        for (NSString *key in @[@"fishkit.session.ephemeral", @"fishkit.session.persistent",
                                @"fishkit.history.ephemeral", @"fishkit.history.persistent"]) {
            [defaults removeObjectForKey:key];
        }

        probeWindow = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 800, 480)
                                                  styleMask:NSWindowStyleMaskTitled
                                                    backing:NSBackingStoreBuffered
                                                      defer:YES];
        // Destination names are uniquified now, so clear stale probe files
        // from earlier runs before asserting on the first download.
        NSString *tmpFolder =
            [NSTemporaryDirectory() stringByAppendingPathComponent:@"fishkit-downloads"];
        [[NSFileManager defaultManager] removeItemAtPath:[tmpFolder stringByAppendingPathComponent:@"fishkit-catch.txt"] error:nil];
        [[NSFileManager defaultManager] removeItemAtPath:[tmpFolder stringByAppendingPathComponent:@"fishkit-catch (1).txt"] error:nil];
        [[NSFileManager defaultManager] removeItemAtPath:[tmpFolder stringByAppendingPathComponent:@"fishkit-inline.bin"] error:nil];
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
        // Drive the page through the real open_url path (what Blood does)
        // so the committed URL lands in the tab mirror, not just WKWebView.
        NSString *firstURL = [base stringByAppendingString:@"/download"];
        fish_open_url(1, 11, (const uint8_t *)firstURL.UTF8String, firstURL.length);
        CHECK(settle(@"second download", 30, ^BOOL {
            return fish_download_total(1) == 2 && fish_download_done(1) == 2;
        }), 10);
        CHECK(fish_download_running(1) == 0 && fish_download_failed(1) == 0, 11);

        // --- an inline octet-stream (.bin, like a linked .exe) downloads
        // instead of failing the page: the visible page keeps its URL and
        // the file lands with the suggested name.
        char beforeBuf[1024];
        uint64_t beforeLen = fish_tab_url(1, 11, (uint8_t *)beforeBuf, sizeof(beforeBuf) - 1);
        beforeBuf[beforeLen < sizeof(beforeBuf) ? beforeLen : sizeof(beforeBuf) - 1] = '\0';
        NSString *beforeInlineURL = [NSString stringWithUTF8String:beforeBuf] ?: @"";
        NSString *secondInlineURL = [base stringByAppendingString:@"/download-inline"];
        fish_open_url(1, 11, (const uint8_t *)secondInlineURL.UTF8String, secondInlineURL.length);
        CHECK(settle(@"tab URL stays on the page", 30, ^BOOL {
            char buf[1024];
            uint64_t n = fish_tab_url(1, 11, (uint8_t *)buf, sizeof(buf) - 1);
            buf[n < sizeof(buf) ? n : sizeof(buf) - 1] = '\0';
            return [[NSString stringWithUTF8String:buf] isEqualToString:beforeInlineURL];
        }), 61);
        CHECK(settle(@"inline download completes", 30, ^BOOL {
            return fish_download_total(1) == 3 && fish_download_done(1) == 3;
        }), 12);
        CHECK([[NSString stringWithUTF8String:fish_download_suggested(1)]
                  isEqual:@"fishkit-inline.bin"], 13);
        CHECK(settle(@"page URL stable", 30, ^BOOL {
            char buf[1024];
            uint64_t n = fish_tab_url(1, 11, (uint8_t *)buf, sizeof(buf) - 1);
            buf[n < sizeof(buf) ? n : sizeof(buf) - 1] = '\0';
            return [[NSString stringWithUTF8String:buf] isEqualToString:beforeInlineURL];
        }), 14);
        NSString *inlineBody = [NSString stringWithContentsOfURL:
            [NSURL fileURLWithPath:[tmpFolder stringByAppendingPathComponent:@"fishkit-inline.bin"]]
            encoding:NSUTF8StringEncoding error:nil];
        CHECK([inlineBody isEqual:@"Inline octet-stream payload.\n"], 15);
        // Non-streamed responses carry Content-Length: expected is exact.
        CHECK(fish_download_expected(1, 0) == strlen("Inline octet-stream payload.\n"), 32);
        CHECK(fish_download_reveal(1, 0) == 1, 16);

        // --- removing a finished entry shrinks the manager list.
        CHECK(fish_download_remove(1, 0) == 1 && fish_download_total(1) == 2, 17);

        // --- the trickled download reports progress, then cancels clean.
        [page evaluateJavaScript:[NSString stringWithFormat:@"location.href = \"%@\"",
                                                           [base stringByAppendingString:@"/download-slow"]]
                completionHandler:nil];
        CHECK(settle(@"slow download starts", 30, ^BOOL {
            return fish_download_total(1) == 3 && fish_download_running(1) == 1;
        }), 18);
        CHECK(settle(@"slow download progresses", 30, ^BOOL {
            uint64_t got = fish_download_received(1, 0);
            uint64_t want = fish_download_expected(1, 0);
            return got > 0 && (want == 0 || got < want);
        }), 19);
        // The trickled fixture streams chunked (no Content-Length), so the
        // total stays unknown mid-flight and received bytes carry progress.
        CHECK(fish_download_expected(1, 0) == 0, 20);
        CHECK(fish_download_cancel(1, 0) == 1, 21);
        CHECK(settle(@"slow download cancelled", 30, ^BOOL {
            uint32_t state = fish_download_state(1, 0);
            return (fish_download_cancelled(1) == 1 || fish_download_failed(1) == 1) &&
                   fish_download_running(1) == 0 && state == 3;
        }), 22);

        // Clear-finished empties the settled entries (list only). WebKit may
        // cancel the transient's load before the delegate resolves, landing
        // the record as failed instead of cancelled; both are settled.
        uint32_t settled = fish_download_done(1) + fish_download_cancelled(1) + fish_download_failed(1);
        CHECK(settled == 3, 23);
        CHECK(fish_download_clear_finished(1) == settled, 24);
        CHECK(fish_download_total(1) == 0 && fish_download_done(1) == 0 &&
              fish_download_cancelled(1) == 0, 25);

        // --- a chosen downloads folder becomes the new default location.
        NSString *customDir = [NSTemporaryDirectory() stringByAppendingPathComponent:
            [NSString stringWithFormat:@"fishkit-dl-probe-%d", (int)getpid()]];
        fish_download_set_dir(1, (const uint8_t *)customDir.UTF8String, strlen(customDir.UTF8String));
        [page evaluateJavaScript:[NSString stringWithFormat:@"location.href = \"%@\"",
                                                           [base stringByAppendingString:@"/download"]]
                completionHandler:nil];
        CHECK(settle(@"custom-dir download completes", 30, ^BOOL {
            return fish_download_total(1) == 1 && fish_download_done(1) == 1;
        }), 25);
        CHECK([[NSFileManager defaultManager] fileExistsAtPath:
                  [customDir stringByAppendingPathComponent:@"fishkit-catch.txt"]], 26);

        // --- the explicit-URL path (context menu / _blank) downloads
        // through a transient view without touching the visible page.
        NSString *inlineURL = [base stringByAppendingString:@"/download-inline"];
        CHECK(fish_download_url(1, (const uint8_t *)inlineURL.UTF8String, strlen(inlineURL.UTF8String)) == 1, 27);
        CHECK(settle(@"transient download completes", 30, ^BOOL {
            return fish_download_total(1) == 2 && fish_download_done(1) == 2;
        }), 28);
        CHECK([[NSString stringWithUTF8String:fish_download_suggested(1)]
                  isEqual:@"fishkit-inline.bin"], 29);
        CHECK([[NSFileManager defaultManager] fileExistsAtPath:
                  [customDir stringByAppendingPathComponent:@"fishkit-inline.bin"]], 30);

        // --- an oversized window frame clamps inside the visible screen.
        NSScreen *screen = NSScreen.mainScreen;
        if (screen && !NSIsEmptyRect(screen.visibleFrame)) {
            NSRect vf = screen.visibleFrame;
            [probeWindow setFrame:NSMakeRect(vf.origin.x - 120, vf.origin.y - 80,
                                             vf.size.width + 240, vf.size.height + 160) display:NO];
            fish_clamp_window(1);
            NSRect f = probeWindow.frame;
            CHECK(f.size.width <= vf.size.width + 1 && f.size.height <= vf.size.height + 1 &&
                  f.origin.x >= vf.origin.x - 1 && f.origin.y >= vf.origin.y - 1 &&
                  NSMaxX(f) <= NSMaxX(vf) + 1 && NSMaxY(f) <= NSMaxY(vf) + 1, 31);
        } else {
            printf("skipped window clamp check: no screen\n");
        }

        [[NSFileManager defaultManager] removeItemAtPath:customDir error:nil];
        fish_detach(1);
        printf("Passed PageHost downloads: restore-latch and navigation starts, "
               "suggested filename, destination body, independent counts, inline "
               "octet-stream keeps the page, progress + cancel, remove/clear, "
               "custom folder, transient URL download, and window clamp\n");
        return 0;
    }
}