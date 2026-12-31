// Fresh-navigation probe: drives the real native adapter through a fresh
// navigation (URL bar entry / link click on an existing tab, or a new tab
// opening a URL) and samples what the clip actually shows while the new
// document commits and paints. Reports overlay visibility, snapshot pixels,
// clip visibility and the page's own paint state so a white flash can be
// attributed to a specific layer.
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
    NSString *probe = page ? evalJS(page, paintProbeJS()) : @"<nopage>";
    NSString *overlayState = overlay
        ? [NSString stringWithFormat:@"hidden=%d alpha=%.2f img=%@",
           overlay.hidden, overlay.alphaValue, imageAvg(overlay.image)]
        : @"<nil>";
    NSString *snap11 = imageAvg(snaps[@(11)]);
    printf("FRESH t=%.3f %s sel=%u pages=%lu snaps=%lu snap11=%s clipHidden=%d pageHidden=%d loading=%d painted=%d probe=%s overlay[%s] clipCenter=%s\n",
           t, label, selected.unsignedIntValue, (unsigned long)pages.count,
           (unsigned long)snaps.count, snap11.UTF8String, clip.hidden, page ? page.hidden : -1,
           page ? page.isLoading : -1, page ? (int)[[page valueForKey:@"painted"] boolValue] : -1,
           probe.UTF8String, overlayState.UTF8String, clipCenter(clip).UTF8String);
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
            printf("usage: check-page-freshnav URL [fresh|existing] | --sparse\n");
            return 2;
        }
        NSString *urlStr = [NSString stringWithUTF8String:argv[1]];
        BOOL sparse = [urlStr isEqualToString:@"--sparse"];
        BOOL fresh = sparse || (argc >= 3 && strcmp(argv[2], "fresh") == 0);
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

        NSUInteger overlayGenBefore = 0;
        id owner = nil;
        if (fresh) {
            // New tab opening a URL: open_url latches the pending initial URL
            // before layout creates the page, matching CMD_OPEN_URL_TAB.
            if (!sparse) fish_open_url(1, 11, (const uint8_t *)urlStr.UTF8String, urlStr.length);
            layout(11, 22, 11);
            WKWebView *page = fish_extension_page(1, 0);
            CHECK(page != nil, 2);
            owner = page.navigationDelegate;
            CHECK(owner != nil, 3);
        } else {
            // Existing tab: first paint a fast dark page, then navigate the
            // same tab to the slow-paint target (URL bar entry / link click).
            layout(11, 22, 11);
            WKWebView *page = fish_extension_page(1, 0);
            CHECK(page != nil, 2);
            owner = page.navigationDelegate;
            CHECK(owner != nil, 3);
            const char *initialEnv = getenv("FRESH_INITIAL_URL");
            NSString *base = initialEnv ? [NSString stringWithUTF8String:initialEnv] : nil;
            if (!base.length) {
                base = [urlStr stringByReplacingOccurrencesOfString:@"delay=1200" withString:@"delay=0"];
                if ([base isEqualToString:urlStr]) base = urlStr;
            }
            fish_open_url(1, 11, (const uint8_t *)base.UTF8String, base.length);
            BOOL genericInitial = initialEnv != NULL;
            NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:12.0];
            while ([deadline timeIntervalSinceNow] > 0) {
                if (genericInitial) {
                    if ([evalJS(page, @"document.readyState === 'complete'") isEqualToString:@"1"]) break;
                } else if ([evalJS(page, @"document.documentElement.dataset.painted || ''") isEqualToString:@"1"]) {
                    break;
                }
                pump(0.05);
            }
            if (!genericInitial) {
                CHECK([evalJS(page, @"document.documentElement.dataset.painted || ''") isEqualToString:@"1"], 4);
            }
            pump(0.5);
            sample(owner, page, 0.0, "before-nav");
            if (getenv("FRESH_SNAPSHOT_TIMING")) {
                WKSnapshotConfiguration *sc = [WKSnapshotConfiguration new];
                sc.snapshotWidth = @(640.0);
                if ([sc respondsToSelector:@selector(setAfterScreenUpdates:)]) sc.afterScreenUpdates = NO;
                __block BOOL done = NO;
                NSDate *t0 = [NSDate date];
                [page takeSnapshotWithConfiguration:sc completionHandler:^(NSImage *img, NSError *err) {
                    printf("SNAPSHOT done in %.3fs img=%s err=%s\n",
                           -[t0 timeIntervalSinceNow], imageAvg(img).UTF8String, err ? "yes" : "no");
                    done = YES;
                }];
                double maxGap = 0;
                NSDate *last = [NSDate date];
                while (!done && -[t0 timeIntervalSinceNow] < 5.0) {
                    pump(0.01);
                    double gap = -[last timeIntervalSinceNow];
                    if (gap > maxGap) maxGap = gap;
                    last = [NSDate date];
                }
                printf("SNAPSHOT maxPumpGap=%.3f\n", maxGap);
            }
            overlayGenBefore = [[owner valueForKey:@"wakeOverlayGeneration"] unsignedIntegerValue];
            fish_open_url(1, 11, (const uint8_t *)urlStr.UTF8String, urlStr.length);
        }

        if (sparse) {
            // White document with readable copy entirely above the sampling grid.
            WKWebView *page = fish_extension_page(1, 0);
            [page loadHTMLString:@"<!doctype html><title>Sparse</title><body style='margin:0;color:black;background:white'>"
                "<p id='copy' style='margin:0;font:12px monospace;opacity:0'>"
                "A short article that is ready to read before the rest of the page loads.</p>"
                baseURL:[NSURL URLWithString:@"https://sparse.invalid/"]];
            NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:5];
            while ((page.loading || ![page.title isEqual:@"Sparse"]) && deadline.timeIntervalSinceNow > 0) pump(0.01);
            CHECK([evalJS(page, @"!!document.getElementById('copy')") isEqual:@"1"], 10);
            NSImageView *overlay = [owner valueForKey:@"wakeOverlay"];
            pump(0.15);
            CHECK(!overlay.hidden, 11);
            NSDate *shown = [NSDate date];
            evalJS(page, @"document.getElementById('copy').style.opacity='1'");
            while (!overlay.hidden && -shown.timeIntervalSinceNow < 3) pump(0.01);
            printf("Sparse text visible after %.0f ms\n", -shown.timeIntervalSinceNow * 1000);
            CHECK(overlay.hidden && -shown.timeIntervalSinceNow < 1.5, 12);
            fish_detach(1);
            return 0;
        }
        NSDate *start = [NSDate date];
        BOOL overlayHiddenBeforePaint = NO;
        BOOL whiteExposed = NO;
        BOOL sawOverlayVisible = NO;
        double whiteSeconds = 0.0;
        for (int i = 0; i < 100; i++) {
            double t = -[start timeIntervalSinceNow];
            WKWebView *cur = fish_extension_page(1, 0);
            if (cur) owner = cur.navigationDelegate;
            sample(owner, cur, t, fresh ? "fresh" : "nav");
            NSImageView *overlay = [owner valueForKey:@"wakeOverlay"];
            NSView *clip = [owner valueForKey:@"clip"];
            NSString *probe = cur ? evalJS(cur, paintProbeJS()) : @"0";
            BOOL painted = [probe isEqualToString:@"1"];
            if (overlay && !overlay.hidden) sawOverlayVisible = YES;
            if (!painted) {
                if (overlay && overlay.hidden) overlayHiddenBeforePaint = YES;
                if (clipCenterIsWhite(clipCenter(clip))) {
                    whiteExposed = YES;
                    whiteSeconds += 0.05;
                }
            }
            pump(0.05);
        }
        NSUInteger overlayGenAfter = [[owner valueForKey:@"wakeOverlayGeneration"] unsignedIntegerValue];
        BOOL overlayArmed = sawOverlayVisible || (overlayGenAfter > overlayGenBefore);
        printf("FRESH summary mode=%s sawOverlay=%d overlayArmed=%d overlayHiddenBeforePaint=%d whiteExposed=%d whiteSeconds=%.2f\n",
               fresh ? "fresh" : "existing", sawOverlayVisible, overlayArmed, overlayHiddenBeforePaint,
               whiteExposed, whiteSeconds);
        CHECK(overlayArmed, 7);
        CHECK(!overlayHiddenBeforePaint, 8);
        CHECK(!whiteExposed, 9);
        fish_detach(1);
        printf("Passed PageHost fresh navigation probe\n");
        return 0;
    }
}
