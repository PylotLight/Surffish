// Glance/peek probe: opens the floating glance window on a slow-paint page and
// samples the card while the glance web view commits and paints. Verifies the
// dark placeholder covers the blank web view until visible content arrives,
// and that a second navigation inside the same glance keeps the treatment.
// Also verifies Open in Tab adopts the live glance page into a tab without
// reloading it, preserving media playback, scroll and page state.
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
uint32_t fish_glance_open(uint64_t host, const uint8_t *urlBytes, uint64_t len);
void fish_glance_close(uint64_t host);
uint32_t fish_glance_active(uint64_t host);
uint64_t fish_glance_promote_url(uint64_t host, uint8_t *dst, uint64_t cap);
uint32_t fish_glance_adopt(uint64_t host, uint32_t identity);
uint64_t fish_tab_title(uint64_t host, uint32_t identity, uint8_t *dst, uint64_t cap);
uint64_t fish_tab_url(uint64_t host, uint32_t identity, uint8_t *dst, uint64_t cap);
uint32_t fish_tab_flags(uint64_t host, uint32_t identity);
uint64_t fish_tab_favicon(uint64_t host, uint32_t identity, uint8_t *dst, uint64_t cap);
uint32_t fish_audio_count(uint64_t host);
WKWebView *fish_extension_page(uint64_t host, uint32_t slot);

@interface NSObject (FishGlanceProbe)
- (void)glancePromote:(id)sender;
@end

static NSWindow *probeWindow;
static int64_t probeLastCmd = -1;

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
    (void)host; (void)mods; (void)b;
    if (kind == 201u) {
        probeLastCmd = a;
        return 1;
    }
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

static void layout3(uint32_t a, uint32_t b, uint32_t c, uint32_t selected) {
    uint32_t count = (a ? 1u : 0u) + (b ? 1u : 0u) + (c ? 1u : 0u);
    fish_layout(1, 58, 8, count, a, b, c, 0, 0, 0, 0, 0, selected, 0, 0, 1, 0, 0, 0, 0);
}

