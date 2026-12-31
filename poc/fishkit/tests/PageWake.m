// Wake-path probe: drives the real native adapter through sleep and wake and
// samples what the clip actually shows while the restored page reloads.
// Reports overlay visibility, snapshot pixels, clip visibility and the page's
// own paint state so a white flash can be attributed to a specific layer.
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

static void layout(uint32_t a, uint32_t b, uint32_t selected) {
    uint32_t count = a == 0 ? (b == 0 ? 0 : 1) : (b == 0 ? 1 : 2);
    fish_layout(1, 58, 8, count, a, b, 0, 0, 0, 0, 0, 0, selected, 0, 0, 1, 0, 0, 0, 0);
}

static uint64_t titleLen(uint32_t id) {
    uint8_t buf[256] = {0};
    return fish_tab_title(1, id, buf, sizeof(buf) - 1);
}

static NSString *imageAvg(NSImage *img) {
    if (!img) return @"nil";
    NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL
        pixelsWide:4 pixelsHigh:4 bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO
        colorSpaceName:NSDeviceRGBColorSpace bitmapFormat:0 bytesPerRow:16 bitsPerPixel:32];
    if (!rep) return @"norep";
    NSGraphicsContext *ctx = [NSGraphicsContext graphicsContextWithBitmapImageRep:rep];
    if (!ctx) return @"noctx";
    [NSGraphicsContext saveGraphicsState];
    NSGraphicsContext.currentContext = ctx;
    [img drawInRect:NSMakeRect(0, 0, 4, 4) fromRect:NSZeroRect operation:NSCompositingOperationCopy fraction:1.0];
    [NSGraphicsContext restoreGraphicsState];
    unsigned char *px = rep.bitmapData;
    int r = 0, g = 0, b = 0, a = 0;
    for (int i = 0; i < 16; i++) {
        r += px[i * 4]; g += px[i * 4 + 1]; b += px[i * 4 + 2]; a += px[i * 4 + 3];
    }
    return [NSString stringWithFormat:@"%d,%d,%d,%d", r / 16, g / 16, b / 16, a / 16];
}

static BOOL avgIsWhite(NSString *avg) {
    NSArray<NSString *> *parts = [avg componentsSeparatedByString:@","];
    if (parts.count < 4) return NO;
    return parts[0].intValue > 250 && parts[1].intValue > 250 &&
           parts[2].intValue > 250 && parts[3].intValue > 250;
}

static BOOL clipCenterIsWhite(NSString *center) {
    NSArray<NSString *> *parts = [center componentsSeparatedByString:@","];
    if (parts.count < 3) return NO;
    return parts[0].doubleValue > 250.0 && parts[1].doubleValue > 250.0 &&
           parts[2].doubleValue > 250.0;
}

static NSString *clipCenter(NSView *clip) {
    if (!clip || clip.bounds.size.width < 2 || clip.bounds.size.height < 2) return @"nil";
    NSBitmapImageRep *rep = [clip bitmapImageRepForCachingDisplayInRect:clip.bounds];
    if (!rep) return @"norep";
    [clip cacheDisplayInRect:clip.bounds toBitmapImageRep:rep];
    NSInteger x = rep.pixelsWide / 2;
    NSInteger y = rep.pixelsHigh / 2;
    NSColor *c = [rep colorAtX:x y:y];
    if (!c) return @"nocolor";
    NSColor *rgb = [c colorUsingColorSpace:NSColorSpace.sRGBColorSpace];
    if (!rgb) return @"norgb";
    return [NSString stringWithFormat:@"%.0f,%.0f,%.0f,%.2f",
            rgb.redComponent * 255.0, rgb.greenComponent * 255.0, rgb.blueComponent * 255.0, rgb.alphaComponent];
}

static NSString *paintProbeJS(void) {
    return @"(function(){"
        "var w=window.innerWidth,h=window.innerHeight;"
        "if(w<2||h<2)return 0;"
        "function white(c){"
        "if(!c)return true;"
        "var m=c.match(/rgba?\\(([^)]+)\\)/);"
        "if(!m)return false;"
        "var p=m[1].split(',').map(function(x){return parseFloat(x);});"
        "var a=p.length>3?p[3]:1;"
        "if(a<0.05)return true;"
        "return p[0]>245&&p[1]>245&&p[2]>245;"
        "}"
        "var pts=[[0.5,0.5],[0.25,0.25],[0.75,0.25],[0.25,0.75],[0.75,0.75],[0.5,0.15],[0.5,0.85]];"
        "for(var i=0;i<pts.length;i++){"
        "var x=Math.round(w*pts[i][0]),y=Math.round(h*pts[i][1]);"
        "var els=document.elementsFromPoint(x,y)||[];"
        "for(var j=0;j<els.length;j++){"
        "var el=els[j];"
        "if(!el||el===document.documentElement||el===document.body)continue;"
        "var tag=(el.tagName||'').toUpperCase();"
        "if(tag==='IMG'||tag==='VIDEO'||tag==='CANVAS'||tag==='PICTURE'||tag==='SVG'||tag==='IFRAME')return 1;"
        "var cs=getComputedStyle(el);"
        "if(cs.backgroundImage&&cs.backgroundImage!=='none')return 1;"
        "if(!white(cs.backgroundColor))return 1;"
        "if(el.innerText&&el.innerText.trim().length>0&&!white(cs.color))return 1;"
        "}"
        "}"
        "var b=document.body,e=document.documentElement;"
        "if(b&&!white(getComputedStyle(b).backgroundColor))return 1;"
        "if(e&&!white(getComputedStyle(e).backgroundColor))return 1;"
        "return 0;"
        "})()";
}

