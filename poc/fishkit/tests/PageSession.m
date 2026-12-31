// F10: headless PageHost session probe. Compiles the real native adapter
// with stubbed Blood ui seams and exercises session save/load, the reorder
// index and the profile split without a scene or a window server.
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
uint32_t fish_session_count(uint64_t host, uint32_t persistent);
uint32_t fish_session_selected(uint64_t host, uint32_t persistent);
void fish_open_url(uint64_t host, uint32_t identity, const uint8_t *urlBytes, uint64_t len);
uint64_t fish_tab_url(uint64_t host, uint32_t identity, uint8_t *dst, uint64_t cap);
void fish_focus_address(uint64_t host);
void fish_mark_private(uint64_t host, uint32_t identity);
WKWebView *fish_extension_page(uint64_t host, uint32_t slot);
void fish_sleep_tab(uint64_t host, uint32_t identity);

@interface NSObject (SessionProbe)
- (void)rebuildExtensionPages;
@end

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

static void layout(uint32_t i0, uint32_t i1, uint32_t selected, uint32_t profile) {
    uint32_t count = i0 == 0 ? (i1 == 0 ? 0 : 1) : (i1 == 0 ? 1 : 2);
    fish_layout(1, 58, 8, count, i0, i1, 0, 0, 0, 0, 0, 0, selected, 0, profile, 1, 0, 0, 0, 0);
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
        [[NSUserDefaults standardUserDefaults] removeObjectForKey:@"fishkit.session.ephemeral"];
        [[NSUserDefaults standardUserDefaults] removeObjectForKey:@"fishkit.session.persistent"];
        probeWindow = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 800, 480)
                                                  styleMask:NSWindowStyleMaskTitled
                                                    backing:NSBackingStoreBuffered
                                                      defer:YES];
        CHECK(fish_attach(1) == 1, 1);
        CHECK(fish_session_count(1, 0) == 0, 2);
        layout(11, 22, 11, 0);
        CHECK(fish_session_count(1, 0) == 2, 3);
        CHECK(fish_session_selected(1, 0) == 0, 4);
        layout(22, 11, 11, 0);
        CHECK(fish_session_selected(1, 0) == 1, 5);
        CHECK(fish_session_count(1, 1) == 0, 6);
        layout(33, 44, 44, 1);
        CHECK(fish_session_count(1, 1) == 2, 7);
        CHECK(fish_session_selected(1, 1) == 1, 8);
        CHECK(fish_session_count(1, 0) == 2, 9);
        CHECK(fish_session_selected(1, 0) == 1, 10);

        // Pending initial URL queued before layout loads directly (never leaks file://).
        const char *u1 = "https://example.com/";
        fish_open_url(1, 77, (const uint8_t *)u1, strlen(u1));
        uint8_t buf[256] = {0};
        uint64_t n1 = fish_tab_url(1, 77, buf, sizeof(buf) - 1);
        buf[n1] = 0;
        CHECK(strcmp((const char *)buf, "https://example.com/") == 0, 11);
        fish_layout(1, 58, 8, 1, 77, 0, 0, 0, 0, 0, 0, 0, 77, 0, 0, 1, 0, 0, 0, 0);
        memset(buf, 0, sizeof(buf));
        uint64_t n2 = fish_tab_url(1, 77, buf, sizeof(buf) - 1);
        buf[n2] = 0;
        CHECK(strcmp((const char *)buf, "https://example.com/") == 0, 12);

        // Blank tab never leaks file:///.../Resources/, and file:// open_url is rejected.
        fish_layout(1, 58, 8, 1, 88, 0, 0, 0, 0, 0, 0, 0, 88, 0, 0, 1, 0, 0, 0, 0);
        CHECK(fish_tab_url(1, 88, buf, sizeof(buf) - 1) == 0, 13);
        const char *badFile = "file:///etc/hosts";
        fish_open_url(1, 88, (const uint8_t *)badFile, strlen(badFile));
        CHECK(fish_tab_url(1, 88, buf, sizeof(buf) - 1) == 0, 14);
        // Focusing the address bar on a blank New Tab never leaks file://.
        fish_focus_address(1);
        CHECK(fish_tab_url(1, 88, buf, sizeof(buf) - 1) == 0, 15);

        // Private tabs are excluded from saved session records.
        fish_mark_private(1, 99);
        layout(88, 99, 99, 0);
        CHECK(fish_session_count(1, 0) == 1, 16);

        // Model first paint before the outstanding load finishes. Switching
        // back must reveal the same live view without arming a timeout.
        layout(11, 22, 22, 0);
        WKWebView *first = fish_extension_page(1, 0);
        id owner = first.navigationDelegate;
        [first loadHTMLString:@"<body>Already visible</body>" baseURL:nil];
        CHECK(first.isLoading, 17);
        [first setValue:@YES forKey:@"painted"];
        layout(11, 22, 11, 0);
        NSImageView *overlay = [owner valueForKey:@"wakeOverlay"];
        CHECK(overlay && overlay.hidden && !first.hidden, 18);
        CHECK(fish_extension_page(1, 0) == first, 19);

        // A sleeping tab closed without changing the awake order must be
        // swept even after several identical layouts.
        fish_sleep_tab(1, 33);
        NSMutableSet *asleep = [owner valueForKey:@"sleepingTabIDs"];
        CHECK([asleep containsObject:@33], 20);
        layout(11, 22, 22, 0);
        CHECK(![asleep containsObject:@33], 21);
        layout(11, 22, 11, 0);
        CHECK(overlay.hidden && !first.hidden, 22);

        // Restore a selected page behind a pinned page while the extension
        // controller is still loading. Neither view should be built twice.
        [owner setValue:[WKWebExtensionController new] forKey:@"extController"];
        [owner setValue:@YES forKey:@"extLoading"];
        fish_open_url(1, 111, (const uint8_t *)u1, strlen(u1));
        fish_open_url(1, 222, (const uint8_t *)u1, strlen(u1));
        layout(111, 222, 222, 0);
        WKWebView *pinned = fish_extension_page(1, 0);
        WKWebView *selected = fish_extension_page(1, 1);
        CHECK(pinned.hidden && !selected.hidden, 23);
        CHECK([[owner valueForKey:@"pendingInitialURLs"] count] == 2, 24);
        [owner setValue:@NO forKey:@"extLoading"];
        [owner rebuildExtensionPages];
        CHECK([[owner valueForKey:@"pendingInitialURLs"] count] == 0, 25);
        CHECK(fish_extension_page(1, 0) == pinned && fish_extension_page(1, 1) == selected, 26);
        // The probe never registered an extension window with this controller.
        [owner setValue:nil forKey:@"extController"];

        fish_detach(1);
        printf("Passed PageHost session, profile isolation, painted tab switching and deferred restore checks\n");
        return 0;
    }
}
