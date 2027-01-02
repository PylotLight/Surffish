// Headless PageHost probe for manual certificate allow. A loopback HTTPS
// server presents the fixture's self-signed certificate. With the prompt
// denied, the load fails and the error page offers Allow; Allow records
// the host and the reload commits. A later navigation to the same host
// skips the prompt because the host is already trusted.
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#include <string.h>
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
WKWebView *fish_extension_page(uint64_t host, uint32_t slot);
uint32_t fish_cert_allow_visible(uint64_t host);
uint32_t fish_cert_allow(uint64_t host);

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

#define CHECK(expr, code)                     \
    do {                                     \
        if (!(expr)) {                       \
            printf("failed %d at %s\n", (code), #expr); \
            return code;                     \
        }                                    \
    } while (0)

static void pump(void) {
    [[NSRunLoop currentRunLoop] runMode:NSDefaultRunLoopMode
                             beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.02]];
}

static BOOL settle(NSTimeInterval timeout, BOOL (^check)(void)) {
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:timeout];
    while (!check()) {
        if ([deadline timeIntervalSinceNow] <= 0) return NO;
        pump();
    }
    return YES;
}

static void openURL(NSString *url) {
    fish_open_url(1, 11, (const uint8_t *)url.UTF8String, (uint64_t)strlen(url.UTF8String));
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc < 2) {
            printf("Usage: check-page-certs BASE_URL\n");
            return 2;
        }
        NSString *base = [NSString stringWithUTF8String:argv[1]];
        NSApplication *app = [NSApplication sharedApplication];
        app.activationPolicy = NSApplicationActivationPolicyProhibited;
        NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
        for (NSString *key in @[@"fishkit.session.ephemeral", @"fishkit.session.persistent",
                                @"fishkit.history.ephemeral", @"fishkit.history.persistent",
                                @"fishkit.certTrustedHosts"]) {
            [defaults removeObjectForKey:key];
        }
        setenv("FISHKIT_CERT_PROMPT", "deny", 1);

        probeWindow = [[NSWindow alloc] initWithContentRect:NSMakeRect(-10000, -10000, 800, 480)
                                                  styleMask:NSWindowStyleMaskBorderless
                                                    backing:NSBackingStoreBuffered
                                                      defer:YES];
        probeWindow.alphaValue = 0.0;
        probeWindow.ignoresMouseEvents = YES;
        [probeWindow orderBack:nil];
        CHECK(fish_attach(1) == 1, 1);
        fish_layout(1, 58, 8, 1, 11, 0, 0, 0, 0, 0, 0, 0, 11, 0, 0, 1, 0, 0, 0, 0);
        WKWebView *page = fish_extension_page(1, 0);
        CHECK(page != nil, 2);

        NSString *first = [base stringByAppendingString:@"/first"];
        openURL(first);
        CHECK(settle(20, ^BOOL {
            return fish_cert_allow_visible(1) == 1;
        }), 3);
        CHECK(![page.title isEqual:@"CertOK"], 4);
        CHECK(fish_cert_allow(1) == 1, 5);
        CHECK(settle(20, ^BOOL {
            return [page.title isEqual:@"CertOK"] && fish_cert_allow_visible(1) == 0;
        }), 6);
        NSArray *trusted = [defaults arrayForKey:@"fishkit.certTrustedHosts"];
        CHECK([trusted containsObject:@"127.0.0.1"], 7);

        NSString *second = [base stringByAppendingString:@"/second"];
        openURL(second);
        CHECK(settle(20, ^BOOL {
            return [page.URL.path isEqual:@"/second"] && [page.title isEqual:@"CertOK"];
        }), 8);
        CHECK(fish_cert_allow_visible(1) == 0, 9);

        fish_detach(1);
        printf("Passed PageHost certificate allow: denied self-signed load offers Allow, "
               "Allow records the host, and a later visit skips the prompt\n");
        return 0;
    }
}