static void sample(id owner, WKWebView *page, double t, const char *label) {
    NSImageView *overlay = [owner valueForKey:@"wakeOverlay"];
    NSView *clip = [owner valueForKey:@"clip"];
    NSDictionary *snaps = [owner valueForKey:@"tabSnapshots"];
    NSNumber *selected = [owner valueForKey:@"selected"];
    NSDictionary *pages = [owner valueForKey:@"pages"];
    NSString *ready = page ? evalJS(page, @"document.readyState") : @"<nopage>";
    NSString *painted = page ? evalJS(page, @"document.documentElement.dataset.painted || ''") : @"<nopage>";
    NSString *bg = page ? evalJS(page, @"getComputedStyle(document.body).backgroundColor") : @"<nopage>";
    NSString *textLen = page ? evalJS(page, @"(document.body && document.body.innerText ? document.body.innerText.trim().length : 0)") : @"<nopage>";
    NSString *paintEntries = page ? evalJS(page, @"(function(){try{var e=performance.getEntriesByType('paint');return e.map(function(x){return x.name+':'+Math.round(x.startTime)}).join(',');}catch(e){return '';}})()") : @"<nopage>";
    NSString *probe = page ? evalJS(page, paintProbeJS()) : @"<nopage>";
    NSString *overlayState = overlay
        ? [NSString stringWithFormat:@"hidden=%d alpha=%.2f img=%@",
           overlay.hidden, overlay.alphaValue, imageAvg(overlay.image)]
        : @"<nil>";
    NSString *snap11 = imageAvg(snaps[@(11)]);
    printf("WAKE t=%.3f %s sel=%u pages=%lu snaps=%lu snap11=%s clipHidden=%d pageHidden=%d loading=%d ready=%s painted=%s probe=%s bg=%s text=%s paint=[%s] overlay[%s] clipCenter=%s\n",
           t, label, selected.unsignedIntValue, (unsigned long)pages.count,
           (unsigned long)snaps.count, snap11.UTF8String, clip.hidden, page ? page.hidden : -1,
           page ? page.isLoading : -1, ready.UTF8String, painted.UTF8String,
           probe.UTF8String, bg.UTF8String, textLen.UTF8String, paintEntries.UTF8String,
           overlayState.UTF8String, clipCenter(clip).UTF8String);
    fflush(stdout);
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
            printf("usage: check-page-wake URL\n");
            return 2;
        }
        NSString *urlStr = [NSString stringWithUTF8String:argv[1]];
        // Keep the probe invisible and non-activating: no Dock icon, no focus
        // steal, and no window flash while still letting WebKit paint offscreen.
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
        id owner = page.navigationDelegate;
        CHECK(owner != nil, 3);

        if (getenv("WAKE_LOAD_ONLY")) {
            NSDate *start = [NSDate date];
            for (int i = 0; i < 120; i++) {
                double t = -[start timeIntervalSinceNow];
                WKWebView *cur = fish_extension_page(1, 0);
                if (cur) owner = cur.navigationDelegate;
                sample(owner, cur, t, "load");
                pump(0.05);
            }
            fish_detach(1);
            printf("Passed PageHost load timeline probe\n");
            return 0;
        }

        BOOL generic = getenv("WAKE_GENERIC") != NULL;
        // Wait until the delayed script has painted the dark content (or, for
        // a real site, until the target document has finished loading).
        NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:12.0];
        NSString *targetHost = [NSURL URLWithString:urlStr].host ?: @"";
        NSString *genericWait = [NSString stringWithFormat:@"location.host === '%@' && document.readyState === 'complete'", targetHost];
        while ([deadline timeIntervalSinceNow] > 0) {
            if (generic) {
                if ([evalJS(page, genericWait) isEqualToString:@"1"]) break;
            } else if ([evalJS(page, @"document.documentElement.dataset.painted || ''") isEqualToString:@"1"]) {
                break;
            }
            pump(0.05);
        }
        if (!generic) {
            CHECK([evalJS(page, @"document.documentElement.dataset.painted || ''") isEqualToString:@"1"], 4);
        }
        pump(0.5);
        sample(owner, page, 0.0, "painted");

        // Switch away to an already-awake painted tab: must NOT capture a GPU
        // snapshot on awake switches and must NOT leave the wake overlay up
        // when switching back to the already-awake painted tab.
        layout(11, 22, 22);
        pump(0.25);
        WKWebView *other = fish_extension_page(1, 0);
        CHECK(other != nil, 5);
        owner = other.navigationDelegate;
        sample(owner, other, 0.0, "switched-away");
        if (!generic) {
            NSDictionary *snapsAfterAwakeSwitch = [owner valueForKey:@"tabSnapshots"];
            CHECK(snapsAfterAwakeSwitch.count == 0, 11);
            // Switching back to already-awake painted tab 11 must be instant
            // with the wake overlay hidden immediately.
            layout(11, 22, 11);
            NSImageView *overlay = [owner valueForKey:@"wakeOverlay"];
            CHECK(overlay && overlay.hidden, 12);
            layout(11, 22, 22);
            pump(0.1);
        }

        if (getenv("WAKE_SLEEP_CAPTURE")) {
            NSMutableDictionary *snaps = [owner valueForKey:@"tabSnapshots"];
            [snaps removeAllObjects];
            printf("WAKE cleared snapshots before sleep\n");
        }
        fish_sleep_tab(1, 11);
        deadline = [NSDate dateWithTimeIntervalSinceNow:8.0];
        while ([deadline timeIntervalSinceNow] > 0 && titleLen(11) > 0) pump(0.05);
        CHECK(titleLen(11) == 0, 6);
        sample(owner, other, 0.0, "slept");
        if (getenv("WAKE_SLEEP_CAPTURE")) {
            NSDictionary *snaps = [owner valueForKey:@"tabSnapshots"];
            printf("WAKE sleep-captured snapshots=%lu img=%s\n",
                   (unsigned long)snaps.count,
                   imageAvg(snaps[@(11)]).UTF8String);
        }
        if (getenv("WAKE_CLEAR_SNAPSHOT")) {
            NSMutableDictionary *snaps = [owner valueForKey:@"tabSnapshots"];
            [snaps removeAllObjects];
            printf("WAKE cleared snapshots before wake\n");
        }

        if (!generic) {
            NSDictionary *snaps = [owner valueForKey:@"tabSnapshots"];
            NSImage *snap = snaps[@(11)];
            if (snap) {
                NSString *avg = imageAvg(snap);
                printf("WAKE snapshot-before-wake avg=%s\n", avg.UTF8String);
                CHECK(!avgIsWhite(avg), 10);
            }
        }
        // Wake the sleeping tab and sample what the clip shows while it reloads.
        NSDate *start = [NSDate date];
        layout(11, 22, 11);
        if (!generic) {
            NSImageView *overlay = [owner valueForKey:@"wakeOverlay"];
            NSImage *preview = overlay.image;
            layout(11, 22, 22);
            layout(11, 22, 11);
            CHECK(!overlay.hidden && overlay.image == preview, 13);
        }
        int samples = generic ? 160 : 100;
        BOOL overlayHiddenBeforePaint = NO;
        BOOL whiteExposed = NO;
        BOOL sawOverlayVisible = NO;
        for (int i = 0; i < samples; i++) {
            double t = -[start timeIntervalSinceNow];
            WKWebView *woken = fish_extension_page(1, 0);
            if (woken) owner = woken.navigationDelegate;
            sample(owner, woken, t, "wake");
            NSImageView *overlay = [owner valueForKey:@"wakeOverlay"];
            NSView *clip = [owner valueForKey:@"clip"];
            NSString *probe = woken ? evalJS(woken, paintProbeJS()) : @"0";
            BOOL painted = [probe isEqualToString:@"1"];
            if (overlay && !overlay.hidden) sawOverlayVisible = YES;
            if (!painted && t > 0.15) {
                if (overlay && overlay.hidden) overlayHiddenBeforePaint = YES;
                if (overlay && overlay.hidden && clipCenterIsWhite(clipCenter(clip))) whiteExposed = YES;
            }
            pump(0.05);
        }
        CHECK(sawOverlayVisible, 7);
        CHECK(!overlayHiddenBeforePaint, 8);
        CHECK(!whiteExposed, 9);
        if (!generic) CHECK([[owner valueForKey:@"wakeOverlay"] isHidden], 14);
        fish_detach(1);
        printf("Passed PageHost wake timeline probe\n");
        return 0;
    }
}