static NSInteger ledgerCount(WKWebView *web, NSString *key) {
    NSString *json = evalJS(web,
        @"(function(){var x=new XMLHttpRequest();x.open('GET','/guard/ledger',false);x.send();return x.responseText;})()");
    NSData *data = [json dataUsingEncoding:NSUTF8StringEncoding];
    id obj = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
    if (![obj isKindOfClass:NSDictionary.class]) return -1;
    id value = ((NSDictionary *)obj)[key];
    return [value isKindOfClass:NSNumber.class] ? [value integerValue] : 0;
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

static void sample(id owner, double t, const char *label) {
    NSImageView *overlay = [owner valueForKey:@"glanceOverlay"];
    WKWebView *web = [owner valueForKey:@"glanceWeb"];
    NSView *card = [owner valueForKey:@"glanceCard"];
    NSString *probe = web ? evalJS(web, paintProbeJS()) : @"<nil>";
    NSString *overlayState = overlay
        ? [NSString stringWithFormat:@"hidden=%d alpha=%.2f img=%@",
           overlay.hidden, overlay.alphaValue, imageAvg(overlay.image)]
        : @"<nil>";
    printf("GLANCE t=%.3f %s active=%u loading=%d painted=%d probe=%s overlay[%s] cardCenter=%s\n",
           t, label, fish_glance_active(1), web ? web.isLoading : -1,
           (int)[[owner valueForKey:@"glancePainted"] boolValue], probe.UTF8String,
           overlayState.UTF8String, clipCenter(card).UTF8String);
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
            printf("usage: check-page-glance URL\n");
            return 2;
        }
        NSString *urlStr = [NSString stringWithUTF8String:argv[1]];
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
        WKWebView *page = fish_extension_page(1, 0);
        CHECK(page != nil, 2);
        id owner = page.navigationDelegate;
        CHECK(owner != nil, 3);
        CHECK(fish_glance_open(1, (const uint8_t *)urlStr.UTF8String, urlStr.length) == 1, 4);
        CHECK(fish_glance_active(1) == 1, 5);

        NSView *chromeCard = [owner valueForKey:@"glanceCard"];
        NSTextField *glanceTitle = [owner valueForKey:@"glanceTitle"];
        NSButton *promoteBtn = [owner valueForKey:@"glancePromote"];
        NSButton *closeBtn = [owner valueForKey:@"glanceClose"];
        CHECK(chromeCard != nil, 12);
        CHECK(glanceTitle != nil, 13);
        CHECK(promoteBtn != nil, 14);
        CHECK(closeBtn != nil, 15);
        CHECK([glanceTitle.stringValue isEqualToString:urlStr], 16);
        CHECK([promoteBtn.title isEqualToString:@"Open in Tab"], 17);
        [probeWindow.contentView layoutSubtreeIfNeeded];
        NSRect promoteRect = [promoteBtn alignmentRectForFrame:promoteBtn.frame];
        NSRect closeRect = [closeBtn alignmentRectForFrame:closeBtn.frame];
        printf("GLANCE chrome title=\"%s\" promote=%.1fx%.1f close=%.1fx%.1f card=%.1fx%.1f\n",
               glanceTitle.stringValue.UTF8String,
               promoteRect.size.width, promoteRect.size.height,
               closeRect.size.width, closeRect.size.height,
               chromeCard.frame.size.width, chromeCard.frame.size.height);
        CHECK(promoteRect.size.width > 40.0 && promoteRect.size.width < 160.0, 18);
        CHECK(promoteRect.size.width < chromeCard.frame.size.width * 0.35, 19);
        CHECK(closeRect.size.width == 24.0 && closeRect.size.height == 24.0, 20);

        NSDate *start = [NSDate date];
        BOOL overlayHiddenBeforePaint = NO;
        BOOL whiteExposed = NO;
        BOOL sawOverlayVisible = NO;
        for (int i = 0; i < 100; i++) {
            double t = -[start timeIntervalSinceNow];
            sample(owner, t, "open");
            NSImageView *overlay = [owner valueForKey:@"glanceOverlay"];
            WKWebView *web = [owner valueForKey:@"glanceWeb"];
            NSView *card = [owner valueForKey:@"glanceCard"];
            NSString *probe = web ? evalJS(web, paintProbeJS()) : @"0";
            BOOL painted = [probe isEqualToString:@"1"];
            if (overlay && !overlay.hidden) sawOverlayVisible = YES;
            if (!painted) {
                if (overlay && overlay.hidden) overlayHiddenBeforePaint = YES;
                if (clipCenterIsWhite(clipCenter(card))) whiteExposed = YES;
            }
            pump(0.05);
        }
        printf("GLANCE summary open sawOverlay=%d overlayHiddenBeforePaint=%d whiteExposed=%d\n",
               sawOverlayVisible, overlayHiddenBeforePaint, whiteExposed);
        CHECK(sawOverlayVisible, 6);
        CHECK(!overlayHiddenBeforePaint, 7);
        CHECK(!whiteExposed, 8);
        CHECK([glanceTitle.stringValue isEqualToString:urlStr], 21);
        CHECK(![glanceTitle.stringValue isEqualToString:@"Blank Probe Page"], 22);

        // Second navigation inside the same glance: the overlay must cover
        // the commit gap again (and show the previous glance page if ready).
        WKWebView *web = [owner valueForKey:@"glanceWeb"];
        CHECK(web != nil, 9);
        NSString *slow2 = [urlStr stringByReplacingOccurrencesOfString:@"delay=1200" withString:@"delay=1200&second=1"];
        if ([slow2 isEqualToString:urlStr]) slow2 = urlStr;
        [web loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:slow2]]];
        start = [NSDate date];
        BOOL secondOverlay = NO;
        BOOL secondWhite = NO;
        for (int i = 0; i < 80; i++) {
            double t = -[start timeIntervalSinceNow];
            sample(owner, t, "second");
            NSImageView *overlay = [owner valueForKey:@"glanceOverlay"];
            NSView *card = [owner valueForKey:@"glanceCard"];
            NSString *probe = web ? evalJS(web, paintProbeJS()) : @"0";
            BOOL painted = [probe isEqualToString:@"1"];
            if (overlay && !overlay.hidden) secondOverlay = YES;
            if (!painted && clipCenterIsWhite(clipCenter(card))) secondWhite = YES;
            pump(0.05);
        }
        printf("GLANCE summary second sawOverlay=%d whiteExposed=%d\n", secondOverlay, secondWhite);
        CHECK(secondOverlay, 10);
        CHECK(!secondWhite, 11);
        CHECK([glanceTitle.stringValue isEqualToString:slow2], 23);
        fish_glance_close(1);
        CHECK(fish_glance_active(1) == 0, 24);

        // Promotion: Open in Tab must adopt the live glance page into the new
        // tab without reloading it, preserving media playback and scroll.
        NSString *promoteURL = argc >= 3
            ? [NSString stringWithUTF8String:argv[2]]
            : [urlStr stringByReplacingOccurrencesOfString:@"/blank?delay=1200" withString:@"/promote?run=promote"];
        CHECK(fish_glance_open(1, (const uint8_t *)promoteURL.UTF8String, promoteURL.length) == 1, 25);
        CHECK(fish_glance_active(1) == 1, 26);
        WKWebView *promoteWeb = [owner valueForKey:@"glanceWeb"];
        CHECK(promoteWeb != nil, 27);
        NSDate *promoteDeadline = [NSDate dateWithTimeIntervalSinceNow:10.0];
        while ([promoteDeadline timeIntervalSinceNow] > 0) {
            NSString *ready = evalJS(promoteWeb,
                @"document.getElementById('player') && document.getElementById('player').readyState >= 2 && !document.getElementById('player').paused ? '1' : '0'");
            if ([ready isEqualToString:@"1"]) break;
            pump(0.05);
        }
        CHECK([evalJS(promoteWeb,
                      @"document.getElementById('player') && document.getElementById('player').readyState >= 2 && !document.getElementById('player').paused ? '1' : '0'") isEqualToString:@"1"], 28);
        // Mark the live document and scroll it; a reload would lose both.
        evalJS(promoteWeb, @"window.__promoteMarker='alive';document.documentElement.dataset.promoteMarker='alive';window.scrollTo(0, 400);");
        pump(0.2);
        double scrollBefore = [evalJS(promoteWeb, @"window.scrollY") doubleValue];
        CHECK(scrollBefore > 200.0, 29);
        double timeBefore = [evalJS(promoteWeb, @"document.getElementById('player').currentTime") doubleValue];
        // Unmute the silent /media.wav so WebKit reports audible playback;
        // the fixture is silent, so this stays inaudible on the device.
        evalJS(promoteWeb, @"document.getElementById('player').muted = false");
        pump(0.3);
        CHECK(ledgerCount(promoteWeb, @"promote:/promote") == 1, 30);

        // Click Open in Tab through the real native handler: it must keep the
        // glance alive until Blood adopts the page.
        probeLastCmd = -1;
        [owner glancePromote:nil];
        CHECK(probeLastCmd == 25, 31);
        CHECK(fish_glance_active(1) == 1, 32);
        uint8_t urlBuf[2048] = {0};
        uint64_t urlLen = fish_glance_promote_url(1, urlBuf, sizeof(urlBuf) - 1);
        NSString *promotedURL = urlLen ? [NSString stringWithUTF8String:(const char *)urlBuf] : @"";
        CHECK([promotedURL isEqualToString:promoteURL], 33);

        // Blood opens the new tab (id 33) and asks native to adopt the glance
        // page before layout reconciles the rail.
        CHECK(fish_glance_adopt(1, 33) == 1, 34);
        CHECK(fish_glance_active(1) == 0, 35);
        CHECK([owner valueForKey:@"glanceWeb"] == nil, 36);
        CHECK([owner valueForKey:@"glanceBackdrop"] == nil, 37);
        layout3(11, 22, 33, 33);
        pump(0.2);
        WKWebView *adopted = fish_extension_page(1, 2);
        CHECK(adopted == promoteWeb, 38);
        CHECK(fish_extension_page(1, 0) != promoteWeb, 39);
        CHECK(fish_extension_page(1, 1) != promoteWeb, 40);
        NSDictionary *pages = [owner valueForKey:@"pages"];
        NSUInteger owners = 0;
        for (NSNumber *key in pages.allKeys) {
            if (pages[key] == promoteWeb) {
                owners += 1;
                CHECK(key.unsignedIntValue == 33, 41);
            }
        }
        CHECK(owners == 1, 42);
        CHECK(!adopted.isLoading, 43);
        CHECK([adopted.URL.absoluteString isEqualToString:promoteURL], 44);
        CHECK([evalJS(adopted, @"window.__promoteMarker") isEqualToString:@"alive"], 45);
        CHECK([evalJS(adopted, @"document.documentElement.dataset.promoteMarker") isEqualToString:@"alive"], 46);
        CHECK([evalJS(adopted, @"document.documentElement.dataset.loads") isEqualToString:@"1"], 47);
        CHECK([evalJS(adopted, @"document.getElementById('player').paused") isEqualToString:@"0"], 48);
        double timeAfter = [evalJS(adopted, @"document.getElementById('player').currentTime") doubleValue];
        CHECK(timeAfter >= timeBefore, 49);
        double scrollAfter = [evalJS(adopted, @"window.scrollY") doubleValue];
        CHECK(scrollAfter > 200.0, 50);
        CHECK(ledgerCount(adopted, @"promote:/promote") == 1, 51);
        // Tab metadata: title, URL, audio flag and favicon.
        uint8_t titleBuf[256] = {0};
        uint64_t titleLen = fish_tab_title(1, 33, titleBuf, sizeof(titleBuf) - 1);
        NSString *tabTitle = titleLen ? [NSString stringWithUTF8String:(const char *)titleBuf] : @"";
        CHECK([tabTitle isEqualToString:@"Promote Probe Page"], 52);
        uint8_t tabURLBuf[2048] = {0};
        uint64_t tabURLLen = fish_tab_url(1, 33, tabURLBuf, sizeof(tabURLBuf) - 1);
        NSString *tabURL = tabURLLen ? [NSString stringWithUTF8String:(const char *)tabURLBuf] : @"";
        CHECK([tabURL isEqualToString:promoteURL], 53);
        NSDate *audioDeadline = [NSDate dateWithTimeIntervalSinceNow:5.0];
        while ([audioDeadline timeIntervalSinceNow] > 0 && (fish_tab_flags(1, 33) & 2u) == 0u) pump(0.05);
        CHECK((fish_tab_flags(1, 33) & 2u) != 0u, 54);
        CHECK(fish_audio_count(1) >= 1, 55);
        NSDate *favDeadline = [NSDate dateWithTimeIntervalSinceNow:5.0];
        uint8_t favBuf[4096] = {0};
        while ([favDeadline timeIntervalSinceNow] > 0 && fish_tab_favicon(1, 33, favBuf, sizeof(favBuf)) != 4096u) pump(0.05);
        CHECK(fish_tab_favicon(1, 33, favBuf, sizeof(favBuf)) == 4096u, 56);
        // Media keeps advancing after promotion.
        double timeLater = timeAfter;
        NSDate *advanceDeadline = [NSDate dateWithTimeIntervalSinceNow:2.0];
        while ([advanceDeadline timeIntervalSinceNow] > 0) {
            timeLater = [evalJS(adopted, @"document.getElementById('player').currentTime") doubleValue];
            if (timeLater > timeAfter + 0.05) break;
            pump(0.05);
        }
        CHECK(timeLater > timeAfter, 57);

        // Fallback: adopting with no glance (or a bad identity) returns 0 and
        // closes the glance so Blood can open the URL in a fresh tab.
        CHECK(fish_glance_adopt(1, 33) == 0, 58);
        CHECK(fish_glance_open(1, (const uint8_t *)promoteURL.UTF8String, promoteURL.length) == 1, 59);
        CHECK(fish_glance_active(1) == 1, 60);
        CHECK(fish_glance_adopt(1, 0) == 0, 61);
        CHECK(fish_glance_active(1) == 0, 62);

        fish_detach(1);
        printf("Passed PageHost glance timeline probe\n");
        return 0;
    }
}
