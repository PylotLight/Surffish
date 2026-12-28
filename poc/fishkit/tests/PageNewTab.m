// New Tab probe: loads the shipping newtab.html in a WKWebView and verifies
// the Favourites row renders icon-only favicons (no tile fill, border, or
// shadow), keeps labels and layout, and falls back to a globe symbol.
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>

static NSWindow *probeWindow;

static void pump(double secs) {
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:secs];
    while ([deadline timeIntervalSinceNow] > 0) {
        [[NSRunLoop mainRunLoop] runMode:NSDefaultRunLoopMode
                             beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.02]];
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
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:3.0];
    while (!done && [deadline timeIntervalSinceNow] > 0) {
        [[NSRunLoop mainRunLoop] runMode:NSDefaultRunLoopMode
                             beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.02]];
    }
    return out ?: @"<timeout>";
}

static BOOL waitForJS(WKWebView *web, NSString *js, NSString *expected, double secs) {
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:secs];
    while ([deadline timeIntervalSinceNow] > 0) {
        if ([evalJS(web, js) isEqualToString:expected]) return YES;
        pump(0.1);
    }
    return NO;
}

static BOOL saveSnapshot(WKWebView *web, NSString *path) {
    WKSnapshotConfiguration *sc = [WKSnapshotConfiguration new];
    sc.rect = web.bounds;
    sc.snapshotWidth = @(1100);
    __block NSImage *snap = nil;
    __block BOOL done = NO;
    [web takeSnapshotWithConfiguration:sc completionHandler:^(NSImage *img, NSError *err) {
        (void)err;
        snap = img;
        done = YES;
    }];
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:5.0];
    while (!done && [deadline timeIntervalSinceNow] > 0) {
        [[NSRunLoop mainRunLoop] runMode:NSDefaultRunLoopMode
                             beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.02]];
    }
    if (!snap) return NO;
    CGImageRef cg = [snap CGImageForProposedRect:NULL context:nil hints:nil];
    if (!cg) return NO;
    NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithCGImage:cg];
    NSData *png = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
    return [png writeToFile:path atomically:YES];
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
            printf("usage: check-newtab newtab.html [snapshot.png]\n");
            return 2;
        }
        NSString *htmlPath = [NSString stringWithUTF8String:argv[1]];
        NSURL *htmlURL = [NSURL fileURLWithPath:htmlPath];
        NSURL *resources = [htmlURL URLByDeletingLastPathComponent];
        // Keep the probe invisible and non-activating: no Dock icon, no focus
        // steal, and no window flash while still letting WebKit render offscreen.
        NSApplication *app = [NSApplication sharedApplication];
        app.activationPolicy = NSApplicationActivationPolicyProhibited;
        probeWindow = [[NSWindow alloc] initWithContentRect:NSMakeRect(-10000, -10000, 1100, 760)
                                                  styleMask:NSWindowStyleMaskBorderless
                                                    backing:NSBackingStoreBuffered
                                                      defer:YES];
        probeWindow.alphaValue = 0.0;
        probeWindow.ignoresMouseEvents = YES;
        [probeWindow orderBack:nil];
        WKWebViewConfiguration *config = [WKWebViewConfiguration new];
        WKWebView *web = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, 1100, 760)
                                            configuration:config];
        probeWindow.contentView = web;
        [web loadFileURL:htmlURL allowingReadAccessToURL:resources];
        CHECK(waitForJS(web, @"typeof window.__surffishNewTabUpdate", @"function", 10.0), 1);

        NSString *payload =
            @"{\"pins\":["
            @"{\"url\":\"https://github.com/\",\"title\":\"GitHub\"},"
            @"{\"url\":\"https://duckduckgo.com/\",\"title\":\"DuckDuckGo\"},"
            @"{\"url\":\"https://news.ycombinator.com/\",\"title\":\"Hacker News\"}"
            @"],\"isPrivate\":false,\"photoIdx\":0,\"dimMode\":0}";
        evalJS(web, [NSString stringWithFormat:@"window.__surffishNewTabUpdate(%@)", payload]);
        CHECK(waitForJS(web, @"document.querySelectorAll('.pin-tile').length", @"4", 5.0), 2);

        // Labels and layout stay intact; icon-only tiles carry no monogram.
        CHECK([evalJS(web, @"document.querySelectorAll('.fav').length") isEqualToString:@"4"], 3);
        CHECK([evalJS(web, @"document.querySelectorAll('.pin-monogram').length") isEqualToString:@"0"], 4);
        CHECK([evalJS(web, @"document.querySelectorAll('.pin-fallback').length") isEqualToString:@"3"], 5);
        CHECK([evalJS(web, @"document.querySelectorAll('.pin-fallback svg').length") isEqualToString:@"3"], 6);
        CHECK([evalJS(web, @"document.querySelectorAll('.fav.add-tile svg').length") isEqualToString:@"1"], 7);
        CHECK([evalJS(web, @"Array.from(document.querySelectorAll('.pin-label')).map(function(e){return e.textContent;}).join('|')")
               isEqualToString:@"GitHub|DuckDuckGo|Hacker News|Add site"], 8);
        CHECK([evalJS(web, @"document.querySelector('.pin-tile').getBoundingClientRect().width") isEqualToString:@"68"], 9);
        CHECK([evalJS(web, @"document.querySelector('.fav').getBoundingClientRect().width") isEqualToString:@"44"], 10);
        CHECK([evalJS(web, @"document.querySelector('.fav').getBoundingClientRect().height") isEqualToString:@"44"], 11);

        // Every favourite and the Add site control must be chrome-free.
        NSString *stylesJS =
            @"JSON.stringify(Array.from(document.querySelectorAll('.fav')).map(function(e){"
            @"var s=getComputedStyle(e);"
            @"return {bg:s.backgroundColor,img:s.backgroundImage,bw:s.borderTopWidth,"
            @"bs:s.borderTopStyle,sh:s.boxShadow,bf:s.backdropFilter,"
            @"inline:e.style.background,w:e.getBoundingClientRect().width,"
            @"h:e.getBoundingClientRect().height};}))";
        NSString *stylesJSON = evalJS(web, stylesJS);
        NSData *stylesData = [stylesJSON dataUsingEncoding:NSUTF8StringEncoding];
        id parsed = stylesData ? [NSJSONSerialization JSONObjectWithData:stylesData options:0 error:nil] : nil;
        CHECK([parsed isKindOfClass:NSArray.class], 12);
        NSArray *styles = (NSArray *)parsed;
        CHECK(styles.count == 4, 13);
        for (NSDictionary *st in styles) {
            CHECK([st[@"bg"] isEqualToString:@"rgba(0, 0, 0, 0)"], 14);
            CHECK([st[@"img"] isEqualToString:@"none"], 15);
            CHECK([st[@"bw"] isEqualToString:@"0px"], 16);
            CHECK([st[@"bs"] isEqualToString:@"none"], 17);
            CHECK([st[@"sh"] isEqualToString:@"none"], 18);
            CHECK([st[@"bf"] isEqualToString:@"none"], 19);
            CHECK([st[@"inline"] isEqualToString:@""], 20);
            CHECK([st[@"w"] doubleValue] == 44.0 && [st[@"h"] doubleValue] == 44.0, 21);
        }

        // The favicon itself is raw (no rounded tile clip) and 30 px square.
        CHECK([evalJS(web, @"getComputedStyle(document.querySelector('.pin-favicon')).borderRadius") isEqualToString:@"0px"], 22);
        CHECK([evalJS(web, @"document.querySelector('.pin-favicon').getBoundingClientRect().width") isEqualToString:@"30"], 23);
        CHECK([evalJS(web, @"document.querySelector('.pin-favicon').getBoundingClientRect().height") isEqualToString:@"30"], 24);

        // Optional local favicons for a deterministic render when the probe
        // host has no direct network path (the app's proxy is not active).
        if (argc >= 4) {
            NSString *iconsDir = [NSString stringWithUTF8String:argv[3]];
            NSArray<NSString *> *names = @[@"github.png", @"duckduckgo.png", @"hackernews.png"];
            NSMutableArray<NSString *> *urls = [NSMutableArray array];
            for (NSString *name in names) {
                NSString *path = [iconsDir stringByAppendingPathComponent:name];
                NSData *data = [NSData dataWithContentsOfFile:path];
                if (data) {
                    [urls addObject:[NSString stringWithFormat:@"data:image/png;base64,%@",
                                     [data base64EncodedStringWithOptions:0]]];
                } else {
                    [urls addObject:@""];
                }
            }
            NSData *jsonData = [NSJSONSerialization dataWithJSONObject:urls options:0 error:nil];
            NSString *json = [[NSString alloc] initWithData:jsonData encoding:NSUTF8StringEncoding];
            evalJS(web, [NSString stringWithFormat:
                         @"(function(){var favs=document.querySelectorAll('.fav:not(.add-tile)');"
                         @"var srcs=%@;for(var i=0;i<favs.length&&i<srcs.length;i++){"
                         @"if(!srcs[i])continue;var img=favs[i].querySelector('.pin-favicon');"
                         @"if(!img){img=document.createElement('img');img.className='pin-favicon';"
                         @"img.alt='';favs[i].appendChild(img);}"
                         @"img.src=srcs[i];img.className='pin-favicon loaded';"
                         @"img.style.transition='none';img.style.opacity='1';"
                         @"var fb=favs[i].querySelector('.pin-fallback');"
                         @"if(fb){fb.style.transition='none';fb.style.opacity='0';}"
                         @"favs[i].classList.add('has-favicon');}})()", json]);
        }
        // Let favicons load for the render; the fallback globe stays visible
        // until each image reports loaded.
        NSDate *favDeadline = [NSDate dateWithTimeIntervalSinceNow:6.0];
        while ([favDeadline timeIntervalSinceNow] > 0) {
            if ([evalJS(web, @"document.querySelectorAll('.pin-favicon.loaded').length") isEqualToString:@"3"]) break;
            pump(0.1);
        }
        pump(0.3);
        if (argc >= 3) {
            NSString *snapPath = [NSString stringWithUTF8String:argv[2]];
            CHECK(saveSnapshot(web, snapPath), 25);
        }
        printf("Passed New Tab icon-only favourites probe\n");
        return 0;
    }
}
