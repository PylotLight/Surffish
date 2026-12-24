// F10: headless PageHost session probe. Compiles the real native adapter
// with stubbed Blood ui seams and exercises session save/load, the reorder
// index and the profile split without a scene or a window server.
#import <AppKit/AppKit.h>
#include "../.blood/pkgs/96a58ec2fc01365c7fe0c7a4bc1cd568c806d6e071a1ae2245d0eb0c44297d7d/mac/ui_types.h"

uint32_t fish_attach(uint64_t host);
void fish_detach(uint64_t host);
void fish_layout(uint64_t host, uint32_t left, uint32_t right, uint32_t count,
                 uint32_t i0, uint32_t i1, uint32_t i2, uint32_t i3,
                 uint32_t i4, uint32_t i5, uint32_t i6, uint32_t i7,
                 uint32_t selected, uint32_t material, uint32_t profile, uint32_t shield,
                 uint64_t e0, uint64_t e1, uint64_t e2, uint64_t e3);
uint32_t fish_session_count(uint64_t host, uint32_t persistent);
uint32_t fish_session_selected(uint64_t host, uint32_t persistent);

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
        fish_detach(1);
        printf("Passed PageHost session save, load, reorder index and profile split\n");
        return 0;
    }
}
