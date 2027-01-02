// C-only native window accessor from the exact ui revision in package.lock.
// A package update must revalidate this seam against the new header.
// Resolved via -I by lab.sh (manual clang) and tools/compiler.sh (blood
// build BLOOD_CC), from `blood pkg info ui`; Blood 0.0.28 keeps locked
// packages in the user cache, not in a repo .blood/ directory.
#include "mac/ui_abi.h"
#import <AppKit/AppKit.h>
#import <CommonCrypto/CommonDigest.h>
#import <Network/Network.h>
#import <QuartzCore/QuartzCore.h>
#import <WebKit/WebKit.h>
#include <objc/message.h>
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <netdb.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <os/lock.h>
#include <poll.h>
#include <signal.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <time.h>
#include <unistd.h>
#import "ShieldRules.h"
#import "BrambleKeys.h"
#import "OmniboxLogic.h"
#include "OmniboxLogic.c"

// Blood UI event wake seam: implemented by shell_mac.m in FishWindow (returns 1)
// and stubbed to return 0 in standalone PageHost probes.
extern uint64_t blood_ui_post_event(uint64_t host, uint64_t kind, uint64_t mods, int64_t a, int64_t b);

static BOOL fishSnapshotIsBlank(NSImage *img);
static NSString *fishPaintCheckImmediateScript(void);
static NSString *fishPaintWatchAsyncScript(void);

static const uint64_t FISH_EV_WAKE = 200u;
static const uint64_t FISH_EV_CMD = 201u;
static const int64_t FISH_CMD_NEW_TAB = 1;
static const int64_t FISH_CMD_CLOSE_TAB = 2;
static const int64_t FISH_CMD_REOPEN_CLOSED = 3;
static const int64_t FISH_CMD_TOGGLE_RAIL = 4;
static const int64_t FISH_CMD_TOGGLE_SHELF = 5;
static const int64_t FISH_CMD_TOGGLE_FIND = 6;
static const int64_t FISH_CMD_ZOOM_IN = 7;
static const int64_t FISH_CMD_ZOOM_OUT = 8;
static const int64_t FISH_CMD_ZOOM_RESET = 9;
static const int64_t FISH_CMD_SELECT_INDEX = 10;
static const int64_t FISH_CMD_NEXT_TAB = 11;
static const int64_t FISH_CMD_PREV_TAB = 12;
static const int64_t FISH_CMD_TOGGLE_PIN = 13;
static const int64_t FISH_CMD_DUPLICATE_TAB = 14;
static const int64_t FISH_CMD_NEW_PRIVATE_TAB = 15;
static const int64_t FISH_CMD_TOGGLE_PALETTE = 16;
static const int64_t FISH_CMD_NAVIGATE_INPUT = 17;
static const int64_t FISH_CMD_RESIZE_RAIL = 18;
static const int64_t FISH_CMD_TOGGLE_SETTINGS = 19;
static const int64_t FISH_CMD_OPEN_URL_TAB = 20;
static const int64_t FISH_CMD_ACTIVATE_TAB_ID = 21;
static const int64_t FISH_CMD_ADBLOCK_READY = 22;
static const int64_t FISH_CMD_SLEEP_TAB = 23;
static const int64_t FISH_CMD_GLANCE_PROMOTE = 25;
static const int64_t FISH_CMD_RELOAD_TAB = 27;
static const int64_t FISH_CMD_BOOKMARK_TAB = 28;
static const int64_t FISH_CMD_READING_TAB = 29;
static const int64_t FISH_CMD_COPY_CLEAN_TAB = 30;
static const int64_t FISH_CMD_MOVE_TAB_SPACE = 31;
static const int64_t FISH_CMD_CLOSE_OTHER_TABS = 32;
static const int64_t FISH_CMD_OPEN_SETTINGS_SECTION = 33;
static const int64_t FISH_CMD_ABORT_SLEEP_AUDIO = 35;
static const int64_t FISH_CMD_ABORT_SLEEP_DIRTY = 53;
static const int64_t FISH_CMD_ABORT_SLEEP_RECENT_AUDIO = 55;
static const int64_t FISH_CMD_NEWTAB_PIN_ADD = 36;
static const int64_t FISH_CMD_NEWTAB_PIN_REMOVE = 37;
static const int64_t FISH_CMD_PIN_TAB_TO_NEWTAB = 38;
static const int64_t FISH_CMD_RELOAD_EXTENSIONS = 40;
static const int64_t FISH_CMD_OPEN_DOWNLOADS = 41;
static const int64_t FISH_CMD_TOGGLE_OVERVIEW = 42;
static const int64_t FISH_CMD_NEW_GROUP = 43;
static const int64_t FISH_CMD_GROUP_TAB = 44;
static const int64_t FISH_CMD_UNGROUP_TAB = 45;
static const int64_t FISH_CMD_TOGGLE_SPLIT = 46;
static const int64_t FISH_CMD_READER_VIEW = 47;
static const int64_t FISH_CMD_SCREENSHOT = 48;
static const int64_t FISH_CMD_READ_ALOUD = 49;
static const int64_t FISH_CMD_READ_EVENT = 50;
static const int64_t FISH_CMD_CHECK_UPDATES = 51;
static const int64_t FISH_CMD_NEW_WINDOW = 52;
static const int64_t FISH_CMD_CHECK_EXTENSION_UPDATES = 54;
static const int64_t FISH_CMD_DELETE_HISTORY_URL = 56;
static const int64_t FISH_CMD_ALLOW_SHIELD_HOST = 57;

// F25: reader view extraction — a readability-lite pass over the live page.
// Prefers <article>/<main>/[role=main], otherwise scores block containers by
// text length minus link weight; strips chrome, resolves relative URLs and
// returns {title, html} JSON ('' when nothing extractable exists).
static NSString *const kFishReaderScript =
    @"(function(){"
    @"var cand=document.querySelector('article')||document.querySelector('main')||document.querySelector('[role=\"main\"]');"
    @"if(!cand){var best=null,bestScore=0;"
    @"var els=document.querySelectorAll('article,section,div');"
    @"for(var i=0;i<els.length;i++){var el=els[i];var len=(el.innerText||'').length;"
    @"var sc=len-el.querySelectorAll('a').length*40;"
    @"if(len>240&&sc>bestScore){bestScore=sc;best=el;}}"
    @"cand=best;}"
    @"if(!cand)return '';"
    @"var clone=cand.cloneNode(true);"
    @"var drop=clone.querySelectorAll('script,style,nav,aside,form,iframe,svg,button,input,select,textarea,video,audio');"
    @"for(var j=0;j<drop.length;j++){if(drop[j].parentNode)drop[j].parentNode.removeChild(drop[j]);}"
    @"var imgs=clone.querySelectorAll('img');"
    @"for(var m=0;m<imgs.length;m++){var s=imgs[m].getAttribute('src')||imgs[m].getAttribute('data-src');"
    @"if(s){try{imgs[m].setAttribute('src',new URL(s,document.baseURI).href);}catch(e){}}}"
    @"var as=clone.querySelectorAll('a');"
    @"for(var n=0;n<as.length;n++){var h=as[n].getAttribute('href');"
    @"if(h){try{as[n].setAttribute('href',new URL(h,document.baseURI).href);}catch(e){}}}"
    @"return JSON.stringify({title:document.title,html:clone.innerHTML});"
    @"})()";

// The reader document chrome: one readable column, system serif-leaning
// type, and light/dark palettes that follow the window's appearance.
static NSString *const kFishReaderCSS =
    @":root{color-scheme:light dark;}"
    @"body{margin:0;background:#fbfffe;color:#16202c;"
    @"font:19px/1.75 ui-serif,Georgia,'Times New Roman',serif;}"
    @"main{max-width:680px;margin:0 auto;padding:48px 24px 96px;}"
    @"h1{font:700 34px/1.2 -apple-system,'Helvetica Neue',sans-serif;margin:0 0 28px;}"
    @"article img{max-width:100%;height:auto;border-radius:8px;}"
    @"article pre{overflow-x:auto;background:rgba(22,32,44,0.06);padding:12px 14px;"
    @"border-radius:8px;font:15px/1.5 ui-monospace,Menlo,monospace;}"
    @"article blockquote{margin:1em 0;padding-left:16px;border-left:3px solid rgba(22,32,44,0.25);}"
    @"article a{color:#0a7d8c;text-underline-offset:2px;}"
    @"@media (prefers-color-scheme:dark){body{background:#081e28;color:#f4f8fc;}"
    @"article a{color:#7ee8da;}"
    @"article pre{background:rgba(244,248,252,0.07);}"
    @"article blockquote{border-left-color:rgba(244,248,252,0.3);}}";

// Forward: defined with the download ledger below; the screenshot save honours
// the same FISHKIT_DOWNLOADS_QUIET probe guard.
static BOOL fishDownloadsQuiet(void);

// F27: read-aloud state machine, injected into the live page. It extracts
// the article/body text, splits it into sentences, speaks them in order with
// WebKit's speechSynthesis, and reports "i|n" progress (plus "none"/"done"/
// "stop") through the surffishReadAloud message handler. Re-running replaces
// a previous run; stop() cancels and clears.
static NSString *const kFishReadAloudScript =
    @"(function(){"
    @"if(window.__surffishReadAloud){window.__surffishReadAloud.stop();}"
    @"var root=document.querySelector('article')||document.querySelector('main')||document.body;"
    @"var text=(root.innerText||'').trim();"
    @"function post(m){var h=window.webkit.messageHandlers.surffishReadAloud;if(h)h.postMessage(m);}"
    @"if(!text.length){post('none');return 'none';}"
    @"var sentences=text.split(/(?<=[.!?…])\\s+/).filter(function(s){return s.trim().length>1;});"
    @"if(sentences.length>600){sentences=sentences.slice(0,600);}"
    @"var i=0,stopped=false;"
    @"function finish(){window.__surffishReadAloud=null;post('done');}"
    @"function step(){"
    @"if(stopped||i>=sentences.length){finish();return;}"
    @"post(i+'|'+sentences.length);"
    @"var u=new SpeechSynthesisUtterance(sentences[i]);"
    @"u.lang=document.documentElement.lang||'en-US';"
    @"u.onend=function(){if(!stopped){i+=1;step();}};"
    @"u.onerror=function(){if(!stopped){i+=1;step();}};"
    @"window.speechSynthesis.speak(u);"
    @"}"
    @"window.__surffishReadAloud={stop:function(){stopped=true;window.speechSynthesis.cancel();"
    @"window.__surffishReadAloud=null;post('stop');}};"
    @"step();"
    @"return sentences.length;"
    @"})()";

static NSString *const kFishReadAloudStopScript =
    @"(function(){if(window.__surffishReadAloud)window.__surffishReadAloud.stop();return 1;})()";

@interface FishGlanceBackdrop : NSView
@property(nonatomic, copy) void (^onDismiss)(void);
@end

@implementation FishGlanceBackdrop
- (void)mouseDown:(NSEvent *)event {
    (void)event;
    if (self.onDismiss) self.onDismiss();
}
@end

// A JS popup (window.open with window features): a floating card hosting a
// real FishPage, so WebKit keeps the opener chain and popups like the Google
// Pay sheet render and postMessage back exactly like a popup window in other
// browsers instead of becoming a blank tab.
@class FishPage;
@interface FishPopupEntry : NSObject
@property(nonatomic, strong) FishGlanceBackdrop *backdrop;
@property(nonatomic, strong) NSView *card;
@property(nonatomic, strong) NSTextField *titleLabel;
@property(nonatomic, strong) FishPage *web;
@end

@implementation FishPopupEntry
@end

@interface FishRailGrip : NSView
@property(nonatomic, copy) void (^onDragWidth)(CGFloat width);
@end

@implementation FishRailGrip
- (void)resetCursorRects {
    [self addCursorRect:self.bounds cursor:NSCursor.resizeLeftRightCursor];
}
- (void)mouseDragged:(NSEvent *)event {
    if (self.onDragWidth) self.onDragWidth(event.locationInWindow.x);
}
@end

@interface FishToolbarButton : NSButton
@property(nonatomic, strong) NSTrackingArea *hoverArea;
@property(nonatomic) BOOL hovered;
@end

@implementation FishToolbarButton
- (instancetype)initWithFrame:(NSRect)frameRect {
    if (!(self = [super initWithFrame:frameRect])) return nil;
    self.wantsLayer = YES;
    self.layer.cornerRadius = 8.0;
    self.layer.cornerCurve = kCACornerCurveContinuous;
    self.layer.backgroundColor = NSColor.clearColor.CGColor;
    return self;
}
- (void)updateHoverBackground {
    if (!self.layer) return;
    BOOL active = self.hovered && self.isEnabled;
    self.layer.backgroundColor = active
        ? [NSColor colorWithSRGBRed:1.0 green:1.0 blue:1.0 alpha:0.08].CGColor
        : NSColor.clearColor.CGColor;
}
- (void)updateTrackingAreas {
    [super updateTrackingAreas];
    if (_hoverArea) [self removeTrackingArea:_hoverArea];
    NSTrackingAreaOptions opts = NSTrackingMouseEnteredAndExited | NSTrackingActiveInKeyWindow | NSTrackingInVisibleRect;
    _hoverArea = [[NSTrackingArea alloc] initWithRect:NSZeroRect options:opts owner:self userInfo:nil];
    [self addTrackingArea:_hoverArea];
}
- (void)mouseEntered:(NSEvent *)event {
    (void)event;
    _hovered = YES;
    [self updateHoverBackground];
}
- (void)mouseExited:(NSEvent *)event {
    (void)event;
    _hovered = NO;
    [self updateHoverBackground];
}
- (void)setEnabled:(BOOL)enabled {
    [super setEnabled:enabled];
    if (!enabled) _hovered = NO;
    [self updateHoverBackground];
}
@end

// Trailing "x" control on a history omnibox row. Carries the exact stored URL
// so deletion works even if the popover is torn down before the action fires.
@interface FishSuggestionDeleteButton : NSButton
@property(nonatomic, copy) NSString *suggestionURL;
@end

@implementation FishSuggestionDeleteButton
@end

static uint64_t fishCopyUTF8(NSString *str, uint8_t *dst, uint64_t cap) {
    if (!str.length || !dst || cap == 0) return 0;
    const char *utf8 = str.UTF8String;
    if (!utf8) return 0;
    size_t len = strlen(utf8);
    if (len > (size_t)cap) len = (size_t)cap;
    memcpy(dst, utf8, len);
    return (uint64_t)len;
}

static BOOL allowsExternalAppScheme(NSURL *url) {
    NSString *scheme = url.scheme.lowercaseString;
    if (!scheme.length) return NO;
    static NSSet<NSString *> *allowed = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        allowed = [NSSet setWithArray:@[
            @"mailto", @"tel", @"sms", @"facetime", @"facetime-audio",
            @"slack", @"zoommtg", @"discord", @"vscode", @"cursor",
            @"linear", @"notion", @"spotify", @"obsidian", @"raycast",
            @"itms-apps", @"macappstore", @"ssh", @"sftp", @"vnc"
        ]];
    });
    return [allowed containsObject:scheme];
}

static NSURL *fishUniqueDestinationURL(NSString *folder, NSString *filename) {
    NSFileManager *fm = NSFileManager.defaultManager;
    NSString *base = [filename stringByDeletingPathExtension];
    NSString *ext = filename.pathExtension;
    NSURL *candidate = [NSURL fileURLWithPath:[folder stringByAppendingPathComponent:filename]];
    for (NSUInteger i = 1; [fm fileExistsAtPath:candidate.path] && i < 1000; i++) {
        NSString *alt = ext.length
            ? [NSString stringWithFormat:@"%@ (%lu).%@", base, (unsigned long)i, ext]
            : [NSString stringWithFormat:@"%@ (%lu)", base, (unsigned long)i];
        candidate = [NSURL fileURLWithPath:[folder stringByAppendingPathComponent:alt]];
    }
    return candidate;
}
static BOOL allowsHTTP(NSURL *url) {
    return url.host.length && !url.user && !url.password &&
        (!url.port || (url.port.integerValue > 0 && url.port.integerValue <= UINT16_MAX)) &&
        [@[@"http", @"https"] containsObject:url.scheme.lowercaseString];
}

// WebKit navigates an iframe to about:srcdoc for inline HTML. Compare the
// opaque URL before the query or fragment (NSURL.path can be nil here).
static BOOL fishIsInlineFrameURL(NSURL *url) {
    if (![url.scheme.lowercaseString isEqualToString:@"about"]) return NO;
    NSString *name = [url.absoluteString componentsSeparatedByCharactersInSet:
        [NSCharacterSet characterSetWithCharactersInString:@"?#"]].firstObject.lowercaseString;
    return [name isEqualToString:@"about:srcdoc"] || [name isEqualToString:@"about:blank"];
}

static BOOL fishIsMouseEvent(NSEvent *ev) {
    if (!ev) return NO;
    switch (ev.type) {
        case NSEventTypeLeftMouseDown:
        case NSEventTypeLeftMouseUp:
        case NSEventTypeOtherMouseDown:
        case NSEventTypeOtherMouseUp:
            return YES;
        default:
            return NO;
    }
}

// WebKit can omit modifier flags on window.open / JS-triggered navigations
// started from a Cmd-click; fall back to the active mouse event in the same
// window when one is present.
static NSEventModifierFlags fishLinkModifierFlags(WKNavigationAction *action, NSWindow *window) {
    NSEventModifierFlags flags = action.modifierFlags;
    NSEvent *ev = NSApp.currentEvent;
    if (fishIsMouseEvent(ev) && window && ev.window == window) {
        flags |= ev.modifierFlags;
    }
    return flags;
}

static BOOL fishLinkIsMiddleClick(WKNavigationAction *action, NSWindow *window) {
    if (action.buttonNumber == 2) return YES;
    NSEvent *ev = NSApp.currentEvent;
    return fishIsMouseEvent(ev) && window && ev.window == window &&
        (ev.type == NSEventTypeOtherMouseDown || ev.type == NSEventTypeOtherMouseUp) &&
        ev.buttonNumber == 2;
}

static BOOL fishIsInternalNewTabURL(NSURL *url) {
    if (!url) return YES;
    NSString *scheme = url.scheme.lowercaseString;
    if (!scheme.length || [scheme isEqualToString:@"about"] || [scheme isEqualToString:@"file"]) {
        return YES;
    }
    if ([scheme isEqualToString:@"http"] || [scheme isEqualToString:@"https"]) {
        NSString *host = url.host.lowercaseString;
        if ([host isEqualToString:@"file"]) return YES;
    }
    return NO;
}

static NSString *fishFailureReason(NSString *domain, NSInteger code, NSString *fallback) {
    if ([domain isEqualToString:NSURLErrorDomain]) {
        switch (code) {
            case NSURLErrorCannotFindHost:
                return @"The server couldn’t be found. Check the address or your connection.";
            case NSURLErrorCannotConnectToHost:
                return @"The server refused the connection. It may be down or blocking this network.";
            case NSURLErrorTimedOut:
                return @"The server took too long to respond.";
            case NSURLErrorNotConnectedToInternet:
                return @"You’re offline. Check your internet connection.";
            case NSURLErrorNetworkConnectionLost:
                return @"The connection dropped while loading the page.";
            case NSURLErrorDNSLookupFailed:
                return @"The server’s address couldn’t be looked up.";
            case NSURLErrorSecureConnectionFailed:
                return @"A secure connection couldn’t be established.";
            case NSURLErrorServerCertificateUntrusted:
            case NSURLErrorServerCertificateHasBadDate:
            case NSURLErrorServerCertificateHasUnknownRoot:
            case NSURLErrorServerCertificateNotYetValid:
                return @"The site’s security certificate isn’t valid.";
            case NSURLErrorHTTPTooManyRedirects:
                return @"The site redirected too many times.";
            case NSURLErrorUnsupportedURL:
                return @"This address isn’t supported.";
            case NSURLErrorBadURL:
                return @"The address isn’t valid.";
            case NSURLErrorCancelled:
                return @"The load was cancelled.";
            default:
                break;
        }
    }
    if ([domain isEqualToString:@"WebKitErrorDomain"]) {
        if (code == 102) return @"The page was blocked by a content rule (Ad & Tracker Shield).";
        if (code == 101) return @"The page couldn’t be loaded.";
        if (code == 104 || code == 204) return @"The URL was blocked by a content blocker.";
    }
    return fallback.length ? fallback : @"The page didn’t load.";
}

static BOOL fishIsContentBlockerFailure(NSString *domain, NSInteger code, NSString *message) {
    if ([domain isEqualToString:@"WebKitErrorDomain"] && (code == 102 || code == 104 || code == 204)) return YES;
    NSString *low = message.lowercaseString ?: @"";
    return [low containsString:@"content blocker"] || [low containsString:@"content rule"];
}

static BOOL fishIsCertificateErrorCode(NSInteger code) {
    return code == NSURLErrorServerCertificateUntrusted ||
        code == NSURLErrorServerCertificateHasBadDate ||
        code == NSURLErrorServerCertificateHasUnknownRoot ||
        code == NSURLErrorServerCertificateNotYetValid;
}

static BOOL fishIsCertificateFailure(NSString *domain, NSInteger code) {
    return [domain isEqualToString:NSURLErrorDomain] && fishIsCertificateErrorCode(code);
}

static NSString *fishFailureSymbol(NSString *domain, NSInteger code) {
    if ([domain isEqualToString:NSURLErrorDomain]) {
        if (code == NSURLErrorNotConnectedToInternet || code == NSURLErrorNetworkConnectionLost ||
            code == NSURLErrorCannotFindHost || code == NSURLErrorDNSLookupFailed ||
            code == NSURLErrorTimedOut || code == NSURLErrorCannotConnectToHost) {
            return @"wifi.exclamationmark";
        }
        if (code == NSURLErrorSecureConnectionFailed || code == NSURLErrorServerCertificateUntrusted ||
            code == NSURLErrorServerCertificateHasBadDate || code == NSURLErrorServerCertificateHasUnknownRoot ||
            code == NSURLErrorServerCertificateNotYetValid) {
            return @"lock.slash";
        }
    }
    if ([domain isEqualToString:@"WebKitErrorDomain"] && (code == 102 || code == 104 || code == 204)) {
        return @"shield.slash";
    }
    return @"exclamationmark.triangle";
}

static NSString *fishSafariApplicationNameForUserAgent(void) {
    static NSString *cached = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        NSString *ver = nil;
        NSDictionary *info = [NSDictionary dictionaryWithContentsOfFile:@"/Applications/Safari.app/Contents/Info.plist"];
        id raw = info[@"CFBundleShortVersionString"];
        if ([raw isKindOfClass:NSString.class] && [(NSString *)raw length] > 0) {
            ver = (NSString *)raw;
        } else {
            NSInteger major = NSProcessInfo.processInfo.operatingSystemVersion.majorVersion;
            ver = [NSString stringWithFormat:@"%ld.0", (long)(major >= 18 ? major : 26)];
        }
        cached = [NSString stringWithFormat:@"Version/%@ Safari/605.1.15", ver];
    });
    return cached;
}

static void fishEnableElementFullscreen(WKWebViewConfiguration *config) {
    if (!config) return;
    // HTML5 element fullscreen (X/Twitter expand, video.requestFullscreen)
    // is off by default in WKWebView until this preference is set.
    @try { [config.preferences setValue:@YES forKey:@"elementFullscreenEnabled"]; } @catch (NSException *e) { (void)e; }
}

static void fishApplyDarkWebViewDefaults(WKWebView *web) {
    if (!web) return;
    web.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    if ([web respondsToSelector:@selector(setUnderPageBackgroundColor:)]) {
        web.underPageBackgroundColor = [NSColor colorWithSRGBRed:0.067 green:0.082 blue:0.110 alpha:1.0];
    }
    if ([web respondsToSelector:@selector(setInspectable:)]) {
        web.inspectable = YES;
    }
    fishEnableElementFullscreen(web.configuration);
}

static BOOL fishIsDevProfile(void) {
    NSDictionary<NSString *, NSString *> *env = NSProcessInfo.processInfo.environment;
    NSString *mode = env[@"FISHKIT_PROFILE"].lowercaseString;
    if ([mode isEqualToString:@"dev"]) return YES;
    if ([mode isEqualToString:@"live"] || [mode isEqualToString:@"prod"]) return NO;
    if (env[@"FISHKIT_SUPPORT_DIR"].length > 0) return NO;
    if ([NSBundle.mainBundle.bundleIdentifier isEqualToString:@"com.pylotlight.surffish.dev"]) return YES;
    NSString *bp = NSBundle.mainBundle.bundlePath ?: @"";
    return [bp hasSuffix:@".app"] && ([bp containsString:@"/poc/fishkit/out/"] || [bp containsString:@"/out/Surffish.app"]);
}

// Tab-preview accounting: NSImages carry no declared byte size, so derive
// it from the bitmap backing (RGBA). A vector-only representation falls back
// to a 2x-backing estimate.
static NSUInteger fishTabSnapshotBytes(NSImage *img) {
    if (!img) return 0;
    for (NSImageRep *rep in img.representations) {
        if ([rep isKindOfClass:[NSBitmapImageRep class]]) {
            NSBitmapImageRep *bmp = (NSBitmapImageRep *)rep;
            return (NSUInteger)bmp.pixelsWide * (NSUInteger)bmp.pixelsHigh * 4u;
        }
    }
    NSSize sz = img.size;
    return (NSUInteger)(sz.width * sz.height * 16.0);
}

// The preview cache is bounded by decoded bytes, not just image count: a 24
// snapshot cap still allowed hundreds of MiB at retina sizes.
static const NSUInteger fishTabSnapshotBudgetBytes = 64u * 1024u * 1024u;
static const NSUInteger fishTabSnapshotHardCap = 24u;

static NSString *fishSupportDirPath(void) {
    NSString *override = NSProcessInfo.processInfo.environment[@"FISHKIT_SUPPORT_DIR"];
    if (override.length > 0) return override.stringByExpandingTildeInPath;
    NSString *appSup = NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES).firstObject;
    if (!appSup.length) return nil;
    return [appSup stringByAppendingPathComponent:(fishIsDevProfile() ? @"Surffish-Dev" : @"Surffish")];
}

static NSUserDefaults *fishDefaults(void) {
    if (fishIsDevProfile()) {
        static NSUserDefaults *devDefaults = nil;
        static dispatch_once_t onceToken;
        dispatch_once(&onceToken, ^{
            devDefaults = [[NSUserDefaults alloc] initWithSuiteName:@"com.pylotlight.surffish.dev"]
                ?: NSUserDefaults.standardUserDefaults;
        });
        return devDefaults;
    }
    return NSUserDefaults.standardUserDefaults;
}

static NSString *fishNormalizedFaviconHost(NSString *host) {
    if (!host.length) return @"";
    NSString *h = host.lowercaseString;
    while ([h hasSuffix:@"."]) h = [h substringToIndex:h.length - 1];
    if ([h hasPrefix:@"www."] && h.length > 4) h = [h substringFromIndex:4];
    return h;
}

static NSString *fishFaviconCacheDirPath(void) {
    NSString *sup = fishSupportDirPath();
    return sup.length ? [sup stringByAppendingPathComponent:@"favicons"] : nil;
}

static NSString *fishWebAuthnBridgeScript(NSString *token) {
    return [NSString stringWithFormat:
        @"(() => {\n"
        "  const REQ = 'fishkit-wa-req-%@';\n"
        "  const RES = 'fishkit-wa-res-%@';\n"
        "  const rt = globalThis.browser?.runtime ?? globalThis.chrome?.runtime;\n"
        "  if (!rt || typeof rt.sendMessage !== 'function') return;\n"
        "  document.addEventListener(REQ, (ev) => {\n"
        "    let msg;\n"
        "    try { msg = JSON.parse(ev.detail); } catch { return; }\n"
        "    if (!msg || !msg.id || !msg.type) return;\n"
        "    const sendReply = (out) => {\n"
        "      document.dispatchEvent(new CustomEvent(RES, { detail: JSON.stringify({ id: msg.id, ...out }) }));\n"
        "    };\n"
        "    try {\n"
        "      const p = rt.sendMessage({ type: msg.type, payload: msg.payload });\n"
        "      if (p && typeof p.then === 'function') {\n"
        "        p.then((res) => sendReply({ ok: true, res }))\n"
        "         .catch((err) => sendReply({ ok: false, error: String(err?.message || err) }));\n"
        "      } else {\n"
        "        sendReply({ ok: false, error: 'sendMessage returned non-promise' });\n"
        "      }\n"
        "    } catch (err) {\n"
        "      sendReply({ ok: false, error: String(err?.message || err) });\n"
        "    }\n"
        "  });\n"
        "})();\n",
        token, token];
}

static NSString *fishWebAuthnPageScript(NSString *token) {
    return [NSString stringWithFormat:
        @"(() => {\n"
        "  if (!/^https?:$/.test(location.protocol)) return;\n"
        "  if (!navigator.credentials || typeof PublicKeyCredential === 'undefined') return;\n"
        "  if (globalThis.__surffishWebAuthnHooked) return;\n"
        "  globalThis.__surffishWebAuthnHooked = true;\n"
        "  const REQ = 'fishkit-wa-req-%@';\n"
        "  const RES = 'fishkit-wa-res-%@';\n"
        "  const pending = new Map();\n"
        "  let nextId = 1;\n"
        "  document.addEventListener(RES, (ev) => {\n"
        "    let msg;\n"
        "    try { msg = JSON.parse(ev.detail); } catch { return; }\n"
        "    const entry = msg && pending.get(msg.id);\n"
        "    if (!entry) return;\n"
        "    pending.delete(msg.id);\n"
        "    clearTimeout(entry.timer);\n"
        "    if (entry.onAbort && entry.signal) entry.signal.removeEventListener('abort', entry.onAbort);\n"
        "    entry.resolve(msg);\n"
        "  });\n"
        "  const ask = (type, payload, timeoutMs, signal) => new Promise((resolve, reject) => {\n"
        "    if (signal?.aborted) { reject(new DOMException('The operation was aborted.', 'AbortError')); return; }\n"
        "    const id = 'wa-' + (nextId++) + '-' + Math.random().toString(36).slice(2, 8);\n"
        "    const onAbort = () => {\n"
        "      if (!pending.has(id)) return;\n"
        "      pending.delete(id);\n"
        "      clearTimeout(timer);\n"
        "      reject(new DOMException('The operation was aborted.', 'AbortError'));\n"
        "    };\n"
        "    const timer = setTimeout(() => {\n"
        "      if (!pending.has(id)) return;\n"
        "      pending.delete(id);\n"
        "      if (signal) signal.removeEventListener('abort', onAbort);\n"
        "      resolve({ ok: false, timeout: true });\n"
        "    }, timeoutMs);\n"
        "    if (signal) signal.addEventListener('abort', onAbort, { once: true });\n"
        "    pending.set(id, { resolve, timer, signal, onAbort });\n"
        "    document.dispatchEvent(new CustomEvent(REQ, { detail: JSON.stringify({ id, type, payload }) }));\n"
        "  });\n"
        "  const toB64U = (buf) => {\n"
        "    if (typeof buf === 'string') return buf;\n"
        "    let bytes;\n"
        "    if (buf instanceof ArrayBuffer || Object.prototype.toString.call(buf) === '[object ArrayBuffer]') bytes = new Uint8Array(buf);\n"
        "    else if (ArrayBuffer.isView(buf)) bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);\n"
        "    else return '';\n"
        "    let bin = '';\n"
        "    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);\n"
        "    return btoa(bin).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');\n"
        "  };\n"
        "  const fromB64U = (s) => {\n"
        "    if (typeof s !== 'string' || !s.length) return new ArrayBuffer(0);\n"
        "    const clean = s.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');\n"
        "    const pad = clean.length %% 4 === 0 ? '' : '='.repeat(4 - (clean.length %% 4));\n"
        "    const bin = atob(clean + pad);\n"
        "    const out = new Uint8Array(bin.length);\n"
        "    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);\n"
        "    return out.buffer;\n"
        "  };\n"
        "  const serPrfValues = (v) => {\n"
        "    if (!v || !v.first) return undefined;\n"
        "    const out = { first: toB64U(v.first) };\n"
        "    if (v.second !== undefined) out.second = toB64U(v.second);\n"
        "    return out;\n"
        "  };\n"
        "  const serExt = (ext) => {\n"
        "    if (!ext || typeof ext !== 'object') return undefined;\n"
        "    const out = {};\n"
        "    if (ext.credProps !== undefined) out.credProps = !!ext.credProps;\n"
        "    if (ext.prf && typeof ext.prf === 'object') {\n"
        "      const prf = {};\n"
        "      const ev = serPrfValues(ext.prf.eval);\n"
        "      if (ev) prf.eval = ev;\n"
        "      if (ext.prf.evalByCredential && typeof ext.prf.evalByCredential === 'object') {\n"
        "        const by = {};\n"
        "        for (const [k, v] of Object.entries(ext.prf.evalByCredential)) {\n"
        "          const sv = serPrfValues(v);\n"
        "          if (sv) by[k] = sv;\n"
        "        }\n"
        "        if (Object.keys(by).length) prf.evalByCredential = by;\n"
        "      }\n"
        "      out.prf = prf;\n"
        "    }\n"
        "    return Object.keys(out).length ? out : undefined;\n"
        "  };\n"
        "  const serCreds = (list) => (list && typeof list[Symbol.iterator] === 'function') ? Array.from(list).map((c) => ({\n"
        "    type: c.type || 'public-key',\n"
        "    id: toB64U(c.id),\n"
        "    ...(Array.isArray(c.transports) ? { transports: c.transports } : {}),\n"
        "  })) : undefined;\n"
        "  const serCreate = (pk) => ({\n"
        "    rp: pk.rp ? { name: pk.rp.name, ...(pk.rp.id ? { id: pk.rp.id } : {}) } : {},\n"
        "    user: pk.user ? { id: toB64U(pk.user.id), name: pk.user.name, displayName: pk.user.displayName } : {},\n"
        "    challenge: toB64U(pk.challenge),\n"
        "    pubKeyCredParams: Array.isArray(pk.pubKeyCredParams) ? pk.pubKeyCredParams.map((p) => ({ type: p.type, alg: p.alg })) : [],\n"
        "    ...(pk.timeout !== undefined ? { timeout: pk.timeout } : {}),\n"
        "    ...(pk.excludeCredentials ? { excludeCredentials: serCreds(pk.excludeCredentials) } : {}),\n"
        "    ...(pk.authenticatorSelection ? { authenticatorSelection: { ...pk.authenticatorSelection } } : {}),\n"
        "    ...(pk.attestation ? { attestation: pk.attestation } : {}),\n"
        "    ...(serExt(pk.extensions) ? { extensions: serExt(pk.extensions) } : {}),\n"
        "  });\n"
        "  const serGet = (pk) => ({\n"
        "    challenge: toB64U(pk.challenge),\n"
        "    ...(pk.rpId ? { rpId: pk.rpId } : {}),\n"
        "    ...(pk.timeout !== undefined ? { timeout: pk.timeout } : {}),\n"
        "    ...(pk.allowCredentials ? { allowCredentials: serCreds(pk.allowCredentials) } : {}),\n"
        "    ...(pk.userVerification ? { userVerification: pk.userVerification } : {}),\n"
        "    ...(serExt(pk.extensions) ? { extensions: serExt(pk.extensions) } : {}),\n"
        "  });\n"
        "  const buildExtResults = (raw) => {\n"
        "    if (!raw || typeof raw !== 'object') return {};\n"
        "    const out = { ...raw };\n"
        "    if (raw.prf && typeof raw.prf === 'object') {\n"
        "      const prf = { ...raw.prf };\n"
        "      if (raw.prf.results && typeof raw.prf.results === 'object') {\n"
        "        const res = {};\n"
        "        if (typeof raw.prf.results.first === 'string') res.first = fromB64U(raw.prf.results.first);\n"
        "        if (typeof raw.prf.results.second === 'string') res.second = fromB64U(raw.prf.results.second);\n"
        "        prf.results = res;\n"
        "      }\n"
        "      out.prf = prf;\n"
        "    }\n"
        "    return out;\n"
        "  };\n"
        "  const buildCred = (kind, rawJson) => {\n"
        "    const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;\n"
        "    const r = parsed.response || {};\n"
        "    const clientDataJSON = fromB64U(r.clientDataJSON);\n"
        "    let respObj;\n"
        "    if (kind === 'get') {\n"
        "      const authenticatorData = fromB64U(r.authenticatorData);\n"
        "      const signature = fromB64U(r.signature);\n"
        "      const userHandle = (typeof r.userHandle === 'string' && r.userHandle.length) ? fromB64U(r.userHandle) : null;\n"
        "      respObj = Object.create(typeof AuthenticatorAssertionResponse !== 'undefined' ? AuthenticatorAssertionResponse.prototype : Object.prototype);\n"
        "      Object.defineProperties(respObj, {\n"
        "        clientDataJSON: { get: () => clientDataJSON, enumerable: true, configurable: true },\n"
        "        authenticatorData: { get: () => authenticatorData, enumerable: true, configurable: true },\n"
        "        signature: { get: () => signature, enumerable: true, configurable: true },\n"
        "        userHandle: { get: () => userHandle, enumerable: true, configurable: true },\n"
        "      });\n"
        "    } else {\n"
        "      const attestationObject = fromB64U(r.attestationObject);\n"
        "      const authenticatorData = r.authenticatorData ? fromB64U(r.authenticatorData) : new ArrayBuffer(0);\n"
        "      const publicKey = r.publicKey ? fromB64U(r.publicKey) : null;\n"
        "      const publicKeyAlgorithm = typeof r.publicKeyAlgorithm === 'number' ? r.publicKeyAlgorithm : -7;\n"
        "      const transports = Array.isArray(r.transports) ? r.transports.slice() : ['internal', 'hybrid'];\n"
        "      respObj = Object.create(typeof AuthenticatorAttestationResponse !== 'undefined' ? AuthenticatorAttestationResponse.prototype : Object.prototype);\n"
        "      Object.defineProperties(respObj, {\n"
        "        clientDataJSON: { get: () => clientDataJSON, enumerable: true, configurable: true },\n"
        "        attestationObject: { get: () => attestationObject, enumerable: true, configurable: true },\n"
        "        getTransports: { value: () => transports.slice(), writable: true, configurable: true, enumerable: true },\n"
        "        getAuthenticatorData: { value: () => authenticatorData, writable: true, configurable: true, enumerable: true },\n"
        "        getPublicKey: { value: () => publicKey, writable: true, configurable: true, enumerable: true },\n"
        "        getPublicKeyAlgorithm: { value: () => publicKeyAlgorithm, writable: true, configurable: true, enumerable: true },\n"
        "      });\n"
        "    }\n"
        "    const rawId = fromB64U(parsed.rawId || parsed.id);\n"
        "    const extResults = buildExtResults(parsed.clientExtensionResults);\n"
        "    const cred = Object.create(PublicKeyCredential.prototype);\n"
        "    Object.defineProperties(cred, {\n"
        "      id: { get: () => parsed.id, enumerable: true, configurable: true },\n"
        "      rawId: { get: () => rawId, enumerable: true, configurable: true },\n"
        "      type: { get: () => parsed.type || 'public-key', enumerable: true, configurable: true },\n"
        "      authenticatorAttachment: { get: () => parsed.authenticatorAttachment || 'platform', enumerable: true, configurable: true },\n"
        "      response: { get: () => respObj, enumerable: true, configurable: true },\n"
        "      getClientExtensionResults: { value: () => extResults, writable: true, configurable: true, enumerable: true },\n"
        "      toJSON: {\n"
        "        value: () => {\n"
        "          const out = JSON.parse(JSON.stringify(parsed));\n"
        "          if (out.response && out.response.userHandle == null) delete out.response.userHandle;\n"
        "          return out;\n"
        "        },\n"
        "        writable: true,\n"
        "        configurable: true,\n"
        "        enumerable: true,\n"
        "      },\n"
        "    });\n"
        "    return cred;\n"
        "  };\n"
        "  const traceLog = (globalThis.__surffishWebAuthnLog = []);\n"
        "  const record = (entry) => {\n"
        "    traceLog.push({ ts: Date.now(), ...entry });\n"
        "    if (traceLog.length > 10) traceLog.shift();\n"
        "  };\n"
        "  const origIsUvpaa = PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable?.bind(PublicKeyCredential);\n"
        "  const checkUvpaa = async () => {\n"
        "    const m = await ask('WEBAUTHN_IS_UVPAA', {}, 5000);\n"
        "    if (m?.ok && m.res?.ok && m.res?.data?.isUvpaa === true) return true;\n"
        "    if (m?.timeout) console.warn('[surffish-webauthn] isUvpaa timed out');\n"
        "    return origIsUvpaa ? origIsUvpaa() : false;\n"
        "  };\n"
        "  if (origIsUvpaa) {\n"
        "    PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = checkUvpaa;\n"
        "  }\n"
        "  const origIsCond = PublicKeyCredential.isConditionalMediationAvailable?.bind(PublicKeyCredential);\n"
        "  if (origIsCond) {\n"
        "    PublicKeyCredential.isConditionalMediationAvailable = async () => false;\n"
        "  }\n"
        "  const origGetCaps = PublicKeyCredential.getClientCapabilities?.bind(PublicKeyCredential);\n"
        "  if (origGetCaps) {\n"
        "    PublicKeyCredential.getClientCapabilities = async () => {\n"
        "      const [caps, uvpaa] = await Promise.all([origGetCaps(), checkUvpaa()]);\n"
        "      return {\n"
        "        ...caps,\n"
        "        userVerifyingPlatformAuthenticator: uvpaa,\n"
        "        passkeyPlatformAuthenticator: uvpaa,\n"
        "        conditionalGet: false,\n"
        "        conditionalMediation: false,\n"
        "        conditionalCreate: false,\n"
        "        hybridTransport: false,\n"
        "      };\n"
        "    };\n"
        "  }\n"
        "  const creds = navigator.credentials;\n"
        "  const credsProto = typeof CredentialsContainer !== 'undefined' ? CredentialsContainer.prototype : null;\n"
        "  const origGet = (credsProto?.get || creds.get).bind(creds);\n"
        "  const origCreate = (credsProto?.create || creds.create).bind(creds);\n"
        "  const hookedGet = async function(options) {\n"
        "    if (!options || !options.publicKey) return origGet(options);\n"
        "    const pk = options.publicKey;\n"
        "    const meta = { op: 'get', rpId: pk.rpId || location.hostname, mediation: options.mediation || '', allowCount: pk.allowCredentials ? (pk.allowCredentials.length ?? -1) : 0 };\n"
        "    if (options.mediation === 'conditional') {\n"
        "      record({ ...meta, status: 'conditional-native' });\n"
        "      return origGet(options);\n"
        "    }\n"
        "    const m = await ask('WEBAUTHN_GET', serGet(pk), 180000, options.signal);\n"
        "    if (!m?.ok || !m.res?.ok || m.res?.data?.passthrough) {\n"
        "      const reason = m?.timeout ? 'timeout' : (m?.res?.data?.passthrough ? 'passthrough' : (m?.error || m?.res?.error || 'bridge error'));\n"
        "      record({ ...meta, status: 'fallback', detail: reason });\n"
        "      console.warn('[surffish-webauthn] get fallback:', reason);\n"
        "      return origGet(options);\n"
        "    }\n"
        "    if (m.res.data?.error) {\n"
        "      record({ ...meta, status: 'error', detail: m.res.data.error.name + ': ' + (m.res.data.error.message || '') });\n"
        "      console.warn('[surffish-webauthn] get error:', m.res.data.error.name, m.res.data.error.message);\n"
        "      throw new DOMException(m.res.data.error.message || 'Authentication failed', m.res.data.error.name || 'NotAllowedError');\n"
        "    }\n"
        "    if (m.res.data?.responseJson) {\n"
        "      try {\n"
        "        const cred = buildCred('get', m.res.data.responseJson);\n"
        "        record({ ...meta, status: 'ok' });\n"
        "        return cred;\n"
        "      } catch (err) {\n"
        "        record({ ...meta, status: 'buildCred-error', detail: String(err) });\n"
        "        console.warn('[surffish-webauthn] get buildCred failed:', String(err));\n"
        "        throw new DOMException('passkey response could not be built', 'NotAllowedError');\n"
        "      }\n"
        "    }\n"
        "    record({ ...meta, status: 'empty-fallback' });\n"
        "    return origGet(options);\n"
        "  };\n"
        "  const hookedCreate = async function(options) {\n"
        "    if (!options || !options.publicKey) return origCreate(options);\n"
        "    const pk = options.publicKey;\n"
        "    const meta = { op: 'create', rpId: pk.rp?.id || location.hostname, attachment: pk.authenticatorSelection?.authenticatorAttachment || '' };\n"
        "    if (pk.authenticatorSelection?.authenticatorAttachment === 'cross-platform') {\n"
        "      record({ ...meta, status: 'cross-platform-native' });\n"
        "      return origCreate(options);\n"
        "    }\n"
        "    const m = await ask('WEBAUTHN_CREATE', serCreate(pk), 180000, options.signal);\n"
        "    if (!m?.ok || !m.res?.ok || m.res?.data?.passthrough) {\n"
        "      const reason = m?.timeout ? 'timeout' : (m?.res?.data?.passthrough ? 'passthrough' : (m?.error || m?.res?.error || 'bridge error'));\n"
        "      record({ ...meta, status: 'fallback', detail: reason });\n"
        "      console.warn('[surffish-webauthn] create fallback:', reason);\n"
        "      return origCreate(options);\n"
        "    }\n"
        "    if (m.res.data?.error) {\n"
        "      record({ ...meta, status: 'error', detail: m.res.data.error.name + ': ' + (m.res.data.error.message || '') });\n"
        "      console.warn('[surffish-webauthn] create error:', m.res.data.error.name, m.res.data.error.message);\n"
        "      throw new DOMException(m.res.data.error.message || 'Registration failed', m.res.data.error.name || 'NotAllowedError');\n"
        "    }\n"
        "    if (m.res.data?.responseJson) {\n"
        "      try {\n"
        "        const cred = buildCred('create', m.res.data.responseJson);\n"
        "        record({ ...meta, status: 'ok' });\n"
        "        return cred;\n"
        "      } catch (err) {\n"
        "        record({ ...meta, status: 'buildCred-error', detail: String(err) });\n"
        "        console.warn('[surffish-webauthn] create buildCred failed:', String(err));\n"
        "        throw new DOMException('passkey response could not be built', 'NotAllowedError');\n"
        "      }\n"
        "    }\n"
        "    record({ ...meta, status: 'empty-fallback' });\n"
        "    return origCreate(options);\n"
        "  };\n"
        "  creds.get = hookedGet;\n"
        "  creds.create = hookedCreate;\n"
        "  if (credsProto) {\n"
        "    try { credsProto.get = hookedGet; } catch {}\n"
        "    try { credsProto.create = hookedCreate; } catch {}\n"
        "  }\n"
        "})();\n",
        token, token];
}

static NSTimeInterval fishStart;
static BOOL fishLayoutMarked;
static BOOL fishUsableMarked;

static void fishPerf(NSString *name) {
    if (!NSProcessInfo.processInfo.environment[@"FISHKIT_PERF"]) return;
    printf("FISHKIT_PERF %s=%f\n", name.UTF8String, NSProcessInfo.processInfo.systemUptime - fishStart);
    fflush(stdout);
}


@protocol FishDownloadStarting
- (BOOL)startDownloadForURL:(NSURL *)url;
@end

@interface FishPage : WKWebView
@property(nonatomic, weak) id<FishDownloadStarting> downloadOwner;
@property(nonatomic) NSPoint contextMenuPoint;
@property(nonatomic, strong) WKNavigation *pending;
// Set when the response policy (or didBecomeDownload) turns a main-frame
// navigation into a download. WebKit then fails the provisional navigation
// with "Frame load interrupted"; whether that failure lands before or after
// didBecomeDownload races, so finish: consumes the flag and ignores the
// failure instead of recording it. didStartProvisionalNavigation resets it,
// so it never leaks into the next navigation.
@property(nonatomic, assign) BOOL downloadTransition;
@property(nonatomic, strong) NSURL *retryURL;
// Download navigations rewrite WKWebView.URL to the file URL even though
// the committed content stays put. urlBeforeProvisional is captured at
// provisional start; while heldDownloadURL matches the live URL the page
// keeps presenting urlBeforeDownload (address bar, tab URL, history).
@property(nonatomic, strong) NSURL *urlBeforeProvisional;
@property(nonatomic, strong) NSURL *urlBeforeDownload;
@property(nonatomic, strong) NSURL *heldDownloadURL;
@property(nonatomic, copy) NSString *failure;
@property(nonatomic, copy) NSString *failureDomain;
@property(nonatomic) NSInteger failureCode;
@property(nonatomic, copy) NSString *failureURL;
@property(nonatomic, copy) NSString *fixture;
// F12: the URL this page should show, independent of the committed URL.
// The extension registry captures it when a context finishes loading late
// and rebuilds live pages, so a restored or options page survives the swap.
@property(nonatomic, strong) NSURL *intendedURL;
@property(nonatomic) BOOL extensionView;
@property(nonatomic) BOOL isPrivateTab;
@property(nonatomic) BOOL triedHTTPFallback;
// 32x32 straight-alpha RGBA favicon raster captured inside the page on
// navigation finish (nil until captured); faviconURL names the URL it was
// captured for so a late completion cannot stamp a stale icon.
@property(nonatomic, strong) NSData *faviconRGBA;
@property(nonatomic, copy) NSString *faviconURL;
@property(nonatomic) NSUInteger appliedShieldRevision;
@property(nonatomic) NSUInteger appliedScriptletRevision;
@property(nonatomic) BOOL appliedShieldProtected;
@property(nonatomic) BOOL appliedShieldInitialized;
// F21: userscript attachment state — the controller revision that produced
// the currently attached user scripts plus an FNV signature of the matched
// script names, so navigating between hosts with different matches re-arms.
@property(nonatomic) NSUInteger appliedUserscriptRevision;
@property(nonatomic) NSUInteger appliedUserscriptSig;
// YES while this tab's docked Web Inspector is wanted open. The dock lives at
// window level, so tab switches close the outgoing dock and re-dock the
// incoming tab's inspector when this flag is set; otherwise every tab's
// inspector stacks in the same dock area.
@property(nonatomic) BOOL inspectorOpen;
// Scroll position captured when a tab sleeps and replayed as layout becomes available.
@property(nonatomic) BOOL restoreScrollPending;
@property(nonatomic, copy) NSString *wakePreviewURL;
@property(nonatomic) CGFloat restoreScrollX;
@property(nonatomic) CGFloat restoreScrollY;
// Paint tracking: a page is painted once the visible-content probe succeeds.
// The wake overlay stays up until then so a blank white web view is never
// exposed while a restored or slow page renders.
@property(nonatomic) BOOL painted;
@property(nonatomic) NSUInteger paintGeneration;
@property(nonatomic) BOOL paintWatchActive;
@property(nonatomic) NSUInteger sleepGeneration;
// YES when FishPages installed its _isPlayingAudio KVO observer on this page.
@property(nonatomic) BOOL audioObserved;
// Uptime of the last moment WebKit reported audible playback on this page;
// 0 when it has never played audio. The sleep path requires a long silence
// after this so a track change, ad transition or buffering gap cannot let
// the auto-sleep sweep unload a media tab.
@property(nonatomic) NSTimeInterval lastAudibleAt;
// YES when FishPages installed its full metadata/audio KVO observers on this
// page (makePage and glance adoption both observe; a glance page that closes
// without being adopted was never observed).
@property(nonatomic) BOOL observed;
@end
// Finds WebKit's own "Download Linked File" (or image-save) menu item,
// searching submenus depth-first, "linked" phrasing first so a generic
// "Save …" item never shadows the link download.
static NSMenuItem *fishDownloadMenuItemInMenu(NSMenu *menu, BOOL linkedOnly) {
    for (NSMenuItem *item in menu.itemArray) {
        if (item.submenu) {
            NSMenuItem *found = fishDownloadMenuItemInMenu(item.submenu, linkedOnly);
            if (found) return found;
        }
        NSString *title = item.title.lowercaseString ?: @"";
        if ([title containsString:@"download"] && (!linkedOnly || [title containsString:@"linked"])) {
            return item;
        }
    }
    return nil;
}

@implementation FishPage

// WebKit's default "Download Linked File" item silently does nothing when
// the response is served inline (e.g. octet-stream .exe links): the
// context-menu download still flows through navigation policy and renders
// (and fails) as a page. Retarget that one item at an explicit download of
// the link under the pointer, driven through a transient web view whose
// response policy turns the file into a WKDownload.
- (NSMenu *)menuForEvent:(NSEvent *)event {
    NSMenu *menu = [super menuForEvent:event];
    if (!menu) return menu;
    NSMenuItem *item = fishDownloadMenuItemInMenu(menu, YES) ?: fishDownloadMenuItemInMenu(menu, NO);
    if (item) {
        self.contextMenuPoint = [self convertPoint:event.locationInWindow fromView:nil];
        item.target = self;
        item.action = @selector(downloadLinkedFileFromMenu:);
    }
    return menu;
}

- (void)downloadLinkedFileFromMenu:(id)sender {
    (void)sender;
    id<FishDownloadStarting> owner = self.downloadOwner;
    if (!owner) return;
    NSPoint pt = self.contextMenuPoint;
    NSString *script = [NSString stringWithFormat:
        @"(function(){var el=document.elementFromPoint(%f,%f);"
        "var a=el&&el.closest?el.closest('a'):null;if(a&&a.href)return a.href;"
        "var img=el&&el.closest?el.closest('img'):null;if(img&&img.src)return img.src;return '';})()",
        pt.x, pt.y];
    __weak id<FishDownloadStarting> weakOwner = owner;
    [self evaluateJavaScript:script completionHandler:^(id result, NSError *error) {
        (void)error;
        id<FishDownloadStarting> liveOwner = weakOwner;
        if (!liveOwner || ![result isKindOfClass:NSString.class] || ![result length]) return;
        NSURL *url = [NSURL URLWithString:result];
        if (url) [liveOwner startDownloadForURL:url];
    }];
}
@end

// F13: one mirror of a WKDownload the host's pages started. The record keeps
// the download strongly, so the finish/fail callbacks resolve by identity
// without a side map; the array retires with detach.
@interface FishDownloadRecord : NSObject
@property(nonatomic, copy) NSString *suggestedFilename;
@property(nonatomic, strong) NSURL *destinationURL;
@property(nonatomic, strong) WKDownload *download;
@property(nonatomic) NSUInteger state; // 0 running, 1 done, 2 failed, 3 cancelled
@property(nonatomic) BOOL isExtensionPackage;
@property(nonatomic) int64_t expectedBytes; // response Content-Length, 0 when unknown
@property(nonatomic) uint64_t receivedBytes; // polled from the destination file while running
@property(nonatomic, strong) NSDate *startedAt;
@property(nonatomic, copy) NSString *errorMessage;
@property(nonatomic, strong) WKWebView *transientView; // hidden source view for explicit URL downloads
@end
@implementation FishDownloadRecord
@end

// F12: native extension registry for FishWindow, mirroring the F4 probe's
// adapters over the real FishPage views. The Blood side never manages
// extension tabs: adapters attach inside ensurePage, detach inside removePage
// and the selection follows syncOrder, so the rail stays the only source of
// tab order and identity.
@class FishPages;
@class FishExtensionPopupWindow;
@class FishExtensionPopupTab;

@interface FishNewTabBridge : NSObject <WKScriptMessageHandler>
@property(nonatomic, weak) FishPages *owner;
@end

// F27: read-aloud progress channel — the page's speech state machine posts
// "i|n", "none", "done" or "stop" back through this bridge.
@interface FishReadAloudBridge : NSObject <WKScriptMessageHandler>
@property(nonatomic, weak) FishPages *owner;
@end

@interface FishExtensionTab : NSObject <WKWebExtensionTab>
@property(nonatomic, weak) FishPages *owner;
@property(nonatomic, strong) FishPage *page;
@property(nonatomic) uint32_t identity;
@property(nonatomic) BOOL selectedTab;
@end

@interface FishExtensionWindow : NSObject <WKWebExtensionWindow>
@property(nonatomic, strong) NSMutableArray<FishExtensionTab *> *tabs;
@property(nonatomic, weak) FishExtensionTab *activeTab;
@end

@interface FishExtensionPopupWindow : NSObject <WKWebExtensionWindow>
@property(nonatomic, weak) FishPages *owner;
@property(nonatomic, strong) FishExtensionPopupTab *tab;
@property(nonatomic) CGRect popupFrame;
@end

@interface FishExtensionPopupTab : NSObject <WKWebExtensionTab>
@property(nonatomic, weak) FishPages *owner;
@property(nonatomic, weak) FishExtensionPopupWindow *popupWindow;
@property(nonatomic, strong) WKWebView *webView;
@end

@interface FishExtensionDelegate : NSObject <WKWebExtensionControllerDelegate>
@property(nonatomic, weak) FishPages *owner;
// Per-load event records: retiring the registry drops the delegate, so a
// fresh load never inherits the previous load's popup or action history.
@property(nonatomic) NSUInteger popupRequests;
@property(nonatomic) BOOL actionUpdated;
@property(nonatomic, copy) NSString *badgeText;
@property(nonatomic, copy) NSString *actionLabel;
@property(nonatomic, strong) NSMutableArray<NSString *> *openedTabs;
@property(nonatomic, strong) NSMutableArray<NSString *> *appMessages;
@property(nonatomic, strong) NSMutableArray<NSString *> *portMessages;
@end



@class FishPages;

// F29: multi-window — every attached host keeps its own FishPages in the
// registry; `active` tracks the key window for menu routing, and each FFI
// entry point shadows a local `active` with the looked-up pages so the
// same bodies serve every window.
static FishPages *active;
static NSMutableDictionary<NSNumber *, FishPages *> *g_fishHosts = nil;

static FishPages *fishPagesFor(uint64_t host) {
    if (!g_fishHosts) return nil;
    return g_fishHosts[@(host)];
}

@interface FishPages : NSObject <WKNavigationDelegate, WKDownloadDelegate, WKUIDelegate, NSTextFieldDelegate, NSTextViewDelegate>

@property(nonatomic) uint64_t host;
@property(nonatomic) uint32_t material;
@property(nonatomic) uint32_t selected;
@property(nonatomic, strong) NSMutableDictionary<NSNumber *, FishPage *> *pages;
@property(nonatomic, strong) NSMutableArray<NSNumber *> *orderList;
@property(nonatomic, strong) WKWebsiteDataStore *store;
@property(nonatomic, strong) WKWebsiteDataStore *privateStore;
@property(nonatomic, strong) NSMutableSet<NSNumber *> *privateTabIDs;
@property(nonatomic, strong) WKWebsiteDataStore *clearing;
@property(nonatomic, copy) NSString *pendingInput;
@property(nonatomic, strong) NSMutableArray<NSString *> *pendingHistoryDeletes;
@property(nonatomic, strong) NSMutableArray<NSString *> *pendingNewTabURLs;
@property(nonatomic, strong) NSMutableDictionary<NSNumber *, NSURL *> *pendingInitialURLs;
@property(nonatomic, strong) NSMutableSet<WKWebView *> *popupRedirectors;
@property(nonatomic, strong) NSMutableSet<WKWebView *> *privatePopupRedirectors;
@property(nonatomic, strong) NSMutableSet<WKWebView *> *backgroundPopupRedirectors;
@property(nonatomic, copy) NSString *newTabPinsJSON;
@property(nonatomic, strong) NSMutableArray<NSString *> *pendingNewTabPinActions;
@property(nonatomic, strong) FishNewTabBridge *newTabBridge;
@property(nonatomic) uint32_t contextTabID;
// F24: split view — with splitActive the companion page renders in the
// right half of the clip and the divider separates the two pages.
@property(nonatomic) BOOL splitActive;
@property(nonatomic) uint32_t splitCompanion;
@property(nonatomic, strong) NSBox *splitDivider;
// F25: reader view — an overlay WKWebView over the clip showing the
// extracted article of the current page.
@property(nonatomic) BOOL readerOpen;
@property(nonatomic) BOOL readerDocReady;
@property(nonatomic, strong) WKWebView *readerView;
// F26: screenshot counter mirror — successful saves of the current page.
@property(nonatomic) uint32_t screenshotCount;
// F27: read-aloud mirrors — active state and the sentence progress the
// page's speech state machine reports back.
@property(nonatomic) BOOL readAloudActive;
@property(nonatomic) uint32_t readAloudSentence;
@property(nonatomic) uint32_t readAloudTotal;
@property(nonatomic, strong) FishReadAloudBridge *readAloudBridge;
// F28: update check — "" / "checking" / "up-to-date" / "available:<tag>" /
// "error:<what>", pulled by Blood on sync.
@property(nonatomic, copy) NSString *updateStatus;
// Rule lists currently attached to the shared extension configuration's
// controller, so applyShield can re-sync it only when they move.
@property(nonatomic, copy, nullable) NSArray<WKContentRuleList *> *extRuleListsApplied;
// Open JS popup cards (window.open with window features).
@property(nonatomic, strong) NSMutableArray<FishPopupEntry *> *popupEntries;
- (NSString *)newTabPinsJSON __attribute__((objc_method_family(none)));
- (FishNewTabBridge *)newTabBridge __attribute__((objc_method_family(none)));
// Stage 3 / Step 5B: shared SOCKS5 middleman broker + OpenSSH supervisor + logs.
@property(nonatomic, strong) NSTask *sshTask;
@property(nonatomic, strong) NSPipe *sshStderrPipe;
@property(nonatomic, copy) NSString *sshTarget;
@property(nonatomic, copy) NSString *sshLastError;
@property(nonatomic, copy) NSString *sshTestResult;
@property(nonatomic, strong) NSMutableArray<NSString *> *sshLogLines;
@property(nonatomic, strong) NSMutableString *sshStderrBuffer;
@property(nonatomic, copy) NSString *sshCandidateError;
@property(nonatomic, strong) NSMutableString *sshAllStderrTail;
@property(nonatomic, strong) dispatch_queue_t sshLogQueue;
@property(nonatomic, strong) dispatch_queue_t socksBrokerQueue;
@property(nonatomic, strong) dispatch_queue_t socksRelayQueue;
@property(nonatomic, strong) dispatch_source_t socksListenSource;
@property(nonatomic) int socksListenFD;
@property(nonatomic, strong) NSMutableSet<NSNumber *> *socksActiveFDs;
@property(nonatomic, strong) dispatch_source_t sshRetryTimer;
@property(nonatomic) uint32_t sshPhase;
@property(nonatomic) uint32_t proxyPort;
@property(nonatomic) uint32_t brokerPort;
@property(nonatomic, strong) dispatch_semaphore_t brokerClosedSem;
@property(nonatomic) uint32_t sshPrivatePort;
@property(nonatomic) uint32_t sshRetryAttempt;
@property(nonatomic) uint64_t sshGeneration;
@property(nonatomic) uint64_t brokerGeneration;
@property(nonatomic) BOOL sshStopping;
@property(nonatomic) BOOL sshWasConnected;
@property(nonatomic) BOOL proxyActive;
@property(nonatomic) BOOL proxyDirectFallback;
@property(nonatomic) BOOL proxyKillSwitch;
@property(nonatomic, copy) NSString *proxyExclusions;
@property(nonatomic) BOOL detached;
@property(nonatomic, strong) FishRuleManager *rules;
@property(nonatomic, strong) FishShieldSettings *settings;
@property(nonatomic) BOOL shield;
@property(nonatomic, strong) NSMutableSet<NSNumber *> *exceptions;
// F21: userscripts loaded from support_dir/userscripts, the $removeparam
// nav-rule engine, and the 8-hour filter-list refresh timer.
@property(nonatomic, strong) NSMutableArray<FishUserScript *> *userscripts;
@property(nonatomic) NSUInteger userscriptRevision;
@property(nonatomic, strong, nullable) FishNavRuleEngine *navRuleEngine;
@property(nonatomic, strong, nullable) NSTimer *adblockRefreshTimer;
@property(nonatomic, strong) NSButton *retry;
@property(nonatomic, strong) NSView *errorView;
@property(nonatomic, strong) NSStackView *errorStack;
@property(nonatomic, strong) NSImageView *errorIcon;
@property(nonatomic, strong) NSTextField *errorTitle;
@property(nonatomic, strong) NSTextField *errorReason;
@property(nonatomic, strong) NSTextField *errorURL;
@property(nonatomic, strong) NSTextField *errorCode;
@property(nonatomic, strong) NSButton *openOnceBtn;
@property(nonatomic, strong) NSButton *allowSiteBtn;
@property(nonatomic, strong) NSButton *allowCertBtn;
@property(nonatomic, strong) NSStackView *errorActions;
@property(nonatomic, strong) NSMutableSet<NSNumber *> *temporaryShieldBypass;
@property(nonatomic) uint64_t pendingShieldAllow;
@property(nonatomic, copy) NSString *pendingShieldAllowName;
@property(nonatomic) BOOL temporaryShieldBypassLoadStarted;
@property(nonatomic, strong) NSView *clip;
// Overlay sidebar: a mask on the page clip's layer that follows the animated
// rail width, hiding the page under the rail so the window's own glass frame
// (the single surface behind the Metal view) shows through there. The clip's
// frame and the WebKit view keep their rect, so the page never moves/reflows.
@property(nonatomic, strong) CALayer *railMask;
@property(nonatomic) CGFloat railMaskX;
@property(nonatomic) BOOL railMaskVisible;
@property(nonatomic, strong) FishRailGrip *railGrip;
// Leading-edge constant driving the rail-resize grip. Blood owns it once
// fish_set_rail_grip fires (overlay sidebar): the grip tracks the floating
// sidebar's edge instead of the page clip's leading anchor.
@property(nonatomic, strong) NSLayoutConstraint *gripX;
// Set by fish_set_rail_grip; while set the inset functions stop flipping
// grip visibility on their own.
@property(nonatomic, assign) BOOL gripManual;
@property(nonatomic, strong) NSStackView *navCluster;
@property(nonatomic, strong) FishToolbarButton *backBtn;
@property(nonatomic, strong) FishToolbarButton *fwdBtn;
@property(nonatomic, strong) FishToolbarButton *reloadBtn;
@property(nonatomic, strong) NSView *addressBox;
@property(nonatomic, strong) NSView *privateBadge;
@property(nonatomic, strong) NSView *insecureBadge;
@property(nonatomic, strong) NSLayoutConstraint *addressWidth;
@property(nonatomic, strong) NSLayoutConstraint *addressTrailing;
@property(nonatomic, strong) NSTextField *address;
@property(nonatomic, strong) NSLayoutConstraint *left;
@property(nonatomic, strong) NSLayoutConstraint *right;
@property(nonatomic, strong) NSMenuItem *browserMenu;
@property(nonatomic, strong) NSPopover *details;
@property(nonatomic, strong) NSPopover *suggestPopover;
@property(nonatomic, copy) NSArray<NSDictionary<NSString *, id> *> *suggestions;
@property(nonatomic, strong) NSMutableArray<NSButton *> *suggestRowButtons;
@property(nonatomic) NSInteger suggestSelectedIndex;
@property(nonatomic) BOOL suggestUserSelected;
@property(nonatomic, copy) NSString *omniboxTypedText;
@property(nonatomic) BOOL omniboxCompletionActive;
@property(nonatomic) BOOL omniboxHoldTyped;
@property(nonatomic) BOOL omniboxDeletionPending;
@property(nonatomic, copy) NSString *omniboxLastFieldText;
@property(nonatomic) BOOL suppressOmniboxSuggest;
// Set when address editing ends without an explicit submit (click-away,
// abort). AppKit still sends the field action after the end-editing delegate
// returns; addressAction: consumes this flag and ignores that action.
@property(nonatomic) BOOL suppressAddressAction;
@property(nonatomic, strong) NSArray<NSDictionary<NSString *, NSString *> *> *cachedDiskHistory;
@property(nonatomic, strong) NSDate *cachedDiskHistoryMtime;
@property(nonatomic, strong) NSArray<NSDictionary<NSString *, NSString *> *> *cachedDiskBookmarks;
@property(nonatomic, strong) NSDate *cachedDiskBookmarksMtime;
@property(nonatomic, strong) NSMutableDictionary<NSString *, NSData *> *faviconHostCache;
// Hosts probed for a cached favicon without finding one (negative cache).
@property(nonatomic, strong) NSMutableSet<NSString *> *faviconHostMisses;
@property(nonatomic, strong) NSCache<NSString *, NSDate *> *faviconRetryAfter;
@property(nonatomic, strong) NSMutableSet<NSString *> *faviconInFlightHosts;
@property(nonatomic, strong) dispatch_queue_t faviconIOQueue;
@property(nonatomic, copy) NSString *webAuthnBridgeToken;
@property(nonatomic) BOOL webAuthnBridgeActive;
@property(nonatomic, strong) NSArray<NSString *> *restoreQueue;
// F13: the native find-in-page bar and its query state. The bar lives over
// the page like the address field; the count label reports WKFindResult's
// hit flag because WebKit returns no match count.
@property(nonatomic, strong) NSTextField *findField;
@property(nonatomic, strong) NSTextField *findCount;
@property(nonatomic, strong) NSStackView *findBar;
@property(nonatomic, strong) NSVisualEffectView *findCard;
@property(nonatomic, copy) NSString *findQuery;
@property(nonatomic) BOOL findOpen;
// Shelf notes: one native multiline text view filling the Notes shelf slot.
// Blood draws surface slot 2 inside the Notes panel, glues this view to the
// slot rect via fish_notes_rect, mirrors its text through fish_notes_text /
// fish_notes_set_text, and persists the mirror to notes.json.
@property(nonatomic, strong) NSScrollView *notesScroll;
@property(nonatomic, strong) NSTextView *notesView;
@property(nonatomic) BOOL findBackwards;
@property(nonatomic, strong) NSVisualEffectView *storeBanner;
@property(nonatomic, strong) NSTextField *storeBannerLabel;
@property(nonatomic, strong) NSButton *storeBannerBtn;
@property(nonatomic, copy) NSString *storeBannerKind;
@property(nonatomic, copy) NSString *storeBannerID;
@property(nonatomic, copy) NSString *storeBannerDismissedURL;
@property(nonatomic, copy) NSString *backdropName;
// F13: every download the host's pages started, oldest first. The native
// getters below mirror the counts into Blood's diagnostics.
@property(nonatomic, strong) NSMutableArray<FishDownloadRecord *> *downloads;
@property(nonatomic, strong) NSMutableArray<WKWebView *> *downloadTransients;
@property(nonatomic, strong) NSMapTable<WKDownload *, WKWebView *> *downloadSourceViews;
@property(nonatomic, strong) NSTimer *downloadTimer;
@property(nonatomic, copy) NSString *downloadDirOverride;
@property(nonatomic) BOOL clampingWindow;
@property(nonatomic) BOOL clampPending;
@property(nonatomic) NSInteger clampSchedules;
@property(nonatomic) NSInteger clampsApplied;
// F15: certificate challenges and media-capture permission prompts, mirrored
// into Blood's diagnostics like the download ledger.
@property(nonatomic) uint32_t challengeCount;
@property(nonatomic) uint32_t permissionCount;
@property(nonatomic) uint32_t geolocationCount;
// Unverifiable certificates: hosts the user chose to continue to despite an
// unverifiable chain (persisted in fishkit.certTrustedHosts), plus the
// challenges queued behind an in-flight "Continue?" prompt per host.
@property(nonatomic, strong) NSMutableSet<NSString *> *trustedCertHosts;
@property(nonatomic, strong) NSMutableSet<NSString *> *unverifiedCertHosts;
@property(nonatomic, strong) NSMutableDictionary<NSString *, NSMutableArray *> *pendingCertChallenges;
// F18: playback and fullscreen mirrors — how many pages are currently
// playing audio and in fullscreen. Playback state is request-based (no
// KVO), so the host polls with NSH's policy; fullscreenState is KVO.
@property(nonatomic) uint32_t audioCount;
@property(nonatomic) uint32_t fullscreenCount;
@property(nonatomic) BOOL shieldApplying;
@property(nonatomic) NSUInteger shieldApplyGeneration;
@property(nonatomic, strong) NSMutableSet<NSNumber *> *audioPlaying;
// Keys with a JS audibility eval in flight; the playback timer skips them so
// a slow eval cannot stack a second WebKit request for the same page.
@property(nonatomic, strong) NSMutableSet<NSNumber *> *playbackInFlight;
@property(nonatomic) NSUInteger playbackTick;
@property(nonatomic, strong) NSTimer *playbackTimer;
// F19: the Bramble ceremony — the shared ObjC key store answers the
// touchid channel, and the session slot holds the master password the
// unlock body seals from the first trusted submit (NSH's bramble_unlock.rs
// Slot). brambleNote mirrors the latest body verdict for Page Details.
@property(nonatomic, strong) FishBrambleKeys *touchidKeys;
@property(nonatomic, copy, nullable) NSString *brambleSecret;
@property(nonatomic, copy) NSString *brambleNote;
// F12 extension registry: one controller per load, granted from the bundled
// manifest natively (no FFI strings). extLoads mints a fresh identifier for
// every load because WebKit breaks a recycled one (probe X04).
@property(nonatomic, strong) WKWebExtensionController *extController;
@property(nonatomic, strong) WKWebExtensionContext *extContext;
@property(nonatomic, strong) NSMutableArray<WKWebExtensionContext *> *extContexts;
@property(nonatomic, strong) NSMutableArray<NSString *> *extNames;
@property(nonatomic, strong) NSMutableArray<NSString *> *extIDs;
@property(nonatomic, strong) NSMutableArray<NSString *> *extPaths;
@property(nonatomic, strong) NSMutableArray<NSString *> *extKinds;
@property(nonatomic, strong) NSMutableArray<NSImage *> *extImages;
@property(nonatomic, strong) NSMutableArray<NSData *> *extIcons;
@property(nonatomic, strong) NSPopover *extListPopover;
@property(nonatomic, strong) NSMutableSet *nativePorts;
@property(nonatomic, copy) NSString *adblockFeedStatus;
// Tier 3 (Glance): floating preview overlay over the current window.
@property(nonatomic, strong) FishGlanceBackdrop *glanceBackdrop;
@property(nonatomic, strong) NSView *glanceCard;
@property(nonatomic, strong) WKWebView *glanceWeb;
@property(nonatomic, strong) NSTextField *glanceTitle;
@property(nonatomic, strong) NSButton *glancePromote;
@property(nonatomic, strong) NSButton *glanceClose;
@property(nonatomic, strong) NSImageView *glanceOverlay;
@property(nonatomic, strong) NSImage *glancePreview;
@property(nonatomic) BOOL glancePainted;
@property(nonatomic) BOOL glancePaintHandled;
@property(nonatomic) NSUInteger glancePaintGeneration;
@property(nonatomic, copy) NSString *glancePromoteURL;
@property(nonatomic) BOOL glanceShiftClick;
@property(nonatomic, strong) NSMutableDictionary<NSNumber *, id> *savedInteractionStates;
@property(nonatomic, strong) NSMutableDictionary<NSNumber *, NSURL *> *savedSleepURLs;
@property(nonatomic, strong) NSMutableDictionary<NSNumber *, NSValue *> *savedScrollPositions;
@property(nonatomic, strong) NSMutableDictionary<NSNumber *, NSImage *> *tabSnapshots;
@property(nonatomic, strong) NSMutableDictionary<NSNumber *, NSString *> *tabSnapshotURLs;
@property(nonatomic, strong) NSMutableArray<NSNumber *> *tabSnapshotOrder;
// Running decoded-byte total of the preview cache (see fishTabSnapshotBytes).
@property(nonatomic) NSUInteger tabSnapshotBytes;
// System memory-pressure source; critical warnings drop every tab preview.
@property(nonatomic, strong) dispatch_source_t memorySource;
@property(nonatomic, strong) NSMutableSet<NSNumber *> *sleepingTabIDs;
@property(nonatomic, copy) NSData *lastSweptTabIDs;
@property(nonatomic, strong) NSMutableSet<NSNumber *> *audioSleepAbortIDs;
@property(nonatomic, strong) NSImageView *wakeOverlay;
@property(nonatomic) uint32_t wakeOverlayTabID;
@property(nonatomic) NSUInteger wakeOverlayGeneration;
@property(nonatomic) BOOL navBtnInitialized;
@property(nonatomic) BOOL navBtnCanBack;
@property(nonatomic) BOOL navBtnCanFwd;
@property(nonatomic) BOOL navBtnLoading;
@property(nonatomic) BOOL navBtnHasPage;
@property(nonatomic, strong) WKUserScript *cachedWebAuthnScript;
@property(nonatomic, copy) NSString *cachedWebAuthnToken;
@property(nonatomic, strong) NSMutableArray<NSString *> *faviconPrefetchQueue;
@property(nonatomic) NSUInteger faviconPrefetchInFlight;
@property(nonatomic) uint32_t notesRevision;
@property(nonatomic, strong) FishExtensionWindow *extWindow;
@property(nonatomic, strong) FishExtensionDelegate *extDelegate;
@property(nonatomic, strong) NSMutableDictionary<NSNumber *, FishExtensionTab *> *extTabs;
@property(nonatomic, copy) NSString *extIdentifier;
@property(nonatomic, copy) NSString *extFixtureDir;
@property(nonatomic, copy) NSString *extDiagnostic;
@property(nonatomic) uint32_t extLoads;
@property(nonatomic) NSInteger extPendingLoads;
@property(nonatomic) BOOL extLoading;
@property(nonatomic) uint32_t extRevision;
// Extension update checks: per-extension manifest version and store key
// (amo:{guid} / cws:{id}), AMO feed responses keyed by store key, and the
// download/verify/apply staging state the Blood side drives.
@property(nonatomic, strong) NSMutableArray<NSString *> *extVersions;
@property(nonatomic, strong) NSMutableArray<NSString *> *extStoreKeys;
@property(nonatomic) uint32_t extUpdateState;
@property(nonatomic) uint32_t extUpdateRevision;
@property(nonatomic) NSInteger extPendingFetches;
@property(nonatomic, strong) NSMutableDictionary<NSString *, NSString *> *extAmoFeeds;
@property(nonatomic, strong) NSMutableDictionary<NSString *, NSString *> *extAmoErrors;
@property(nonatomic) uint32_t extDownloadRevision;
@property(nonatomic, strong) NSMutableDictionary<NSString *, NSString *> *extDownloadHashes;
@property(nonatomic, strong) NSMutableDictionary<NSString *, NSString *> *extDownloadErrors;
@property(nonatomic, strong) NSMutableDictionary<NSString *, NSString *> *extDownloadPaths;
@property(nonatomic) uint32_t downloadRevision;
@property(nonatomic) BOOL bloodManagedSession;
@property(nonatomic, copy) NSDictionary<NSString *, id> *lastSavedSessionPersistent;
@property(nonatomic, copy) NSDictionary<NSString *, id> *lastSavedSessionEphemeral;
@property(nonatomic) BOOL extOptionsLatch;
@property(nonatomic) BOOL extPersistent;
@property(nonatomic, strong) FishGlanceBackdrop *extPopupBackdrop;
@property(nonatomic, strong) NSView *extPopupCard;
@property(nonatomic, strong) NSLayoutConstraint *extPopupWidth;
@property(nonatomic, strong) NSLayoutConstraint *extPopupHeight;
@property(nonatomic, strong) WKWebView *extPopupWebView;
@property(nonatomic, strong) WKWebExtensionAction *extPopupAction;
@property(nonatomic, weak) WKWebExtensionContext *extPopupContext;
@property(nonatomic) BOOL extPopupPinned;
@property(nonatomic, strong) FishExtensionPopupWindow *extPopoutWindow;
@property(nonatomic, strong) FishExtensionPopupTab *extPopoutTab;
@property(nonatomic, strong) id extPopupKeyMon;
@property(nonatomic, copy) NSString *brambleSourcePath;
@property(nonatomic, copy) NSString *brambleStagedPath;
@property(nonatomic, weak) WKWebExtensionContext *brambleTouchIDContext;
@property(nonatomic) BOOL insetAnimating;
// Right/bottom edge-resize monitors (AppKit gives full-size-content
// windows no right/bottom edge zones; corners and titlebar only).
@property(nonatomic, strong) id edgeDownMon;
@property(nonatomic, strong) id edgeDragMon;
@property(nonatomic, strong) id edgeUpMon;
@property(nonatomic) NSPoint edgeStartPt;
@property(nonatomic) NSRect edgeStartFrame;
@property(nonatomic) NSInteger edgeSides; // bit0 right, bit1 bottom
- (CGFloat)topbarRightStripWidth;
- (NSURL *)effectiveURLForPage:(FishPage *)page;
- (BOOL)isExtensionPinnedAtIndex:(NSUInteger)index;
- (void)toggleInspector:(id)sender;
- (NSData *)cachedFaviconForHost:(NSString *)host;
- (void)storeFaviconRGBA:(NSData *)rgba forHost:(NSString *)host;
- (void)updateNavButtons;
- (void)focusExtensionPopup;
- (void)closeExtensionPopup;
- (void)presentFloatingExtensionWebView:(WKWebView *)web width:(CGFloat)reqW height:(CGFloat)reqH;
- (void)fitExtensionPopupToContent:(WKWebView *)web backdrop:(FishGlanceBackdrop *)backdrop attempt:(NSUInteger)attempt;
- (void)setExtensionPopupPinned:(BOOL)pinned;
- (WKWebExtensionContext *)extensionContextForURL:(NSURL *)url;
- (void)showExtensionMenu;
- (void)extensionMenuAction:(NSMenuItem *)item;
- (void)performExtensionFill:(id)sender;
- (void)notifyExtensionTabChanged:(FishPage *)page;
- (void)installEdgeResizeMonitors;
- (BOOL)startDownloadForURL:(NSURL *)url;
- (void)clampWindowToVisibleFrame:(BOOL)forceFull;
- (void)scheduleClampToVisibleFrame;
- (NSString *)downloadsFolder;
- (void)hideWakeOverlayAnimated:(BOOL)animated;
- (void)showWakeOverlayForTab:(uint32_t)tabID delay:(NSTimeInterval)delay;
- (void)showWakeOverlayForTab:(uint32_t)tabID delay:(NSTimeInterval)delay snapshot:(NSImage *)snap;
- (NSImage *)snapshotForTab:(uint32_t)tabID expectedURL:(NSString *)expectedURL;
- (void)startPaintWatchForPage:(FishPage *)page;
- (void)watchPaintForPage:(FishPage *)page generation:(NSUInteger)gen retry:(NSUInteger)retry;
- (void)checkBackgroundPagePainted:(FishPage *)page;
- (void)finishPaintWatchForPage:(FishPage *)page;
- (void)startGlancePaintWatch;
- (void)watchGlancePaintGeneration:(NSUInteger)gen retry:(NSUInteger)retry;
- (void)finishGlancePaintWatch;
- (void)refreshAndWake:(BOOL)shouldWake;
- (void)drainFaviconPrefetchQueue;
- (void)restackPagesInOrder:(const uint32_t *)order count:(uint32_t)count;
- (void)captureTabSnapshotForPage:(FishPage *)page key:(NSNumber *)key completion:(void (^)(void))completion;
- (void)forgetTabSnapshot:(NSNumber *)key;
- (void)evictTabSnapshotsOverBudget;
- (void)restoreScrollForPage:(FishPage *)page;
- (void)applyShieldToPage:(FishPage *)page protected:(BOOL)protected userscripts:(NSArray<FishUserScript *> *)userscripts;
- (void)sleepTabWithIdentity:(uint32_t)identity;
- (BOOL)pageReportsPlayingAudio:(FishPage *)page available:(BOOL *)available;
- (void)notePageAudible:(FishPage *)page;
- (BOOL)pageWasRecentlyAudible:(FishPage *)page;
- (void)abortSleepForAudio:(uint32_t)identity key:(NSNumber *)key page:(FishPage *)page;
- (void)abortSleepForRecentAudio:(uint32_t)identity key:(NSNumber *)key;
- (void)checkPageAudible:(NSNumber *)key page:(FishPage *)page completion:(void (^)(BOOL audible))completion;
- (void)removePage:(NSNumber *)key;
- (void)observePage:(FishPage *)page;
- (void)unobservePage:(FishPage *)page;
- (BOOL)adoptGlanceIntoIdentity:(uint32_t)identity;
- (BOOL)isPagePrivate:(FishPage *)page;
- (void)handleNewTabScriptMessage:(WKScriptMessage *)message;
- (void)pushNewTabStateToPage:(FishPage *)page;
- (void)pushNewTabStateToAllNewTabs;
- (BOOL)loadExtensionFixture;
- (void)retireExtension;
- (void)startContext:(WKWebExtension *)webExtension controller:(WKWebExtensionController *)controller;
- (void)startContext:(WKWebExtension *)webExtension controller:(WKWebExtensionController *)controller identifier:(NSString *)identifier sourceDir:(NSString *)sourceDir isBrambleTouchID:(BOOL)isBrambleTouchID;
- (WKWebViewConfiguration *)configurationForExtension:(BOOL)extension privateTab:(BOOL)privateTab;
- (WKWebViewConfiguration *)configurationForExtension:(BOOL)extension;
- (FishPage *)makePage:(uint32_t)identity extension:(BOOL)extension;
- (void)ensurePage:(uint32_t)identity atIndex:(NSUInteger)index;
- (void)attachExtensionTab:(FishPage *)page identity:(uint32_t)identity;
- (void)detachExtensionTab:(NSNumber *)key;
- (void)syncExtensionSelection;
- (void)rebuildExtensionPages;
- (void)loadPendingInitialURLs;
- (void)swapPage:(uint32_t)identity toExtension:(BOOL)extension target:(NSURL *)target;
- (void)loadURL:(NSURL *)url;
- (void)allowCert:(id)sender;
- (BOOL)certificateFailureForPage:(FishPage *)page;
- (void)updateErrorViewForPage:(FishPage *)page;
- (uint32_t)openExtensionOptions;
- (uint32_t)identityAtSlot:(NSUInteger)slot;
- (void)appendSSHLog:(NSString *)line;
- (NSString *)sshLogTailText;
- (uint32_t)fillSSHStats:(uint64_t *)dst cap:(uint64_t)cap;
- (uint32_t)startSSHTest;
- (uint32_t)revealSSHLog;
- (void)updateRailMask;
- (void)clipFrameChanged:(NSNotification *)note;
- (void)ensureNotesView;
- (void)setNotesText:(NSString *)text;
- (void)notesRectX:(int32_t)x y:(int32_t)y width:(int32_t)w height:(int32_t)h;
- (uint32_t)configureBrokerOnPort:(uint32_t)port directFallback:(BOOL)directFallback killSwitch:(BOOL)killSwitch;
- (void)checkExtensionUpdates;
- (void)finishExtensionUpdateFetch;
- (BOOL)downloadExtensionUpdate:(NSString *)storeKey url:(NSString *)urlString;
- (BOOL)applyExtensionUpdate:(NSString *)storeKey;
- (void)discardExtensionUpdate:(NSString *)storeKey;
@end

// NSTextView has no placeholderString, so the empty notes buffer draws a
// muted hint of its own; it vanishes as soon as the first character lands.
@interface FishNotesTextView : NSTextView
@end

@implementation FishNotesTextView

- (void)drawRect:(NSRect)dirtyRect {
    [super drawRect:dirtyRect];
    if (self.string.length > 0u) return;
    NSDictionary *attrs = @{
        NSFontAttributeName: self.font ?: [NSFont systemFontOfSize:12.5],
        NSForegroundColorAttributeName: [NSColor secondaryLabelColor],
    };
    NSAttributedString *hint = [[NSAttributedString alloc] initWithString:@"Jot anything — it saves as you type." attributes:attrs];
    NSRect box = NSMakeRect(self.textContainerInset.width, self.textContainerInset.height - 1.0,
                            NSWidth(self.bounds) - self.textContainerInset.width * 2.0, 20.0);
    [hint drawInRect:box];
}

@end

@implementation FishPages {
    os_unfair_lock _socksStatsLock;
    uint64_t _socksActiveConns;
    uint64_t _socksTotalUp;
    uint64_t _socksTotalDown;
    uint64_t _socksBucketSec[4];
    uint64_t _socksBucketUp[4];
    uint64_t _socksBucketDown[4];
}

- (instancetype)init {
    if (!(self = [super init])) return nil;
    _socksListenFD = -1;
    _socksStatsLock = OS_UNFAIR_LOCK_INIT;
    _sshLogLines = [NSMutableArray array];
    _sshStderrBuffer = [NSMutableString string];
    _sshAllStderrTail = [NSMutableString string];
    _sshLastError = @"";
    _sshTestResult = @"";
    _proxyDirectFallback = YES;
    _proxyKillSwitch = NO;
    _socksActiveFDs = [NSMutableSet set];
    _newTabPinsJSON = @"{\"schema\":1,\"pins\":[]}";
    _pendingNewTabPinActions = [NSMutableArray array];
    _newTabBridge = [FishNewTabBridge new];
    _newTabBridge.owner = self;
    _readAloudBridge = [FishReadAloudBridge new];
    _readAloudBridge.owner = self;
    _updateStatus = @"";
    _sshLogQueue = dispatch_queue_create("com.pylotlight.surffish.ssh.log", DISPATCH_QUEUE_SERIAL);
    _socksBrokerQueue = dispatch_queue_create("com.pylotlight.surffish.socks.broker", DISPATCH_QUEUE_SERIAL);
    _socksRelayQueue = dispatch_queue_create("com.pylotlight.surffish.socks.relay", DISPATCH_QUEUE_CONCURRENT);
    _faviconHostCache = [NSMutableDictionary dictionary];
    _faviconHostMisses = [NSMutableSet set];
    _faviconRetryAfter = [NSCache new];
    _faviconRetryAfter.countLimit = 512;
    _faviconInFlightHosts = [NSMutableSet set];
    _faviconIOQueue = dispatch_queue_create("com.pylotlight.surffish.favicon.io", DISPATCH_QUEUE_SERIAL);
    _suggestRowButtons = [NSMutableArray array];
    _suggestSelectedIndex = -1;
    uint32_t rnd[4];
    arc4random_buf(rnd, sizeof(rnd));
    _webAuthnBridgeToken = [NSString stringWithFormat:@"%08x%08x%08x%08x", rnd[0], rnd[1], rnd[2], rnd[3]];
    return self;
}

- (CGFloat)topbarRightStripWidth {
    NSUInteger pinned = 0;
    for (NSUInteger i = 0; i < _extIDs.count; i++) {
        if (pinned >= 4) break;
        if ([self isExtensionPinnedAtIndex:i]) pinned += 1;
    }
    return 10.0 + (CGFloat)(5 + pinned) * 32.0 + 4.0;
}

- (void)presentFloatingExtensionWebView:(WKWebView *)web width:(CGFloat)reqW height:(CGFloat)reqH {
    NSView *root = _clip.superview;
    if (!root || !web) return;
    if (!web.appearance) fishApplyDarkWebViewDefaults(web);
    FishGlanceBackdrop *backdrop = [FishGlanceBackdrop new];
    backdrop.wantsLayer = YES;
    backdrop.layer.backgroundColor = NSColor.clearColor.CGColor;
    backdrop.translatesAutoresizingMaskIntoConstraints = NO;
    __weak FishPages *weakSelf = self;
    backdrop.onDismiss = ^{
        FishPages *o = weakSelf;
        if (o && !o.extPopupPinned) [o closeExtensionPopup];
    };

    NSView *card = [NSView new];
    card.wantsLayer = YES;
    card.layer.cornerRadius = 14.0;
    card.layer.cornerCurve = kCACornerCurveContinuous;
    card.layer.backgroundColor = [NSColor colorWithSRGBRed:0.11 green:0.12 blue:0.15 alpha:0.98].CGColor;
    card.layer.borderWidth = 1.0;
    card.layer.borderColor = [NSColor colorWithSRGBRed:1.0 green:1.0 blue:1.0 alpha:0.16].CGColor;
    card.layer.masksToBounds = NO;
    NSShadow *shadow = [NSShadow new];
    shadow.shadowOffset = NSMakeSize(0, -10);
    shadow.shadowBlurRadius = 28.0;
    shadow.shadowColor = [NSColor colorWithSRGBRed:0.0 green:0.0 blue:0.0 alpha:0.48];
    card.shadow = shadow;
    card.translatesAutoresizingMaskIntoConstraints = NO;

    NSView *clipInner = [NSView new];
    clipInner.wantsLayer = YES;
    clipInner.layer.cornerRadius = 14.0;
    clipInner.layer.cornerCurve = kCACornerCurveContinuous;
    clipInner.layer.masksToBounds = YES;
    clipInner.translatesAutoresizingMaskIntoConstraints = NO;

    [web removeFromSuperview];
    web.translatesAutoresizingMaskIntoConstraints = NO;
    [clipInner addSubview:web];
    [card addSubview:clipInner];
    [backdrop addSubview:card];
    [root addSubview:backdrop];

    CGFloat targetW = MIN(800.0, MAX(260.0, reqW));
    CGFloat targetH = MIN(720.0, MAX(160.0, reqH));
    _extPopupWidth = [card.widthAnchor constraintEqualToConstant:targetW];
    _extPopupWidth.priority = NSLayoutPriorityDefaultHigh;
    _extPopupHeight = [card.heightAnchor constraintEqualToConstant:targetH];
    _extPopupHeight.priority = NSLayoutPriorityDefaultHigh;

    [NSLayoutConstraint activateConstraints:@[
        [backdrop.leadingAnchor constraintEqualToAnchor:root.leadingAnchor],
        [backdrop.trailingAnchor constraintEqualToAnchor:root.trailingAnchor],
        [backdrop.topAnchor constraintEqualToAnchor:root.topAnchor],
        [backdrop.bottomAnchor constraintEqualToAnchor:root.bottomAnchor],
        [card.topAnchor constraintEqualToAnchor:root.topAnchor constant:46.0],
        [card.trailingAnchor constraintEqualToAnchor:root.trailingAnchor constant:-12.0],
        [card.leadingAnchor constraintGreaterThanOrEqualToAnchor:root.leadingAnchor constant:12.0],
        [card.bottomAnchor constraintLessThanOrEqualToAnchor:root.bottomAnchor constant:-12.0],
        [card.widthAnchor constraintLessThanOrEqualToAnchor:root.widthAnchor constant:-24.0],
        [card.heightAnchor constraintLessThanOrEqualToAnchor:root.heightAnchor constant:-58.0],
        _extPopupWidth,
        _extPopupHeight,
        [clipInner.leadingAnchor constraintEqualToAnchor:card.leadingAnchor],
        [clipInner.trailingAnchor constraintEqualToAnchor:card.trailingAnchor],
        [clipInner.topAnchor constraintEqualToAnchor:card.topAnchor],
        [clipInner.bottomAnchor constraintEqualToAnchor:card.bottomAnchor],
        [web.leadingAnchor constraintEqualToAnchor:clipInner.leadingAnchor],
        [web.trailingAnchor constraintEqualToAnchor:clipInner.trailingAnchor],
        [web.topAnchor constraintEqualToAnchor:clipInner.topAnchor],
        [web.bottomAnchor constraintEqualToAnchor:clipInner.bottomAnchor],
    ]];

    CGFloat availW = MAX(260.0, root.bounds.size.width - 24.0);
    CGFloat availH = MAX(160.0, root.bounds.size.height - 58.0);
    if (targetW > availW || targetH > availH) {
        web.pageZoom = MAX(0.7, MIN(availW / targetW, availH / targetH));
    } else {
        web.pageZoom = 1.0;
    }

    _extPopupBackdrop = backdrop;
    _extPopupCard = card;
    if (_extPopoutWindow) {
        _extPopoutWindow.popupFrame = NSMakeRect(0, 0, targetW, targetH);
    }
    [self fitExtensionPopupToContent:web backdrop:backdrop attempt:0];
    [self focusExtensionPopup];
    __weak FishGlanceBackdrop *weakBackdrop = backdrop;
    dispatch_async(dispatch_get_main_queue(), ^{
        FishPages *strongOwner = weakSelf;
        FishGlanceBackdrop *strongBackdrop = weakBackdrop;
        if (strongOwner && !strongOwner.detached && strongOwner.extPopupBackdrop == strongBackdrop) {
            [strongOwner focusExtensionPopup];
        }
    });
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.06 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        FishPages *strongOwner = weakSelf;
        FishGlanceBackdrop *strongBackdrop = weakBackdrop;
        if (strongOwner && !strongOwner.detached && strongOwner.extPopupBackdrop == strongBackdrop) {
            [strongOwner focusExtensionPopup];
        }
    });
}

- (void)fitExtensionPopupToContent:(WKWebView *)web backdrop:(FishGlanceBackdrop *)backdrop attempt:(NSUInteger)attempt {
    if (_detached || _extPopupBackdrop != backdrop || _extPopupWebView != web || !backdrop) return;
    __weak FishPages *weakSelf = self;
    __weak WKWebView *weakWeb = web;
    __weak FishGlanceBackdrop *weakBackdrop = backdrop;
    if (!web.URL && attempt < 30) {
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.05 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            FishPages *strongSelf = weakSelf;
            WKWebView *strongWeb = weakWeb;
            FishGlanceBackdrop *strongBackdrop = weakBackdrop;
            if (strongSelf && strongWeb && strongBackdrop) {
                [strongSelf fitExtensionPopupToContent:strongWeb backdrop:strongBackdrop attempt:attempt + 1];
            }
        });
        return;
    }
    NSString *js = @"(() => {"
        "const d = document.documentElement, b = document.body;"
        "if (!d || !b) return [0, 0];"
        "const br = b.getBoundingClientRect();"
        "const ow = d.scrollWidth > window.innerWidth ? d.scrollWidth : 0;"
        "const oh = d.scrollHeight > window.innerHeight ? d.scrollHeight : 0;"
        "return [Math.ceil(Math.max(br.width, b.scrollWidth, ow)),"
        "        Math.ceil(Math.max(br.height, b.scrollHeight, oh))];"
        "})()";
    [web evaluateJavaScript:js
                    inFrame:nil
             inContentWorld:WKContentWorld.defaultClientWorld
          completionHandler:^(id value, NSError *error) {
        void (^apply)(void) = ^{
            FishPages *owner = weakSelf;
            WKWebView *strongWeb = weakWeb;
            FishGlanceBackdrop *strongBackdrop = weakBackdrop;
            if (!owner || owner.detached || !strongBackdrop || !strongWeb ||
                owner.extPopupBackdrop != strongBackdrop || owner.extPopupWebView != strongWeb) {
                return;
            }
            if (!error && [value isKindOfClass:NSArray.class] && ((NSArray *)value).count == 2) {
                CGFloat cw = [value[0] doubleValue];
                CGFloat ch = [value[1] doubleValue];
                if (cw >= 160.0 && ch >= 120.0) {
                    CGFloat targetW = MIN(800.0, MAX(260.0, cw));
                    CGFloat targetH = MIN(720.0, MAX(160.0, ch));
                    owner.extPopupWidth.constant = targetW;
                    owner.extPopupHeight.constant = targetH;
                    NSView *root = owner.clip.superview;
                    CGFloat availW = MAX(260.0, root.bounds.size.width - 24.0);
                    CGFloat availH = MAX(160.0, root.bounds.size.height - 58.0);
                    if (targetW > availW || targetH > availH) {
                        strongWeb.pageZoom = MAX(0.7, MIN(availW / targetW, availH / targetH));
                    } else {
                        strongWeb.pageZoom = 1.0;
                    }
                    if (owner.extPopoutWindow) {
                        owner.extPopoutWindow.popupFrame = NSMakeRect(0, 0, targetW, targetH);
                    }
                }
            }
            if (attempt == 0) {
                dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.25 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                    FishPages *followOwner = weakSelf;
                    WKWebView *followWeb = weakWeb;
                    FishGlanceBackdrop *followBackdrop = weakBackdrop;
                    if (followOwner && followWeb && followBackdrop) {
                        [followOwner fitExtensionPopupToContent:followWeb backdrop:followBackdrop attempt:31];
                    }
                });
            }
        };
        if ([NSThread isMainThread]) {
            apply();
        } else {
            dispatch_async(dispatch_get_main_queue(), apply);
        }
    }];
}

- (void)focusExtensionPopup {
    if (!_extPopupBackdrop || !_extPopupWebView) return;
    NSWindow *win = _clip.window;
    if (win) {
        [win makeKeyAndOrderFront:nil];
        [win makeFirstResponder:_extPopupWebView];
    }
}

- (void)setExtensionPopupPinned:(BOOL)pinned {
    _extPopupPinned = pinned;
    if (!pinned && _extPopupBackdrop && _extPopupWebView) [self focusExtensionPopup];
}

- (void)closeExtensionPopup {
    WKWebExtensionAction *act = _extPopupAction;
    FishExtensionPopupWindow *popWin = _extPopoutWindow;
    FishExtensionPopupTab *popTab = _extPopoutTab;
    WKWebView *web = _extPopupWebView;
    FishGlanceBackdrop *bd = _extPopupBackdrop;
    _extPopupAction = nil;
    _extPopoutWindow = nil;
    _extPopoutTab = nil;
    _extPopupWebView = nil;
    _extPopupContext = nil;
    _extPopupCard = nil;
    _extPopupWidth = nil;
    _extPopupHeight = nil;
    _extPopupBackdrop = nil;
    _extPopupPinned = NO;
    [web removeFromSuperview];
    [bd removeFromSuperview];
    if (act != nil) {
        [act closePopup];
    }
    if (popWin != nil) {
        web.UIDelegate = nil;
        web.navigationDelegate = nil;
        [web stopLoading];
        if (_extController && popTab) [_extController didCloseTab:popTab windowIsClosing:YES];
        if (_extController) [_extController didCloseWindow:popWin];
    }
    if (bd != nil && !_detached && !_glanceBackdrop && self.current && !self.current.hidden) {
        [_clip.window makeFirstResponder:self.current];
    }
    [self wakeBlood];
}
- (void)updateRailMask {
    if (!_clip || !_clip.layer) return;
    CGFloat localLeft = _railMaskVisible ? MAX(0.0, _railMaskX - NSMinX(_clip.frame)) : 0.0;
    if (!_railMaskVisible || localLeft <= 0.5) {
        if (_clip.layer.mask != nil) {
            [CATransaction begin];
            [CATransaction setDisableActions:YES];
            _clip.layer.mask = nil;
            [CATransaction commit];
        }
        _railMask = nil;
        return;
    }
    if (!_railMask) {
        CALayer *m = [CALayer layer];
        m.backgroundColor = NSColor.blackColor.CGColor;
        m.cornerRadius = _clip.layer.cornerRadius > 0.0 ? _clip.layer.cornerRadius : 12.0;
        m.cornerCurve = kCACornerCurveContinuous;
        m.maskedCorners = kCALayerMinXMinYCorner | kCALayerMinXMaxYCorner;
        _railMask = m;
    }
    CGRect b = _clip.bounds;
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    _railMask.frame = CGRectMake(localLeft, 0.0, MAX(0.0, b.size.width - localLeft), b.size.height);
    if (_clip.layer.mask != _railMask) _clip.layer.mask = _railMask;
    [CATransaction commit];
}

- (void)clipFrameChanged:(NSNotification *)note {
    (void)note;
    [self updateRailMask];
}

- (void)refreshBackdrop:(NSNotification *)note {
    GlassKnobs knobs = {
        .corner_radius = 16.0f,
        .style = _material == 1 ? GlassStyle_Clear : GlassStyle_Regular,
        .appearance = GlassAppearance_Dark,
    };
    if (!NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceTransparency) {
        if (_material == 0 || _material == 1) knobs.glass_opacity = 1.0f;
        if (_material == 2) knobs.frost_opacity = 1.0f;
    }
    blood_ui_set_glass(_host, &knobs, 1);
    NSWindow *window = _clip.window;
    window.opaque = !knobs.glass_opacity && !knobs.frost_opacity;
    window.backgroundColor = window.opaque ? NSColor.windowBackgroundColor : NSColor.clearColor;
    if (window.opaque) {
        _backdropName = NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceTransparency
            ? @"Opaque · Reduce Transparency" : @"Opaque";
    } else if (knobs.frost_opacity) {
        _backdropName = @"NSVisualEffectView · frost";
    } else if (@available(macOS 26.0, *)) {
        _backdropName = knobs.style == GlassStyle_Clear
            ? @"NSGlassEffectView · clear" : @"NSGlassEffectView · regular";
    } else {
        _backdropName = @"NSVisualEffectView · fallback";
    }
}

- (void)showDetails:(id)sender {
    if (_details.isShown) {
        [_details close];
        return;
    }
    NSViewController *controller = [NSViewController new];
    controller.view = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 300, 170)];
    NSURL *shownURL = self.current.URL;
    NSString *site = shownURL.host.length ? shownURL.host : @"New Tab";
    NSString *security = [shownURL.scheme.lowercaseString isEqualToString:@"https"] ? @"Secure connection (HTTPS)"
        : ([shownURL.scheme.lowercaseString isEqualToString:@"http"] ? @"Not secure (HTTP)" : @"Local page");
    BOOL siteProtected = shownURL.host.length ? [self protectedHost:shownURL.host] : _shield;
    NSTextField *label = [NSTextField wrappingLabelWithString:[NSString stringWithFormat:
        @"%@\n%@\n\nAd Shield: %@ · %lu rules\nThis site: %@\nProfile: %@ · %lu tabs\nExtensions: %lu loaded",
        site, security,
        _shield ? @"On" : @"Off", (unsigned long)_rules.ruleCount,
        siteProtected ? @"Protected" : @"Allowed (exception)",
        _store.isPersistent ? @"Personal" : @"Private", (unsigned long)_pages.count,
        (unsigned long)_extContexts.count]];
    label.frame = NSInsetRect(controller.view.bounds, 16, 16);
    label.selectable = YES;
    [controller.view addSubview:label];
    _details = [NSPopover new];
    _details.behavior = NSPopoverBehaviorTransient;
    _details.contentViewController = controller;
    _details.animates = !NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
    NSView *anchorView = _addressBox ?: _address;
    [_details showRelativeToRect:anchorView.bounds ofView:anchorView preferredEdge:NSRectEdgeMinY];
}

- (void)wakeBlood {
    if (!_detached && _host) {
        blood_ui_post_event(_host, FISH_EV_WAKE, 0, 0, 0);
    }
}

- (BOOL)postCmd:(int64_t)cmd arg:(int64_t)arg {
    if (!_detached && _host) {
        return blood_ui_post_event(_host, FISH_EV_CMD, 0, cmd, arg) != 0;
    }
    return NO;
}

- (void)menuCmd:(NSMenuItem *)item {
    [self postCmd:item.tag arg:0];
}

- (void)menuSelectTab:(NSMenuItem *)item {
    [self postCmd:FISH_CMD_SELECT_INDEX arg:item.tag];
}

- (void)contextMenuPin:(id)sender { (void)sender; [self postCmd:FISH_CMD_TOGGLE_PIN arg:(int64_t)_contextTabID]; }
- (void)contextMenuDuplicate:(id)sender { (void)sender; [self postCmd:FISH_CMD_DUPLICATE_TAB arg:(int64_t)_contextTabID]; }
- (void)contextMenuSleep:(id)sender { (void)sender; [self postCmd:FISH_CMD_SLEEP_TAB arg:(int64_t)_contextTabID]; }
- (void)contextMenuClose:(id)sender { (void)sender; [self postCmd:FISH_CMD_CLOSE_TAB arg:(int64_t)_contextTabID]; }
- (void)contextMenuReload:(id)sender { (void)sender; [self postCmd:FISH_CMD_RELOAD_TAB arg:(int64_t)_contextTabID]; }
- (void)contextMenuBookmark:(id)sender { (void)sender; [self postCmd:FISH_CMD_BOOKMARK_TAB arg:(int64_t)_contextTabID]; }
- (void)contextMenuReading:(id)sender { (void)sender; [self postCmd:FISH_CMD_READING_TAB arg:(int64_t)_contextTabID]; }
- (void)contextMenuCopyClean:(id)sender { (void)sender; [self postCmd:FISH_CMD_COPY_CLEAN_TAB arg:(int64_t)_contextTabID]; }
- (void)contextMenuCloseOthers:(id)sender { (void)sender; [self postCmd:FISH_CMD_CLOSE_OTHER_TABS arg:(int64_t)_contextTabID]; }
- (void)contextMenuMoveSpace:(NSMenuItem *)sender {
    int64_t space = sender.tag & 3;
    [self postCmd:FISH_CMD_MOVE_TAB_SPACE arg:(((int64_t)_contextTabID << 2) | space)];
}
- (void)contextMenuNewGroup:(id)sender { (void)sender; [self postCmd:FISH_CMD_NEW_GROUP arg:(int64_t)_contextTabID]; }
- (void)contextMenuGroup:(NSMenuItem *)sender {
    int64_t group = sender.tag & 4095;
    [self postCmd:FISH_CMD_GROUP_TAB arg:(((int64_t)_contextTabID << 12) | group)];
}
- (void)contextMenuUngroup:(id)sender { (void)sender; [self postCmd:FISH_CMD_UNGROUP_TAB arg:(int64_t)_contextTabID]; }
- (void)contextMenuCopy:(id)sender {
    (void)sender;
    FishPage *page = _pages[@(_contextTabID)];
    if (!page || fishIsInternalNewTabURL(page.URL)) return;
    NSString *url = page.URL.absoluteString;
    if (url.length) {
        [NSPasteboard.generalPasteboard clearContents];
        [NSPasteboard.generalPasteboard setString:url forType:NSPasteboardTypeString];
    }
}
- (void)ctxPinToNewTab:(id)sender {
    (void)sender;
    [self postCmd:FISH_CMD_PIN_TAB_TO_NEWTAB arg:(int64_t)_contextTabID];
}

- (void)installMenu {
    // F29: one Browser menu app-wide; re-targeted at the key window's
    // pages on every attach and key change (the old item is replaced).
    static NSMenuItem *g_browser_menu_item = nil;
    if (g_browser_menu_item) {
        [NSApp.mainMenu removeItem:g_browser_menu_item];
        g_browser_menu_item = nil;
    }
    _browserMenu = [NSApp.mainMenu addItemWithTitle:@"Browser" action:nil keyEquivalent:@""];
    g_browser_menu_item = _browserMenu;
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"Browser"];
    _browserMenu.submenu = menu;

    NSMenuItem *newTab = [menu addItemWithTitle:@"New Tab" action:@selector(menuCmd:) keyEquivalent:@"t"];
    newTab.target = self; newTab.tag = FISH_CMD_NEW_TAB;
    NSMenuItem *newWindow = [menu addItemWithTitle:@"New Window" action:@selector(menuCmd:) keyEquivalent:@"n"];
    newWindow.target = self; newWindow.tag = FISH_CMD_NEW_WINDOW;
    NSMenuItem *newPriv = [menu addItemWithTitle:@"New Private Tab" action:@selector(menuCmd:) keyEquivalent:@"N"];
    newPriv.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    newPriv.target = self; newPriv.tag = FISH_CMD_NEW_PRIVATE_TAB;
    NSMenuItem *closeTab = [menu addItemWithTitle:@"Close Tab" action:@selector(menuCmd:) keyEquivalent:@"w"];
    closeTab.target = self; closeTab.tag = FISH_CMD_CLOSE_TAB;
    NSMenuItem *reopen = [menu addItemWithTitle:@"Reopen Closed Tab" action:@selector(menuCmd:) keyEquivalent:@"T"];
    reopen.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    reopen.target = self; reopen.tag = FISH_CMD_REOPEN_CLOSED;
    NSMenuItem *pinTab = [menu addItemWithTitle:@"Pin / Unpin Tab" action:@selector(menuCmd:) keyEquivalent:@"P"];
    pinTab.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    pinTab.target = self; pinTab.tag = FISH_CMD_TOGGLE_PIN;
    NSMenuItem *nextTab = [menu addItemWithTitle:@"Next Tab" action:@selector(menuCmd:) keyEquivalent:@"\t"];
    nextTab.keyEquivalentModifierMask = NSEventModifierFlagControl;
    nextTab.target = self; nextTab.tag = FISH_CMD_NEXT_TAB;
    NSMenuItem *prevTab = [menu addItemWithTitle:@"Previous Tab" action:@selector(menuCmd:) keyEquivalent:@"\t"];
    prevTab.keyEquivalentModifierMask = NSEventModifierFlagControl | NSEventModifierFlagShift;
    prevTab.target = self; prevTab.tag = FISH_CMD_PREV_TAB;
    [menu addItem:NSMenuItem.separatorItem];

    [menu addItemWithTitle:@"Open Location" action:@selector(focus:) keyEquivalent:@"l"].target = self;
    NSMenuItem *fillLogin = [menu addItemWithTitle:@"Autofill Login" action:@selector(performExtensionFill:) keyEquivalent:@"L"];
    fillLogin.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    fillLogin.target = self;
    NSMenuItem *settingsItem = [menu addItemWithTitle:@"Settings…" action:@selector(menuCmd:) keyEquivalent:@","];
    settingsItem.target = self; settingsItem.tag = FISH_CMD_TOGGLE_SETTINGS;
    NSMenuItem *palette = [menu addItemWithTitle:@"Command Palette" action:@selector(menuCmd:) keyEquivalent:@"k"];
    palette.target = self; palette.tag = FISH_CMD_TOGGLE_PALETTE;
    NSMenuItem *overview = [menu addItemWithTitle:@"Tab Overview" action:@selector(menuCmd:) keyEquivalent:@"\\"];
    overview.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    overview.target = self; overview.tag = FISH_CMD_TOGGLE_OVERVIEW;
    NSMenuItem *splitView = [menu addItemWithTitle:@"Split View" action:@selector(menuCmd:) keyEquivalent:@"s"];
    splitView.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagControl;
    splitView.target = self; splitView.tag = FISH_CMD_TOGGLE_SPLIT;
    NSMenuItem *reader = [menu addItemWithTitle:@"Reader View" action:@selector(menuCmd:) keyEquivalent:@"r"];
    reader.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    reader.target = self; reader.tag = FISH_CMD_READER_VIEW;
    NSMenuItem *readAloud = [menu addItemWithTitle:@"Read Aloud" action:@selector(menuCmd:) keyEquivalent:@"a"];
    readAloud.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    readAloud.target = self; readAloud.tag = FISH_CMD_READ_ALOUD;
    NSMenuItem *find = [menu addItemWithTitle:@"Find in Page" action:@selector(menuCmd:) keyEquivalent:@"f"];
    find.target = self; find.tag = FISH_CMD_TOGGLE_FIND;
    [menu addItemWithTitle:@"Reload" action:@selector(reload:) keyEquivalent:@"r"].target = self;
    [menu addItemWithTitle:@"Back" action:@selector(back:) keyEquivalent:@"["].target = self;
    [menu addItemWithTitle:@"Forward" action:@selector(forward:) keyEquivalent:@"]"].target = self;
    [menu addItem:NSMenuItem.separatorItem];

    NSMenuItem *rail = [menu addItemWithTitle:@"Toggle Sidebar" action:@selector(menuCmd:) keyEquivalent:@"\\"];
    rail.target = self; rail.tag = FISH_CMD_TOGGLE_RAIL;
    NSMenuItem *shelf = [menu addItemWithTitle:@"Toggle Shelf" action:@selector(menuCmd:) keyEquivalent:@"d"];
    shelf.target = self; shelf.tag = FISH_CMD_TOGGLE_SHELF;
    NSMenuItem *downloads = [menu addItemWithTitle:@"Downloads" action:@selector(menuCmd:) keyEquivalent:@"j"];
    downloads.target = self; downloads.tag = FISH_CMD_OPEN_DOWNLOADS;
    NSMenuItem *screenshot = [menu addItemWithTitle:@"Save Screenshot" action:@selector(menuCmd:) keyEquivalent:@"4"];
    screenshot.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    screenshot.target = self; screenshot.tag = FISH_CMD_SCREENSHOT;
    NSMenuItem *zIn = [menu addItemWithTitle:@"Zoom In" action:@selector(menuCmd:) keyEquivalent:@"="];
    zIn.target = self; zIn.tag = FISH_CMD_ZOOM_IN;
    NSMenuItem *zOut = [menu addItemWithTitle:@"Zoom Out" action:@selector(menuCmd:) keyEquivalent:@"-"];
    zOut.target = self; zOut.tag = FISH_CMD_ZOOM_OUT;
    NSMenuItem *zReset = [menu addItemWithTitle:@"Actual Size" action:@selector(menuCmd:) keyEquivalent:@"0"];
    zReset.target = self; zReset.tag = FISH_CMD_ZOOM_RESET;
    [menu addItem:NSMenuItem.separatorItem];

    for (NSInteger idx = 0; idx < 9; idx++) {
        NSString *key = [NSString stringWithFormat:@"%ld", (long)(idx + 1)];
        NSMenuItem *jump = [menu addItemWithTitle:[NSString stringWithFormat:@"Tab %ld", (long)(idx + 1)]
                                           action:@selector(menuSelectTab:)
                                    keyEquivalent:key];
        jump.target = self;
        jump.tag = idx;
        jump.hidden = YES;
    }
    [menu addItemWithTitle:@"Page Details" action:@selector(showDetails:) keyEquivalent:@"i"].target = self;
    NSMenuItem *insp = [menu addItemWithTitle:@"Web Inspector" action:@selector(toggleInspector:) keyEquivalent:@"i"];
    insp.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagOption;
    insp.target = self;
    NSMenuItem *clearData = [menu addItemWithTitle:@"Clear Test Site Data (close all tabs first)" action:@selector(clearData:) keyEquivalent:@""];
    clearData.target = self;
    NSMenuItem *checkUpdates = [menu addItemWithTitle:@"Check for Updates" action:@selector(menuCmd:) keyEquivalent:@""];
    checkUpdates.target = self; checkUpdates.tag = FISH_CMD_CHECK_UPDATES;
    NSMenuItem *checkExtUpdates = [menu addItemWithTitle:@"Check Extension Updates" action:@selector(menuCmd:) keyEquivalent:@""];
    checkExtUpdates.target = self; checkExtUpdates.tag = FISH_CMD_CHECK_EXTENSION_UPDATES;
}

// WebKit's docked inspector for a WKWebView, via the private _inspector
// accessor. nil when this WebKit build does not expose one.
static id fishPageInspector(FishPage *page) {
    if (!page) return nil;
    SEL inspSel = NSSelectorFromString(@"_inspector");
    if (![page respondsToSelector:inspSel]) return nil;
    return ((id (*)(id, SEL))objc_msgSend)(page, inspSel);
}

static BOOL fishInspectorIsVisible(id inspector) {
    SEL visSel = NSSelectorFromString(@"isVisible");
    if (!inspector || ![inspector respondsToSelector:visSel]) return NO;
    return ((BOOL (*)(id, SEL))objc_msgSend)(inspector, visSel);
}

static void fishInspectorSend(id inspector, SEL selector) {
    if (!inspector || ![inspector respondsToSelector:selector]) return;
    ((void (*)(id, SEL))objc_msgSend)(inspector, selector);
}

// Close the outgoing tab's dock and re-dock the incoming tab's inspector when
// the user had left it open there. The dock is a window-level view: without
// this the previous tab's inspector follows every tab, and two open docks
// stack on top of each other.
- (void)redockInspectorFrom:(nullable FishPage *)from to:(nullable FishPage *)to {
    id prev = fishPageInspector(from);
    if (fishInspectorIsVisible(prev)) fishInspectorSend(prev, NSSelectorFromString(@"close"));
    if (!to || !to.inspectorOpen) return;
    id next = fishPageInspector(to);
    if (!fishInspectorIsVisible(next)) fishInspectorSend(next, NSSelectorFromString(@"show"));
}

- (void)closeDockedInspectorForPage:(FishPage *)page {
    if (!page) return;
    page.inspectorOpen = NO;
    id inspector = fishPageInspector(page);
    if (fishInspectorIsVisible(inspector)) {
        fishInspectorSend(inspector, NSSelectorFromString(@"close"));
    }
}

- (void)toggleInspector:(id)sender {
    (void)sender;
    FishPage *page = self.current;
    if (!page) return;
    id inspector = fishPageInspector(page);
    if (!inspector) return;
    SEL showSel = NSSelectorFromString(@"show");
    SEL closeSel = NSSelectorFromString(@"close");
    if (fishInspectorIsVisible(inspector) && [inspector respondsToSelector:closeSel]) {
        ((void (*)(id, SEL))objc_msgSend)(inspector, closeSel);
        page.inspectorOpen = NO;
    } else if ([inspector respondsToSelector:showSel]) {
        ((void (*)(id, SEL))objc_msgSend)(inspector, showSel);
        page.inspectorOpen = YES;
    }
}

- (BOOL)validateMenuItem:(NSMenuItem *)item {
    if (item.action == @selector(clearData:)) return !_orderList.count && !_clearing && _store;
    if (item.action == @selector(back:)) return self.current.canGoBack;
    if (item.action == @selector(forward:)) return self.current.canGoForward;
    if (item.action == @selector(menuCmd:) || item.action == @selector(menuSelectTab:)) return YES;
    return self.current != nil;
}

- (void)clearData:(id)sender {
    if (_orderList.count || _clearing || !_store) return;
    _clearing = _store;
    [self refresh];
    __weak FishPages *weakSelf = self;
    [_store removeDataOfTypes:WKWebsiteDataStore.allWebsiteDataTypes modifiedSince:NSDate.distantPast completionHandler:^{
        FishPages *owner = weakSelf;
        if (!owner || owner.detached) return;
        owner.clearing = nil;
        NSUInteger n = owner.orderList.count;
        uint32_t *buf = n ? malloc(sizeof(uint32_t) * n) : NULL;
        for (NSUInteger i = 0; i < n; i++) buf[i] = owner.orderList[i].unsignedIntValue;
        [owner syncOrder:buf count:(uint32_t)n selected:owner.selected persistent:owner.store.isPersistent
                   known:nil knownCount:0];
        free(buf);
    }];
}

- (FishPage *)current { return _pages[@(_selected)]; }

- (BOOL)protectedHost:(NSString *)host {
    if (!host.length) return _shield;
    if (!_shield) return NO;
    uint64_t hostID = FishHostID(host);
    if ([_temporaryShieldBypass containsObject:@(hostID)]) return NO;
    return ![_exceptions containsObject:@(hostID)];
}

- (void)setShield:(BOOL)shield exceptions:(NSArray<NSNumber *> *)exceptions {
    _shield = shield;
    _exceptions = [NSMutableSet set];
    if (!_temporaryShieldBypass) _temporaryShieldBypass = [NSMutableSet set];
    for (NSNumber *id in exceptions) {
        if (id.unsignedLongLongValue) [_exceptions addObject:id];
    }
}

- (void)applyShieldToController:(WKUserContentController *)controller
                      protected:(BOOL)protected
                      extension:(BOOL)extension
                     privateTab:(BOOL)privateTab
                    userscripts:(NSArray<FishUserScript *> *)userscripts {
    [_rules applyToController:controller protected:protected];
    // ShieldRules clears all user scripts on the controller; re-attach the
    // per-launch WebAuthn passkey bridge script immediately afterward so it
    // survives both initial page creation and per-navigation shield refreshes.
    if (!extension && !privateTab && _webAuthnBridgeActive && _webAuthnBridgeToken.length) {
        if (!_cachedWebAuthnScript || ![_cachedWebAuthnToken isEqualToString:_webAuthnBridgeToken]) {
            _cachedWebAuthnToken = [_webAuthnBridgeToken copy];
            _cachedWebAuthnScript = [[WKUserScript alloc] initWithSource:fishWebAuthnPageScript(_cachedWebAuthnToken)
                                                           injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                                        forMainFrameOnly:NO
                                                          inContentWorld:WKContentWorld.pageWorld];
        }
        [controller addUserScript:_cachedWebAuthnScript];
    }
    // F21: userscripts attach after the shield and WebAuthn bridges so the
    // GM_* shim and page scripts still run in a predictable order. Extension
    // and private-tab pages keep the same matching as normal pages.
    for (FishUserScript *userScript in userscripts) {
        WKUserScript *script = [[WKUserScript alloc] initWithSource:userScript.source
                                                      injectionTime:userScript.runAt
                                                   forMainFrameOnly:userScript.noFrames];
        [controller addUserScript:script];
    }
}

// F21: FNV-1a over the matched script names so applyShield can skip pages
// whose attachment is already current.
+ (NSUInteger)userscriptSignature:(NSArray<FishUserScript *> *)userscripts {
    uint64_t hash = 1469598103934665603;
    hash = (hash ^ (uint64_t)userscripts.count) * 1099511628211;
    for (FishUserScript *userScript in userscripts) {
        const char *bytes = userScript.name.UTF8String;
        if (!bytes) continue;
        for (; *bytes; bytes++) hash = (hash ^ (uint64_t)(unsigned char)*bytes) * 1099511628211;
    }
    return (NSUInteger)hash;
}

- (NSArray<FishUserScript *> *)userscriptsMatchingHost:(NSString *)host skipExtension:(BOOL)extension {
    if (extension || host.length == 0 || _userscripts.count == 0) return @[];
    NSString *lower = host.lowercaseString;
    NSMutableArray<FishUserScript *> *matched = [NSMutableArray array];
    for (FishUserScript *userScript in _userscripts) {
        if ([userScript matchesHost:lower]) [matched addObject:userScript];
    }
    return matched;
}

- (void)applyShieldToPage:(FishPage *)page protected:(BOOL)protected userscripts:(NSArray<FishUserScript *> *)userscripts {
    if (!page) return;
    NSUInteger ruleRev = _rules.revision;
    NSUInteger scriptRev = _rules.scriptletRevision;
    NSUInteger userScriptRev = _userscriptRevision;
    NSUInteger userScriptSig = [FishPages userscriptSignature:userscripts];
    if (page.appliedShieldInitialized &&
        page.appliedShieldRevision == ruleRev &&
        page.appliedScriptletRevision == scriptRev &&
        page.appliedUserscriptRevision == userScriptRev &&
        page.appliedUserscriptSig == userScriptSig &&
        page.appliedShieldProtected == protected) {
        return;
    }
    [self applyShieldToController:page.configuration.userContentController
                        protected:protected
                        extension:page.extensionView
                       privateTab:page.isPrivateTab
                      userscripts:userscripts];
    page.appliedShieldInitialized = YES;
    page.appliedShieldRevision = ruleRev;
    page.appliedScriptletRevision = scriptRev;
    page.appliedUserscriptRevision = userScriptRev;
    page.appliedUserscriptSig = userScriptSig;
    page.appliedShieldProtected = protected;
}

- (BOOL)pageNeedsShieldApply:(FishPage *)page {
    if (!page) return NO;
    BOOL wantProtected = [self protectedHost:page.URL.host];
    NSArray<FishUserScript *> *matched =
        [self userscriptsMatchingHost:page.URL.host skipExtension:page.extensionView];
    NSUInteger userScriptSig = [FishPages userscriptSignature:matched];
    return !(page.appliedShieldInitialized &&
             page.appliedShieldRevision == _rules.revision &&
             page.appliedScriptletRevision == _rules.scriptletRevision &&
             page.appliedUserscriptRevision == _userscriptRevision &&
             page.appliedUserscriptSig == userScriptSig &&
             page.appliedShieldProtected == wantProtected);
}

- (void)applyShieldToRemainingPages:(NSUInteger)generation {
    if (_detached || generation != _shieldApplyGeneration) return;
    for (FishPage *page in _pages.allValues) {
        if (page == self.current) continue;
        BOOL wantProtected = [self protectedHost:page.URL.host];
        NSArray<FishUserScript *> *matched =
            [self userscriptsMatchingHost:page.URL.host skipExtension:page.extensionView];
        [self applyShieldToPage:page protected:wantProtected userscripts:matched];
    }
    _shieldApplying = NO;
    [self wakeBlood];
}

- (void)applyShield {
    FishPage *current = self.current;
    if (current) {
        BOOL wantProtected = [self protectedHost:current.URL.host];
        NSArray<FishUserScript *> *matched =
            [self userscriptsMatchingHost:current.URL.host skipExtension:current.extensionView];
        [self applyShieldToPage:current protected:wantProtected userscripts:matched];
    }
    BOOL restPending = NO;
    for (FishPage *page in _pages.allValues) {
        if (page != current && [self pageNeedsShieldApply:page]) {
            restPending = YES;
            break;
        }
    }
    if (restPending) {
        _shieldApplying = YES;
        NSUInteger generation = ++_shieldApplyGeneration;
        __weak FishPages *weakSelf = self;
        dispatch_async(dispatch_get_main_queue(), ^{
            [weakSelf applyShieldToRemainingPages:generation];
        });
    }
    for (FishPopupEntry *entry in _popupEntries) {
        [self applyShieldToPage:entry.web
                       protected:[self protectedHost:entry.web.URL.host]
                      userscripts:[self userscriptsMatchingHost:entry.web.URL.host skipExtension:NO]];
    }
    // The shared extension configuration's controller carries its rule lists
    // into every tab that opts into the extension controller (private tabs
    // opt out and never see them). No page revisits that controller, so sync
    // it with the global shield or tabs keep inheriting stale lists after the
    // shield moves — the "content blocker prevented" messages with the shield
    // off were this leak.
    WKUserContentController *extController = _extContext.webViewConfiguration.userContentController;
    if (extController) {
        NSArray<WKContentRuleList *> *wanted = _shield ? _rules.ruleLists : @[];
        if (![_extRuleListsApplied isEqualToArray:wanted]) {
            [extController removeAllContentRuleLists];
            for (WKContentRuleList *list in wanted) [extController addContentRuleList:list];
            _extRuleListsApplied = wanted;
        }
    }
}

- (void)focus:(id)sender {
    (void)sender;
    NSString *display = [self displayURLStringForPage:self.current];
    _address.stringValue = display;
    if (_address.window) {
        [_address.window makeKeyAndOrderFront:nil];
        [_address.window makeFirstResponder:_address];
    }
    _address.stringValue = display;
    if (_address.currentEditor) {
        _address.currentEditor.string = display;
    }
    [_address selectText:nil];
    [self updateAddressFocusRing:YES];
}
- (void)back:(id)sender { [self.current goBack]; }
- (void)forward:(id)sender { [self.current goForward]; }
- (NSURL *)blockedFailureURL {
    FishPage *page = self.current;
    if (page.retryURL) return page.retryURL;
    if (page.failureURL.length) return [NSURL URLWithString:page.failureURL];
    return page.intendedURL ?: page.URL;
}

- (void)openBlockedOnce:(id)sender {
    (void)sender;
    NSURL *url = [self blockedFailureURL];
    if (!url.host.length) return;
    if (!_temporaryShieldBypass) _temporaryShieldBypass = [NSMutableSet set];
    [_temporaryShieldBypass addObject:@(FishHostID(url.host))];
    _temporaryShieldBypassLoadStarted = NO;
    [self applyShield];
    [self loadURL:url];
}

- (void)allowBlockedSite:(id)sender {
    (void)sender;
    NSURL *url = [self blockedFailureURL];
    if (!url.host.length) return;
    uint64_t hostID = FishHostID(url.host);
    if (!_exceptions) _exceptions = [NSMutableSet set];
    [_exceptions addObject:@(hostID)];
    _pendingShieldAllow = hostID;
    _pendingShieldAllowName = [url.host copy];
    [self applyShield];
    if (![self postCmd:FISH_CMD_ALLOW_SHIELD_HOST arg:0]) _pendingShieldAllow = 0;
    [self loadURL:url];
}

- (BOOL)certificateFailureForPage:(FishPage *)page {
    if (!page.failure.length) return NO;
    if (fishIsCertificateFailure(page.failureDomain, page.failureCode)) return YES;
    if (![page.failureDomain isEqualToString:NSURLErrorDomain] ||
        page.failureCode != NSURLErrorSecureConnectionFailed) {
        return NO;
    }
    NSURL *url = [self blockedFailureURL];
    NSString *host = url.host.lowercaseString;
    return host.length && [_unverifiedCertHosts containsObject:host];
}

- (void)allowCert:(id)sender {
    (void)sender;
    FishPage *page = self.current;
    if (![self certificateFailureForPage:page]) return;
    NSURL *url = [self blockedFailureURL];
    NSString *host = url.host.lowercaseString;
    if (!host.length) return;
    if (![url.scheme.lowercaseString isEqualToString:@"https"]) {
        NSURL *failed = page.failureURL.length ? [NSURL URLWithString:page.failureURL] : nil;
        if ([failed.scheme.lowercaseString isEqualToString:@"https"] && failed.host.length) {
            url = failed;
            host = failed.host.lowercaseString;
        } else if ([page.intendedURL.scheme.lowercaseString isEqualToString:@"https"] &&
                   page.intendedURL.host.length) {
            url = page.intendedURL;
            host = page.intendedURL.host.lowercaseString;
        } else {
            return;
        }
    }
    [self rememberTrustedCertHost:host];
    page.triedHTTPFallback = NO;
    [self loadURL:url];
}

- (void)clearTemporaryShieldBypass {
    if (!_temporaryShieldBypass.count) return;
    [_temporaryShieldBypass removeAllObjects];
    [self applyShield];
}

- (void)reload:(id)sender {
    FishPage *page = self.current;
    if (page.retryURL) [self loadURL:page.retryURL];
    else if (fishIsInternalNewTabURL(page.URL)) {
        if (page.fixture.length) [page loadHTMLString:page.fixture baseURL:NSBundle.mainBundle.resourceURL];
    } else [page reload];
}
- (void)reloadOrStop:(id)sender {
    if (self.current.isLoading) {
        self.current.pending = nil;
        [self.current stopLoading];
        [self refresh];
    } else {
        [self reload:sender];
    }
}

- (void)updateNavButtons {
    FishPage *page = self.current;
    BOOL hasPage = page != nil;
    BOOL canBack = page.canGoBack;
    BOOL canFwd = page.canGoForward;
    BOOL loading = page.isLoading;
    if (_addressTrailing) {
        CGFloat wantTrailing = -([self topbarRightStripWidth] + 6.0);
        if (fabs(_addressTrailing.constant - wantTrailing) > 0.25) {
            _addressTrailing.constant = wantTrailing;
        }
    }
    if (_navBtnInitialized &&
        _navBtnHasPage == hasPage &&
        _navBtnCanBack == canBack &&
        _navBtnCanFwd == canFwd &&
        _navBtnLoading == loading) {
        return;
    }
    static NSImage *reloadSym = nil;
    static NSImage *stopSym = nil;
    static dispatch_once_t symOnce;
    dispatch_once(&symOnce, ^{
        NSImageSymbolConfiguration *symCfg = [NSImageSymbolConfiguration configurationWithPointSize:14.5 weight:NSFontWeightMedium];
        reloadSym = [NSImage imageWithSystemSymbolName:@"arrow.clockwise" accessibilityDescription:@"Reload"];
        if (reloadSym && symCfg) reloadSym = [reloadSym imageWithSymbolConfiguration:symCfg];
        stopSym = [NSImage imageWithSystemSymbolName:@"xmark" accessibilityDescription:@"Stop Loading"];
        if (stopSym && symCfg) stopSym = [stopSym imageWithSymbolConfiguration:symCfg];
    });
    _navBtnInitialized = YES;
    _navBtnHasPage = hasPage;
    _navBtnCanBack = canBack;
    _navBtnCanFwd = canFwd;
    _navBtnLoading = loading;
    _backBtn.enabled = canBack;
    _fwdBtn.enabled = canFwd;
    _backBtn.contentTintColor = [NSColor colorWithSRGBRed:0.92 green:0.96 blue:1.0 alpha:(canBack ? 0.90 : 0.34)];
    _fwdBtn.contentTintColor = [NSColor colorWithSRGBRed:0.92 green:0.96 blue:1.0 alpha:(canFwd ? 0.90 : 0.34)];
    if (_reloadBtn) {
        _reloadBtn.image = loading ? stopSym : reloadSym;
        _reloadBtn.toolTip = loading ? @"Stop Loading" : @"Reload";
        _reloadBtn.enabled = hasPage;
        _reloadBtn.contentTintColor = [NSColor colorWithSRGBRed:0.92 green:0.96 blue:1.0 alpha:(hasPage ? 0.90 : 0.34)];
    }
}

- (void)raiseOverlays {
    NSMutableArray<NSView *> *overlays = [NSMutableArray arrayWithCapacity:4];
    if (_wakeOverlay && _wakeOverlay.superview == _clip) [overlays addObject:_wakeOverlay];
    if (_errorView && _errorView.superview == _clip) [overlays addObject:_errorView];
    if (_storeBanner && _storeBanner.superview == _clip) [overlays addObject:_storeBanner];
    if (_findCard && _findCard.superview == _clip) [overlays addObject:_findCard];
    NSUInteger n = overlays.count;
    if (n == 0) return;
    NSArray<NSView *> *subviews = _clip.subviews;
    if (subviews.count >= n) {
        BOOL already = YES;
        for (NSUInteger i = 0; i < n; i++) {
            if (subviews[subviews.count - n + i] != overlays[i]) { already = NO; break; }
        }
        if (already) return;
    }
    for (NSView *view in overlays) [_clip addSubview:view];
}

- (void)hideWakeOverlayAnimated:(BOOL)animated {
    if (!_wakeOverlay || _wakeOverlay.hidden) {
        _wakeOverlayTabID = 0;
        return;
    }
    uint32_t targetID = _wakeOverlayTabID;
    _wakeOverlayGeneration += 1;
    if (!animated) {
        [_wakeOverlay.layer removeAllAnimations];
        _wakeOverlay.hidden = YES;
        _wakeOverlay.image = nil;
        _wakeOverlay.alphaValue = 1.0;
        _wakeOverlayTabID = 0;
        return;
    }
    __weak FishPages *weakSelf = self;
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext *ctx) {
        ctx.duration = 0.12;
        self.wakeOverlay.animator.alphaValue = 0.0;
    } completionHandler:^{
        FishPages *owner = weakSelf;
        if (!owner || owner.detached || owner.wakeOverlayTabID != targetID) return;
        owner.wakeOverlay.hidden = YES;
        owner.wakeOverlay.image = nil;
        owner.wakeOverlay.alphaValue = 1.0;
        owner.wakeOverlayTabID = 0;
    }];
}

// Returns the cached preview for `tabID` when it exists and, when both URLs
// are known, belongs to the page the caller is about to show. Snapshots are
// already validated against blank/white frames before entering _tabSnapshots,
// so lookup does zero bitmap rasterization on the main thread.
- (NSImage *)snapshotForTab:(uint32_t)tabID expectedURL:(NSString *)expectedURL {
    NSImage *snap = _tabSnapshots[@(tabID)];
    if (!snap) return nil;
    NSString *snapURL = _tabSnapshotURLs[@(tabID)];
    if (expectedURL.length && snapURL.length && ![snapURL isEqualToString:expectedURL]) return nil;
    return snap;
}

// Shows the wake overlay for `tabID` with its cached preview (or the dark
// placeholder) and hides it after `delay` unless the paint watch hides it
// first. Re-showing the same tab keeps the overlay up and resets the timer.
- (void)showWakeOverlayForTab:(uint32_t)tabID delay:(NSTimeInterval)delay {
    [self showWakeOverlayForTab:tabID delay:delay snapshot:[self snapshotForTab:tabID expectedURL:nil]];
}

- (void)showWakeOverlayForTab:(uint32_t)tabID delay:(NSTimeInterval)delay snapshot:(NSImage *)snap {
    if (!_wakeOverlay || !tabID) return;
    if (_wakeOverlayTabID == tabID && !_wakeOverlay.hidden) {
        [_wakeOverlay.layer removeAllAnimations];
        _wakeOverlay.alphaValue = 1.0;
        if (_wakeOverlay.image == nil && snap) _wakeOverlay.image = snap;
    } else {
        [_wakeOverlay.layer removeAllAnimations];
        _wakeOverlay.image = snap;
        _wakeOverlay.alphaValue = 1.0;
        _wakeOverlay.hidden = NO;
        _wakeOverlayTabID = tabID;
    }
    _wakeOverlayGeneration += 1;
    NSUInteger gen = _wakeOverlayGeneration;
    uint32_t targetID = tabID;
    __weak FishPages *weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(delay * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        FishPages *owner = weakSelf;
        if (owner && !owner.detached && owner.wakeOverlayGeneration == gen && owner.wakeOverlayTabID == targetID) {
            [owner hideWakeOverlayAnimated:NO];
        }
    });
}

// Event-driven paint watch: sends a single callAsyncJavaScript Promise into
// the visible page that resolves on the compositor frame after visible content
// appears (via MutationObserver / load / rAF) instead of polling across XPC
// every 50 ms or forcing synchronous layout via innerText. Hidden background
// tabs skip watching until selected (or do a single one-shot check on finish).
- (void)startPaintWatchForPage:(FishPage *)page {
    if (_detached || !page) return;
    if (page.painted) {
        [self finishPaintWatchForPage:page];
        return;
    }
    // Commit, selection and load completion can all request the same watch.
    if (page.paintWatchActive || (page != self.current && page.hidden)) return;
    page.paintWatchActive = YES;
    NSUInteger gen = ++page.paintGeneration;
    [self watchPaintForPage:page generation:gen retry:0];
}

- (void)watchPaintForPage:(FishPage *)page generation:(NSUInteger)gen retry:(NSUInteger)retry {
    if (_detached || !page || page.paintGeneration != gen) return;
    if (page.painted) {
        [self finishPaintWatchForPage:page];
        return;
    }
    if (retry > 12) {
        [self finishPaintWatchForPage:page];
        return;
    }
    __weak FishPages *weakSelf = self;
    __weak FishPage *weakPage = page;
    [page callAsyncJavaScript:fishPaintWatchAsyncScript()
                    arguments:@{}
                      inFrame:nil
               inContentWorld:WKContentWorld.defaultClientWorld
            completionHandler:^(id result, NSError *error) {
        FishPages *owner = weakSelf;
        FishPage *fp = weakPage;
        if (!owner || owner.detached || !fp || fp.paintGeneration != gen) return;
        if (error) {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.04 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                [owner watchPaintForPage:fp generation:gen retry:retry + 1];
            });
            return;
        }
        fp.painted = YES;
        [owner finishPaintWatchForPage:fp];
    }];
}

// One-shot paint check for background tabs after didFinishNavigation so that
// switching to an already-loaded background tab is instant (zero overlay).
- (void)checkBackgroundPagePainted:(FishPage *)page {
    if (_detached || !page || page.painted) return;
    if (fishIsInternalNewTabURL(page.URL)) {
        page.painted = YES;
        return;
    }
    NSUInteger gen = page.paintGeneration;
    __weak FishPages *weakSelf = self;
    __weak FishPage *weakPage = page;
    [page evaluateJavaScript:fishPaintCheckImmediateScript()
                     inFrame:nil
              inContentWorld:WKContentWorld.defaultClientWorld
           completionHandler:^(id result, NSError *error) {
        FishPages *owner = weakSelf;
        FishPage *fp = weakPage;
        if (!owner || owner.detached || !fp || fp.paintGeneration != gen) return;
        if (!error && [result respondsToSelector:@selector(intValue)] && [result intValue] != 0) {
            fp.painted = YES;
            fp.wakePreviewURL = nil;
        }
    }];
}

- (void)finishPaintWatchForPage:(FishPage *)page {
    if (_detached || !page) return;
    page.paintWatchActive = NO;
    page.painted = YES;
    page.wakePreviewURL = nil;
    if (_wakeOverlayTabID && _pages[@(_wakeOverlayTabID)] == page && !_wakeOverlay.hidden) {
        // The async watch already waited for WebKit's compositor rAF after
        // visible content appeared, so hide immediately with no extra stall.
        [self hideWakeOverlayAnimated:NO];
    }
}

// Glance/peek window paint watch: the floating preview has its own FishPage
// that stays out of the tab map until promoted, so it needs the same
// dark-until-paint treatment as tabs.
- (void)startGlancePaintWatch {
    if (_detached || !_glanceWeb) return;
    if (_glancePainted) {
        [self finishGlancePaintWatch];
        return;
    }
    NSUInteger gen = ++_glancePaintGeneration;
    [self watchGlancePaintGeneration:gen retry:0];
}

- (void)watchGlancePaintGeneration:(NSUInteger)gen retry:(NSUInteger)retry {
    if (_detached || !_glanceWeb || _glancePaintGeneration != gen) return;
    if (_glancePainted) {
        [self finishGlancePaintWatch];
        return;
    }
    if (retry > 12) {
        [self finishGlancePaintWatch];
        return;
    }
    __weak FishPages *weakSelf = self;
    __weak WKWebView *weakWeb = _glanceWeb;
    [_glanceWeb callAsyncJavaScript:fishPaintWatchAsyncScript()
                          arguments:@{}
                            inFrame:nil
                     inContentWorld:WKContentWorld.defaultClientWorld
                  completionHandler:^(id result, NSError *error) {
        FishPages *owner = weakSelf;
        WKWebView *web = weakWeb;
        if (!owner || owner.detached || !web || owner.glanceWeb != web || owner.glancePaintGeneration != gen) return;
        if (error) {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.04 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                [owner watchGlancePaintGeneration:gen retry:retry + 1];
            });
            return;
        }
        owner.glancePainted = YES;
        [owner finishGlancePaintWatch];
    }];
}

- (void)finishGlancePaintWatch {
    if (_detached || !_glanceWeb) return;
    _glancePainted = YES;
    if (_glancePaintHandled) return;
    _glancePaintHandled = YES;
    if (_glanceOverlay && !_glanceOverlay.hidden) {
        _glanceOverlay.hidden = YES;
        _glanceOverlay.image = nil;
    }
}

- (void)restoreScrollForPage:(FishPage *)page {
    if (!page || !page.restoreScrollPending) return;
    page.restoreScrollPending = NO;
    CGFloat x = page.restoreScrollX;
    CGFloat y = page.restoreScrollY;
    if (x == 0.0 && y == 0.0) return;
    // Start at commit so a slow image can't hold the reader at the top.
    // Retry as the document grows, but yield immediately to user input.
    NSString *js = [NSString stringWithFormat:
        @"(()=>{const x=%f,y=%f,ctl=new AbortController(),opts={capture:true,signal:ctl.signal};"
        "const observer=new ResizeObserver(go);let timer;"
        "function stop(){ctl.abort();observer.disconnect();clearTimeout(timer);}"
        "function go(){if(ctl.signal.aborted||!document.body)return;"
        "window.scrollTo({left:x,top:y,behavior:'instant'});"
        "if(Math.abs(scrollX-x)<=2&&Math.abs(scrollY-y)<=2)stop();}"
        "for(const e of ['wheel','pointerdown','keydown','touchstart'])addEventListener(e,stop,opts);"
        "function start(){if(document.body)observer.observe(document.body);go();}"
        "function loaded(){clearTimeout(timer);timer=setTimeout(stop,1200);go();}"
        "timer=setTimeout(stop,15000);"
        // At commit the parser may not have created body yet. Observe layout
        // immediately so deferred scripts cannot hold up a scrollable page.
        "if(document.body)start();else{"
        "if(document.documentElement)observer.observe(document.documentElement);"
        "document.addEventListener('DOMContentLoaded',start,opts);}"
        "if(!ctl.signal.aborted){if(document.readyState==='complete')loaded();else addEventListener('load',loaded,opts);}"
        "})()",
        (double)x, (double)y];
    [page evaluateJavaScript:js inFrame:nil inContentWorld:WKContentWorld.defaultClientWorld completionHandler:nil];
}

- (void)silenceAndStopWebView:(WKWebView *)web {
    if (!web) return;
    if ([web respondsToSelector:@selector(pauseAllMediaPlaybackWithCompletionHandler:)]) {
        [web pauseAllMediaPlaybackWithCompletionHandler:nil];
    }
    if ([web respondsToSelector:@selector(closeAllMediaPresentationsWithCompletionHandler:)]) {
        [web closeAllMediaPresentationsWithCompletionHandler:nil];
    }
    web.navigationDelegate = nil;
    web.UIDelegate = nil;
    [web stopLoading];
    [web loadHTMLString:@"" baseURL:nil];
}

// How long a tab that has played audio must stay silent before the sleep
// path may unload it. Track changes, ad transitions and buffering can drop
// WebKit's audibility flag for a moment; the default five-minute grace keeps
// a momentary gap from sleeping a media tab. Probes can shorten it with
// FISHKIT_AUDIO_GRACE_SECS.
static NSTimeInterval fishAudioSilenceGrace(void) {
    static NSTimeInterval grace = -1.0;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        grace = 300.0;
        NSString *override = NSProcessInfo.processInfo.environment[@"FISHKIT_AUDIO_GRACE_SECS"];
        if (override.length) {
            double value = override.doubleValue;
            if (value >= 0.0) grace = value;
        }
    });
    return grace;
}

// WebKit's own audibility state (WKWebView's private _isPlayingAudio, the
// same signal Safari's tab speaker uses): YES only while unmuted media is
// actually playing, across frames and Web Audio. `available` is NO when the
// key is missing so callers can fall back to the DOM probe.
- (BOOL)pageReportsPlayingAudio:(FishPage *)page available:(BOOL *)available {
    if (!page) {
        if (available) *available = NO;
        return NO;
    }
    @try {
        id value = [page valueForKey:@"_isPlayingAudio"];
        if (available) *available = YES;
        BOOL playing = [value respondsToSelector:@selector(boolValue)] && [value boolValue];
        if (playing) [self notePageAudible:page];
        return playing;
    } @catch (NSException *e) {
        if (available) *available = NO;
        return NO;
    }
}

- (void)notePageAudible:(FishPage *)page {
    if (page) page.lastAudibleAt = NSProcessInfo.processInfo.systemUptime;
}

- (BOOL)pageWasRecentlyAudible:(FishPage *)page {
    if (!page || page.lastAudibleAt <= 0.0) return NO;
    NSTimeInterval elapsed = NSProcessInfo.processInfo.systemUptime - page.lastAudibleAt;
    return elapsed < fishAudioSilenceGrace();
}

- (void)abortSleepForAudio:(uint32_t)identity key:(NSNumber *)key page:(FishPage *)page {
    if (page) {
        [self notePageAudible:page];
        [_audioPlaying addObject:key];
        _audioCount = (uint32_t)_audioPlaying.count;
    }
    [_sleepingTabIDs removeObject:key];
    [_audioSleepAbortIDs addObject:key];
    [self postCmd:FISH_CMD_ABORT_SLEEP_AUDIO arg:(int64_t)identity];
}

- (void)abortSleepForRecentAudio:(uint32_t)identity key:(NSNumber *)key {
    [_sleepingTabIDs removeObject:key];
    [_audioSleepAbortIDs addObject:key];
    [self postCmd:FISH_CMD_ABORT_SLEEP_RECENT_AUDIO arg:(int64_t)identity];
}

- (void)checkPageAudible:(NSNumber *)key page:(FishPage *)page completion:(void (^)(BOOL audible))completion {
    if (!page || !completion) {
        if (completion) completion(NO);
        return;
    }
    BOOL nativeAvailable = NO;
    BOOL nativeAudible = [self pageReportsPlayingAudio:page available:&nativeAvailable];
    if (nativeAvailable) {
        completion(nativeAudible);
        return;
    }
    BOOL wasPlaying = key != nil && [_audioPlaying containsObject:key];
    __weak FishPages *weakSelf = self;
    __weak FishPage *weakPage = page;
    [page requestMediaPlaybackStateWithCompletionHandler:^(WKMediaPlaybackState state) {
        void (^afterState)(void) = ^{
            FishPages *owner = weakSelf;
            FishPage *curPage = weakPage;
            if (!owner || owner.detached || !curPage) {
                completion(NO);
                return;
            }
            // WebKit reports WKMediaPlaybackStatePaused whenever any media
            // session in the page is paused, even while another element is
            // playing (YouTube keeps paused preview/ad elements around), so
            // only None/Suspended rule out audible playback.
            if (state != WKMediaPlaybackStatePlaying && state != WKMediaPlaybackStatePaused) {
                completion(NO);
                return;
            }
            NSString *js = @"(() => {"
                "let mediaCount = 0;"
                "let audible = false;"
                "const queue = [document];"
                "let visited = 0;"
                "while (queue.length > 0 && visited < 400) {"
                "  const root = queue.shift();"
                "  visited += 1;"
                "  let els = null;"
                "  try { els = root.querySelectorAll ? root.querySelectorAll('video, audio') : null; } catch (e) { els = null; }"
                "  if (els) {"
                "    for (let i = 0; i < els.length; i++) {"
                "      const el = els[i];"
                "      mediaCount += 1;"
                "      if (el.paused || el.ended || el.muted || el.volume <= 0 || el.readyState < 2) continue;"
                "      if (el.tagName === 'VIDEO' && el.src && !el.src.startsWith('blob:') && el.videoTracks && el.videoTracks.length > 0 && el.audioTracks && el.audioTracks.length === 0 && el.readyState >= 3) continue;"
                "      audible = true;"
                "      break;"
                "    }"
                "  }"
                "  if (audible) break;"
                "  let all = null;"
                "  try { all = root.querySelectorAll ? root.querySelectorAll('*') : null; } catch (e) { all = null; }"
                "  if (all) {"
                "    for (let i = 0; i < all.length && visited + queue.length < 400; i++) {"
                "      const sr = all[i].shadowRoot;"
                "      if (sr) queue.push(sr);"
                "    }"
                "  }"
                "}"
                "if (audible) return 1;"
                "if (mediaCount > 0) return 0;"
                "return 1;"
                "})()";
            [curPage evaluateJavaScript:js
                                inFrame:nil
                         inContentWorld:WKContentWorld.defaultClientWorld
                      completionHandler:^(id value, NSError *error) {
                void (^finish)(void) = ^{
                    FishPages *sOwner = weakSelf;
                    FishPage *sPage = weakPage;
                    if (!sOwner || sOwner.detached || !sPage) {
                        completion(NO);
                        return;
                    }
                    if (error || ![value respondsToSelector:@selector(intValue)]) {
                        completion(sPage.isLoading ? NO : wasPlaying);
                        return;
                    }
                    completion([value intValue] != 0);
                };
                if ([NSThread isMainThread]) finish();
                else dispatch_async(dispatch_get_main_queue(), finish);
            }];
        };
        if ([NSThread isMainThread]) afterState();
        else dispatch_async(dispatch_get_main_queue(), afterState);
    }];
}

// Returns 1 when the page holds unsaved input, form state, media position or
// an opaque cross-origin frame whose form state cannot be inspected. Such a
// tab must stay alive: unloading it would discard typed text the page never
// persisted. A clean page returns its scroll position in the same round trip.
static NSString *fishSleepProbeScript(void) {
    return @"(() => {"
        "const queue = [document];"
        "const seen = new Set();"
        "let visited = 0;"
        "const visible = (el) => {"
        "  try {"
        "    if (!el || !el.getBoundingClientRect) return false;"
        "    const r = el.getBoundingClientRect();"
        "    if (r.width <= 0 || r.height <= 0) return false;"
        "    const cs = getComputedStyle(el);"
        "    return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';"
        "  } catch (e) { return false; }"
        "};"
        "const checkRoot = (root) => {"
        "  let els = null;"
        "  try { els = root.querySelectorAll('input, textarea, select, [contenteditable], [role=\"textbox\"], [aria-multiline=\"true\"], video, audio, iframe'); } catch (e) { return false; }"
        "  if (!els) return false;"
        "  for (let i = 0; i < els.length; i++) {"
        "    const el = els[i];"
        "    const tag = el.tagName;"
        "    if (tag === 'INPUT') {"
        "      const type = (el.type || 'text').toLowerCase();"
        "      if (type === 'hidden' || type === 'submit' || type === 'button' || type === 'reset' || type === 'image') continue;"
        "      if (type === 'checkbox' || type === 'radio') { if (el.checked !== el.defaultChecked) return true; continue; }"
        "      if (type === 'file') { if (el.files && el.files.length > 0) return true; continue; }"
        "      if (el.value !== el.defaultValue) return true;"
        "    } else if (tag === 'TEXTAREA') {"
        "      if (el.value !== el.defaultValue) return true;"
        "    } else if (tag === 'SELECT') {"
        "      if (el.multiple) {"
        "        for (let j = 0; j < el.options.length; j++) {"
        "          if (el.options[j].selected !== el.options[j].defaultSelected) return true;"
        "        }"
        "      } else {"
        "        let def = '';"
        "        for (let j = 0; j < el.options.length; j++) {"
        "          if (el.options[j].defaultSelected) { def = el.options[j].value; break; }"
        "        }"
        "        if (!def && el.options.length) def = el.options[0].value;"
        "        if (el.value !== def) return true;"
        "      }"
        "    } else if (tag === 'VIDEO' || tag === 'AUDIO') {"
        "      if (el.currentTime > 0.5 && !el.ended && !el.muted) return true;"
        "    } else if (tag === 'IFRAME') {"
        "      if (!visible(el)) continue;"
        "      const r = el.getBoundingClientRect();"
        "      if (r.width < 120 || r.height < 60) continue;"
        "      let doc = null;"
        "      try { doc = el.contentDocument; } catch (e) { doc = null; }"
        "      if (doc) { if (!seen.has(doc)) { seen.add(doc); queue.push(doc); } }"
        "      else {"
        "        const src = (el.src || '').toLowerCase();"
        "        if (src && src !== 'about:blank' && !src.startsWith('javascript:')) return true;"
        "      }"
        "    } else if (el.isContentEditable || el.getAttribute('role') === 'textbox' || el.getAttribute('aria-multiline') === 'true') {"
        "      if (visible(el) && (el.textContent || '').trim().length > 0) return true;"
        "    }"
        "  }"
        "  return false;"
        "};"
        "while (queue.length > 0 && visited < 400) {"
        "  const root = queue.shift();"
        "  visited += 1;"
        "  if (checkRoot(root)) return 1;"
        "  let all = null;"
        "  try { all = root.querySelectorAll ? root.querySelectorAll('*') : null; } catch (e) { all = null; }"
        "  if (all) {"
        "    for (let i = 0; i < all.length && visited + queue.length < 400; i++) {"
        "      const sr = all[i].shadowRoot;"
        "      if (sr && !seen.has(sr)) { seen.add(sr); queue.push(sr); }"
        "    }"
        "  }"
        "}"
        "if (document.designMode === 'on') return 1;"
        "return [window.scrollX,window.scrollY];"
        "})()";
}

// Lightweight visible-content predicate shared by the immediate background
// check and the event-driven async paint watch. Checks body/html background
// first (O(1), covers dark-mode and colored pages immediately) and avoids
// reading el.innerText (which forces synchronous layout in WebKit), walking
// direct text-node children instead.
static NSString *fishPaintPredicateBody(void) {
    return @"function white(c){"
        "if(!c)return true;"
        "var m=c.match(/rgba?\\(([^)]+)\\)/);"
        "if(!m)return false;"
        "var p=m[1].split(',');"
        "var a=p.length>3?parseFloat(p[3]):1;"
        "if(a<0.05)return true;"
        "return parseFloat(p[0])>245&&parseFloat(p[1])>245&&parseFloat(p[2])>245;"
        "}"
        "function hasText(el){"
        "for(var c=el.firstChild;c;c=c.nextSibling){"
        "if(c.nodeType===3&&c.nodeValue&&c.nodeValue.trim().length>0)return true;"
        "}"
        "return false;"
        "}"
        "function hasVisibleContent(){"
        "var w=window.innerWidth,h=window.innerHeight;"
        "if(w<2||h<2)return false;"
        "var b=document.body,e=document.documentElement;"
        "if(b&&!white(getComputedStyle(b).backgroundColor))return true;"
        "if(e&&!white(getComputedStyle(e).backgroundColor))return true;"
        "var pts=[[0.5,0.5],[0.25,0.25],[0.75,0.25],[0.25,0.75],[0.75,0.75],[0.5,0.15],[0.5,0.85]];"
        "for(var i=0;i<pts.length;i++){"
        "var x=Math.round(w*pts[i][0]),y=Math.round(h*pts[i][1]);"
        "var els=document.elementsFromPoint(x,y)||[];"
        "for(var j=0;j<els.length;j++){"
        "var el=els[j];"
        "if(!el||el===e||el===b)continue;"
        "var tag=(el.tagName||'').toUpperCase();"
        "if(tag==='IMG'){if(el.complete!==false&&el.naturalWidth>0)return true;continue;}"
        "if(tag==='VIDEO'||tag==='CANVAS'||tag==='PICTURE'||tag==='SVG'||tag==='IFRAME')return true;"
        "var cs=getComputedStyle(el);"
        "if(cs.backgroundImage&&cs.backgroundImage!=='none')return true;"
        "if(!white(cs.backgroundColor))return true;"
        "if(hasText(el)&&!white(cs.color))return true;"
        "}"
        "}"
        // A short article or narrow column can miss all seven points.
        // Bound both traversal and geometry reads on large app shells.
        "if(!b)return false;"
        "var walk=document.createTreeWalker(b),range=document.createRange(),reads=0;"
        "for(var k=0;k<48&&reads<4;k++){"
        "var node=walk.nextNode();if(!node)break;"
        "if(node.nodeType!==3||node.nodeValue.trim().length<32)continue;"
        "var parent=node.parentElement;"
        "if(!parent||!parent.checkVisibility({opacityProperty:true,visibilityProperty:true}))continue;"
        "if(white(getComputedStyle(parent).color))continue;"
        "reads++;range.selectNodeContents(node);"
        "var rect=range.getBoundingClientRect();"
        "var l=Math.max(0,rect.left),r=Math.min(w,rect.right),t=Math.max(0,rect.top),d=Math.min(h,rect.bottom);"
        "if(r-l>=16&&d-t>=4&&document.elementFromPoint((l+r)/2,(t+d)/2)===parent)return true;"
        "}"
        "return false;"
        "}";
}

static NSString *fishPaintCheckImmediateScript(void) {
    static NSString *cached = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        cached = [NSString stringWithFormat:@"(function(){%@return hasVisibleContent()?1:0;})()", fishPaintPredicateBody()];
    });
    return cached;
}

static NSString *fishPaintWatchAsyncScript(void) {
    static NSString *cached = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        cached = [NSString stringWithFormat:
            @"return await new Promise(function(resolve){"
            "var done=false,ready=false,obs=null,timer=0,fallback=0,scheduled=false;"
            "function cleanup(){"
            "document.removeEventListener('load',resourceLoaded,true);"
            "if(obs){try{obs.disconnect();}catch(e){}obs=null;}"
            "if(timer){clearTimeout(timer);timer=0;}"
            "if(fallback){clearTimeout(fallback);fallback=0;}"
            "}"
            "function finish(v){if(done)return;done=true;cleanup();resolve(v);}"
            "function afterTwoFrames(fn){"
            "var settled=false;"
            "var go=function(){if(settled)return;settled=true;fn();};"
            "if(typeof requestAnimationFrame==='function'){"
            "requestAnimationFrame(function(){requestAnimationFrame(go);});"
            "setTimeout(go,45);"
            "}else{setTimeout(go,20);}"
            "}"
            "%@"
            "function check(){"
            "if(done||ready)return;"
            "if(hasVisibleContent()){"
            "ready=true;"
            "cleanup();"
            "afterTwoFrames(function(){finish(1);});"
            "}"
            "}"
            "function scheduleCheck(){"
            "if(done||ready||scheduled)return;scheduled=true;"
            "var ran=false,run=function(){if(ran)return;ran=true;scheduled=false;check();};"
            "if(typeof requestAnimationFrame==='function'){requestAnimationFrame(run);setTimeout(run,32);}"
            "else setTimeout(run,16);"
            "}"
            "check();if(ready)return;"
            // Image decoding can change the predicate without a DOM mutation.
            "function resourceLoaded(e){if(e.target.tagName==='IMG')scheduleCheck();}"
            "document.addEventListener('load',resourceLoaded,true);"
            "try{obs=new MutationObserver(scheduleCheck);"
            "obs.observe(document.documentElement||document,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['style','class','hidden']});}catch(e){}"
            "if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',scheduleCheck,{once:true});"
            "window.addEventListener('load',scheduleCheck,{once:true});"
            "function tick(){if(done||ready)return;check();if(!ready)timer=setTimeout(tick,180);}"
            "timer=setTimeout(tick,120);"
            "fallback=setTimeout(function(){finish(0);},2200);"
            "});",
            fishPaintPredicateBody()];
    });
    return cached;
}

// A snapshot that is almost entirely white/transparent is a pre-paint frame
// (or a genuinely blank page) and must never be shown as a wake preview: the
// dark placeholder is better than a white flash.
static BOOL fishSnapshotIsBlank(NSImage *img) {
    if (!img) return YES;
    NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL
        pixelsWide:32 pixelsHigh:32 bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO
        colorSpaceName:NSDeviceRGBColorSpace bitmapFormat:0 bytesPerRow:128 bitsPerPixel:32];
    if (!rep || !rep.bitmapData) return NO;
    NSGraphicsContext *ctx = [NSGraphicsContext graphicsContextWithBitmapImageRep:rep];
    if (!ctx) return NO;
    [NSGraphicsContext saveGraphicsState];
    NSGraphicsContext.currentContext = ctx;
    [img drawInRect:NSMakeRect(0, 0, 32, 32) fromRect:NSZeroRect operation:NSCompositingOperationCopy fraction:1.0];
    [NSGraphicsContext restoreGraphicsState];
    uint8_t *px = rep.bitmapData;
    NSUInteger blank = 0;
    for (NSUInteger i = 0; i < 32 * 32; i++) {
        uint8_t r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2], a = px[i * 4 + 3];
        if (a < 16 || (r > 245 && g > 245 && b > 245)) blank += 1;
    }
    return blank * 100 >= 32 * 32 * 98;
}

static NSString *fishPageSnapshotURL(FishPage *page) {
    if (!page) return @"";
    NSString *u = page.URL.absoluteString;
    if (u.length) return u;
    return page.intendedURL.absoluteString ?: @"";
}

// Capture only on sleep. Switching between awake tabs needs no GPU readback.
- (void)captureTabSnapshotForPage:(FishPage *)page key:(NSNumber *)key completion:(void (^)(void))completion {
    if (_detached || !page || !key) {
        if (completion) completion();
        return;
    }
    if (page.bounds.size.width <= 16.0 || page.bounds.size.height <= 16.0) {
        if (completion) completion();
        return;
    }
    // Never cache a pre-paint frame: a white snapshot would become the wake
    // preview and reproduce the white flash the overlay exists to prevent.
    if (!page.painted) {
        if (completion) completion();
        return;
    }
    NSString *snapURL = fishPageSnapshotURL(page);
    __weak FishPages *weakSelf = self;
    __weak FishPage *weakPage = page;
    NSUInteger generation = page.sleepGeneration;
    WKSnapshotConfiguration *sc = [WKSnapshotConfiguration new];
    sc.snapshotWidth = @(MIN(page.bounds.size.width, 640.0));
    if ([sc respondsToSelector:@selector(setAfterScreenUpdates:)]) sc.afterScreenUpdates = NO;
    [page takeSnapshotWithConfiguration:sc completionHandler:^(NSImage *img, NSError *err) {
        void (^apply)(void) = ^{
            FishPages *owner = weakSelf;
            if (!owner || owner.detached) {
                if (completion) completion();
                return;
            }
            FishPage *source = weakPage;
            if (source && owner.pages[key] == source && source.sleepGeneration == generation &&
                [owner.sleepingTabIDs containsObject:key] && img && !err && !fishSnapshotIsBlank(img)) {
                [owner forgetTabSnapshot:key];
                owner.tabSnapshots[key] = img;
                owner.tabSnapshotURLs[key] = snapURL;
                [owner.tabSnapshotOrder removeObject:key];
                [owner.tabSnapshotOrder addObject:key];
                owner.tabSnapshotBytes += fishTabSnapshotBytes(img);
                [owner evictTabSnapshotsOverBudget];
            }
            if (completion) completion();
        };
        if ([NSThread isMainThread]) apply();
        else dispatch_async(dispatch_get_main_queue(), apply);
    }];
}

- (void)sleepTabWithIdentity:(uint32_t)identity {
    if (_detached || !identity || identity == _selected) return;
    NSNumber *key = @(identity);
    if ([_audioPlaying containsObject:key]) {
        [self abortSleepForAudio:identity key:key page:_pages[key]];
        return;
    }
    FishPage *page = _pages[key];
    if (!page) {
        if (![_sleepingTabIDs containsObject:key]) _lastSweptTabIDs = nil;
        [_sleepingTabIDs addObject:key];
        return;
    }
    if ([_sleepingTabIDs containsObject:key]) return;
    if ([self pageWasRecentlyAudible:page]) {
        [self abortSleepForRecentAudio:identity key:key];
        return;
    }
    _lastSweptTabIDs = nil;
    [_sleepingTabIDs addObject:key];
    NSUInteger generation = ++page.sleepGeneration;
    __weak FishPages *weakSelf = self;
    __weak FishPage *weakPage = page;
    // Reselecting a tab cancels the pending sleep. A subsequent sleep of
    // the same view must not be completed by callbacks from the first one.
    BOOL (^stillSleeping)(void) = ^BOOL{
        FishPages *owner = weakSelf;
        FishPage *p = weakPage;
        return owner && !owner.detached && p && p.sleepGeneration == generation &&
            owner.selected != identity && owner.pages[key] == p && [owner.sleepingTabIDs containsObject:key];
    };
    [self checkPageAudible:key page:page completion:^(BOOL audible) {
        if (!stillSleeping()) return;
        FishPages *owner = weakSelf;
        FishPage *p = weakPage;
        if (audible) {
            [owner abortSleepForAudio:identity key:key page:p];
            return;
        }
        if ([owner pageWasRecentlyAudible:p]) {
            [owner abortSleepForRecentAudio:identity key:key];
            return;
        }
        [p evaluateJavaScript:fishSleepProbeScript()
                      inFrame:nil
               inContentWorld:WKContentWorld.defaultClientWorld
            completionHandler:^(id value, NSError *error) {
            if (!stillSleeping()) return;
            FishPages *host = weakSelf;
            FishPage *candidate = weakPage;
            // Fail closed on a dirty document or an unavailable web process.
            if (error || ![value isKindOfClass:NSArray.class] || [value count] != 2 ||
                ![value[0] isKindOfClass:NSNumber.class] || ![value[1] isKindOfClass:NSNumber.class]) {
                [host.sleepingTabIDs removeObject:key];
                [host postCmd:FISH_CMD_ABORT_SLEEP_DIRTY arg:(int64_t)identity];
                return;
            }
            NSPoint offset = NSMakePoint([value[0] doubleValue], [value[1] doubleValue]);
            if ([host pageReportsPlayingAudio:candidate available:NULL]) {
                [host abortSleepForAudio:identity key:key page:candidate];
                return;
            }
            if ([host pageWasRecentlyAudible:candidate]) {
                [host abortSleepForRecentAudio:identity key:key];
                return;
            }
            __block BOOL finished = NO;
            void (^finish)(void) = ^{
                if (finished || !stillSleeping()) return;
                finished = YES;
                FishPages *target = weakSelf;
                FishPage *view = weakPage;
                if ([target pageReportsPlayingAudio:view available:NULL]) {
                    [target abortSleepForAudio:identity key:key page:view];
                    return;
                }
                if ([target pageWasRecentlyAudible:view]) {
                    [target abortSleepForRecentAudio:identity key:key];
                    return;
                }
                // Only publish state once the snapshot is ready and the
                // view is actually about to be released.
                target.savedInteractionStates[key] = view.interactionState;
                NSURL *url = view.URL ?: view.intendedURL;
                if (url && allowsHTTP(url)) target.savedSleepURLs[key] = url;
                target.savedScrollPositions[key] = [NSValue valueWithPoint:offset];
                [target removePage:key];
            };
            [host captureTabSnapshotForPage:candidate key:key completion:finish];
            if (!finished) {
                dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.6 * NSEC_PER_SEC)),
                               dispatch_get_main_queue(), finish);
            }
        }];
    }];
}

- (void)closeSuggestions {
    if (_suggestPopover.isShown) [_suggestPopover close];
    _suggestions = nil;
    [_suggestRowButtons removeAllObjects];
    _suggestSelectedIndex = -1;
    _suggestUserSelected = NO;
    _omniboxCompletionActive = NO;
}

- (NSURL *)effectiveURLForPage:(FishPage *)page {
    if (!page) return nil;
    // While a download owns the live URL, keep presenting whatever the
    // page showed before the download: the held URL (urlBeforeDownload)
    // when it exists, otherwise the pre-download snapshot (nil when the
    // page never committed, e.g. a fresh tab whose first navigation is a
    // download) rather than the download file URL.
    if (page.heldDownloadURL && page.urlBeforeDownload) return page.urlBeforeDownload;
    if (page.heldDownloadURL) {
        // First navigation of a fresh tab is a download: the page never
        // committed, so present nothing rather than the file URL.
        NSURL *alt = page.retryURL;
        if (alt && ![alt isEqual:page.heldDownloadURL]) return alt;
        return nil;
    }
    return page.URL;
}

- (NSString *)displayURLStringForPage:(FishPage *)page {
    NSURL *shown = page.retryURL ?: [self effectiveURLForPage:page];
    if (fishIsInternalNewTabURL(shown)) return @"";
    return shown.absoluteString ?: @"";
}

- (void)updateSecurityBadgeForPage:(FishPage *)page {
    NSURL *shown = page.retryURL ?: [self effectiveURLForPage:page];
    BOOL insecure = shown && [shown.scheme.lowercaseString isEqualToString:@"http"] && shown.host.length > 0;
    _insecureBadge.hidden = !insecure;
    BOOL isPriv = [self isPagePrivate:page] || [_privateTabIDs containsObject:@(_selected)];
    _privateBadge.hidden = !isPriv;
    [self updateAddressFocusRing:(_address.currentEditor != nil)];
}

- (void)updateErrorViewForPage:(FishPage *)page {
    BOOL failed = page.failure.length > 0;
    _errorView.hidden = !failed;
    if (!failed) {
        _retry.keyEquivalent = @"";
        _openOnceBtn.keyEquivalent = @"";
        _allowCertBtn.keyEquivalent = @"";
        _openOnceBtn.hidden = YES;
        _allowSiteBtn.hidden = YES;
        _allowCertBtn.hidden = YES;
        return;
    }
    NSString *domain = page.failureDomain ?: @"";
    NSInteger code = page.failureCode;
    NSString *reason = fishFailureReason(domain, code, page.failure);
    _errorTitle.stringValue = @"Can't open this page";
    _errorReason.stringValue = reason;
    _errorReason.hidden = reason.length == 0;
    NSURL *shown = page.retryURL ?: (page.failureURL.length ? [NSURL URLWithString:page.failureURL] : nil) ?: page.intendedURL ?: page.URL;
    NSString *urlText = shown.absoluteString ?: @"";
    _errorURL.stringValue = urlText;
    _errorURL.hidden = urlText.length == 0;
    NSString *codeText = domain.length ? [NSString stringWithFormat:@"%@ %ld", domain, (long)code] : @"";
    _errorCode.stringValue = codeText;
    _errorCode.hidden = codeText.length == 0;
    NSString *symbol = fishFailureSymbol(domain, code);
    NSImage *image = [NSImage imageWithSystemSymbolName:symbol accessibilityDescription:nil];
    if (!image) image = [NSImage imageWithSystemSymbolName:@"exclamationmark.triangle" accessibilityDescription:nil];
    _errorIcon.image = image;
    _errorIcon.symbolConfiguration = [NSImageSymbolConfiguration configurationWithPointSize:36.0 weight:NSFontWeightRegular];
    _errorIcon.toolTip = page.failure;
    _retry.toolTip = page.failure;
    BOOL blocked = fishIsContentBlockerFailure(domain, code, page.failure);
    BOOL cert = [self certificateFailureForPage:page];
    _openOnceBtn.hidden = !blocked;
    _allowSiteBtn.hidden = !blocked;
    _allowCertBtn.hidden = !cert;
    _retry.keyEquivalent = (blocked || cert) ? @"" : @"\r";
    _openOnceBtn.keyEquivalent = blocked ? @"\r" : @"";
    _allowCertBtn.keyEquivalent = cert ? @"\r" : @"";
}

- (void)refresh {
    [self refreshAndWake:YES];
}

- (void)refreshAndWake:(BOOL)shouldWake {
    FishPage *page = self.current;
    BOOL clipHidden = !page && _wakeOverlay.hidden;
    if (_clip.hidden != clipHidden) _clip.hidden = clipHidden;
    _address.enabled = !_clearing;
    _address.placeholderString = _clearing ? @"Clearing test site data…" : @"Search or enter address";
    if (!_address.currentEditor) _address.stringValue = [self displayURLStringForPage:page];
    [self updateSecurityBadgeForPage:page];
    [self updateNavButtons];
    [self updateErrorViewForPage:page];
    // F24: split view shows the companion page in the right half next to
    // the selected page; a missing, failed or sleeping companion (or one
    // that is the selected tab itself) falls back to the single pane.
    FishPage *companion = nil;
    if (_splitActive && _splitCompanion && _splitCompanion != _selected
        && ![_sleepingTabIDs containsObject:@(_splitCompanion)]) {
        companion = _pages[@(_splitCompanion)];
        if (!companion || companion.failure || (page && page.failure)) companion = nil;
    }
    for (FishPage *item in _pages.allValues) {
        BOOL shouldHide = (item != page && item != companion) || item.failure != nil;
        if (item.hidden != shouldHide) item.hidden = shouldHide;
    }
    if (companion && page) {
        [self layoutSplitPrimary:page companion:companion];
    } else {
        [self hideSplitDivider];
        if (page) {
            page.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
            if (!NSEqualRects(page.frame, _clip.bounds)) page.frame = _clip.bounds;
        }
    }
    // Keep the reader above the pages (a rail reorder re-adds them).
    if (_readerOpen && _readerView && !_readerView.hidden) [_clip addSubview:_readerView];
    [self updateStoreBannerForPage:page];
    [self raiseOverlays];
    if (shouldWake) [self wakeBlood];
}

// Positions the selected page in the left half and the companion in the
// right half of the clip, with a 1 pt separator box between them. Both
// halves resize with the clip (the companion's left margin flexes).
- (void)layoutSplitPrimary:(FishPage *)primary companion:(FishPage *)companion {
    NSRect b = _clip.bounds;
    CGFloat half = floor(b.size.width * 0.5);
    primary.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    NSRect primaryFrame = NSMakeRect(b.origin.x, b.origin.y, MAX(0.0, half), b.size.height);
    if (!NSEqualRects(primary.frame, primaryFrame)) primary.frame = primaryFrame;
    companion.autoresizingMask = NSViewMinXMargin | NSViewWidthSizable | NSViewHeightSizable;
    NSRect companionFrame = NSMakeRect(b.origin.x + half + 1.0, b.origin.y, MAX(0.0, b.size.width - half - 1.0), b.size.height);
    if (!NSEqualRects(companion.frame, companionFrame)) companion.frame = companionFrame;
    if (!_splitDivider) {
        _splitDivider = [[NSBox alloc] initWithFrame:NSZeroRect];
        _splitDivider.boxType = NSBoxSeparator;
        _splitDivider.autoresizingMask = NSViewMinXMargin | NSViewHeightSizable;
    }
    _splitDivider.hidden = NO;
    _splitDivider.frame = NSMakeRect(b.origin.x + half, b.origin.y, 1.0, b.size.height);
    if (_splitDivider.superview != _clip) [_clip addSubview:_splitDivider];
}

- (void)hideSplitDivider {
    _splitDivider.hidden = YES;
}

// F25: the reader overlay view, created lazily and kept above the pages —
// a rail reorder re-adds pages to the clip, so refresh re-raises it too.
- (WKWebView *)readerView {
    if (!_readerView) {
        WKWebViewConfiguration *cfg = [[WKWebViewConfiguration alloc] init];
        fishEnableElementFullscreen(cfg);
        _readerView = [[WKWebView alloc] initWithFrame:NSZeroRect configuration:cfg];
        _readerView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        _readerView.hidden = YES;
        _readerView.navigationDelegate = self;
    }
    if (_readerView.superview != _clip) [_clip addSubview:_readerView];
    return _readerView;
}

- (void)closeReader {
    _readerOpen = NO;
    _readerDocReady = NO;
    if (_readerView) _readerView.hidden = YES;
}

- (NSString *)readerDocumentFromJSON:(NSString *)json {
    NSData *data = [json dataUsingEncoding:NSUTF8StringEncoding];
    if (!data) return nil;
    id obj = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if (![obj isKindOfClass:NSDictionary.class]) return nil;
    NSDictionary *dict = (NSDictionary *)obj;
    NSString *title = [dict[@"title"] isKindOfClass:NSString.class] ? dict[@"title"] : @"";
    NSString *html = [dict[@"html"] isKindOfClass:NSString.class] ? dict[@"html"] : @"";
    NSString *escaped = [title stringByReplacingOccurrencesOfString:@"&" withString:@"&amp;"];
    escaped = [escaped stringByReplacingOccurrencesOfString:@"<" withString:@"&lt;"];
    escaped = [escaped stringByReplacingOccurrencesOfString:@">" withString:@"&gt;"];
    return [NSString stringWithFormat:
        @"<!doctype html><html><head><meta charset=\"utf-8\">"
        @"<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
        @"<style>%@</style></head><body><main><h1>%@</h1><article>%@</article></main></body></html>",
        kFishReaderCSS, escaped, html];
}

- (void)toggleReader {
    if (_readerOpen) {
        [self closeReader];
        return;
    }
    FishPage *page = self.current;
    if (!page) return;
    _readerOpen = YES; // intent; the completion reverts when nothing extracts
    __weak FishPages *weakSelf = self;
    [page evaluateJavaScript:kFishReaderScript completionHandler:^(id result, NSError *error) {
        (void)error;
        FishPages *owner = weakSelf;
        if (!owner || !owner.readerOpen) return;
        NSString *doc = nil;
        if ([result isKindOfClass:NSString.class] && [(NSString *)result length]) {
            doc = [owner readerDocumentFromJSON:(NSString *)result];
        }
        if (!doc.length) {
            [owner closeReader];
            return;
        }
        WKWebView *rv = owner.readerView;
        rv.frame = owner->_clip.bounds;
        rv.hidden = NO;
        [owner->_clip addSubview:rv];
        [rv loadHTMLString:doc baseURL:page.URL];
    }];
}

// F26: capture the current page's visible content to a PNG in the
// downloads folder and reveal it, honouring the probes' quiet guard.
- (void)saveScreenshot {
    FishPage *page = self.current;
    if (!page) return;
    __weak FishPages *weakSelf = self;
    __weak FishPage *weakPage = page;
    [page takeSnapshotWithConfiguration:nil completionHandler:^(NSImage *image, NSError *error) {
        (void)error;
        FishPages *owner = weakSelf;
        FishPage *shot = weakPage;
        if (!owner || !shot || !image) return;
        CGImageRef cg = [image CGImageForProposedRect:NULL context:nil hints:nil];
        if (!cg) return;
        NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithCGImage:cg];
        NSData *png = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
        if (!png.length) return;
        NSString *dir = [owner downloadsFolder];
        static NSDateFormatter *stampFormatter = nil;
        static dispatch_once_t onceToken;
        dispatch_once(&onceToken, ^{
            stampFormatter = [[NSDateFormatter alloc] init];
            stampFormatter.dateFormat = @"yyyyMMdd-HHmmss";
        });
        NSString *name = [NSString stringWithFormat:@"screenshot-%@.png", [stampFormatter stringFromDate:[NSDate date]]];
        NSString *path = [dir stringByAppendingPathComponent:name];
        if (![png writeToFile:path atomically:YES]) return;
        owner.screenshotCount += 1;
        if (!fishDownloadsQuiet()) {
            [NSWorkspace.sharedWorkspace activateFileViewerSelectingURLs:@[[NSURL fileURLWithPath:path]]];
        }
    }];
}

// F27: read-aloud — the page's speech state machine reports "i|n", "none",
// "done" or "stop"; progress advances the mirrors and raises the active
// flag, the terminal events lower it.
- (void)handleReadAloudScriptMessage:(WKScriptMessage *)message {
    NSString *body = [message.body isKindOfClass:NSString.class] ? message.body : @"";
    int64_t arg = 0;
    if ([body isEqual:@"none"]) {
        arg = 0;
    } else if ([body isEqual:@"done"]) {
        arg = 1LL << 24;
    } else if ([body isEqual:@"stop"]) {
        arg = 2LL << 24;
    } else {
        NSArray<NSString *> *parts = [body componentsSeparatedByString:@"|"];
        if (parts.count == 2) {
            NSInteger sentence = MAX(0, parts[0].integerValue);
            NSInteger total = MAX(0, parts[1].integerValue);
            arg = (3LL << 24) | ((int64_t)sentence << 12) | (int64_t)total;
            _readAloudSentence = (uint32_t)sentence;
            _readAloudTotal = (uint32_t)total;
            _readAloudActive = YES;
        }
    }
    if (arg == 0 || (arg >> 24) != 3) _readAloudActive = NO;
    [self postCmd:FISH_CMD_READ_EVENT arg:arg];
}

- (void)startReadAloud {
    FishPage *page = self.current;
    if (!page) return;
    [page evaluateJavaScript:kFishReadAloudScript completionHandler:nil];
}

- (void)stopReadAloud {
    FishPage *page = self.current;
    if (!page) return;
    _readAloudActive = NO;
    [page evaluateJavaScript:kFishReadAloudStopScript completionHandler:nil];
}

// F28: check GitHub's latest release against the bundle version. Dev builds
// are "up to date" by definition; an unavailable network settles as
// "error:fetch" so Blood's pull stays terminal either way.
- (void)checkUpdates {
    _updateStatus = @"checking";
    NSURL *url = [NSURL URLWithString:@"https://api.github.com/repos/PylotLight/Surffish/releases/latest"];
    if (!url) {
        _updateStatus = @"error:url";
        return;
    }
    NSURLRequest *req = [NSURLRequest requestWithURL:url
                                         cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                                     timeoutInterval:12.0];
    __weak FishPages *weakSelf = self;
    NSURLSessionDataTask *task = [[NSURLSession sharedSession] dataTaskWithRequest:req
                                                                  completionHandler:^(NSData *data, NSURLResponse *resp, NSError *error) {
        (void)resp;
        dispatch_async(dispatch_get_main_queue(), ^{
            FishPages *owner = weakSelf;
            if (!owner) return;
            if (error || !data) {
                owner.updateStatus = @"error:fetch";
                return;
            }
            id json = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
            NSString *tag = nil;
            if ([json isKindOfClass:NSDictionary.class]) {
                id rawTag = ((NSDictionary *)json)[@"tag_name"];
                if ([rawTag isKindOfClass:NSString.class] && [(NSString *)rawTag length]) tag = rawTag;
            }
            if (!tag) {
                owner.updateStatus = @"error:parse";
                return;
            }
            NSString *mine = NSBundle.mainBundle.infoDictionary[@"CFBundleShortVersionString"];
            if (![mine isKindOfClass:NSString.class]) mine = @"dev";
            if ([mine isEqual:@"dev"]) {
                owner.updateStatus = @"up-to-date";
                return;
            }
            NSString *bare = [tag hasPrefix:@"v"] ? [tag substringFromIndex:1] : tag;
            owner.updateStatus = [bare isEqual:mine] ? @"up-to-date" : [@"available:" stringByAppendingString:tag];
        });
    }];
    [task resume];
}

// F29: the key window owns `active` (menu routing) and re-targets the
// Browser menu at its own pages, so every menuCmd: and chrome action
// lands on the window the user is typing in.
- (void)windowBecameKey:(NSNotification *)note {
    (void)note;
    if (_detached) return;
    active = self;
    if (_clip.window) {
        _clip.window.collectionBehavior |= NSWindowCollectionBehaviorFullScreenPrimary;
    }
    [self installMenu];
    [self installEditMenu];
}

- (void)updateAddressFocusRing:(BOOL)focused {
    if (!_addressBox.layer) return;
    BOOL isPriv = [self isPagePrivate:self.current] || [_privateTabIDs containsObject:@(_selected)];
    if (isPriv) {
        if (focused) {
            _addressBox.layer.backgroundColor = [NSColor colorWithSRGBRed:0.59 green:0.43 blue:1.0 alpha:0.16].CGColor;
            _addressBox.layer.borderWidth = 1.0;
            _addressBox.layer.borderColor = [NSColor colorWithSRGBRed:0.66 green:0.52 blue:1.0 alpha:0.80].CGColor;
        } else {
            _addressBox.layer.backgroundColor = [NSColor colorWithSRGBRed:0.59 green:0.43 blue:1.0 alpha:0.10].CGColor;
            _addressBox.layer.borderWidth = 0.5;
            _addressBox.layer.borderColor = [NSColor colorWithSRGBRed:0.66 green:0.52 blue:1.0 alpha:0.42].CGColor;
        }
        return;
    }
    if (focused) {
        _addressBox.layer.backgroundColor = [NSColor colorWithSRGBRed:1.0 green:1.0 blue:1.0 alpha:0.16].CGColor;
        _addressBox.layer.borderWidth = 1.0;
        _addressBox.layer.borderColor = [NSColor colorWithSRGBRed:0.494 green:0.910 blue:0.855 alpha:0.65].CGColor;
    } else {
        _addressBox.layer.backgroundColor = [NSColor colorWithSRGBRed:1.0 green:1.0 blue:1.0 alpha:0.09].CGColor;
        _addressBox.layer.borderWidth = 0.5;
        _addressBox.layer.borderColor = [NSColor colorWithSRGBRed:1.0 green:1.0 blue:1.0 alpha:0.14].CGColor;
    }
}

- (void)attach:(NSView *)root {
    if (NSApp) NSApp.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    _clip = [NSView new];
    _clip.wantsLayer = YES;
    _clip.layer.cornerRadius = 12;
    _clip.layer.cornerCurve = kCACornerCurveContinuous;
    _clip.layer.masksToBounds = YES;
    _clip.layer.backgroundColor = [NSColor colorWithSRGBRed:0.067 green:0.082 blue:0.110 alpha:1.0].CGColor;
    _clip.postsFrameChangedNotifications = YES;
    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(clipFrameChanged:)
                                                 name:NSViewFrameDidChangeNotification
                                               object:_clip];

    _addressBox = [NSView new];
    _addressBox.wantsLayer = YES;
    _addressBox.layer.cornerRadius = 10.0;
    _addressBox.layer.cornerCurve = kCACornerCurveContinuous;
    [self updateAddressFocusRing:NO];

    _privateBadge = [NSView new];
    _privateBadge.wantsLayer = YES;
    _privateBadge.layer.cornerRadius = 6.5;
    _privateBadge.layer.cornerCurve = kCACornerCurveContinuous;
    _privateBadge.layer.backgroundColor = [NSColor colorWithSRGBRed:150.0/255.0 green:110.0/255.0 blue:255.0/255.0 alpha:0.24].CGColor;
    _privateBadge.translatesAutoresizingMaskIntoConstraints = NO;
    _privateBadge.hidden = YES;

    NSImageView *privIcon = [NSImageView new];
    privIcon.translatesAutoresizingMaskIntoConstraints = NO;
    NSImage *privImg = [NSImage imageWithSystemSymbolName:@"eyeglasses" accessibilityDescription:@"Private"];
    if (privImg) {
        privIcon.image = privImg;
        privIcon.contentTintColor = [NSColor colorWithSRGBRed:0.90 green:0.86 blue:1.0 alpha:0.98];
    }
    NSTextField *privLabel = [NSTextField labelWithString:@"Private"];
    privLabel.font = [NSFont systemFontOfSize:11.0 weight:NSFontWeightMedium];
    privLabel.textColor = [NSColor colorWithSRGBRed:0.90 green:0.86 blue:1.0 alpha:0.98];
    privLabel.translatesAutoresizingMaskIntoConstraints = NO;
    [_privateBadge addSubview:privIcon];
    [_privateBadge addSubview:privLabel];
    [NSLayoutConstraint activateConstraints:@[
        [_privateBadge.heightAnchor constraintEqualToConstant:20],
        [privIcon.leadingAnchor constraintEqualToAnchor:_privateBadge.leadingAnchor constant:6],
        [privIcon.centerYAnchor constraintEqualToAnchor:_privateBadge.centerYAnchor],
        [privIcon.widthAnchor constraintEqualToConstant:11],
        [privIcon.heightAnchor constraintEqualToConstant:11],
        [privLabel.leadingAnchor constraintEqualToAnchor:privIcon.trailingAnchor constant:4],
        [privLabel.trailingAnchor constraintEqualToAnchor:_privateBadge.trailingAnchor constant:-7],
        [privLabel.centerYAnchor constraintEqualToAnchor:_privateBadge.centerYAnchor],
    ]];

    _insecureBadge = [NSView new];
    _insecureBadge.wantsLayer = YES;
    _insecureBadge.layer.cornerRadius = 6.5;
    _insecureBadge.layer.cornerCurve = kCACornerCurveContinuous;
    _insecureBadge.layer.backgroundColor = [NSColor colorWithSRGBRed:0.97 green:0.44 blue:0.44 alpha:0.20].CGColor;
    _insecureBadge.translatesAutoresizingMaskIntoConstraints = NO;
    _insecureBadge.hidden = YES;

    NSImageView *warnIcon = [NSImageView new];
    warnIcon.translatesAutoresizingMaskIntoConstraints = NO;
    NSImage *warnImg = [NSImage imageWithSystemSymbolName:@"exclamationmark.triangle" accessibilityDescription:@"Not secure"];
    if (warnImg) {
        warnIcon.image = warnImg;
        warnIcon.contentTintColor = [NSColor colorWithSRGBRed:0.99 green:0.65 blue:0.65 alpha:0.98];
    }
    NSTextField *warnLabel = [NSTextField labelWithString:@"Not secure"];
    warnLabel.font = [NSFont systemFontOfSize:11.0 weight:NSFontWeightMedium];
    warnLabel.textColor = [NSColor colorWithSRGBRed:0.99 green:0.68 blue:0.68 alpha:0.98];
    warnLabel.translatesAutoresizingMaskIntoConstraints = NO;
    [_insecureBadge addSubview:warnIcon];
    [_insecureBadge addSubview:warnLabel];
    [NSLayoutConstraint activateConstraints:@[
        [_insecureBadge.heightAnchor constraintEqualToConstant:20],
        [warnIcon.leadingAnchor constraintEqualToAnchor:_insecureBadge.leadingAnchor constant:6],
        [warnIcon.centerYAnchor constraintEqualToAnchor:_insecureBadge.centerYAnchor],
        [warnIcon.widthAnchor constraintEqualToConstant:11],
        [warnIcon.heightAnchor constraintEqualToConstant:11],
        [warnLabel.leadingAnchor constraintEqualToAnchor:warnIcon.trailingAnchor constant:4],
        [warnLabel.trailingAnchor constraintEqualToAnchor:_insecureBadge.trailingAnchor constant:-7],
        [warnLabel.centerYAnchor constraintEqualToAnchor:_insecureBadge.centerYAnchor],
    ]];

    NSImageView *searchIcon = [NSImageView new];
    searchIcon.translatesAutoresizingMaskIntoConstraints = NO;
    NSImage *searchImg = [NSImage imageWithSystemSymbolName:@"magnifyingglass" accessibilityDescription:nil];
    if (searchImg) {
        searchIcon.image = searchImg;
        searchIcon.contentTintColor = [NSColor colorWithSRGBRed:0.92 green:0.96 blue:1.0 alpha:0.55];
    }

    _address = [NSTextField textFieldWithString:@""];
    _address.bordered = NO;
    _address.drawsBackground = NO;
    _address.focusRingType = NSFocusRingTypeNone;
    _address.font = [NSFont systemFontOfSize:12.5 weight:NSFontWeightRegular];
    _address.textColor = [NSColor colorWithSRGBRed:0.97 green:0.99 blue:1.0 alpha:0.98];
    _address.placeholderAttributedString = [[NSAttributedString alloc]
        initWithString:@"Search or enter address"
            attributes:@{
                NSForegroundColorAttributeName: [NSColor colorWithSRGBRed:0.92 green:0.96 blue:1.0 alpha:0.58],
                NSFontAttributeName: [NSFont systemFontOfSize:12.5 weight:NSFontWeightRegular],
            }];
    _address.target = self;
    // Routed through addressAction: so a focus-loss end-editing can suppress
    // the action AppKit sends after controlTextDidEndEditing:.
    _address.action = @selector(addressAction:);
    _address.delegate = self;
    _address.translatesAutoresizingMaskIntoConstraints = NO;
    [_address setAccessibilityLabel:@"Address"];

    NSStackView *addrRow = [NSStackView stackViewWithViews:@[_privateBadge, _insecureBadge, searchIcon, _address]];
    addrRow.orientation = NSUserInterfaceLayoutOrientationHorizontal;
    addrRow.alignment = NSLayoutAttributeCenterY;
    addrRow.spacing = 6;
    addrRow.translatesAutoresizingMaskIntoConstraints = NO;
    [_addressBox addSubview:addrRow];

    NSImageSymbolConfiguration *navSymCfg = [NSImageSymbolConfiguration configurationWithPointSize:14.5 weight:NSFontWeightMedium];
    NSColor *navTint = [NSColor colorWithSRGBRed:0.92 green:0.96 blue:1.0 alpha:0.84];
    FishToolbarButton *(^makeNavBtn)(NSString *, SEL, NSString *) = ^FishToolbarButton *(NSString *sym, SEL sel, NSString *tip) {
        FishToolbarButton *b = [[FishToolbarButton alloc] initWithFrame:NSZeroRect];
        b.bordered = NO;
        b.imagePosition = NSImageOnly;
        NSImage *img = [NSImage imageWithSystemSymbolName:sym accessibilityDescription:tip];
        if (img && navSymCfg) img = [img imageWithSymbolConfiguration:navSymCfg];
        b.image = img;
        b.contentTintColor = navTint;
        b.toolTip = tip;
        b.target = self;
        b.action = sel;
        b.translatesAutoresizingMaskIntoConstraints = NO;
        [b setAccessibilityLabel:tip];
        return b;
    };
    _backBtn = makeNavBtn(@"arrow.left", @selector(back:), @"Back");
    _fwdBtn = makeNavBtn(@"arrow.right", @selector(forward:), @"Forward");
    _reloadBtn = makeNavBtn(@"arrow.clockwise", @selector(reloadOrStop:), @"Reload");
    _navCluster = [NSStackView stackViewWithViews:@[_backBtn, _fwdBtn, _reloadBtn]];
    _navCluster.orientation = NSUserInterfaceLayoutOrientationHorizontal;
    _navCluster.alignment = NSLayoutAttributeCenterY;
    _navCluster.spacing = 2.0;

    for (NSView *child in @[_clip, _navCluster, _addressBox]) {
        child.translatesAutoresizingMaskIntoConstraints = NO;
        [root addSubview:child];
    }
    _railGrip = [FishRailGrip new];
    _railGrip.translatesAutoresizingMaskIntoConstraints = NO;
    __weak FishPages *weakGripSelf = self;
    _railGrip.onDragWidth = ^(CGFloat x) {
        FishPages *owner = weakGripSelf;
        if (!owner || owner.detached) return;
        int64_t clamped = (int64_t)llround(MIN(350.0, MAX(164.0, x)));
        [owner postCmd:FISH_CMD_RESIZE_RAIL arg:clamped];
    };
    [root addSubview:_railGrip];
    _railGrip.hidden = YES;
    _gripX = [_railGrip.trailingAnchor constraintEqualToAnchor:root.leadingAnchor constant:2];
    _left = [_clip.leadingAnchor constraintEqualToAnchor:root.leadingAnchor];
    _right = [_clip.trailingAnchor constraintEqualToAnchor:root.trailingAnchor];
    _addressWidth = [_addressBox.widthAnchor constraintEqualToConstant:480];
    _addressWidth.priority = NSLayoutPriorityDefaultHigh;
    _findField = [NSTextField textFieldWithString:@""];
    _findField.placeholderString = @"Find in page";
    _findField.target = self;
    _findField.action = @selector(findFromField:);
    [_findField setAccessibilityLabel:@"Find in page"];
    _findCount = [NSTextField labelWithString:@""];
    _findCount.textColor = NSColor.secondaryLabelColor;
    NSButton *findPrev = [NSButton buttonWithTitle:@"‹" target:self action:@selector(findPrevious:)];
    NSButton *findNext = [NSButton buttonWithTitle:@"›" target:self action:@selector(findNext:)];
    NSButton *findClose = [NSButton buttonWithTitle:@"×" target:self action:@selector(closeFind:)];
    _findBar = [NSStackView stackViewWithViews:@[_findField, _findCount, findPrev, findNext, findClose]];
    _findBar.orientation = NSUserInterfaceLayoutOrientationHorizontal;
    _findBar.spacing = 6;
    _findBar.translatesAutoresizingMaskIntoConstraints = NO;
    _findCard = [NSVisualEffectView new];
    _findCard.material = NSVisualEffectMaterialHUDWindow;
    _findCard.blendingMode = NSVisualEffectBlendingModeWithinWindow;
    _findCard.state = NSVisualEffectStateActive;
    _findCard.wantsLayer = YES;
    _findCard.layer.cornerRadius = 10;
    _findCard.layer.masksToBounds = YES;
    _findCard.layer.borderWidth = 1;
    _findCard.layer.borderColor = [NSColor.separatorColor colorWithAlphaComponent:0.45].CGColor;
    _findCard.hidden = YES;
    _findCard.translatesAutoresizingMaskIntoConstraints = NO;
    [_findCard addSubview:_findBar];
    [_clip addSubview:_findCard];
    _storeBannerLabel = [NSTextField labelWithString:@""];
    _storeBannerLabel.font = [NSFont systemFontOfSize:12.0 weight:NSFontWeightMedium];
    _storeBannerLabel.lineBreakMode = NSLineBreakByTruncatingTail;
    _storeBannerBtn = [NSButton buttonWithTitle:@"Add to Surffish" target:self action:@selector(installFromStoreBanner:)];
    _storeBannerBtn.bezelStyle = NSBezelStyleRounded;
    _storeBannerBtn.keyEquivalent = @"";
    NSButton *storeClose = [NSButton buttonWithTitle:@"×" target:self action:@selector(dismissStoreBanner:)];
    storeClose.bordered = NO;
    NSStackView *storeRow = [NSStackView stackViewWithViews:@[_storeBannerLabel, _storeBannerBtn, storeClose]];
    storeRow.orientation = NSUserInterfaceLayoutOrientationHorizontal;
    storeRow.spacing = 10;
    storeRow.translatesAutoresizingMaskIntoConstraints = NO;
    _storeBanner = [NSVisualEffectView new];
    _storeBanner.material = NSVisualEffectMaterialHUDWindow;
    _storeBanner.blendingMode = NSVisualEffectBlendingModeWithinWindow;
    _storeBanner.state = NSVisualEffectStateActive;
    _storeBanner.wantsLayer = YES;
    _storeBanner.layer.cornerRadius = 10;
    _storeBanner.layer.masksToBounds = YES;
    _storeBanner.layer.borderWidth = 1;
    _storeBanner.layer.borderColor = [NSColor.separatorColor colorWithAlphaComponent:0.45].CGColor;
    _storeBanner.hidden = YES;
    _storeBanner.translatesAutoresizingMaskIntoConstraints = NO;
    [_storeBanner addSubview:storeRow];
    [_clip addSubview:_storeBanner];
    _wakeOverlay = [NSImageView new];
    _wakeOverlay.translatesAutoresizingMaskIntoConstraints = NO;
    _wakeOverlay.imageScaling = NSImageScaleAxesIndependently;
    _wakeOverlay.hidden = YES;
    _wakeOverlay.wantsLayer = YES;
    _wakeOverlay.layer.backgroundColor = [NSColor colorWithSRGBRed:0.067 green:0.082 blue:0.110 alpha:1.0].CGColor;
    [_clip addSubview:_wakeOverlay];
    NSLayoutConstraint *addrCenterX = [_addressBox.centerXAnchor constraintEqualToAnchor:root.centerXAnchor];
    addrCenterX.priority = NSLayoutPriorityDefaultHigh - 1;
    _addressTrailing = [_addressBox.trailingAnchor constraintLessThanOrEqualToAnchor:root.trailingAnchor constant:-236];
    [NSLayoutConstraint activateConstraints:@[
        _left, _right, [_clip.topAnchor constraintEqualToAnchor:root.topAnchor constant:44],
        [_clip.bottomAnchor constraintEqualToAnchor:root.bottomAnchor constant:-8],
        addrCenterX,
        [_addressBox.topAnchor constraintEqualToAnchor:root.topAnchor constant:7],
        [_addressBox.leadingAnchor constraintGreaterThanOrEqualToAnchor:root.leadingAnchor constant:176],
        _addressTrailing,
        [_addressBox.widthAnchor constraintGreaterThanOrEqualToConstant:260],
        [_addressBox.widthAnchor constraintLessThanOrEqualToConstant:560],
        _addressWidth,
        [_addressBox.heightAnchor constraintEqualToConstant:30],
        [_navCluster.trailingAnchor constraintEqualToAnchor:_addressBox.leadingAnchor constant:-6],
        [_navCluster.centerYAnchor constraintEqualToAnchor:_addressBox.centerYAnchor],
        [_navCluster.leadingAnchor constraintGreaterThanOrEqualToAnchor:root.leadingAnchor constant:82],
        [_backBtn.widthAnchor constraintEqualToConstant:28],
        [_backBtn.heightAnchor constraintEqualToConstant:28],
        [_fwdBtn.widthAnchor constraintEqualToConstant:28],
        [_fwdBtn.heightAnchor constraintEqualToConstant:28],
        [_reloadBtn.widthAnchor constraintEqualToConstant:28],
        [_reloadBtn.heightAnchor constraintEqualToConstant:28],
        _gripX,
        [_railGrip.topAnchor constraintEqualToAnchor:root.topAnchor constant:44],
        [_railGrip.bottomAnchor constraintEqualToAnchor:root.bottomAnchor constant:-8],
        [_railGrip.widthAnchor constraintEqualToConstant:7],
        [addrRow.leadingAnchor constraintEqualToAnchor:_addressBox.leadingAnchor constant:8],
        [addrRow.trailingAnchor constraintEqualToAnchor:_addressBox.trailingAnchor constant:-10],
        [addrRow.centerYAnchor constraintEqualToAnchor:_addressBox.centerYAnchor],
        [searchIcon.widthAnchor constraintEqualToConstant:12],
        [searchIcon.heightAnchor constraintEqualToConstant:12],
        [_findField.widthAnchor constraintEqualToConstant:190],
        [_findBar.topAnchor constraintEqualToAnchor:_findCard.topAnchor constant:6],
        [_findBar.bottomAnchor constraintEqualToAnchor:_findCard.bottomAnchor constant:-6],
        [_findBar.leadingAnchor constraintEqualToAnchor:_findCard.leadingAnchor constant:8],
        [_findBar.trailingAnchor constraintEqualToAnchor:_findCard.trailingAnchor constant:-8],
        [_findCard.topAnchor constraintEqualToAnchor:_clip.topAnchor constant:8],
        [_findCard.trailingAnchor constraintEqualToAnchor:_clip.trailingAnchor constant:-8],
        [storeRow.topAnchor constraintEqualToAnchor:_storeBanner.topAnchor constant:6],
        [storeRow.bottomAnchor constraintEqualToAnchor:_storeBanner.bottomAnchor constant:-6],
        [storeRow.leadingAnchor constraintEqualToAnchor:_storeBanner.leadingAnchor constant:12],
        [storeRow.trailingAnchor constraintEqualToAnchor:_storeBanner.trailingAnchor constant:-8],
        [_storeBanner.topAnchor constraintEqualToAnchor:_clip.topAnchor constant:8],
        [_storeBanner.centerXAnchor constraintEqualToAnchor:_clip.centerXAnchor],
        [_storeBanner.leadingAnchor constraintGreaterThanOrEqualToAnchor:_clip.leadingAnchor constant:8],
        [_storeBanner.trailingAnchor constraintLessThanOrEqualToAnchor:_clip.trailingAnchor constant:-8],
        [_wakeOverlay.leadingAnchor constraintEqualToAnchor:_clip.leadingAnchor],
        [_wakeOverlay.trailingAnchor constraintEqualToAnchor:_clip.trailingAnchor],
        [_wakeOverlay.topAnchor constraintEqualToAnchor:_clip.topAnchor],
        [_wakeOverlay.bottomAnchor constraintEqualToAnchor:_clip.bottomAnchor]
    ]];
    _pages = [NSMutableDictionary dictionary];
    _orderList = [NSMutableArray array];
    _downloads = [NSMutableArray array];
    _downloadTransients = [NSMutableArray array];
    _downloadSourceViews = [NSMapTable mapTableWithKeyOptions:NSPointerFunctionsStrongMemory
                                                  valueOptions:NSPointerFunctionsWeakMemory];
    _savedInteractionStates = [NSMutableDictionary dictionary];
    _savedSleepURLs = [NSMutableDictionary dictionary];
    _savedScrollPositions = [NSMutableDictionary dictionary];
    _tabSnapshots = [NSMutableDictionary dictionary];
    _tabSnapshotURLs = [NSMutableDictionary dictionary];
    _tabSnapshotOrder = [NSMutableArray array];
    _sleepingTabIDs = [NSMutableSet set];
    _audioSleepAbortIDs = [NSMutableSet set];
    _privateStore = WKWebsiteDataStore.nonPersistentDataStore;
    _privateTabIDs = [NSMutableSet set];
    _pendingNewTabURLs = [NSMutableArray array];
    _pendingHistoryDeletes = [NSMutableArray array];
    _pendingInitialURLs = [NSMutableDictionary dictionary];
    _faviconPrefetchQueue = [NSMutableArray array];
    _popupRedirectors = [NSMutableSet set];
    _privatePopupRedirectors = [NSMutableSet set];
    _backgroundPopupRedirectors = [NSMutableSet set];
    if (!_newTabPinsJSON.length) _newTabPinsJSON = @"{\"schema\":1,\"pins\":[]}";
    if (!_pendingNewTabPinActions) _pendingNewTabPinActions = [NSMutableArray array];
    if (!_newTabBridge) {
        _newTabBridge = [FishNewTabBridge new];
        _newTabBridge.owner = self;
    }
    if (!_readAloudBridge) {
        _readAloudBridge = [FishReadAloudBridge new];
        _readAloudBridge.owner = self;
    }
    _settings = [[FishShieldSettings alloc] initWithDefaults:fishDefaults()];
    _rules = [FishRuleManager new];
    _shield = _settings.enabled;
    _exceptions = [NSMutableSet set];
    for (NSNumber *id in _settings.exceptions) {
        if (id.unsignedLongLongValue) [_exceptions addObject:id];
    }
    _trustedCertHosts = [NSMutableSet set];
    for (id host in [fishDefaults() arrayForKey:@"fishkit.certTrustedHosts"]) {
        if ([host isKindOfClass:NSString.class] && [(NSString *)host length]) {
            [_trustedCertHosts addObject:host];
        }
    }
    _unverifiedCertHosts = [NSMutableSet set];
    _pendingCertChallenges = [NSMutableDictionary dictionary];
    _userscripts = [NSMutableArray array];
    _extTabs = [NSMutableDictionary dictionary];
    _extContexts = [NSMutableArray array];
    _extNames = [NSMutableArray array];
    _extIDs = [NSMutableArray array];
    _extPaths = [NSMutableArray array];
    _extKinds = [NSMutableArray array];
    _extVersions = [NSMutableArray array];
    _extStoreKeys = [NSMutableArray array];
    _extAmoFeeds = [NSMutableDictionary dictionary];
    _extAmoErrors = [NSMutableDictionary dictionary];
    _extDownloadHashes = [NSMutableDictionary dictionary];
    _extDownloadErrors = [NSMutableDictionary dictionary];
    _extDownloadPaths = [NSMutableDictionary dictionary];
    _extImages = [NSMutableArray array];
    _extIcons = [NSMutableArray array];
    _nativePorts = [NSMutableSet set];
    _adblockFeedStatus = @"Curated v1";
    _glanceShiftClick = YES;
    __weak FishPages *weakSelf = self;
    [_rules compileRulesJSON:FishCombinedShieldJSON(FishCuratedAdblockJSON())
        completion:^(BOOL installed) {
        FishPages *owner = weakSelf;
        (void)installed;
        if (!owner || owner.detached) return;
        [owner applyShield];
        [owner wakeBlood];
    }];
    // F21: userscripts from support_dir/userscripts plus the auto-refresh
    // pair — fetch the filter lists when the cache is missing or older than
    // 8 hours, then re-fetch every 8 hours while the app runs.
    [self loadUserscripts];
    _adblockRefreshTimer = [NSTimer timerWithTimeInterval:8 * 3600 target:self
                                                 selector:@selector(adblockRefreshTimerFired:)
                                               userInfo:nil repeats:YES];
    _adblockRefreshTimer.tolerance = 300;
    [[NSRunLoop mainRunLoop] addTimer:_adblockRefreshTimer forMode:NSRunLoopCommonModes];
    dispatch_async(dispatch_get_main_queue(), ^{
        FishPages *owner = weakSelf;
        if (!owner || owner.detached) return;
        [owner maybeRefreshAdblockLists];
    });
    // F18: NSH's playback poll — ask the selected page, loading pages,
    // pages already playing, and a full sweep every sixth tick so a
    // background tab starting audio is noticed.
    _audioPlaying = [NSMutableSet set];
    _playbackInFlight = [NSMutableSet set];
    _playbackTimer = [NSTimer timerWithTimeInterval:2 target:self
                                           selector:@selector(pollPlayback)
                                           userInfo:nil repeats:YES];
    _playbackTimer.tolerance = 0.5;
    [[NSRunLoop mainRunLoop] addTimer:_playbackTimer forMode:NSRunLoopCommonModes];
    // F19: the shared key store; the extension delegate routes the
    // touchid channel to it.
    _touchidKeys = [FishBrambleKeys new];
    _brambleNote = @"off";
    _errorView = [NSView new];
    _errorView.translatesAutoresizingMaskIntoConstraints = NO;
    _errorView.wantsLayer = YES;
    _errorView.layer.cornerRadius = 16.0;
    _errorView.layer.backgroundColor = [NSColor colorWithSRGBRed:0.10 green:0.11 blue:0.14 alpha:0.86].CGColor;
    _errorView.layer.borderWidth = 1.0;
    _errorView.layer.borderColor = [NSColor colorWithSRGBRed:1.0 green:1.0 blue:1.0 alpha:0.12].CGColor;
    _errorView.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    _errorView.hidden = YES;

    _errorIcon = [NSImageView new];
    _errorIcon.translatesAutoresizingMaskIntoConstraints = NO;
    _errorIcon.imageScaling = NSImageScaleProportionallyUpOrDown;
    _errorIcon.contentTintColor = [NSColor colorWithSRGBRed:0.92 green:0.96 blue:1.0 alpha:0.62];
    [_errorIcon.widthAnchor constraintEqualToConstant:44.0].active = YES;
    [_errorIcon.heightAnchor constraintEqualToConstant:44.0].active = YES;

    _errorTitle = [NSTextField labelWithString:@"Can't open this page"];
    _errorTitle.font = [NSFont systemFontOfSize:20.0 weight:NSFontWeightSemibold];
    _errorTitle.textColor = NSColor.labelColor;
    _errorTitle.alignment = NSTextAlignmentCenter;
    _errorTitle.maximumNumberOfLines = 2;
    _errorTitle.lineBreakMode = NSLineBreakByWordWrapping;

    _errorReason = [NSTextField wrappingLabelWithString:@""];
    _errorReason.font = [NSFont systemFontOfSize:13.0];
    _errorReason.textColor = NSColor.secondaryLabelColor;
    _errorReason.alignment = NSTextAlignmentCenter;
    _errorReason.maximumNumberOfLines = 0;
    _errorReason.preferredMaxLayoutWidth = 440.0;
    [_errorReason.widthAnchor constraintLessThanOrEqualToConstant:440.0].active = YES;

    _errorURL = [NSTextField labelWithString:@""];
    _errorURL.font = [NSFont systemFontOfSize:11.0];
    _errorURL.textColor = NSColor.tertiaryLabelColor;
    _errorURL.alignment = NSTextAlignmentCenter;
    _errorURL.lineBreakMode = NSLineBreakByTruncatingMiddle;
    _errorURL.selectable = YES;
    _errorURL.maximumNumberOfLines = 1;
    [_errorURL.widthAnchor constraintLessThanOrEqualToConstant:440.0].active = YES;

    _errorCode = [NSTextField labelWithString:@""];
    _errorCode.font = [NSFont monospacedSystemFontOfSize:10.0 weight:NSFontWeightRegular];
    _errorCode.textColor = NSColor.tertiaryLabelColor;
    _errorCode.alignment = NSTextAlignmentCenter;
    _errorCode.selectable = YES;
    _errorCode.maximumNumberOfLines = 1;

    _retry = [NSButton buttonWithTitle:@"Retry" target:self action:@selector(reload:)];
    _retry.bezelStyle = NSBezelStyleRounded;
    _retry.controlSize = NSControlSizeLarge;

    _openOnceBtn = [NSButton buttonWithTitle:@"Open Once" target:self action:@selector(openBlockedOnce:)];
    _openOnceBtn.bezelStyle = NSBezelStyleRounded;
    _openOnceBtn.controlSize = NSControlSizeLarge;
    _openOnceBtn.toolTip = @"Load this blocked URL once without the content blocker";

    _allowSiteBtn = [NSButton buttonWithTitle:@"Allow Site" target:self action:@selector(allowBlockedSite:)];
    _allowSiteBtn.bezelStyle = NSBezelStyleRounded;
    _allowSiteBtn.controlSize = NSControlSizeLarge;
    _allowSiteBtn.toolTip = @"Allow this site and reload";

    _allowCertBtn = [NSButton buttonWithTitle:@"Allow" target:self action:@selector(allowCert:)];
    _allowCertBtn.bezelStyle = NSBezelStyleRounded;
    _allowCertBtn.controlSize = NSControlSizeLarge;
    _allowCertBtn.toolTip = @"Accept this site’s certificate and reload";
    _allowCertBtn.hidden = YES;

    _errorActions = [NSStackView stackViewWithViews:@[_retry, _openOnceBtn, _allowSiteBtn, _allowCertBtn]];
    _errorActions.orientation = NSUserInterfaceLayoutOrientationHorizontal;
    _errorActions.alignment = NSLayoutAttributeCenterY;
    _errorActions.spacing = 8.0;

    _errorStack = [NSStackView stackViewWithViews:@[_errorIcon, _errorTitle, _errorReason, _errorURL, _errorCode, _errorActions]];
    _errorStack.orientation = NSUserInterfaceLayoutOrientationVertical;
    _errorStack.alignment = NSLayoutAttributeCenterX;
    _errorStack.spacing = 10.0;
    _errorStack.translatesAutoresizingMaskIntoConstraints = NO;
    [_errorView addSubview:_errorStack];
    [_clip addSubview:_errorView];
    [NSLayoutConstraint activateConstraints:@[
        [_errorView.centerXAnchor constraintEqualToAnchor:_clip.centerXAnchor],
        [_errorView.centerYAnchor constraintEqualToAnchor:_clip.centerYAnchor],
        [_errorView.leadingAnchor constraintGreaterThanOrEqualToAnchor:_clip.leadingAnchor constant:24.0],
        [_errorView.trailingAnchor constraintLessThanOrEqualToAnchor:_clip.trailingAnchor constant:-24.0],
        [_errorView.topAnchor constraintGreaterThanOrEqualToAnchor:_clip.topAnchor constant:24.0],
        [_errorView.bottomAnchor constraintLessThanOrEqualToAnchor:_clip.bottomAnchor constant:-24.0],
        [_errorStack.leadingAnchor constraintEqualToAnchor:_errorView.leadingAnchor constant:28.0],
        [_errorStack.trailingAnchor constraintEqualToAnchor:_errorView.trailingAnchor constant:-28.0],
        [_errorStack.topAnchor constraintEqualToAnchor:_errorView.topAnchor constant:26.0],
        [_errorStack.bottomAnchor constraintEqualToAnchor:_errorView.bottomAnchor constant:-26.0],
    ]];
    [self installMenu];
    [self installEditMenu];
    [self updateNavButtons];
    [NSWorkspace.sharedWorkspace.notificationCenter addObserver:self
        selector:@selector(refreshBackdrop:) name:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification object:nil];
    [NSWorkspace.sharedWorkspace.notificationCenter addObserver:self
        selector:@selector(handleSystemWake:) name:NSWorkspaceDidWakeNotification object:nil];
    // Preview-cache pressure valve: a critical memory warning drops every
    // sleep preview. Previews are optional eye-candy; a woken tab only
    // recaptures one when it sleeps again. The mask must be non-zero or
    // dispatch_source_create returns NULL.
    if (!_memorySource) {
        _memorySource = dispatch_source_create(DISPATCH_SOURCE_TYPE_MEMORYPRESSURE, 0,
            DISPATCH_MEMORYPRESSURE_NORMAL | DISPATCH_MEMORYPRESSURE_CRITICAL,
            dispatch_get_main_queue());
        if (_memorySource) {
            __weak FishPages *weakSelf = self;
            dispatch_source_t src = _memorySource;
            dispatch_source_set_event_handler(src, ^{
                FishPages *owner = weakSelf;
                if (!owner || owner.detached) return;
                dispatch_source_memorypressure_flags_t flags = dispatch_source_get_data(src);
                if ((flags & DISPATCH_MEMORYPRESSURE_CRITICAL) && owner.tabSnapshots.count) {
                    [owner.tabSnapshots removeAllObjects];
                    [owner.tabSnapshotURLs removeAllObjects];
                    [owner.tabSnapshotOrder removeAllObjects];
                    owner.tabSnapshotBytes = 0;
                }
            });
            dispatch_resume(src);
        }
    }
    NSWindow *window = root.window;
    if (window) {
        window.collectionBehavior |= NSWindowCollectionBehaviorFullScreenPrimary;
        NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
        [center addObserver:self selector:@selector(windowFrameChanged:) name:NSWindowDidResizeNotification object:window];
        [center addObserver:self selector:@selector(windowLiveResizeEnded:) name:NSWindowDidEndLiveResizeNotification object:window];
        [center addObserver:self selector:@selector(screenParametersChanged:) name:NSApplicationDidChangeScreenParametersNotification object:nil];
    }
    [self clampWindowToVisibleFrame:YES];
}

- (void)windowFrameChanged:(NSNotification *)note {
    (void)note;
    [self scheduleClampToVisibleFrame];
}

- (void)windowLiveResizeEnded:(NSNotification *)note {
    (void)note;
    [self scheduleClampToVisibleFrame];
}

- (void)screenParametersChanged:(NSNotification *)note {
    (void)note;
    [self clampWindowToVisibleFrame:YES];
}

// The resize notification lands mid-display-cycle: a synchronous setFrame
// here resizes the theme frame, marks the window as needing layout, and
// restarts the same flush. With the constraint engine also re-setting the
// frame the two ping-pong until AppKit's layout-count guard throws (the
// 0.3.0-beta.7 crash: layout count 94 against a limit of 92). Coalesce
// instead onto the next runloop turn so the flush finishes first; the
// clamp is idempotent and consecutive notifications fold into one pending
// clamp. Drag monitors and forceFull callers keep clamping synchronously.
- (void)scheduleClampToVisibleFrame {
    if (_detached || _clampPending) return;
    _clampPending = YES;
    _clampSchedules += 1;
    __weak FishPages *weakSelf = self;
    dispatch_async(dispatch_get_main_queue(), ^{
        FishPages *owner = weakSelf;
        if (!owner) return;
        [owner clampWindowToVisibleFrame:NO];
        owner->_clampPending = NO;
    });
}

// Zoom/maximize (and a frame restored from a larger display) must never
// leave the window larger than its screen's visible frame: the overflow
// strands the sidebar/shelf off-screen until a double-click zoom toggles
// it back. Size-clamp on every resize; fully re-home the origin on attach
// and screen changes. Fullscreen and miniaturized windows are untouched.
- (void)clampWindowToVisibleFrame:(BOOL)forceFull {
    if (_detached || _clampingWindow) return;
    NSWindow *window = _clip.window;
    if (!window || (window.styleMask & NSWindowStyleMaskFullScreen)) return;
    if (window.miniaturized) return;
    // Element fullscreen (video expand) must not be clamped back to the
    // visible frame while WebKit owns the presentation.
    if (_fullscreenCount > 0) return;
    NSScreen *screen = window.screen ?: NSScreen.mainScreen;
    if (!screen) return;
    NSRect visible = screen.visibleFrame;
    if (NSIsEmptyRect(visible)) return;
    NSRect frame = window.frame;
    CGFloat width = MIN(frame.size.width, visible.size.width);
    CGFloat height = MIN(frame.size.height, visible.size.height);
    BOOL intersects = NSIntersectsRect(frame, visible);
    BOOL sizeClamped = width < frame.size.width - 0.5 || height < frame.size.height - 0.5;
    if (!forceFull && !sizeClamped && intersects) return;
    NSRect next = frame;
    next.size.width = width;
    next.size.height = height;
    if (forceFull || sizeClamped || !intersects) {
        next.origin.x = MIN(MAX(next.origin.x, visible.origin.x), NSMaxX(visible) - width);
        next.origin.y = MIN(MAX(next.origin.y, visible.origin.y), NSMaxY(visible) - height);
    }
    if (NSEqualRects(next, frame)) return;
    _clampingWindow = YES;
    _clampsApplied += 1;
    [window setFrame:next display:NO];
    _clampingWindow = NO;
}

- (void)forgetTabSnapshot:(NSNumber *)key {
    NSImage *img = _tabSnapshots[key];
    if (img) {
        _tabSnapshotBytes -= MIN(_tabSnapshotBytes, fishTabSnapshotBytes(img));
        [_tabSnapshots removeObjectForKey:key];
    }
    [_tabSnapshotURLs removeObjectForKey:key];
    [_tabSnapshotOrder removeObject:key];
}

- (void)evictTabSnapshotsOverBudget {
    while (_tabSnapshots.count > 0 &&
           (_tabSnapshotBytes > fishTabSnapshotBudgetBytes ||
            _tabSnapshotOrder.count > (NSUInteger)fishTabSnapshotHardCap)) {
        NSNumber *old = _tabSnapshotOrder.firstObject;
        if (!old) break;
        [_tabSnapshotOrder removeObjectAtIndex:0];
        [self forgetTabSnapshot:old];
    }
}

// F18: the KVO context tokens for page metadata, fullscreenState and audio
// observations.
static const void *fishFullscreenContext = &fishFullscreenContext;
static const void *fishMetaContext = &fishMetaContext;
static const void *fishAudioContext = &fishAudioContext;

- (void)observePage:(FishPage *)page {
    if (!page || page.observed) return;
    [page addObserver:self forKeyPath:@"fullscreenState"
             options:NSKeyValueObservingOptionNew context:&fishFullscreenContext];
    [page addObserver:self forKeyPath:@"title"
             options:NSKeyValueObservingOptionNew context:&fishMetaContext];
    [page addObserver:self forKeyPath:@"URL"
             options:NSKeyValueObservingOptionNew context:&fishMetaContext];
    [page addObserver:self forKeyPath:@"loading"
             options:NSKeyValueObservingOptionNew context:&fishMetaContext];
    [page addObserver:self forKeyPath:@"canGoBack"
             options:NSKeyValueObservingOptionNew context:&fishMetaContext];
    [page addObserver:self forKeyPath:@"canGoForward"
             options:NSKeyValueObservingOptionNew context:&fishMetaContext];
    // WebKit's audibility state flips as media starts, pauses, mutes or
    // changes volume; observing it keeps the audio flag immediate instead
    // of waiting for the next poll tick.
    @try {
        [page addObserver:self forKeyPath:@"_isPlayingAudio"
                  options:NSKeyValueObservingOptionNew context:&fishAudioContext];
        page.audioObserved = YES;
    } @catch (NSException *e) {
        page.audioObserved = NO;
    }
    page.observed = YES;
}

- (void)unobservePage:(FishPage *)page {
    if (!page || !page.observed) return;
    [page removeObserver:self forKeyPath:@"fullscreenState"];
    [page removeObserver:self forKeyPath:@"title"];
    [page removeObserver:self forKeyPath:@"URL"];
    [page removeObserver:self forKeyPath:@"loading"];
    [page removeObserver:self forKeyPath:@"canGoBack"];
    [page removeObserver:self forKeyPath:@"canGoForward"];
    if (page.audioObserved) {
        @try { [page removeObserver:self forKeyPath:@"_isPlayingAudio" context:&fishAudioContext]; } @catch (NSException *e) { (void)e; }
        page.audioObserved = NO;
    }
    page.observed = NO;
}

- (void)removePage:(NSNumber *)key {
    FishPage *page = _pages[key];
    [_pages removeObjectForKey:key];
    [self unobservePage:page];
    [_audioPlaying removeObject:key];
    BOOL wasPriv = [_privateTabIDs containsObject:key];
    [_privateTabIDs removeObject:key];
    if (wasPriv && _privateTabIDs.count == 0) {
        _privateStore = WKWebsiteDataStore.nonPersistentDataStore;
        [self applyProxyToStore:_privateStore];
    }
    if (![_sleepingTabIDs containsObject:key]) {
        [_savedInteractionStates removeObjectForKey:key];
        [_savedSleepURLs removeObjectForKey:key];
        [_savedScrollPositions removeObjectForKey:key];
        [self forgetTabSnapshot:key];
        [_pendingInitialURLs removeObjectForKey:key];
    }
    _audioCount = (uint32_t)_audioPlaying.count;
    [self recountFullscreen];
    [self detachExtensionTab:key];
    [self closeDockedInspectorForPage:page];
    page.pending = nil;
    [self silenceAndStopWebView:page];
    [page removeFromSuperview];
}

- (void)observeValueForKeyPath:(NSString *)keyPath
                      ofObject:(id)object
                        change:(NSDictionary *)change
                       context:(void *)context {
    if (context == fishFullscreenContext) {
        [self recountFullscreen];
        [self wakeBlood];
        return;
    }
    if (context == fishAudioContext) {
        if ([object isKindOfClass:FishPage.class]) {
            FishPage *page = (FishPage *)object;
            NSNumber *key = nil;
            for (NSNumber *k in _pages.allKeys) {
                if (_pages[k] == page) { key = k; break; }
            }
            if (key) {
                BOOL playing = [change[NSKeyValueChangeNewKey] boolValue];
                if (playing) [self notePageAudible:page];
                BOOL was = [_audioPlaying containsObject:key];
                if (playing != was) {
                    if (playing) [_audioPlaying addObject:key];
                    else [_audioPlaying removeObject:key];
                    _audioCount = (uint32_t)_audioPlaying.count;
                    [self wakeBlood];
                }
            }
        }
        return;
    }
    if (context == fishMetaContext) {
        if ([object isKindOfClass:FishPage.class]) {
            FishPage *page = (FishPage *)object;
            [self notifyExtensionTabChanged:page];
            if (object == self.current) {
                if (!_address.currentEditor) _address.stringValue = [self displayURLStringForPage:page];
                [self updateSecurityBadgeForPage:page];
                [self updateNavButtons];
                [self updateStoreBannerForPage:page];
            }
        }
        [self wakeBlood];
        return;
    }
    [super observeValueForKeyPath:keyPath ofObject:object change:change context:context];
}

- (void)recountFullscreen {
    uint32_t count = 0;
    for (FishPage *page in _pages.allValues) {
        WKFullscreenState state = page.fullscreenState;
        if (state == WKFullscreenStateEnteringFullscreen ||
            state == WKFullscreenStateInFullscreen) count += 1;
    }
    _fullscreenCount = count;
}

- (void)pollPlaybackForKey:(NSNumber *)key {
    FishPage *page = _pages[key];
    if (!page) return;
    // A slow JS audibility eval must not overlap the next timer tick: skip
    // keys already in flight instead of stacking WebKit requests.
    if ([_playbackInFlight containsObject:key]) return;
    [_playbackInFlight addObject:key];
    __weak FishPages *weakSelf = self;
    __weak FishPage *weakPage = page;
    [self checkPageAudible:key page:page completion:^(BOOL playing) {
        void (^apply)(void) = ^{
            FishPages *owner = weakSelf;
            if (owner) [owner.playbackInFlight removeObject:key];
            if (!owner || owner.detached) return;
            if (owner.pages[key] != weakPage) return;
            const BOOL was = [owner.audioPlaying containsObject:key];
            if (playing) [owner notePageAudible:weakPage];
            if (playing == was) return;
            if (playing) [owner.audioPlaying addObject:key];
            else [owner.audioPlaying removeObject:key];
            owner.audioCount = (uint32_t)owner.audioPlaying.count;
            [owner wakeBlood];
        };
        if ([NSThread isMainThread]) apply();
        else dispatch_async(dispatch_get_main_queue(), apply);
    }];
}

- (void)pollPlayback {
    if (!_pages.count) return;
    _playbackTick += 1;
    BOOL inAppBundle = [NSBundle.mainBundle.bundlePath hasSuffix:@".app"];
    BOOL fullSweep = !inAppBundle || (_playbackTick % 3 == 0);
    for (NSNumber *key in _pages.allKeys) {
        FishPage *page = _pages[key];
        if (!page) continue;
        // Pages observing WebKit's native _isPlayingAudio KVO already deliver
        // immediate audio state transitions without periodic polling.
        if (page.audioObserved) continue;
        if (inAppBundle && fishIsInternalNewTabURL(page.URL)) continue;
        if (!fullSweep && key.unsignedIntValue != _selected && !page.isLoading && ![_audioPlaying containsObject:key]) {
            continue;
        }
        [self pollPlaybackForKey:key];
    }
}

// F19: the ported bramble_unlock.js body — bundled in a real window, read
// from the repo path when running bare like the probes.
+ (nullable NSString *)brambleUnlockBody {
    NSURL *url = [NSBundle.mainBundle URLForResource:@"bramble_unlock" withExtension:@"js"];
    if (!url) {
        url = [NSURL fileURLWithPath:@"resources/bramble_unlock.js"];
    }
    if (!url || ![[NSFileManager defaultManager] fileExistsAtPath:url.path]) return nil;
    return [NSString stringWithContentsOfURL:url encoding:NSUTF8StringEncoding error:nil];
}

// F19: NSH's bramble_unlock flow over the real Bramble popup — the first
// run waits for the user's trusted submit and seals the master password
// into the session slot; later runs auto-fill it and submit. The body
// compares location.href against `expected`, so the wait below holds
// until the popup document commits. WebKit loses the first completion of
// a fresh document, so the body call retries once — the same quirk the
// Swift host documents.
- (void)runBrambleCeremonyOverPopup:(WKWebView *)popup attempt:(NSUInteger)attempt {
    if (self.detached) return;
    if (!popup.URL) {
        if (attempt < 100) {
            __weak FishPages *weakSelf = self;
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.05 * NSEC_PER_SEC)),
                           dispatch_get_main_queue(), ^{
                [weakSelf runBrambleCeremonyOverPopup:popup attempt:attempt + 1];
            });
        }
        return;
    }
    NSString *body = [FishPages brambleUnlockBody];
    if (!body) return;
    NSString *expected = popup.URL.absoluteString;
    NSString *secret = self.brambleSecret ?: @"";
    __weak FishPages *weakSelf = self;
    [popup callAsyncJavaScript:body
                     arguments:@{ @"expected": expected, @"secret": secret }
                       inFrame:nil
                inContentWorld:WKContentWorld.pageWorld
             completionHandler:^(id value, NSError *error) {
        FishPages *owner = weakSelf;
        if (!owner || owner.detached) return;
        if ((error || !value) && attempt < 2) {
            [owner runBrambleBodyRetry:body popup:popup expected:expected attempt:attempt + 1];
            return;
        }
        [owner applyBrambleOutcome:[value isKindOfClass:NSString.class] ? value : @""];
    }];
}

- (void)runBrambleBodyRetry:(NSString *)body popup:(WKWebView *)popup
                   expected:(NSString *)expected attempt:(NSUInteger)attempt {
    NSString *secret = self.brambleSecret ?: @"";
    __weak FishPages *weakSelf = self;
    [popup callAsyncJavaScript:body
                     arguments:@{ @"expected": expected, @"secret": secret }
                       inFrame:nil
                inContentWorld:WKContentWorld.pageWorld
             completionHandler:^(id value, NSError *error) {
        FishPages *owner = weakSelf;
        if (!owner || owner.detached) return;
        [owner applyBrambleOutcome:[value isKindOfClass:NSString.class] ? value : @""];
    }];
}

- (void)applyBrambleOutcome:(NSString *)outcome {
    if ([outcome hasPrefix:@"enroll:"]) {
        self.brambleSecret = [outcome substringFromIndex:@"enroll:".length];
        self.brambleNote = @"enrolled";
    } else if ([outcome isEqualToString:@"unlocked"]) {
        self.brambleNote = @"unlocked";
    } else if ([outcome isEqualToString:@"rejected"]) {
        self.brambleNote = @"rejected";
    } else if (!self.brambleNote.length || [self.brambleNote isEqual:@"off"]) {
        self.brambleNote = @"gated";
    }
    [self wakeBlood];
}

static NSString *fishFixtureName(NSUInteger index) {
    if (index == 0) return @"Lagoon";
    if (index == 1) return @"Reef";
    return [NSString stringWithFormat:@"Tab %lu", (unsigned long)(index + 1)];
}

static NSString *fishFixtureColor(NSUInteger index) {
    static NSString *const colors[8] = {@"257179", @"9e4271", @"54683a", @"7d5a3c",
                                        @"4a5568", @"6b4a63", @"375a5f", @"7a4f2e"};
    return colors[index % 8];
}

// F10: per-profile omnibox history for this host — finished http(s)
// navigations recorded most-recent-first, one entry per URL, capped at 200;
// prefix completion offers at most eight matches (mirrors lab/History.swift).
static NSString *fishHistoryKey(BOOL persistent) {
    return persistent ? @"fishkit.history.persistent" : @"fishkit.history.ephemeral";
}

// F10: per-profile session record for this host: ordered URL strings (empty
// until a tab commits an http(s) URL), the selected slot index and the tab
// count. Value-only JSON in UserDefaults, written on every settled layout and
// finished navigation so a crash keeps the last known state.
static NSString *fishSessionKey(BOOL persistent) {
    return persistent ? @"fishkit.session.persistent" : @"fishkit.session.ephemeral";
}

// F12: page creation is split from the load decision so the extension
// registry can rebuild live pages when a context finishes loading late.
// Extension URLs need the context's own configuration — WebKit cancels a
// base-URL navigation in any other view — so extension pages are built
// over it and regular pages over the store + shield + controller config.
- (BOOL)isPagePrivate:(FishPage *)page {
    if (!page) return NO;
    if (page.isPrivateTab) return YES;
    for (NSNumber *key in _pages) {
        if (_pages[key] == page) {
            return [_privateTabIDs containsObject:key];
        }
    }
    return NO;
}

static NSString *fishStripNewlines(id val) {
    if (![val isKindOfClass:NSString.class]) return @"";
    NSString *s = (NSString *)val;
    s = [s stringByReplacingOccurrencesOfString:@"\r" withString:@""];
    s = [s stringByReplacingOccurrencesOfString:@"\n" withString:@""];
    return [s stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceCharacterSet];
}

- (void)handleNewTabScriptMessage:(WKScriptMessage *)message {
    if (_detached || !message || ![message.webView isKindOfClass:FishPage.class]) return;
    if (!message.frameInfo.isMainFrame) return;
    FishPage *page = (FishPage *)message.webView;
    if (page.extensionView || !fishIsInternalNewTabURL(message.frameInfo.request.URL) || !fishIsInternalNewTabURL(page.URL)) return;
    if (![message.body isKindOfClass:NSDictionary.class]) return;
    NSDictionary *body = (NSDictionary *)message.body;
    id rawAction = body[@"action"];
    if (![rawAction isKindOfClass:NSString.class]) return;
    NSString *action = (NSString *)rawAction;
    if ([action isEqualToString:@"ready"]) {
        [self pushNewTabStateToPage:page];
    } else if ([action isEqualToString:@"add"]) {
        if ([self isPagePrivate:page]) return;
        NSString *url = fishStripNewlines(body[@"url"]);
        NSString *title = fishStripNewlines(body[@"title"]);
        if (!url.length) return;
        [_pendingNewTabPinActions addObject:[NSString stringWithFormat:@"%@\n%@", url, title]];
        [self postCmd:FISH_CMD_NEWTAB_PIN_ADD arg:0];
    } else if ([action isEqualToString:@"remove"]) {
        if ([self isPagePrivate:page]) return;
        NSString *url = fishStripNewlines(body[@"url"]);
        if (!url.length) return;
        [_pendingNewTabPinActions addObject:url];
        [self postCmd:FISH_CMD_NEWTAB_PIN_REMOVE arg:0];
    } else if ([action isEqualToString:@"prefs"]) {
        NSUserDefaults *ud = fishDefaults();
        id photoVal = body[@"photoIdx"];
        id dimVal = body[@"dimMode"];
        if ([photoVal isKindOfClass:NSNumber.class]) {
            NSInteger p = [(NSNumber *)photoVal integerValue];
            [ud setInteger:(p < 0 ? 0 : p) forKey:@"fishkit.newtab.photoIdx"];
        }
        if ([dimVal isKindOfClass:NSNumber.class]) {
            NSInteger d = [(NSNumber *)dimVal integerValue];
            [ud setInteger:(d < 0 ? 0 : d % 3) forKey:@"fishkit.newtab.dimMode"];
        }
        [self pushNewTabStateToAllNewTabs];
    }
}

- (void)pushNewTabStateToPage:(FishPage *)page {
    if (_detached || !page || page.extensionView || !fishIsInternalNewTabURL(page.URL)) return;
    BOOL isPriv = [self isPagePrivate:page];
    NSUserDefaults *ud = fishDefaults();
    NSInteger photoIdx = [ud integerForKey:@"fishkit.newtab.photoIdx"];
    NSInteger dimMode = [ud integerForKey:@"fishkit.newtab.dimMode"];
    NSArray *pins = @[];
    if (_newTabPinsJSON.length) {
        NSData *data = [_newTabPinsJSON dataUsingEncoding:NSUTF8StringEncoding];
        id parsed = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
        if ([parsed isKindOfClass:NSDictionary.class] && [parsed[@"pins"] isKindOfClass:NSArray.class]) {
            pins = parsed[@"pins"];
        } else if ([parsed isKindOfClass:NSArray.class]) {
            pins = parsed;
        }
    }
    NSDictionary *payload = @{
        @"pins": pins,
        @"isPrivate": @(isPriv),
        @"photoIdx": @(photoIdx < 0 ? 0 : photoIdx),
        @"dimMode": @(dimMode < 0 ? 0 : dimMode % 3),
    };
    NSData *jsonData = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
    if (!jsonData) return;
    NSString *jsonStr = [[NSString alloc] initWithData:jsonData encoding:NSUTF8StringEncoding];
    if (!jsonStr.length) return;
    NSString *js = [NSString stringWithFormat:@"window.__surffishNewTabUpdate && window.__surffishNewTabUpdate(%@);", jsonStr];
    [page evaluateJavaScript:js completionHandler:nil];
}

- (void)pushNewTabStateToAllNewTabs {
    for (FishPage *page in _pages.allValues) {
        if (!page.extensionView && fishIsInternalNewTabURL(page.URL)) {
            [self pushNewTabStateToPage:page];
        }
    }
}

- (WKWebViewConfiguration *)configurationForExtension:(BOOL)extension privateTab:(BOOL)privateTab {
    if (extension) {
        WKWebViewConfiguration *configuration = _extContext.webViewConfiguration;
        if (configuration) {
            @try { [configuration.preferences setValue:@YES forKey:@"developerExtrasEnabled"]; } @catch (NSException *e) { (void)e; }
            fishEnableElementFullscreen(configuration);
            return configuration;
        }
    }
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    @try { [config.preferences setValue:@YES forKey:@"developerExtrasEnabled"]; } @catch (NSException *e) { (void)e; }
    fishEnableElementFullscreen(config);
    config.websiteDataStore = privateTab ? (_privateStore ?: WKWebsiteDataStore.nonPersistentDataStore) : _store;
    config.webExtensionController = privateTab ? nil : _extController;
    if (!extension) {
        config.applicationNameForUserAgent = fishSafariApplicationNameForUserAgent();
        if (_newTabBridge) {
            [config.userContentController addScriptMessageHandler:_newTabBridge name:@"surffishNewTab"];
        }
    }
    if (_readAloudBridge) {
        [config.userContentController addScriptMessageHandler:_readAloudBridge name:@"surffishReadAloud"];
    }
    [self applyShieldToController:config.userContentController
                        protected:_shield
                        extension:extension
                       privateTab:privateTab
                      userscripts:@[]];
    return config;
}

- (WKWebViewConfiguration *)configurationForExtension:(BOOL)extension {
    return [self configurationForExtension:extension privateTab:NO];
}

// The loaded context whose webkit-extension:// base owns `url`, if any.
// Extension pages (options, tabs.create targets) only commit inside a
// page built over that context's webViewConfiguration.
- (WKWebExtensionContext *)extensionContextForURL:(NSURL *)url {
    if (![url.scheme.lowercaseString isEqualToString:@"webkit-extension"]) return nil;
    for (WKWebExtensionContext *ctx in _extContexts) {
        if ([ctx.baseURL.host isEqualToString:url.host]) return ctx;
    }
    return [url.host isEqualToString:_extContext.baseURL.host] ? _extContext : nil;
}

- (FishPage *)makePage:(uint32_t)identity extension:(BOOL)extension {
    BOOL isPrivate = [_privateTabIDs containsObject:@(identity)];
    FishPage *page = [[FishPage alloc] initWithFrame:_clip.bounds configuration:[self configurationForExtension:extension privateTab:isPrivate]];
    fishApplyDarkWebViewDefaults(page);
    if (!extension) {
        page.appliedShieldInitialized = YES;
        page.appliedShieldRevision = _rules.revision;
        page.appliedScriptletRevision = _rules.scriptletRevision;
        page.appliedShieldProtected = _shield;
        // F21: userscripts attach on the first navigation (the page has no
        // committed URL yet); stamping revision 0 forces that first pass.
        page.appliedUserscriptRevision = _userscriptRevision;
        page.appliedUserscriptSig = [FishPages userscriptSignature:@[]];
    }
    page.extensionView = extension;
    page.isPrivateTab = isPrivate;
    page.downloadOwner = (id<FishDownloadStarting>)self;
    page.allowsBackForwardNavigationGestures = YES;
    page.allowsMagnification = YES;
    page.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    page.navigationDelegate = self;
    // F15: the media-capture permission prompt is a WKUIDelegate surface.
    page.UIDelegate = self;
    // F18: the web view's own fullscreenState is the documented
    // observation point (the SDK carries no WKFullScreenDelegate); WebKit
    // flips it when the page's video goes fullscreen.
    [self observePage:page];
    page.painted = NO;
    page.paintGeneration = 0;
    page.hidden = (identity != _selected);
    _pages[@(identity)] = page;
    [_clip addSubview:page];
    [self raiseOverlays];
    [self attachExtensionTab:page identity:identity];
    return page;
}

- (void)ensurePage:(uint32_t)identity atIndex:(NSUInteger)index {
    if (!identity || _pages[@(identity)]) return;
    // F12: an options request made with no live page latches onto the next
    // page this host ensures; the latched page is built over the context's
    // configuration so the options URL can commit.
    BOOL latched = NO;
    if (_extOptionsLatch) {
        _extOptionsLatch = NO;
        latched = _extContext.optionsPageURL != nil;
    }
    FishPage *page = [self makePage:identity extension:latched];
    if (identity == _selected && _wakeOverlay.hidden) {
        NSImage *snap = [self snapshotForTab:identity expectedURL:nil];
        [self showWakeOverlayForTab:identity delay:3.0 snapshot:snap];
    }
    if (latched) {
        page.intendedURL = _extContext.optionsPageURL;
        [page loadRequest:[NSURLRequest requestWithURL:page.intendedURL]];
        return;
    }
    id savedState = _savedInteractionStates[@(identity)];
    NSURL *savedURL = _savedSleepURLs[@(identity)];
    if (savedState != nil || savedURL != nil) {
        [_savedInteractionStates removeObjectForKey:@(identity)];
        [_savedSleepURLs removeObjectForKey:@(identity)];
        NSURL *pendingURL = _pendingInitialURLs[@(identity)];
        if (pendingURL != nil) [_pendingInitialURLs removeObjectForKey:@(identity)];
        NSURL *target = savedURL ?: pendingURL;
        if (savedState != nil) page.interactionState = savedState;
        NSValue *scrollVal = _savedScrollPositions[@(identity)];
        if (scrollVal) {
            [_savedScrollPositions removeObjectForKey:@(identity)];
            NSPoint pt = [scrollVal pointValue];
            page.restoreScrollX = pt.x;
            page.restoreScrollY = pt.y;
            page.restoreScrollPending = YES;
        }
        // interactionState alone does not reload a fresh WKWebView on current
        // WebKit; load the saved URL so waking a sleeping tab restores its
        // content instead of leaving a blank view.
        if (target && allowsHTTP(target)) {
            page.intendedURL = target;
            page.wakePreviewURL = target.absoluteString;
            if (_extLoading) {
                _pendingInitialURLs[@(identity)] = target;
                return;
            }
            [page loadRequest:[NSURLRequest requestWithURL:target]];
            return;
        }
    }
    NSURL *pendingURL = _pendingInitialURLs[@(identity)];
    if (pendingURL != nil) {
        [_pendingInitialURLs removeObjectForKey:@(identity)];
        WKWebExtensionContext *pendingExtCtx = [self extensionContextForURL:pendingURL];
        if (pendingExtCtx) {
            _extContext = pendingExtCtx;
            [self swapPage:identity toExtension:YES target:pendingURL];
            return;
        }
        if (allowsHTTP(pendingURL)) {
            page.intendedURL = pendingURL;
            if (_extLoading) {
                _pendingInitialURLs[@(identity)] = pendingURL;
                return;
            }
            [page loadRequest:[NSURLRequest requestWithURL:pendingURL]];
            return;
        }
    }
    // Restored extension pages (options/setup tabs from a prior session)
    // rebuild over their owning context instead of the fixture path.
    if (_restoreQueue.count) {
        NSURL *restored = [NSURL URLWithString:_restoreQueue.firstObject];
        WKWebExtensionContext *restoredCtx = [self extensionContextForURL:restored];
        if (restoredCtx) {
            _restoreQueue = [_restoreQueue subarrayWithRange:NSMakeRange(1, _restoreQueue.count - 1)];
            _extContext = restoredCtx;
            // The page above was built over the previous context's
            // configuration; rebuild it over the owning context.
            [self swapPage:identity toExtension:YES target:restored];
            return;
        }
    }
    // F10: a restored tab consumes its persisted URL before falling back to
    // the bundled fixture; non-http or empty entries keep the fixture.
    if (_restoreQueue.count) {
        NSString *next = _restoreQueue.firstObject;
        _restoreQueue = [_restoreQueue subarrayWithRange:NSMakeRange(1, _restoreQueue.count - 1)];
        NSURL *url = [NSURL URLWithString:next];
        if (url && allowsHTTP(url)) {
            page.intendedURL = url;
            if (_extLoading) {
                _pendingInitialURLs[@(identity)] = url;
                return;
            }
            [page loadRequest:[NSURLRequest requestWithURL:url]];
            return;
        }
    }
    static NSString *cachedNewTabHTML = nil;
    static dispatch_once_t newTabOnce;
    dispatch_once(&newTabOnce, ^{
        NSURL *newtab = [NSBundle.mainBundle URLForResource:@"newtab" withExtension:@"html"];
        if (newtab) {
            cachedNewTabHTML = [NSString stringWithContentsOfURL:newtab encoding:NSUTF8StringEncoding error:nil];
        }
    });
    if (cachedNewTabHTML.length) {
        page.fixture = cachedNewTabHTML;
        [page loadHTMLString:page.fixture baseURL:NSBundle.mainBundle.resourceURL];
        return;
    }
    NSURL *file = [NSBundle.mainBundle URLForResource:@"page" withExtension:@"html"];
    NSString *source = file ? [NSString stringWithContentsOfURL:file encoding:NSUTF8StringEncoding error:nil] : nil;
    source = [source stringByReplacingOccurrencesOfString:@"{{links}}" withString:@"<a href='#end'>Dive deeper ↓</a>"];
    source = [source stringByReplacingOccurrencesOfString:@"{{name}}" withString:fishFixtureName(index)];
    page.fixture = [source stringByReplacingOccurrencesOfString:@"{{color}}" withString:fishFixtureColor(index)] ?: @"Missing page.html";
    [page loadHTMLString:page.fixture baseURL:nil];
}

static NSComparisonResult fishRestackCompare(id a, id b, void *context) {
    NSMapTable *ranks = (__bridge NSMapTable *)context;
    return [[ranks objectForKey:a] compare:[ranks objectForKey:b]];
}

- (void)restackPagesInOrder:(const uint32_t *)order count:(uint32_t)count {
    // Key directly by view. Scanning all pages per subview and again per
    // comparison made restoring a tab quadratic in the number of live tabs.
    NSMapTable<NSView *, NSNumber *> *ranks = [NSMapTable strongToStrongObjectsMapTable];
    for (uint32_t i = 0; i < count; i++) {
        FishPage *page = _pages[@(order[i])];
        if (page) [ranks setObject:@(i) forKey:page];
    }
    BOOL already = YES;
    NSInteger lastPageRank = -1;
    NSUInteger nextOverlayRank = count;
    for (NSView *view in _clip.subviews) {
        NSNumber *rank = [ranks objectForKey:view];
        if (!rank) {
            [ranks setObject:@(nextOverlayRank++) forKey:view];
            continue;
        }
        if (rank.integerValue < lastPageRank) already = NO;
        lastPageRank = rank.integerValue;
    }
    if (already) return;
    [_clip sortSubviewsUsingFunction:fishRestackCompare context:(__bridge void *)ranks];
    [self raiseOverlays];
}

- (void)syncOrder:(const uint32_t *)order count:(uint32_t)count selected:(uint32_t)selected persistent:(BOOL)persistent
            known:(const uint32_t *)known knownCount:(uint32_t)knownCount {
    BOOL hadStore = _store != nil;
    BOOL switching = !_store || _store.isPersistent != persistent;
    // The outgoing profile's record must survive the wipe and store swap.
    if (switching && _orderList.count) [self saveSession:_store.isPersistent];
    // Detect an order change before overwriting, so subviews are re-stacked
    // only when the rail actually moved a tab.
    BOOL reordered = count != (uint32_t)_orderList.count;
    for (uint32_t i = 0; !reordered && i < count; i++) reordered = order[i] != _orderList[i].unsignedIntValue;
    if (reordered) {
        [_orderList removeAllObjects];
        for (uint32_t i = 0; i < count; i++) [_orderList addObject:@(order[i])];
    }
    // Closed-tab sweep: Blood passes the full tab list (sleeping included),
    // so a saved-sleep identity missing from it has left the store for good.
    // Drop the retained state instead of leaking previews, interaction states
    // and URLs for tabs that will never wake again. Selection alone leaves
    // this packed ID list intact, even when waking a sleeping tab.
    NSUInteger knownBytes = (NSUInteger)knownCount * sizeof(*known);
    if (known && _sleepingTabIDs.count && (!_lastSweptTabIDs || _lastSweptTabIDs.length != knownBytes ||
        (knownBytes && memcmp(_lastSweptTabIDs.bytes, known, knownBytes) != 0))) {
        _lastSweptTabIDs = [NSData dataWithBytes:known length:knownBytes];
        NSMutableSet<NSNumber *> *knownSet = [NSMutableSet setWithCapacity:knownCount];
        for (uint32_t i = 0; i < knownCount; i++) [knownSet addObject:@(known[i])];
        for (NSNumber *key in [_sleepingTabIDs allObjects]) {
            if ([knownSet containsObject:key]) continue;
            if (_pages[key]) {
                // The snapshot is still in flight. Sweep again after removal.
                _lastSweptTabIDs = nil;
                continue;
            }
            [_sleepingTabIDs removeObject:key];
            [_savedInteractionStates removeObjectForKey:key];
            [_savedSleepURLs removeObjectForKey:key];
            [_savedScrollPositions removeObjectForKey:key];
            [self forgetTabSnapshot:key];
            [_audioSleepAbortIDs removeObject:key];
            [_pendingInitialURLs removeObjectForKey:key];
        }
    }
    BOOL changed = _selected != selected || (selected && !self.current);
    FishPage *watchTargetOnSelect = nil;
    if (changed) {
        // The reader mirrors one page; switching tabs closes it.
        if (_readerOpen) [self closeReader];
        // Reading follows its page too.
        if (_readAloudActive) [self stopReadAloud];
        [_details close];
        [self closeSuggestions];
        // The docked inspector follows its tab: close the outgoing dock and
        // re-dock the incoming tab's inspector when the user left it open.
        [self redockInspectorFrom:_pages[@(_selected)] to:_pages[@(selected)]];
        if (_address.currentEditor) {
            [_clip.window makeFirstResponder:nil];
            [_address abortEditing];
        } else {
            [_clip.window makeFirstResponder:nil];
        }
        if (selected == 0) {
            [self hideWakeOverlayAnimated:NO];
        } else {
            FishPage *targetPage = _pages[@(selected)];
            BOOL targetAwake = targetPage != nil;
            BOOL targetLoading = targetAwake && targetPage.isLoading;
            if (targetAwake && !targetPage.painted && !targetLoading && !targetPage.intendedURL && fishIsInternalNewTabURL(targetPage.URL)) {
                targetPage.painted = YES;
            }
            BOOL targetPainted = targetAwake && targetPage.painted;
            if (targetPainted || targetPage.failure) {
                // A painted document is usable while subresources load.
                // Its paint watch may already have finished before selection.
                [self hideWakeOverlayAnimated:NO];
            } else {
                // Waking a sleeping tab or switching to an unpainted/loading
                // tab: use its cached sleep snapshot when waking, or the dark
                // placeholder until the event-driven paint watch resolves.
                NSImage *snap = nil;
                if (targetPage.wakePreviewURL.length) {
                    // A rapid switch away and back can land on the new view
                    // before it paints. Keep the same URL-checked preview.
                    snap = [self snapshotForTab:selected expectedURL:targetPage.wakePreviewURL];
                } else if (!targetAwake) {
                    NSString *expectedURL = _savedSleepURLs[@(selected)].absoluteString
                        ?: _pendingInitialURLs[@(selected)].absoluteString ?: @"";
                    snap = [self snapshotForTab:selected expectedURL:expectedURL];
                }
                [self showWakeOverlayForTab:selected delay:3.0 snapshot:snap];
                if (targetAwake && !targetPainted) {
                    watchTargetOnSelect = targetPage;
                }
            }
        }
    }
    if (reordered || switching || _pages.count != count) {
        NSSet *live = [NSSet setWithArray:_orderList];
        for (NSNumber *key in _pages.allKeys) {
            if (!switching && [live containsObject:key]) continue;
            if (!switching && ([_sleepingTabIDs containsObject:key] || [_audioSleepAbortIDs containsObject:key])) {
                _pages[key].hidden = YES;
                continue;
            }
            [self removePage:key];
        }
    }
    if (switching) {
        NSString *storeUUIDStr = fishIsDevProfile()
            ? @"8A1F4B2C-6E93-4D7A-91C4-2E5F8B3D7A62"
            : @"57326589-2196-4FC1-A8B3-47AF9650011B";
        NSUUID *uuid = [[NSUUID alloc] initWithUUIDString:storeUUIDStr];
        _store = persistent ? [WKWebsiteDataStore dataStoreForIdentifier:uuid] : WKWebsiteDataStore.nonPersistentDataStore;
        [self applyProxyToStore:_store];
        [self applyProxyToStore:_privateStore];
        // F12: a real profile switch (a store already existed) reloads the
        // fixture with a fresh identifier; the first store creation keeps
        // whatever load is already in flight.
        if (hadStore && _extController) [self loadExtensionFixture];
    }
    if (_selected != selected && _selected != 0) {
        FishPage *prevPage = _pages[@(_selected)];
        if (prevPage && !prevPage.audioObserved) {
            [self pollPlaybackForKey:@(_selected)];
        }
    }
    _selected = selected;
    // Do not create views during deletion, even if the user switches
    // profiles twice. On completion reconcile only the latest Blood IDs.
    if (_clearing) {
        [self saveSession:_store.isPersistent];
        [self syncExtensionSelection];
        [self refreshAndWake:NO];
        return;
    }
    // Start the foreground request before constructing background pinned
    // views. The legacy restore queue and extension latch consume rail order.
    if (selected && !_pages[@(selected)] && !_restoreQueue.count && !_extOptionsLatch &&
        _pendingInitialURLs[@(selected)]) {
        NSUInteger index = [_orderList indexOfObject:@(selected)];
        if (index != NSNotFound) [self ensurePage:selected atIndex:index];
    }
    for (uint32_t i = 0; i < count; i++) {
        NSNumber *ok = @(order[i]);
        [_sleepingTabIDs removeObject:ok];
        [_audioSleepAbortIDs removeObject:ok];
        [self ensurePage:order[i] atIndex:i];
    }
    // F13: the find query survives tab switches and re-runs on the new page.
    if (_findOpen && _findQuery.length) [self runFind:_findBackwards];
    if (reordered) {
        // Keep stacking in tab order; visibility alone selects the current page.
        // Reorder in place so the current WKWebView is never removed from the
        // hierarchy (which forces a white repaint on new-tab/close).
        [self restackPagesInOrder:order count:count];
        // F12: keep the extension window's tab order equal to the rail order
        // so index(in:) stays truthful for the worker.
        if (_extWindow) {
            NSMutableArray<FishExtensionTab *> *ordered = [NSMutableArray arrayWithCapacity:count];
            for (uint32_t i = 0; i < count; i++) {
                FishExtensionTab *tab = _extTabs[_orderList[i]];
                if (tab) [ordered addObject:tab];
            }
            _extWindow.tabs = ordered;
        }
    }
    [self applyShield];
    [self syncExtensionSelection];
    [self refreshAndWake:NO];
    if (watchTargetOnSelect && watchTargetOnSelect == self.current && !watchTargetOnSelect.painted) {
        [self startPaintWatchForPage:watchTargetOnSelect];
    }
    [self saveSession:_store.isPersistent];
    if (changed && self.current) [_clip.window makeFirstResponder:self.current.failure ? (NSResponder *)_retry : self.current];
}

// Field action entry point. AppKit sends this after every editing end,
// including a click-away resign; controlTextDidEndEditing: arms the suppress
// flag for non-submit endings so that dismissal never navigates/searches.
- (void)addressAction:(NSTextField *)sender {
    if (_suppressAddressAction) {
        _suppressAddressAction = NO;
        return;
    }
    [self navigate:sender];
}

- (void)navigate:(NSTextField *)sender {
    [self closeSuggestions];
    NSString *s = [sender.stringValue stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (s.length) {
        _pendingInput = [s copy];
        if ([self postCmd:FISH_CMD_NAVIGATE_INPUT arg:0]) {
            [_clip.window makeFirstResponder:self.current];
            return;
        }
        _pendingInput = nil;
    }
    NSURL *url = [NSURL URLWithString:[s containsString:@"://"] ? s : [@"https://" stringByAppendingString:s]];
    if (allowsHTTP(url) && ![s containsString:@"\\"] &&
        [s rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location == NSNotFound) {
        [self loadURL:url];
        [_clip.window makeFirstResponder:self.current];
    } else {
        sender.stringValue = [self displayURLStringForPage:self.current];
    }
}

// F12: an extension view only serves extension base-URL navigations;
// leaving one for an http(s) target swaps the view back to the regular
// configuration, which WebKit requires when navigating to and from
// extension URLs.
- (void)loadURL:(NSURL *)url {
    FishPage *page = self.current;
    if (!page) return;
    if ((page.extensionView || (!page.isPrivateTab && _extController && page.configuration.webExtensionController != _extController)) && allowsHTTP(url)) {
        [self swapPage:_selected toExtension:NO target:url];
        return;
    }
    page.intendedURL = url;
    [page loadRequest:[NSURLRequest requestWithURL:url]];
}

- (void)recordHistory:(NSURL *)url {
    if (!url.host.length || ![@[@"http", @"https"] containsObject:url.scheme.lowercaseString]) return;
    NSString *key = fishHistoryKey(_store.isPersistent);
    NSArray<NSString *> *stored = [fishDefaults() arrayForKey:key];
    NSMutableArray<NSString *> *entries = stored ? [stored mutableCopy] : [NSMutableArray array];
    [entries removeObject:url.absoluteString];
    [entries insertObject:url.absoluteString atIndex:0];
    if (entries.count > 200) [entries removeObjectsInRange:NSMakeRange(200, entries.count - 200)];
    [fishDefaults() setObject:entries forKey:key];
    [self saveSession:_store.isPersistent];
}

// F10: ordered URL strings in rail order plus the selected slot index.
// Uncommitted or non-http pages record an empty string; the restore side
// falls back to the bundled fixture for those.
- (NSDictionary<NSString *, id> *)sessionRecord {
    NSMutableArray<NSString *> *urls = [NSMutableArray arrayWithCapacity:_orderList.count];
    uint32_t selected = 0;
    for (NSNumber *key in _orderList) {
        if ([_privateTabIDs containsObject:key]) continue;
        FishPage *page = _pages[key];
        if (key.unsignedIntValue == _selected) {
            selected = (uint32_t)urls.count;
        }
        [urls addObject:page.URL && allowsHTTP(page.URL) ? page.URL.absoluteString : @""];
    }
    return @{ @"urls": urls, @"selected": @(selected) };
}

- (void)saveSession:(BOOL)persistent {
    if (_bloodManagedSession) return;
    NSDictionary<NSString *, id> *rec = [self sessionRecord];
    NSDictionary<NSString *, id> *prev = persistent ? _lastSavedSessionPersistent : _lastSavedSessionEphemeral;
    if (prev && [prev isEqualToDictionary:rec]) return;
    if (persistent) _lastSavedSessionPersistent = rec;
    else _lastSavedSessionEphemeral = rec;
    [fishDefaults() setObject:rec forKey:fishSessionKey(persistent)];
}

- (void)saveSessionURLs:(NSArray<NSString *> *)urls selected:(uint32_t)selected persistent:(BOOL)persistent {
    _bloodManagedSession = YES;
    NSDictionary<NSString *, id> *rec = @{ @"urls": urls ?: @[], @"selected": @(selected) };
    NSDictionary<NSString *, id> *prev = persistent ? _lastSavedSessionPersistent : _lastSavedSessionEphemeral;
    if (prev && [prev isEqualToDictionary:rec]) return;
    if (persistent) _lastSavedSessionPersistent = rec;
    else _lastSavedSessionEphemeral = rec;
    [fishDefaults() setObject:rec forKey:fishSessionKey(persistent)];
}

- (NSArray<NSString *> *)sessionURLs:(BOOL)persistent {
    NSDictionary *record = [fishDefaults() dictionaryForKey:fishSessionKey(persistent)];
    NSArray *urls = record[@"urls"];
    return [urls isKindOfClass:NSArray.class] ? urls : nil;
}

- (uint32_t)sessionSelected:(BOOL)persistent {
    NSDictionary *record = [fishDefaults() dictionaryForKey:fishSessionKey(persistent)];
    NSNumber *selected = record[@"selected"];
    return [selected isKindOfClass:NSNumber.class] ? selected.unsignedIntValue : 0;
}

- (void)refreshOmniboxDiskCaches {
    NSString *sup = fishSupportDirPath();
    if (!sup.length) return;
    NSFileManager *fm = NSFileManager.defaultManager;
    NSString *histPath = [sup stringByAppendingPathComponent:@"history.json"];
    NSDate *histMtime = [fm attributesOfItemAtPath:histPath error:nil][NSFileModificationDate];
    if (histMtime && (![_cachedDiskHistoryMtime isEqualToDate:histMtime] || !_cachedDiskHistory)) {
        NSData *d = [NSData dataWithContentsOfFile:histPath];
        id parsed = d.length ? [NSJSONSerialization JSONObjectWithData:d options:0 error:nil] : nil;
        NSMutableArray<NSDictionary<NSString *, NSString *> *> *list = [NSMutableArray array];
        NSArray *entries = [parsed isKindOfClass:NSDictionary.class] ? parsed[@"entries"] : nil;
        if ([entries isKindOfClass:NSArray.class]) {
            for (id item in entries) {
                if (![item isKindOfClass:NSDictionary.class]) continue;
                NSString *u = [item[@"url"] isKindOfClass:NSString.class] ? item[@"url"] : nil;
                NSString *t = [item[@"title"] isKindOfClass:NSString.class] ? item[@"title"] : @"";
                if (u.length) [list addObject:@{ @"url": u, @"title": t }];
            }
        }
        _cachedDiskHistory = list;
        _cachedDiskHistoryMtime = histMtime;
    }
    NSString *libPath = [sup stringByAppendingPathComponent:@"library.json"];
    NSDate *libMtime = [fm attributesOfItemAtPath:libPath error:nil][NSFileModificationDate];
    if (libMtime && (![_cachedDiskBookmarksMtime isEqualToDate:libMtime] || !_cachedDiskBookmarks)) {
        NSData *d = [NSData dataWithContentsOfFile:libPath];
        id parsed = d.length ? [NSJSONSerialization JSONObjectWithData:d options:0 error:nil] : nil;
        NSMutableArray<NSDictionary<NSString *, NSString *> *> *list = [NSMutableArray array];
        NSArray *bms = [parsed isKindOfClass:NSDictionary.class] ? parsed[@"bookmarks"] : nil;
        if ([bms isKindOfClass:NSArray.class]) {
            for (id item in bms) {
                if (![item isKindOfClass:NSDictionary.class]) continue;
                NSString *u = [item[@"url"] isKindOfClass:NSString.class] ? item[@"url"] : nil;
                NSString *t = [item[@"title"] isKindOfClass:NSString.class] ? item[@"title"] : @"";
                if (u.length) [list addObject:@{ @"url": u, @"title": t }];
            }
        }
        _cachedDiskBookmarks = list;
        _cachedDiskBookmarksMtime = libMtime;
    }
}

- (NSArray<NSDictionary<NSString *, id> *> *)buildOmniboxSuggestions:(NSString *)input {
    NSString *trimmed = [input stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (!trimmed.length) return @[];
    [self refreshOmniboxDiskCaches];

    NSMutableArray<NSDictionary<NSString *, id> *> *matches = [NSMutableArray array];
    NSMutableSet<NSString *> *seen = [NSMutableSet set];
    void (^consider)(NSString *, NSString *, NSString *, NSNumber *) =
    ^(NSString *urlStr, NSString *title, NSString *kind, NSNumber *tabID) {
        if (matches.count >= 7) return;
        if (!urlStr.length || [seen containsObject:urlStr]) return;
        NSURL *u = [NSURL URLWithString:urlStr];
        if (!u || !allowsHTTP(u)) return;
        NSString *normHost = fishNormalizedFaviconHost(u.host);
        NSString *host = normHost.length ? normHost : (u.host ?: @"");
        if (!fish_omnibox_matches(trimmed.UTF8String, (title ?: @"").UTF8String,
                                  urlStr.UTF8String, host.UTF8String)) {
            return;
        }
        [seen addObject:urlStr];
        NSString *displayTitle = title.length ? title : (host.length ? host : urlStr);
        NSMutableDictionary<NSString *, id> *item = [@{
            @"url": urlStr,
            @"title": displayTitle,
            @"subtitle": urlStr,
            @"kind": kind,
        } mutableCopy];
        if (tabID) item[@"tabID"] = tabID;
        [matches addObject:item];
    };

    // Electron ranking: bookmarks, then open tabs, then history (MRU).
    for (NSDictionary<NSString *, NSString *> *bm in _cachedDiskBookmarks) {
        consider(bm[@"url"], bm[@"title"], @"Bookmark", nil);
    }
    for (NSNumber *key in _orderList) {
        if (key.unsignedIntValue == _selected) continue;
        FishPage *p = _pages[key];
        if (!p || !p.URL || !allowsHTTP(p.URL)) continue;
        if ([self isPagePrivate:p]) continue;
        consider(p.URL.absoluteString, p.title, @"Tab", key);
    }
    for (NSDictionary<NSString *, NSString *> *he in _cachedDiskHistory) {
        consider(he[@"url"], he[@"title"], @"History", nil);
    }
    for (NSString *entry in (NSArray<NSString *> *)[fishDefaults() arrayForKey:fishHistoryKey(_store.isPersistent)]) {
        if ([entry isKindOfClass:NSString.class]) {
            consider(entry, @"", @"History", nil);
        }
    }

    NSString *q = trimmed.lowercaseString;
    if (![q hasPrefix:@"http://"] && ![q hasPrefix:@"https://"]) {
        [matches addObject:@{
            @"url": trimmed,
            @"title": [NSString stringWithFormat:@"Search for \"%@\"", trimmed],
            @"subtitle": @"Search",
            @"kind": @"Search",
        }];
    }
    return matches;
}

- (void)updateSuggestionHighlight {
    for (NSUInteger i = 0; i < _suggestRowButtons.count; i++) {
        NSButton *btn = _suggestRowButtons[i];
        BOOL sel = ((NSInteger)i == _suggestSelectedIndex);
        btn.layer.backgroundColor = sel
            ? [NSColor colorWithSRGBRed:0.494 green:0.910 blue:0.855 alpha:0.20].CGColor
            : NSColor.clearColor.CGColor;
    }
}

- (void)executeSuggestionAtIndex:(NSInteger)idx {
    if (idx < 0 || (NSUInteger)idx >= _suggestions.count) return;
    NSDictionary<NSString *, id> *item = _suggestions[(NSUInteger)idx];
    NSNumber *tabID = item[@"tabID"];
    NSString *choice = item[@"url"];
    [self closeSuggestions];
    if ([tabID isKindOfClass:NSNumber.class] && tabID.unsignedIntValue > 0) {
        [self postCmd:FISH_CMD_ACTIVATE_TAB_ID arg:(int64_t)tabID.unsignedIntValue];
        [_clip.window makeFirstResponder:self.current];
        return;
    }
    if (choice.length) {
        // Commit through the field editor as well so its stale selected
        // completion cannot overwrite the choice when editing ends.
        [self setOmniboxFieldText:choice selection:NSMakeRange(choice.length, 0)];
        [self navigate:_address];
    }
}

- (NSString *)omniboxInlineCandidateForURL:(NSString *)url typed:(NSString *)typed {
    if (!url.length || !typed.length) return nil;
    char buf[4096];
    size_t n = fish_omnibox_inline_candidate(url.UTF8String, typed.UTF8String, buf, sizeof buf);
    if (!n) return nil;
    return [[NSString alloc] initWithBytes:buf length:n encoding:NSUTF8StringEncoding];
}

- (void)setOmniboxFieldText:(NSString *)text selection:(NSRange)selection {
    if (!text) text = @"";
    _suppressOmniboxSuggest = YES;
    NSText *editor = _address.currentEditor;
    NSUndoManager *undo = editor.undoManager ?: _address.undoManager;
    BOOL undoWasEnabled = undo.undoRegistrationEnabled;
    if (undoWasEnabled) [undo disableUndoRegistration];
    @try {
        if (editor) {
            editor.string = text;
            NSRange clamped = selection;
            if (clamped.location > text.length) clamped.location = text.length;
            if (NSMaxRange(clamped) > text.length) clamped.length = text.length - clamped.location;
            editor.selectedRange = clamped;
            [editor scrollRangeToVisible:clamped];
        } else {
            _address.stringValue = text;
        }
    } @catch (NSException *e) {
        (void)e;
        _address.stringValue = text;
    }
    if (undoWasEnabled) [undo enableUndoRegistration];
    _suppressOmniboxSuggest = NO;
}

- (void)revertOmniboxCompletion {
    if (!_omniboxCompletionActive) return;
    NSString *typed = _omniboxTypedText ?: @"";
    _omniboxCompletionActive = NO;
    [self setOmniboxFieldText:typed selection:NSMakeRange(typed.length, 0)];
}

- (void)applySuggestionPreview {
    if (_suggestSelectedIndex < 0 || (NSUInteger)_suggestSelectedIndex >= _suggestions.count) {
        [self revertOmniboxCompletion];
        return;
    }
    NSDictionary<NSString *, id> *item = _suggestions[(NSUInteger)_suggestSelectedIndex];
    NSString *kind = item[@"kind"] ?: @"";
    NSString *typed = _omniboxTypedText ?: @"";
    if ([kind isEqualToString:@"Search"]) {
        [self setOmniboxFieldText:typed selection:NSMakeRange(typed.length, 0)];
        _omniboxCompletionActive = NO;
        return;
    }
    NSString *url = item[@"url"] ?: @"";
    if (!url.length) {
        [self revertOmniboxCompletion];
        return;
    }
    // Arrow-to-fill (Electron): put the suggestion's real URL in the bar with
    // the caret at the end so the completed text can be edited or deleted.
    if (_suggestUserSelected) {
        [self setOmniboxFieldText:url selection:NSMakeRange(url.length, 0)];
        _omniboxCompletionActive = YES;
        return;
    }
    NSString *candidate = [self omniboxInlineCandidateForURL:url typed:typed];
    if (candidate.length > typed.length) {
        [self setOmniboxFieldText:candidate selection:NSMakeRange(typed.length, candidate.length - typed.length)];
        _omniboxCompletionActive = YES;
        return;
    }
    [self revertOmniboxCompletion];
}

- (void)updateOmniboxSuggestionsForTyped:(NSString *)typed {
    _omniboxTypedText = [typed copy];
    _omniboxCompletionActive = NO;

    NSArray<NSDictionary<NSString *, id> *> *matches = [self buildOmniboxSuggestions:typed];
    if (!matches.count || !_address.window) {
        [self closeSuggestions];
        return;
    }

    _suggestions = [matches copy];
    _suggestSelectedIndex = 0;
    _suggestUserSelected = NO;
    [_suggestRowButtons removeAllObjects];

    NSStackView *stack = [NSStackView new];
    stack.orientation = NSUserInterfaceLayoutOrientationVertical;
    stack.alignment = NSLayoutAttributeLeading;
    stack.spacing = 2;
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    CGFloat width = MAX(420.0, (_addressBox ?: _address).bounds.size.width);
    CGFloat rowH = 40.0;
    for (NSUInteger i = 0; i < matches.count; i++) {
        NSDictionary *m = matches[i];
        NSString *title = m[@"title"] ?: @"";
        NSString *urlText = m[@"url"] ?: @"";
        NSString *kind = m[@"kind"] ?: @"";
        NSString *badge = [kind isEqualToString:@"Tab"] ? @"Switch to Tab"
            : [kind isEqualToString:@"Bookmark"] ? @"Bookmark"
            : [kind isEqualToString:@"Search"] ? @"Search" : @"";
        // Only plain history entries are removable from the omnibox; open
        // tabs, bookmarks and the search row keep their own actions.
        BOOL canDelete = [kind isEqualToString:@"History"];

        NSButton *row = [NSButton buttonWithTitle:@"" target:self action:@selector(chooseSuggestion:)];
        row.tag = (NSInteger)i;
        row.bordered = NO;
        row.wantsLayer = YES;
        row.layer.cornerRadius = 6.0;
        row.layer.backgroundColor = NSColor.clearColor.CGColor;
        row.translatesAutoresizingMaskIntoConstraints = NO;
        [row.widthAnchor constraintEqualToConstant:width - 16].active = YES;
        [row.heightAnchor constraintEqualToConstant:rowH].active = YES;

        NSString *sym = [kind isEqualToString:@"Tab"] ? @"rectangle.stack"
            : [kind isEqualToString:@"Bookmark"] ? @"star.fill"
            : [kind isEqualToString:@"Search"] ? @"magnifyingglass" : @"clock";
        NSImageView *iv = [NSImageView new];
        iv.translatesAutoresizingMaskIntoConstraints = NO;
        NSImage *img = [NSImage imageWithSystemSymbolName:sym accessibilityDescription:kind];
        iv.image = img;
        iv.contentTintColor = [kind isEqualToString:@"Bookmark"]
            ? [NSColor colorWithSRGBRed:0.494 green:0.910 blue:0.855 alpha:0.92]
            : [NSColor colorWithSRGBRed:0.82 green:0.88 blue:0.95 alpha:0.62];

        NSTextField *tLbl = [NSTextField labelWithString:title];
        tLbl.font = [NSFont systemFontOfSize:12.5 weight:NSFontWeightMedium];
        tLbl.textColor = [NSColor colorWithSRGBRed:0.95 green:0.97 blue:1.0 alpha:0.96];
        tLbl.lineBreakMode = NSLineBreakByTruncatingTail;
        tLbl.translatesAutoresizingMaskIntoConstraints = NO;
        [tLbl setContentCompressionResistancePriority:250 forOrientation:NSLayoutConstraintOrientationHorizontal];

        NSTextField *uLbl = [NSTextField labelWithString:urlText];
        uLbl.font = [NSFont systemFontOfSize:11.0 weight:NSFontWeightRegular];
        uLbl.textColor = [NSColor colorWithSRGBRed:0.86 green:0.91 blue:0.96 alpha:0.86];
        uLbl.lineBreakMode = NSLineBreakByTruncatingTail;
        uLbl.translatesAutoresizingMaskIntoConstraints = NO;
        [uLbl setContentCompressionResistancePriority:250 forOrientation:NSLayoutConstraintOrientationHorizontal];

        FishSuggestionDeleteButton *delBtn = nil;
        if (canDelete) {
            delBtn = [FishSuggestionDeleteButton buttonWithImage:
                [NSImage imageWithSystemSymbolName:@"xmark" accessibilityDescription:@"Remove from history"]
                                                          target:self
                                                          action:@selector(deleteSuggestion:)];
            delBtn.suggestionURL = urlText;
            delBtn.bordered = NO;
            delBtn.toolTip = @"Remove from History";
            delBtn.contentTintColor = [NSColor colorWithSRGBRed:0.80 green:0.86 blue:0.93 alpha:0.62];
            delBtn.symbolConfiguration = [NSImageSymbolConfiguration configurationWithPointSize:10.0
                                                                                          weight:NSFontWeightSemibold];
            delBtn.translatesAutoresizingMaskIntoConstraints = NO;
            // Keep the X above the row button's cell tracking.
            [delBtn setButtonType:NSButtonTypeMomentaryChange];
        }

        [row addSubview:iv];
        [row addSubview:tLbl];
        [row addSubview:uLbl];
        if (delBtn) [row addSubview:delBtn];

        NSMutableArray<NSLayoutConstraint *> *constraints = [NSMutableArray arrayWithArray:@[
            [iv.leadingAnchor constraintEqualToAnchor:row.leadingAnchor constant:8],
            [iv.centerYAnchor constraintEqualToAnchor:row.centerYAnchor],
            [iv.widthAnchor constraintEqualToConstant:13],
            [iv.heightAnchor constraintEqualToConstant:13],
            [tLbl.leadingAnchor constraintEqualToAnchor:iv.trailingAnchor constant:8],
            [tLbl.topAnchor constraintEqualToAnchor:row.topAnchor constant:5],
            [uLbl.leadingAnchor constraintEqualToAnchor:tLbl.leadingAnchor],
            [uLbl.topAnchor constraintEqualToAnchor:tLbl.bottomAnchor constant:1],
        ]];

        if (badge.length) {
            NSTextField *bLbl = [NSTextField labelWithString:badge];
            bLbl.font = [NSFont systemFontOfSize:11.0 weight:NSFontWeightRegular];
            bLbl.textColor = [kind isEqualToString:@"Tab"]
                ? [NSColor colorWithSRGBRed:0.494 green:0.910 blue:0.855 alpha:0.90]
                : [NSColor colorWithSRGBRed:0.78 green:0.84 blue:0.90 alpha:0.55];
            bLbl.lineBreakMode = NSLineBreakByTruncatingTail;
            bLbl.translatesAutoresizingMaskIntoConstraints = NO;
            [bLbl setContentHuggingPriority:750 forOrientation:NSLayoutConstraintOrientationHorizontal];
            [bLbl setContentCompressionResistancePriority:750 forOrientation:NSLayoutConstraintOrientationHorizontal];
            [row addSubview:bLbl];
            [constraints addObjectsFromArray:@[
                [bLbl.trailingAnchor constraintEqualToAnchor:row.trailingAnchor constant:-8],
                [bLbl.centerYAnchor constraintEqualToAnchor:row.centerYAnchor],
                [tLbl.trailingAnchor constraintLessThanOrEqualToAnchor:bLbl.leadingAnchor constant:-8],
                [uLbl.trailingAnchor constraintLessThanOrEqualToAnchor:bLbl.leadingAnchor constant:-8],
            ]];
        } else if (delBtn) {
            [constraints addObjectsFromArray:@[
                [delBtn.trailingAnchor constraintEqualToAnchor:row.trailingAnchor constant:-8],
                [delBtn.centerYAnchor constraintEqualToAnchor:row.centerYAnchor],
                [delBtn.widthAnchor constraintEqualToConstant:20],
                [delBtn.heightAnchor constraintEqualToConstant:20],
                [tLbl.trailingAnchor constraintLessThanOrEqualToAnchor:delBtn.leadingAnchor constant:-6],
                [uLbl.trailingAnchor constraintLessThanOrEqualToAnchor:delBtn.leadingAnchor constant:-6],
            ]];
        } else {
            [constraints addObjectsFromArray:@[
                [tLbl.trailingAnchor constraintLessThanOrEqualToAnchor:row.trailingAnchor constant:-8],
                [uLbl.trailingAnchor constraintLessThanOrEqualToAnchor:row.trailingAnchor constant:-8],
            ]];
        }
        [NSLayoutConstraint activateConstraints:constraints];
        [_suggestRowButtons addObject:row];
        [stack addArrangedSubview:row];
    }
    CGFloat height = 12 + matches.count * rowH + (matches.count > 0 ? (matches.count - 1) * 2 : 0);
    NSVisualEffectView *root = [[NSVisualEffectView alloc] initWithFrame:NSMakeRect(0, 0, width, height)];
    root.material = NSVisualEffectMaterialPopover;
    root.blendingMode = NSVisualEffectBlendingModeBehindWindow;
    root.state = NSVisualEffectStateActive;
    root.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    [root addSubview:stack];
    [NSLayoutConstraint activateConstraints:@[
        [stack.topAnchor constraintEqualToAnchor:root.topAnchor constant:6],
        [stack.bottomAnchor constraintEqualToAnchor:root.bottomAnchor constant:-6],
        [stack.leadingAnchor constraintEqualToAnchor:root.leadingAnchor constant:8],
        [stack.trailingAnchor constraintEqualToAnchor:root.trailingAnchor constant:-8]
    ]];
    NSViewController *controller = [NSViewController new];
    controller.view = root;
    if (!_suggestPopover) {
        _suggestPopover = [NSPopover new];
        _suggestPopover.behavior = NSPopoverBehaviorApplicationDefined;
        _suggestPopover.animates = NO;
        _suggestPopover.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    }
    _suggestPopover.contentViewController = controller;
    _suggestPopover.contentSize = NSMakeSize(width, height);
    if (!_suggestPopover.isShown) {
        NSView *anchorView = _addressBox ?: _address;
        [_suggestPopover showRelativeToRect:anchorView.bounds ofView:anchorView preferredEdge:NSRectEdgeMinY];
    }
    [self updateSuggestionHighlight];
    if (!_omniboxHoldTyped) [self applySuggestionPreview];
}

- (void)setOmniboxTypedTextAndRebuild:(NSString *)typed {
    if (!typed) typed = @"";
    [self setOmniboxFieldText:typed selection:NSMakeRange(typed.length, 0)];
    [self updateOmniboxSuggestionsForTyped:typed];
}

- (void)markOmniboxDeletion {
    _omniboxHoldTyped = YES;
    _omniboxDeletionPending = YES;
}

- (BOOL)omniboxCurrentEventIsDeletion {
    NSEvent *event = NSApp.currentEvent;
    if (event.type != NSEventTypeKeyDown) return NO;
    NSEventModifierFlags flags = event.modifierFlags;
    if ((flags & NSEventModifierFlagCommand) &&
        [[event.charactersIgnoringModifiers lowercaseString] isEqualToString:@"x"]) {
        return YES;
    }
    unsigned short code = event.keyCode;
    return code == 51 || code == 117; // Delete / Forward Delete
}

- (void)controlTextDidChange:(NSNotification *)note {
    if (note.object != _address) return;
    if (_suppressOmniboxSuggest) return;
    NSString *typed = _address.stringValue ?: @"";
    BOOL deletion = _omniboxDeletionPending || [self omniboxCurrentEventIsDeletion];
    _omniboxDeletionPending = NO;
    _omniboxLastFieldText = [typed copy];
    // Deletion refreshes the suggestion list but leaves the field text alone.
    // Inline completion resumes on the next inserted character.
    _omniboxHoldTyped = !fish_omnibox_allow_inline_completion(deletion ? 1 : 0);
    [self updateOmniboxSuggestionsForTyped:typed];
}

- (void)installEditMenu {
    if (!NSApp) return;
    if (!NSApp.mainMenu) NSApp.mainMenu = [NSMenu new];
    if ([NSApp.mainMenu itemWithTitle:@"Edit"]) return;
    NSMenuItem *editItem = [NSApp.mainMenu addItemWithTitle:@"Edit" action:nil keyEquivalent:@""];
    NSMenu *edit = [[NSMenu alloc] initWithTitle:@"Edit"];
    editItem.submenu = edit;
    [edit addItemWithTitle:@"Undo" action:@selector(undo:) keyEquivalent:@"z"];
    NSMenuItem *redo = [edit addItemWithTitle:@"Redo" action:@selector(redo:) keyEquivalent:@"Z"];
    redo.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    [edit addItem:NSMenuItem.separatorItem];
    [edit addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
    [edit addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
    [edit addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
    [edit addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
}

- (BOOL)omniboxHandleUndoRedo:(BOOL)redo textView:(NSTextView *)textView {
    @try {
        if (!redo && (_omniboxCompletionActive || _suggestUserSelected)) {
            NSString *typed = _omniboxTypedText ?: @"";
            _suggestUserSelected = NO;
            _suggestSelectedIndex = _suggestions.count ? 0 : -1;
            _omniboxHoldTyped = YES;
            [self setOmniboxFieldText:typed selection:NSMakeRange(typed.length, 0)];
            _omniboxCompletionActive = NO;
            [self updateSuggestionHighlight];
            return YES;
        }
        NSUndoManager *undo = textView.undoManager ?: _address.undoManager;
        if (!undo) return YES;
        if (redo) {
            if (undo.canRedo) [undo redo];
        } else if (undo.canUndo) {
            [undo undo];
        }
        NSString *now = textView.string ?: (_address.stringValue ?: @"");
        if (now.length > 4096) now = [now substringToIndex:4096];
        [self updateOmniboxSuggestionsForTyped:now];
        return YES;
    } @catch (NSException *e) {
        (void)e;
        return YES;
    }
}

- (BOOL)omniboxDeleteWordBackward:(NSTextView *)textView {
    NSString *text = textView.string ?: @"";
    NSRange sel = textView.selectedRange;
    if (sel.length > 0) {
        if (_omniboxCompletionActive) {
            char restored[4096];
            size_t caret = 0;
            if (fish_omnibox_backspace_completion(text.UTF8String, sel.location, sel.length,
                                                  (_omniboxTypedText ?: @"").UTF8String, 1,
                                                  restored, sizeof restored, &caret)) {
                NSString *typed = [NSString stringWithUTF8String:restored] ?: @"";
                [self markOmniboxDeletion];
                [self setOmniboxTypedTextAndRebuild:typed];
                _omniboxDeletionPending = NO;
                return YES;
            }
        }
        [self markOmniboxDeletion];
        return NO;
    }
    const char *utf8 = text.UTF8String ?: "";
    size_t start = fish_omnibox_word_start(utf8, sel.location);
    if (start >= sel.location) return sel.location == 0;
    NSString *next = [text stringByReplacingCharactersInRange:NSMakeRange(start, sel.location - start) withString:@""];
    [self markOmniboxDeletion];
    [self setOmniboxTypedTextAndRebuild:next];
    _omniboxDeletionPending = NO;
    return YES;
}

- (void)omniboxMoveSuggestion:(NSInteger)direction {
    NSInteger count = (NSInteger)_suggestions.count;
    if (count <= 0) return;
    NSInteger current = _suggestUserSelected ? _suggestSelectedIndex : -1;
    NSInteger next;
    if (direction > 0) next = current >= count - 1 ? -1 : current + 1;
    else next = current <= 0 ? (current == -1 ? count - 1 : -1) : current - 1;
    if (next < 0) {
        _suggestUserSelected = NO;
        _suggestSelectedIndex = 0;
        NSString *typed = _omniboxTypedText ?: @"";
        [self setOmniboxFieldText:typed selection:NSMakeRange(typed.length, 0)];
        _omniboxCompletionActive = NO;
        [self updateSuggestionHighlight];
        [self applySuggestionPreview];
        return;
    }
    _suggestSelectedIndex = next;
    _suggestUserSelected = YES;
    [self updateSuggestionHighlight];
    [self applySuggestionPreview];
}

- (BOOL)control:(NSControl *)control textView:(NSTextView *)textView doCommandBySelector:(SEL)commandSelector {
    if (control != _address) return NO;
    if (commandSelector == @selector(undo:)) {
        return [self omniboxHandleUndoRedo:NO textView:textView];
    }
    if (commandSelector == @selector(redo:)) {
        return [self omniboxHandleUndoRedo:YES textView:textView];
    }
    if (commandSelector == @selector(moveDown:)) {
        if (!_suggestions.count) return NO;
        [self omniboxMoveSuggestion:1];
        return YES;
    }
    if (commandSelector == @selector(moveUp:)) {
        if (!_suggestions.count) return NO;
        [self omniboxMoveSuggestion:-1];
        return YES;
    }
    if (commandSelector == @selector(insertTab:)) {
        if (!_suggestions.count) return NO;
        [self omniboxMoveSuggestion:1];
        return YES;
    }
    if (commandSelector == @selector(insertNewline:)) {
        if (_suggestPopover.isShown && _suggestUserSelected && _suggestSelectedIndex >= 0 && (NSUInteger)_suggestSelectedIndex < _suggestions.count) {
            [self executeSuggestionAtIndex:_suggestSelectedIndex];
            return YES;
        }
        return NO;
    }
    if (commandSelector == @selector(cancelOperation:)) {
        if (_suggestUserSelected) {
            NSString *typed = _omniboxTypedText ?: @"";
            _suggestUserSelected = NO;
            _suggestSelectedIndex = 0;
            _omniboxHoldTyped = YES;
            [self setOmniboxFieldText:typed selection:NSMakeRange(typed.length, 0)];
            _omniboxCompletionActive = NO;
            [self updateSuggestionHighlight];
            return YES;
        }
        if (_suggestPopover.isShown || _omniboxCompletionActive) {
            [self revertOmniboxCompletion];
            [self closeSuggestions];
            return YES;
        }
        return NO;
    }
    if (commandSelector == @selector(deleteBackward:) || commandSelector == @selector(deleteForward:)) {
        NSRange sel = textView.selectedRange;
        char restored[4096];
        size_t caret = 0;
        if (fish_omnibox_backspace_completion((textView.string ?: @"").UTF8String, sel.location, sel.length,
                                              (_omniboxTypedText ?: @"").UTF8String,
                                              _omniboxCompletionActive ? 1 : 0,
                                              restored, sizeof restored, &caret)) {
            NSString *typed = [NSString stringWithUTF8String:restored] ?: @"";
            [self markOmniboxDeletion];
            _omniboxCompletionActive = NO;
            [self setOmniboxTypedTextAndRebuild:typed];
            _omniboxDeletionPending = NO;
            return YES;
        }
        // The field will delete one character; do not inline-complete afterward.
        [self markOmniboxDeletion];
        return NO;
    }
    if (commandSelector == @selector(deleteWordBackward:) ||
        commandSelector == @selector(deleteWordForward:)) {
        if (commandSelector == @selector(deleteWordBackward:)) {
            return [self omniboxDeleteWordBackward:textView];
        }
        [self markOmniboxDeletion];
        return NO;
    }
    if (commandSelector == @selector(deleteToBeginningOfLine:) ||
        commandSelector == @selector(deleteToEndOfLine:)) {
        if (commandSelector == @selector(deleteToBeginningOfLine:) &&
            (_omniboxCompletionActive || textView.string.length)) {
            [self markOmniboxDeletion];
            [self setOmniboxTypedTextAndRebuild:@""];
            _omniboxDeletionPending = NO;
            return YES;
        }
        [self markOmniboxDeletion];
        return NO;
    }
    if (commandSelector == @selector(cut:)) {
        [self markOmniboxDeletion];
        return NO;
    }
    return NO;
}

- (void)controlTextDidBeginEditing:(NSNotification *)note {
    if (note.object == _address) {
        _suppressAddressAction = NO;
        _omniboxTypedText = [_address.stringValue copy];
        _omniboxCompletionActive = NO;
        _omniboxHoldTyped = NO;
        _omniboxDeletionPending = NO;
        _omniboxLastFieldText = [_address.stringValue copy];
        NSTextView *editor = (NSTextView *)_address.currentEditor;
        if ([editor isKindOfClass:NSTextView.class]) {
            editor.allowsUndo = YES;
        }
        [self installEditMenu];
        [self updateAddressFocusRing:YES];
    }
}

- (void)controlTextDidEndEditing:(NSNotification *)note {
    if (note.object != _address) return;
    [self updateAddressFocusRing:NO];

    // AppKit reports how the editing session ended. Return is an explicit
    // submit: preserve the inline-completed text so the action sent right
    // after this delegate reads exactly what the bar showed. Every other end
    // (clicking the page, focus moving elsewhere, abort) is a dismissal and
    // must not navigate or search.
    NSInteger movement = [note.userInfo[@"NSTextMovement"] integerValue];
    if (movement == NSReturnTextMovement) {
        _suppressAddressAction = NO;
        [self closeSuggestions];
        return;
    }

    // The action AppKit sends after this callback must be ignored.
    _suppressAddressAction = YES;
    [self revertOmniboxCompletion];
    [self closeSuggestions];

    NSString *trimmed = [_address.stringValue stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    BOOL isFile = [trimmed.lowercaseString hasPrefix:@"file:"];
    // A plain focus loss (click on the page) abandons the edit entirely, so
    // restore the loaded page's URL instead of leaving a stale query/preview.
    BOOL abandonedByFocusLoss = (movement == NSOtherTextMovement);
    if (!_pendingInput && (!trimmed.length || isFile || abandonedByFocusLoss)) {
        _address.stringValue = [self displayURLStringForPage:self.current];
    }
}

// Removes one history suggestion from every local source the omnibox merges
// (native defaults fallback + Blood's history.json disk cache), asks Blood to
// drop it from the canonical store, then rebuilds the open popover in place.
- (void)deleteOmniboxHistoryURL:(NSString *)url {
    if (!url.length) return;

    NSString *defaultsKey = fishHistoryKey(_store.isPersistent);
    NSArray *stored = [fishDefaults() arrayForKey:defaultsKey];
    if ([stored isKindOfClass:NSArray.class]) {
        NSMutableArray *kept = [NSMutableArray arrayWithCapacity:stored.count];
        for (id entry in stored) {
            if ([entry isKindOfClass:NSString.class] && ![(NSString *)entry isEqualToString:url]) {
                [kept addObject:entry];
            }
        }
        [fishDefaults() setObject:kept forKey:defaultsKey];
    }

    if ([_cachedDiskHistory isKindOfClass:NSArray.class]) {
        NSMutableArray<NSDictionary<NSString *, NSString *> *> *keptDisk =
            [NSMutableArray arrayWithCapacity:_cachedDiskHistory.count];
        for (NSDictionary<NSString *, NSString *> *entry in _cachedDiskHistory) {
            if (![entry[@"url"] isEqualToString:url]) [keptDisk addObject:entry];
        }
        _cachedDiskHistory = keptDisk;
    }

    // Blood owns history.json; the command removes the entry in its store and
    // force-flushes so the file watcher cannot resurrect the deleted row.
    [_pendingHistoryDeletes addObject:url];
    if (![self postCmd:FISH_CMD_DELETE_HISTORY_URL arg:0]) [_pendingHistoryDeletes removeLastObject];

    if (_suggestPopover.isShown) {
        [self setOmniboxTypedTextAndRebuild:_omniboxTypedText];
    }
}

- (void)chooseSuggestion:(NSButton *)sender {
    [self executeSuggestionAtIndex:sender.tag];
}

- (void)deleteSuggestion:(FishSuggestionDeleteButton *)sender {
    NSString *url = sender.suggestionURL;
    if (!url.length) return;
    [self deleteOmniboxHistoryURL:url];
}

// F13: find-in-page over the current page. WKFindResult reports a hit flag,
// not a count, so the label says "match" or "no matches".
- (void)toggleFind {
    _findOpen = !_findOpen;
    _findCard.hidden = !_findOpen;
    if (_findOpen) {
        [self raiseOverlays];
        _findField.stringValue = _findQuery ?: @"";
        [_findField.window makeFirstResponder:_findField];
        [self runFind:_findBackwards];
    } else {
        [_findField.window makeFirstResponder:self.current];
    }
}

- (void)findFromField:(NSTextField *)sender { (void)sender; [self runFind:_findBackwards]; }
- (void)findPrevious:(NSButton *)sender { (void)sender; [self runFind:YES]; }
- (void)findNext:(NSButton *)sender { (void)sender; [self runFind:NO]; }
- (void)closeFind:(NSButton *)sender {
    (void)sender;
    _findOpen = NO;
    _findCard.hidden = YES;
    [_findField.window makeFirstResponder:self.current];
}

- (void)runFind:(BOOL)backwards {
    _findQuery = _findField.stringValue ?: @"";
    _findBackwards = backwards;
    WKWebView *page = self.current;
    if (!page || !_findQuery.length) {
        _findCount.stringValue = @"";
        return;
    }
    WKFindConfiguration *config = [WKFindConfiguration new];
    config.backwards = backwards;
    __weak typeof(self) weakSelf = self;
    [page findString:_findQuery withConfiguration:config completionHandler:^(WKFindResult *result) {
        weakSelf.findCount.stringValue = result.matchFound ? @"match" : @"no matches";
    }];
}

- (void)changeZoom:(double)factor {
    WKWebView *page = self.current;
    if (!page) return;
    page.pageZoom = (CGFloat)MIN(3.0, MAX(0.5, page.pageZoom * factor));
}

- (void)webView:(WKWebView *)page decidePolicyForNavigationAction:(WKNavigationAction *)action
        decisionHandler:(void (^)(WKNavigationActionPolicy))reply {
    NSURL *url = action.request.URL;
    if ([_popupRedirectors containsObject:page]) {
        if (url && allowsHTTP(url)) {
            BOOL srcPriv = [_privatePopupRedirectors containsObject:page];
            BOOL openInBg = [_backgroundPopupRedirectors containsObject:page];
            [_popupRedirectors removeObject:page];
            [_privatePopupRedirectors removeObject:page];
            [_backgroundPopupRedirectors removeObject:page];
            [self silenceAndStopWebView:page];
            [page removeFromSuperview];
            [_pendingNewTabURLs addObject:url.absoluteString];
            [self postCmd:FISH_CMD_OPEN_URL_TAB arg:((openInBg ? 1 : 0) | (srcPriv ? 2 : 0))];
            reply(WKNavigationActionPolicyCancel);
            return;
        }
        if (!url || [url.absoluteString isEqualToString:@"about:blank"] || [url.absoluteString hasPrefix:@"about:blank#"]) {
            reply(WKNavigationActionPolicyAllow);
            return;
        }
        [_popupRedirectors removeObject:page];
        [_privatePopupRedirectors removeObject:page];
        [_backgroundPopupRedirectors removeObject:page];
        [self silenceAndStopWebView:page];
        [page removeFromSuperview];
        reply(WKNavigationActionPolicyCancel);
        return;
    }
    // F21: $removeparam navigation cleanup — strip matching query params
    // before the URL reaches the download, glance and new-tab branches so
    // cleaned links win everywhere. A rewritten URL re-loads once; the second
    // pass matches nothing and commits.
    BOOL urlRewritten = NO;
    // Replaying a form submission as a new GET would lose its body.
    if (_navRuleEngine && action.targetFrame.isMainFrame && [action.request.HTTPMethod isEqualToString:@"GET"] &&
        url && allowsHTTP(url) && [self protectedHost:url.host]) {
        NSURL *cleaned = [_navRuleEngine transformURL:url];
        if (cleaned && cleaned != url && ![cleaned.absoluteString isEqual:url.absoluteString]) {
            url = cleaned;
            urlRewritten = YES;
        }
    }
    // Download links (the `download` attribute, blob: URLs the page
    // generates, and known downloadable extensions) become WKDownloads
    // right here: the current page stays put instead of navigating to a
    // file it cannot render and landing on the failure placeholder.
    BOOL mainFrameAction = !action.targetFrame || action.targetFrame.isMainFrame;
    if (mainFrameAction &&
        (action.shouldPerformDownload || fishHasDownloadableExtension(url.path)) &&
        (allowsHTTP(url) || [url.scheme isEqualToString:@"blob"] || [url.scheme isEqualToString:@"data"])) {
        reply(WKNavigationActionPolicyDownload);
        return;
    }
    NSString *resPath = NSBundle.mainBundle.resourcePath;
    BOOL bundledFile = [url.scheme.lowercaseString isEqualToString:@"file"] && resPath.length && [url.path hasPrefix:resPath];
    // F12: webkit-extension URLs are the fixture's options page, loaded
    // inside a regular tab with the extension controller attached.
    BOOL allowed = [url.absoluteString isEqual:@"about:blank"] || [url.absoluteString hasPrefix:@"about:blank#"] ||
        (!mainFrameAction && fishIsInlineFrameURL(url)) ||
        bundledFile || allowsHTTP(url) || [url.scheme isEqual:@"webkit-extension"];
    if (allowed && page != _glanceWeb && page != _extPopupWebView && _glanceShiftClick &&
        action.navigationType == WKNavigationTypeLinkActivated && allowsHTTP(url)) {
        NSEventModifierFlags flags = fishLinkModifierFlags(action, page.window);
        if ((flags & NSEventModifierFlagShift) != 0 &&
            (flags & NSEventModifierFlagCommand) == 0) {
            [self openGlanceURL:url];
            reply(WKNavigationActionPolicyCancel);
            return;
        }
    }
    if (allowed && page != _glanceWeb && page != _extPopupWebView &&
        action.navigationType == WKNavigationTypeLinkActivated && allowsHTTP(url)) {
        NSEventModifierFlags flags = fishLinkModifierFlags(action, page.window);
        BOOL cmdHeld = (flags & NSEventModifierFlagCommand) != 0;
        BOOL shiftHeld = (flags & NSEventModifierFlagShift) != 0;
        BOOL middleClick = fishLinkIsMiddleClick(action, page.window);
        if (cmdHeld || middleClick) {
            BOOL openInBg = !shiftHeld;
            BOOL srcPriv = [page isKindOfClass:FishPage.class] && [self isPagePrivate:(FishPage *)page];
            [_pendingNewTabURLs addObject:url.absoluteString];
            [self postCmd:FISH_CMD_OPEN_URL_TAB arg:((openInBg ? 1 : 0) | (srcPriv ? 2 : 0))];
            reply(WKNavigationActionPolicyCancel);
            return;
        }
    }
    if (!allowed && action.navigationType == WKNavigationTypeLinkActivated && allowsExternalAppScheme(url)) {
        if ([NSWorkspace.sharedWorkspace URLForApplicationToOpenURL:url]) {
            [NSWorkspace.sharedWorkspace openURL:url];
        }
        reply(WKNavigationActionPolicyCancel);
        return;
    }
    // The controller belongs to the whole tab. An iframe or new-window link
    // must not change the current top-level site's shield exception.
    if (allowed && action.targetFrame.isMainFrame && [page isKindOfClass:FishPage.class]) {
        FishPage *fp = (FishPage *)page;
        [self applyShieldToPage:fp
                      protected:[self protectedHost:url.host.length ? url.host : nil]
                     userscripts:[self userscriptsMatchingHost:url.host skipExtension:fp.extensionView]];
    }
    if (allowed && urlRewritten && mainFrameAction) {
        reply(WKNavigationActionPolicyCancel);
        NSMutableURLRequest *cleanRequest = [action.request mutableCopy];
        cleanRequest.URL = url;
        [page loadRequest:cleanRequest];
        return;
    }
    reply(allowed ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

- (void)webViewDidClose:(WKWebView *)webView {
    if (webView == _extPopupWebView) [self closeExtensionPopup];
    for (FishPopupEntry *entry in [self.popupEntries copy]) {
        if (entry.web == webView) [self closePopupEntry:entry];
    }
}

// Tier 1A: target="_blank" and window.open open a real tab in Blood's rail.
- (nullable WKWebView *)webView:(WKWebView *)webView
 createWebViewWithConfiguration:(WKWebViewConfiguration *)configuration
            forNavigationAction:(WKNavigationAction *)navigationAction
                 windowFeatures:(WKWindowFeatures *)windowFeatures {
    (void)windowFeatures;
    fishEnableElementFullscreen(configuration);
    BOOL srcPriv = [webView isKindOfClass:FishPage.class] && [self isPagePrivate:(FishPage *)webView];
    NSURL *url = navigationAction.request.URL;
    // target=_blank / window.open download links download in place via a
    // transient view instead of opening a tab that can only fail to render.
    if (url && allowsHTTP(url) &&
        (navigationAction.shouldPerformDownload || fishHasDownloadableExtension(url.path))) {
        [self startDownloadForURL:url];
        return nil;
    }
    NSEventModifierFlags flags = fishLinkModifierFlags(navigationAction, webView.window);
    BOOL cmdHeld = (flags & NSEventModifierFlagCommand) != 0;
    BOOL shiftHeld = (flags & NSEventModifierFlagShift) != 0;
    BOOL middleClick = fishLinkIsMiddleClick(navigationAction, webView.window);
    BOOL openInBg = (cmdHeld && !shiftHeld) || middleClick;
    // window.open with window features is a popup window request (Google Pay
    // sheets, OAuth popups): host it in a floating card, not a blank tab.
    if (url && allowsHTTP(url) && windowFeatures != nil &&
        ((windowFeatures.width != nil && windowFeatures.width.doubleValue > 0) ||
         (windowFeatures.height != nil && windowFeatures.height.doubleValue > 0))) {
        FishPopupEntry *entry = [self openPopupEntryForURL:url features:windowFeatures srcPriv:srcPriv config:configuration];
        return entry.web;
    }
    if (url && allowsHTTP(url)) {
        [_pendingNewTabURLs addObject:url.absoluteString];
        [self postCmd:FISH_CMD_OPEN_URL_TAB arg:((openInBg ? 1 : 0) | (srcPriv ? 2 : 0))];
        return nil;
    }
    // Gmail and similar SPAs call window.open("", "_blank") and assign w.location asynchronously.
    // Give them a hidden transient WKWebView so decidePolicyForNavigationAction catches the real URL.
    if (!url || [url.absoluteString isEqualToString:@"about:blank"] || [url.absoluteString hasPrefix:@"about:blank#"]) {
        if (!_clip || _detached) return nil;
        WKWebView *redir = [[WKWebView alloc] initWithFrame:NSZeroRect configuration:configuration];
        redir.hidden = YES;
        redir.navigationDelegate = self;
        redir.UIDelegate = self;
        [_popupRedirectors addObject:redir];
        if (srcPriv) [_privatePopupRedirectors addObject:redir];
        if (openInBg) [_backgroundPopupRedirectors addObject:redir];
        [_clip addSubview:redir];
        __weak FishPages *weakSelf = self;
        __weak WKWebView *weakRedir = redir;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(5.0 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            FishPages *owner = weakSelf;
            WKWebView *r = weakRedir;
            if (!owner || !r || ![owner.popupRedirectors containsObject:r]) return;
            [owner.popupRedirectors removeObject:r];
            [owner.privatePopupRedirectors removeObject:r];
            [owner.backgroundPopupRedirectors removeObject:r];
            [owner silenceAndStopWebView:r];
            [r removeFromSuperview];
        });
        return redir;
    }
    return nil;
}

// Tier 1A: native <input type="file"> chooser panel.
- (void)webView:(WKWebView *)webView
    runOpenPanelWithParameters:(WKOpenPanelParameters *)parameters
              initiatedByFrame:(WKFrameInfo *)frame
             completionHandler:(void (^)(NSArray<NSURL *> * _Nullable))completionHandler {
    (void)webView;
    (void)frame;
    NSWindow *win = _clip.window;
    if (!win) {
        completionHandler(nil);
        return;
    }
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection;
    panel.canChooseDirectories = parameters.allowsDirectories;
    panel.canChooseFiles = YES;
    [panel beginSheetModalForWindow:win completionHandler:^(NSModalResponse result) {
        completionHandler(result == NSModalResponseOK ? panel.URLs : nil);
    }];
}

// Tier 1A: JavaScript alert / confirm / prompt sheets.
- (void)webView:(WKWebView *)webView
    runJavaScriptAlertPanelWithMessage:(NSString *)message
                      initiatedByFrame:(WKFrameInfo *)frame
                     completionHandler:(void (^)(void))completionHandler {
    (void)webView;
    NSWindow *win = _clip.window;
    if (!win) { completionHandler(); return; }
    NSAlert *alert = [NSAlert new];
    alert.messageText = frame.securityOrigin.host.length ? frame.securityOrigin.host : @"Page Alert";
    alert.informativeText = message ?: @"";
    [alert addButtonWithTitle:@"OK"];
    [alert beginSheetModalForWindow:win completionHandler:^(NSModalResponse r) {
        (void)r;
        completionHandler();
    }];
}

- (void)webView:(WKWebView *)webView
    runJavaScriptConfirmPanelWithMessage:(NSString *)message
                        initiatedByFrame:(WKFrameInfo *)frame
                       completionHandler:(void (^)(BOOL))completionHandler {
    (void)webView;
    NSWindow *win = _clip.window;
    if (!win) { completionHandler(NO); return; }
    NSAlert *alert = [NSAlert new];
    alert.messageText = frame.securityOrigin.host.length ? frame.securityOrigin.host : @"Confirm";
    alert.informativeText = message ?: @"";
    [alert addButtonWithTitle:@"OK"];
    [alert addButtonWithTitle:@"Cancel"];
    [alert beginSheetModalForWindow:win completionHandler:^(NSModalResponse r) {
        completionHandler(r == NSAlertFirstButtonReturn);
    }];
}

- (void)webView:(WKWebView *)webView
    runJavaScriptTextInputPanelWithPrompt:(NSString *)prompt
                              defaultText:(nullable NSString *)defaultText
                         initiatedByFrame:(WKFrameInfo *)frame
                        completionHandler:(void (^)(NSString * _Nullable))completionHandler {
    (void)webView;
    NSWindow *win = _clip.window;
    if (!win) { completionHandler(nil); return; }
    NSAlert *alert = [NSAlert new];
    alert.messageText = frame.securityOrigin.host.length ? frame.securityOrigin.host : @"Prompt";
    alert.informativeText = prompt ?: @"";
    NSTextField *input = [[NSTextField alloc] initWithFrame:NSMakeRect(0, 0, 260, 24)];
    input.stringValue = defaultText ?: @"";
    alert.accessoryView = input;
    [alert addButtonWithTitle:@"OK"];
    [alert addButtonWithTitle:@"Cancel"];
    [alert beginSheetModalForWindow:win completionHandler:^(NSModalResponse r) {
        completionHandler(r == NSAlertFirstButtonReturn ? input.stringValue : nil);
    }];
}

- (void)webView:(WKWebView *)view didStartProvisionalNavigation:(WKNavigation *)navigation {
    if (view == _glanceWeb) {
        if ([view isKindOfClass:FishPage.class]) {
            FishPage *gp = (FishPage *)view;
            gp.pending = navigation;
            gp.urlBeforeProvisional = gp.URL;
            gp.failure = nil;
            gp.failureDomain = nil;
            gp.failureCode = 0;
            gp.failureURL = nil;
            gp.retryURL = nil;
        }
        if (view.URL) [self updateGlanceURL:view.URL];
        _glancePainted = NO;
        _glancePaintHandled = NO;
        _glancePaintGeneration += 1;
        _glancePreview = nil;
        return;
    }
    if (![view isKindOfClass:FishPage.class]) return;
    FishPage *page = (FishPage *)view;
    page.painted = NO;
    page.paintWatchActive = NO;
    page.paintGeneration += 1;
    page.pending = navigation;
    page.downloadTransition = NO;
    page.urlBeforeProvisional = page.URL;
    page.failure = nil;
    page.failureDomain = nil;
    page.failureCode = 0;
    page.failureURL = nil;
    page.retryURL = nil;
    if (_temporaryShieldBypass.count && page == self.current) _temporaryShieldBypassLoadStarted = YES;
    page.faviconRGBA = nil;
    page.faviconURL = nil;
    for (NSNumber *k in _pages.allKeys) {
        if (_pages[k] == page) {
            if ([_audioPlaying containsObject:k]) {
                [_audioPlaying removeObject:k];
                _audioCount = (uint32_t)_audioPlaying.count;
            }
            break;
        }
    }
    if (page == self.current) {
        // A fresh navigation invalidates the extracted article.
        if (_readerOpen) [self closeReader];
        // …and the spoken one: reading follows its page.
        if (_readAloudActive) [self stopReadAloud];
        [self refresh];
    }
}

- (void)finish:(FishPage *)page navigation:(WKNavigation *)navigation error:(NSError *)error {
    if (!navigation || page.pending != navigation) return;
    if (page.downloadTransition) {
        // The navigation became a download; its provisional failure is
        // WebKit's "Frame load interrupted", not a page error.
        page.downloadTransition = NO;
        page.pending = nil;
        return;
    }
    page.pending = nil;
    if (error && !([error.domain isEqual:NSURLErrorDomain] && error.code == NSURLErrorCancelled)) {
        NSURL *failed = error.userInfo[NSURLErrorFailingURLErrorKey];
        // Automatic HTTP fallback when an HTTPS site has no valid TLS/cert
        // (e.g. HTTP-only blogs like righto.com upgraded by HTTPS-Only mode).
        BOOL isTLSOrConnFail = [error.domain isEqualToString:NSURLErrorDomain] && (
            error.code == NSURLErrorSecureConnectionFailed ||
            error.code == NSURLErrorServerCertificateHasBadDate ||
            error.code == NSURLErrorServerCertificateUntrusted ||
            error.code == NSURLErrorServerCertificateHasUnknownRoot ||
            error.code == NSURLErrorServerCertificateNotYetValid ||
            error.code == NSURLErrorCannotConnectToHost ||
            error.code == NSURLErrorAppTransportSecurityRequiresSecureConnection
        );
        NSString *failHost = [failed isKindOfClass:NSURL.class] ? failed.host.lowercaseString : nil;
        BOOL certFail = [error.domain isEqualToString:NSURLErrorDomain] && (
            fishIsCertificateErrorCode(error.code) ||
            (error.code == NSURLErrorSecureConnectionFailed && failHost.length &&
             [_unverifiedCertHosts containsObject:failHost])
        );
        // Certificate failures stay on HTTPS so the error page can offer Allow.
        // Other TLS/connect failures still try HTTP once for HTTP-only hosts.
        if (isTLSOrConnFail && !certFail && !page.triedHTTPFallback && [failed isKindOfClass:NSURL.class] &&
            [failed.scheme.lowercaseString isEqualToString:@"https"] && failed.host.length) {
            NSURLComponents *comps = [NSURLComponents componentsWithURL:failed resolvingAgainstBaseURL:NO];
            comps.scheme = @"http";
            NSURL *httpURL = comps.URL;
            if (httpURL && allowsHTTP(httpURL)) {
                page.triedHTTPFallback = YES;
                page.failure = nil;
                page.failureDomain = nil;
                page.failureCode = 0;
                page.failureURL = nil;
                page.retryURL = nil;
                page.intendedURL = httpURL;
                [page loadRequest:[NSURLRequest requestWithURL:httpURL]];
                return;
            }
        }
        page.failure = error.localizedDescription;
        page.failureDomain = error.domain;
        page.failureCode = error.code;
        page.failureURL = [failed isKindOfClass:NSURL.class] ? failed.absoluteString : (page.URL.absoluteString ?: page.intendedURL.absoluteString);
        if ([failed isKindOfClass:NSURL.class] && allowsHTTP(failed)) page.retryURL = failed;
    } else if (!error) {
        page.failure = nil;
        page.failureDomain = nil;
        page.failureCode = 0;
        page.failureURL = nil;
        page.retryURL = nil;
        if ([page.URL.scheme.lowercaseString isEqualToString:@"https"]) page.triedHTTPFallback = NO;
    }
    if (error) {
        page.wakePreviewURL = nil;
        if (page == self.current && _wakeOverlayTabID == _selected && !_wakeOverlay.hidden) {
            [self hideWakeOverlayAnimated:NO];
        }
    } else if (fishIsInternalNewTabURL(page.URL)) {
        [self finishPaintWatchForPage:page];
    } else if (page.painted) {
        [self finishPaintWatchForPage:page];
    } else if (page == self.current) {
        [self startPaintWatchForPage:page];
        if (_wakeOverlayTabID == _selected && _wakeOverlay.hidden) {
            [self showWakeOverlayForTab:_selected delay:3.0 snapshot:nil];
        }
    } else {
        // Background tab finished loading: run one lightweight non-polling
        // check so switching to it later is instant.
        [self checkBackgroundPagePainted:page];
    }
    if (page == self.current) [self refresh];
    // A one-shot bypass lasts only for the blocked load. Restore the shield
    // after that navigation finishes or fails again.
    if (_temporaryShieldBypassLoadStarted && page == self.current) {
        _temporaryShieldBypassLoadStarted = NO;
        [self clearTemporaryShieldBypass];
    }
}
- (void)webView:(WKWebView *)page didCommitNavigation:(WKNavigation *)navigation {
    (void)navigation;
    if (page == _glanceWeb) {
        if ([page isKindOfClass:FishPage.class]) {
            FishPage *gp = (FishPage *)page;
            gp.intendedURL = page.URL;
            gp.heldDownloadURL = nil;
            gp.urlBeforeDownload = nil;
            gp.downloadTransition = NO;
        }
        [self updateGlanceURL:page.URL];
        _glancePainted = NO;
        _glancePaintHandled = NO;
        _glancePaintGeneration += 1;
        if (_glanceOverlay) {
            _glanceOverlay.image = _glancePreview;
            _glanceOverlay.alphaValue = 1.0;
            _glanceOverlay.hidden = NO;
        }
        [self startGlancePaintWatch];
        return;
    }
    if ([page isKindOfClass:FishPage.class]) {
        FishPage *fishPage = (FishPage *)page;
        // A real commit supersedes any download hold on this page.
        fishPage.heldDownloadURL = nil;
        fishPage.urlBeforeDownload = nil;
        fishPage.downloadTransition = NO;
        fishPage.painted = NO;
        fishPage.paintWatchActive = NO;
        fishPage.paintGeneration += 1;
        if (fishPage.wakePreviewURL && fishPage.URL && ![fishPage.wakePreviewURL isEqualToString:fishPage.URL.absoluteString]) {
            fishPage.wakePreviewURL = nil;
            fishPage.restoreScrollPending = NO;
            if (page == self.current && _wakeOverlayTabID == _selected) _wakeOverlay.image = nil;
        }
        [self restoreScrollForPage:fishPage];
        NSString *committedURL = fishPage.URL.absoluteString;
        if (committedURL.length) {
            __weak FishPages *weakSelf = self;
            __weak FishPage *weakPage = fishPage;
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.25 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                FishPages *owner = weakSelf;
                FishPage *fp = weakPage;
                if (!owner || owner.detached || !fp) return;
                if ([fp.URL.absoluteString isEqualToString:committedURL]) {
                    [owner captureFaviconForPage:fp];
                }
            });
        }
        if (page == self.current) {
            // A commit replaces the old document with an unpainted frame until
            // the new one paints. Keep an active wake snapshot when waking a
            // sleeping tab; otherwise cover the brief gap with the lightweight
            // solid dark layer (zero GPU snapshot readback) until paint fires.
            NSImage *keepSnap = (_wakeOverlayTabID == _selected && !_wakeOverlay.hidden) ? _wakeOverlay.image : nil;
            [self showWakeOverlayForTab:_selected delay:3.0 snapshot:keepSnap];
            [self startPaintWatchForPage:fishPage];
        }
    }
}

static NSData *fishRasterizeImageTo32RGBA(NSImage *img) {
    if (!img) return nil;
    CGFloat srcW = img.size.width;
    CGFloat srcH = img.size.height;
    if (srcW <= 0 || srcH <= 0) {
        for (NSImageRep *r in img.representations) {
            if (r.pixelsWide > 0 && r.pixelsHigh > 0) {
                srcW = (CGFloat)r.pixelsWide;
                srcH = (CGFloat)r.pixelsHigh;
                break;
            }
        }
    }
    if (srcW <= 0 || srcH <= 0) return nil;
    NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL
        pixelsWide:32 pixelsHigh:32 bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO
        colorSpaceName:NSDeviceRGBColorSpace bitmapFormat:0 bytesPerRow:128 bitsPerPixel:32];
    if (!rep || !rep.bitmapData) return nil;
    memset(rep.bitmapData, 0, 32 * 32 * 4);
    CGFloat scale = 32.0 / MAX(srcW, srcH);
    CGFloat drawW = srcW * scale;
    CGFloat drawH = srcH * scale;
    NSRect dstRect = NSMakeRect((32.0 - drawW) * 0.5, (32.0 - drawH) * 0.5, drawW, drawH);
    NSGraphicsContext *ctx = [NSGraphicsContext graphicsContextWithBitmapImageRep:rep];
    if (!ctx) return nil;
    [NSGraphicsContext saveGraphicsState];
    NSGraphicsContext.currentContext = ctx;
    ctx.imageInterpolation = NSImageInterpolationHigh;
    [img drawInRect:dstRect fromRect:NSZeroRect operation:NSCompositingOperationCopy fraction:1.0];
    [NSGraphicsContext restoreGraphicsState];

    uint8_t *px = rep.bitmapData;
    BOOL hasOpaquePixel = NO;
    for (NSUInteger i = 0; i < 32 * 32; i++) {
        uint8_t a = px[i * 4 + 3];
        if (a > 0) {
            hasOpaquePixel = YES;
            if (a < 255) {
                uint32_t r = ((uint32_t)px[i * 4 + 0] * 255u + (a / 2u)) / a;
                uint32_t g = ((uint32_t)px[i * 4 + 1] * 255u + (a / 2u)) / a;
                uint32_t b = ((uint32_t)px[i * 4 + 2] * 255u + (a / 2u)) / a;
                px[i * 4 + 0] = (uint8_t)(r > 255u ? 255u : r);
                px[i * 4 + 1] = (uint8_t)(g > 255u ? 255u : g);
                px[i * 4 + 2] = (uint8_t)(b > 255u ? 255u : b);
            }
        }
    }
    if (!hasOpaquePixel) return nil;
    return [NSData dataWithBytes:px length:32 * 32 * 4];
}

static NSImage *fishDecodeDataURLToImage(NSString *dataURL) {
    if (![dataURL isKindOfClass:NSString.class] || dataURL.length < 16) return nil;
    NSString *lower = dataURL.lowercaseString;
    if (![lower hasPrefix:@"data:image/"]) return nil;
    NSRange b64Range = [lower rangeOfString:@";base64,"];
    if (b64Range.location == NSNotFound) return nil;
    NSString *b64 = [dataURL substringFromIndex:NSMaxRange(b64Range)];
    NSData *raw = [[NSData alloc] initWithBase64EncodedString:b64 options:NSDataBase64DecodingIgnoreUnknownCharacters];
    if (!raw.length) return nil;
    return [[NSImage alloc] initWithData:raw];
}

static BOOL fishIsSVGFaviconCandidate(NSString *urlStr) {
    if (!urlStr.length) return NO;
    NSString *low = urlStr.lowercaseString;
    if ([low hasPrefix:@"data:image/svg+xml"]) return YES;
    NSRange q = [low rangeOfCharacterFromSet:[NSCharacterSet characterSetWithCharactersInString:@"?#"]];
    NSString *pathPart = q.location != NSNotFound ? [low substringToIndex:q.location] : low;
    return [pathPart hasSuffix:@".svg"];
}

// Fast favicon candidate collector: returns up to 6 URLs prioritized by
// non-SVG icon links, apple-touch-icon, SVG/other icons, then /favicon.ico.
// Native NSURLSession performs the CORS-free fetch.
static NSString *fishFaviconScript(void) {
    return @"if(!/^https?:$/.test(location.protocol))return [];"
        "var raster=[],apple=[],other=[],seen=new Set();"
        "function add(arr,u){if(!u||seen.has(u))return;"
        "var ok=/^https?:\\/\\//i.test(u)||(u.length<131072&&/^data:image\\//i.test(u));"
        "if(!ok)return;seen.add(u);arr.push(u);}"
        "document.querySelectorAll('link[href][rel]').forEach(function(l){"
        "var rel=(l.rel||'').toLowerCase();"
        "var isIcon=/(?:^|\\s)(?:icon|apple-touch-icon|shortcut\\s+icon)(?:\\s|$)/.test(rel);"
        "if(!isIcon)return;"
        "var href=l.href||'';"
        "var meta=((l.type||'')+' '+href).toLowerCase();"
        "var isSvg=meta.indexOf('svg+xml')!==-1||/\\.svg(?:[?#]|$)/.test(meta);"
        "if(isSvg){add(other,href);}"
        "else if(rel.indexOf('apple-touch-icon')!==-1){add(apple,href);}"
        "else{add(raster,href);}"
        "});"
        "var out=raster.concat(apple,other);"
        "var ico=new URL('/favicon.ico',location.origin).href;"
        "if(!seen.has(ico))out.push(ico);"
        "return out.slice(0,6);";
}

// Canvas fallback for same-origin or data:image/svg+xml icons when no raster
// candidate decoded natively. Avoids crossOrigin so same-origin SVGs work.
static NSString *fishFaviconSVGRasterizeScript(void) {
    return @"async function rasterizeSvgs(cands){"
        "for(var i=0;i<cands.length;i++){"
        "var u=cands[i];if(!u)continue;"
        "var isData=/^data:image\\//i.test(u);"
        "if(!isData){try{if(new URL(u,location.href).origin!==location.origin)continue;}catch(e){continue;}}"
        "var img=new Image();"
        "var ok=await new Promise(function(res){var t=setTimeout(function(){res(false)},1800);"
        "img.onload=function(){clearTimeout(t);res(true)};"
        "img.onerror=function(){clearTimeout(t);res(false)};img.src=u;});"
        "if(!ok||!img.naturalWidth||!img.naturalHeight)continue;"
        "try{var c=document.createElement('canvas');c.width=32;c.height=32;"
        "var sc=32/Math.max(img.naturalWidth,img.naturalHeight);"
        "var w=img.naturalWidth*sc,h=img.naturalHeight*sc;"
        "c.getContext('2d').drawImage(img,(32-w)/2,(32-h)/2,w,h);"
        "return c.toDataURL('image/png');}catch(e){continue;}}"
        "return '';}"
        "return await rasterizeSvgs(candidates||[]);";
}

- (NSURLSession *)faviconURLSession {
    static NSURLSession *session = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        NSURLSessionConfiguration *cfg = [NSURLSessionConfiguration ephemeralSessionConfiguration];
        cfg.HTTPShouldSetCookies = NO;
        cfg.timeoutIntervalForRequest = 4.0;
        cfg.timeoutIntervalForResource = 5.0;
        NSString *ua = [NSString stringWithFormat:
            @"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) %@",
            fishSafariApplicationNameForUserAgent()];
        cfg.HTTPAdditionalHeaders = @{ @"User-Agent": ua };
        session = [NSURLSession sessionWithConfiguration:cfg];
    });
    return session;
}

- (NSData *)cachedFaviconForHost:(NSString *)host {
    NSString *norm = fishNormalizedFaviconHost(host);
    if (!norm.length) return nil;
    NSData *mem = _faviconHostCache[norm];
    if (mem.length == 32 * 32 * 4) return mem;
    // Negative cache: a host already probed without an icon skips the
    // synchronous disk read on every sync round until a fetch stores one.
    if ([_faviconHostMisses containsObject:norm]) return nil;
    NSString *dir = fishFaviconCacheDirPath();
    if (!dir.length) return nil;
    NSString *path = [dir stringByAppendingPathComponent:
        [NSString stringWithFormat:@"%016llx.rgba", (unsigned long long)FishHostID(norm)]];
    NSData *disk = [NSData dataWithContentsOfFile:path];
    if (disk.length == 32 * 32 * 4) {
        _faviconHostCache[norm] = disk;
        return disk;
    }
    if (_faviconHostMisses.count > 512) [_faviconHostMisses removeAllObjects];
    [_faviconHostMisses addObject:norm];
    return nil;
}

- (void)storeFaviconRGBA:(NSData *)rgba forHost:(NSString *)host {
    if (rgba.length != 32 * 32 * 4) return;
    NSString *norm = fishNormalizedFaviconHost(host);
    if (!norm.length) return;
    [_faviconRetryAfter removeObjectForKey:norm];
    if ([_faviconHostCache[norm] isEqualToData:rgba]) return;
    _faviconHostCache[norm] = rgba;
    [_faviconHostMisses removeObject:norm];
    NSString *dir = fishFaviconCacheDirPath();
    if (!dir.length || !_faviconIOQueue) return;
    NSString *path = [dir stringByAppendingPathComponent:
        [NSString stringWithFormat:@"%016llx.rgba", (unsigned long long)FishHostID(norm)]];
    NSData *copy = [rgba copy];
    dispatch_async(_faviconIOQueue, ^{
        NSFileManager *fm = NSFileManager.defaultManager;
        if (![fm fileExistsAtPath:dir]) {
            [fm createDirectoryAtPath:dir withIntermediateDirectories:YES attributes:nil error:nil];
        }
        [copy writeToFile:path atomically:YES];
    });
}

- (void)captureFaviconForPage:(FishPage *)page {
    if ([self isPagePrivate:page]) return;
    NSURL *url = page.URL;
    if (!allowsHTTP(url)) return;
    NSString *urlStr = url.absoluteString;
    if (page.faviconRGBA && [page.faviconURL isEqualToString:urlStr]) return;
    NSString *host = url.host;
    if (page.faviconRGBA == nil) {
        NSData *cached = [self cachedFaviconForHost:host];
        if (cached.length == 32 * 32 * 4) {
            page.faviconRGBA = cached;
            page.faviconURL = urlStr;
            [self wakeBlood];
        }
    }
    NSString *normHost = fishNormalizedFaviconHost(host);
    if (normHost.length && [_faviconInFlightHosts containsObject:normHost]) return;
    if (normHost.length) [_faviconInFlightHosts addObject:normHost];
    __weak FishPages *weakSelf = self;
    __weak FishPage *weakPage = page;
    [page callAsyncJavaScript:fishFaviconScript() arguments:@{} inFrame:nil inContentWorld:WKContentWorld.defaultClientWorld
        completionHandler:^(id result, NSError *error) {
            FishPages *owner = weakSelf;
            FishPage *favPage = weakPage;
            if (!owner || owner.detached || ![favPage.URL.absoluteString isEqualToString:urlStr] ||
                error || ![result isKindOfClass:NSArray.class]) {
                if (owner && normHost.length) [owner.faviconInFlightHosts removeObject:normHost];
                return;
            }
            NSMutableArray<NSString *> *rasterCandidates = [NSMutableArray array];
            NSMutableArray<NSString *> *svgCandidates = [NSMutableArray array];
            for (id item in (NSArray *)result) {
                if (![item isKindOfClass:NSString.class]) continue;
                NSString *cand = (NSString *)item;
                if (!cand.length) continue;
                // Keep the document's candidate order for native decoding.
                [rasterCandidates addObject:cand];
                if (fishIsSVGFaviconCandidate(cand)) [svgCandidates addObject:cand];
            }
            [owner storeFaviconRasterCandidates:rasterCandidates
                                 svgCandidates:svgCandidates
                                          host:host
                                      normHost:normHost
                                        urlStr:urlStr
                                          page:favPage];
        }];
}

// Shared winner hunt: rasterises the first candidate that decodes to 32x32
// RGBA. SVG candidates decode natively first and only fall back to the
// page's canvas rasteriser when a live page is available, so restore-time
// prefetch (page nil) still picks up SVG-only icons.
- (void)storeFaviconRasterCandidates:(NSArray<NSString *> *)rasterCandidates
                       svgCandidates:(NSMutableArray<NSString *> *)svgCandidates
                                host:(NSString *)host
                           normHost:(NSString *)normHost
                             urlStr:(NSString *)urlStr
                               page:(FishPage *)pageOrNil {
    __weak FishPages *weakSelf = self;
    __weak FishPage *weakPage = pageOrNil;
    BOOL prefetch = pageOrNil == nil;
    {
            dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
                NSData *winner = nil;
                NSURLSession *session = [weakSelf faviconURLSession];
                if (!session) return;
                for (NSString *cand in rasterCandidates) {
                    if ([cand.lowercaseString hasPrefix:@"data:image/"]) {
                        NSImage *img = fishDecodeDataURLToImage(cand);
                        winner = fishRasterizeImageTo32RGBA(img);
                        if (winner.length == 32 * 32 * 4) break;
                        continue;
                    }
                    NSURL *candURL = [NSURL URLWithString:cand];
                    if (!candURL || !allowsHTTP(candURL)) continue;
                    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:candURL
                                                                       cachePolicy:NSURLRequestUseProtocolCachePolicy
                                                                   timeoutInterval:4.0];
                    dispatch_semaphore_t sem = dispatch_semaphore_create(0);
                    __block NSData *respData = nil;
                    __block NSString *mime = nil;
                    NSURLSessionDataTask *task = [session dataTaskWithRequest:req
                        completionHandler:^(NSData *data, NSURLResponse *response, NSError *fetchErr) {
                            NSInteger status = [response isKindOfClass:NSHTTPURLResponse.class]
                                ? ((NSHTTPURLResponse *)response).statusCode : 200;
                            if (!fetchErr && status >= 200 && status < 300 && data.length > 0) {
                                respData = data;
                                mime = response.MIMEType.lowercaseString;
                            }
                            dispatch_semaphore_signal(sem);
                        }];
                    [task resume];
                    if (dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(4.5 * NSEC_PER_SEC)))) {
                        [task cancel];
                        continue;
                    }
                    if (!respData.length) continue;
                    if ([mime containsString:@"svg"]) {
                        NSImage *svgImg = [[NSImage alloc] initWithData:respData];
                        NSData *svgRgba = fishRasterizeImageTo32RGBA(svgImg);
                        if (svgRgba.length == 32 * 32 * 4) {
                            winner = svgRgba;
                            break;
                        }
                        if (weakPage && ![svgCandidates containsObject:cand]) [svgCandidates addObject:cand];
                        continue;
                    }
                    NSImage *img = [[NSImage alloc] initWithData:respData];
                    winner = fishRasterizeImageTo32RGBA(img);
                    if (winner.length == 32 * 32 * 4) break;
                }

                if (prefetch || winner.length == 32 * 32 * 4) {
                    dispatch_async(dispatch_get_main_queue(), ^{
                        FishPages *o = weakSelf;
                        FishPage *fp = weakPage;
                        if (o && normHost.length) [o.faviconInFlightHosts removeObject:normHost];
                        if (!o || o.detached) return;
                        if (prefetch) {
                            o.faviconPrefetchInFlight -= 1;
                            [o drainFaviconPrefetchQueue];
                            if (!winner.length) {
                                [o.faviconRetryAfter setObject:[NSDate dateWithTimeIntervalSinceNow:60] forKey:normHost];
                                // A live page may have finished while its host
                                // was queued. Give its DOM a chance on failure.
                                for (FishPage *live in o.pages.allValues) {
                                    if ([fishNormalizedFaviconHost(live.URL.host) isEqualToString:normHost] &&
                                        ![o isPagePrivate:live]) {
                                        [o captureFaviconForPage:live];
                                        break;
                                    }
                                }
                                return;
                            }
                        }
                        [o storeFaviconRGBA:winner forHost:host];
                        if (fp && [fp.URL.absoluteString isEqualToString:urlStr]) {
                            fp.faviconRGBA = winner;
                            fp.faviconURL = urlStr;
                        }
                        [o wakeBlood];
                    });
                    return;
                }

                if (!svgCandidates.count) {
                    dispatch_async(dispatch_get_main_queue(), ^{
                        FishPages *o = weakSelf;
                        if (o && normHost.length) [o.faviconInFlightHosts removeObject:normHost];
                    });
                    return;
                }

                dispatch_async(dispatch_get_main_queue(), ^{
                    FishPages *o = weakSelf;
                    FishPage *fp = weakPage;
                    if (!o || o.detached || !fp || ![fp.URL.absoluteString isEqualToString:urlStr]) {
                        if (o && normHost.length) [o.faviconInFlightHosts removeObject:normHost];
                        return;
                    }
                    [fp callAsyncJavaScript:fishFaviconSVGRasterizeScript()
                                  arguments:@{ @"candidates": svgCandidates }
                                    inFrame:nil
                             inContentWorld:WKContentWorld.defaultClientWorld
                          completionHandler:^(id svgRes, NSError *svgErr) {
                              FishPages *o2 = weakSelf;
                              FishPage *fp2 = weakPage;
                              if (o2 && normHost.length) [o2.faviconInFlightHosts removeObject:normHost];
                              if (!o2 || o2.detached || !fp2 || svgErr || ![svgRes isKindOfClass:NSString.class]) return;
                              NSImage *img = fishDecodeDataURLToImage((NSString *)svgRes);
                              NSData *rgba = fishRasterizeImageTo32RGBA(img);
                              if (rgba.length != 32 * 32 * 4) return;
                              [o2 storeFaviconRGBA:rgba forHost:host];
                              if ([fp2.URL.absoluteString isEqualToString:urlStr]) {
                                  fp2.faviconRGBA = rgba;
                                  fp2.faviconURL = urlStr;
                                  [o2 wakeBlood];
                              }
                          }];
                });
            });
    }
}

// Restore-time favicon prefetch: session tabs come back asleep, so on a cold
// profile their rail icons stay initial avatars until each tab is visited once.
// Fetch the document off-main, collect the same link-rel candidates the
// in-page script would, and cache the winner by host. No page needed: SVG
// icons decode natively in the shared winner hunt.
- (void)prefetchFaviconForURLString:(NSString *)urlStr {
    NSURL *url = [NSURL URLWithString:urlStr];
    if (!allowsHTTP(url)) return;
    NSString *host = url.host;
    NSString *normHost = fishNormalizedFaviconHost(host);
    if (!normHost.length) return;
    // A disk miss is precisely when prefetch is needed. Only a failed
    // network attempt should suppress repeated requests from sidebar sync.
    if ([_faviconRetryAfter objectForKey:normHost].timeIntervalSinceNow > 0) return;
    if ([self.faviconInFlightHosts containsObject:normHost]) return;
    if ([self cachedFaviconForHost:host].length == 32 * 32 * 4) return;
    [self.faviconInFlightHosts addObject:normHost];
    if (!_faviconPrefetchQueue) _faviconPrefetchQueue = [NSMutableArray array];
    [_faviconPrefetchQueue addObject:urlStr];
    [self drainFaviconPrefetchQueue];
}

- (void)drainFaviconPrefetchQueue {
    static const NSUInteger kMaxConcurrentPrefetches = 2;
    while (!_detached && _faviconPrefetchInFlight < kMaxConcurrentPrefetches && _faviconPrefetchQueue.count > 0) {
        NSString *urlStr = _faviconPrefetchQueue.firstObject;
        [_faviconPrefetchQueue removeObjectAtIndex:0];
        NSURL *url = [NSURL URLWithString:urlStr];
        NSString *host = url.host;
        NSString *normHost = fishNormalizedFaviconHost(host);
        if (!url || !host.length || !normHost.length) continue;
        _faviconPrefetchInFlight += 1;
        __weak FishPages *weakSelf = self;
        NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url
                                                           cachePolicy:NSURLRequestUseProtocolCachePolicy
                                                       timeoutInterval:5.0];
        [req setValue:@"bytes=0-65535" forHTTPHeaderField:@"Range"];
        NSURLSessionDataTask *task = [self.faviconURLSession dataTaskWithRequest:req
            completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
            FishPages *owner = weakSelf;
            if (!owner || owner.detached) return;
            NSURL *base = response.URL ?: url;
            NSMutableArray<NSString *> *raster = [NSMutableArray array];
            NSMutableArray<NSString *> *apple = [NSMutableArray array];
            NSMutableArray<NSString *> *svg = [NSMutableArray array];
            // Only scan the <head> region (up to 64 KiB) for <link rel="icon">
            // tags instead of decoding and regex-scanning megabytes of HTML.
            if (!error && data.length > 0 && [response.MIMEType.lowercaseString containsString:@"html"]) {
                NSUInteger sliceLen = MIN(data.length, (NSUInteger)(64 * 1024));
                NSData *headData = (sliceLen == data.length) ? data : [data subdataWithRange:NSMakeRange(0, sliceLen)];
                NSString *html = [[NSString alloc] initWithData:headData encoding:NSUTF8StringEncoding]
                    ?: [[NSString alloc] initWithData:headData encoding:NSISOLatin1StringEncoding];
                if (html.length) [owner collectFaviconCandidatesFromHTML:html baseURL:base raster:raster apple:apple svg:svg];
            }
            [raster addObjectsFromArray:apple];
            [raster addObjectsFromArray:svg];
            NSString *ico = [NSURL URLWithString:@"/favicon.ico" relativeToURL:base].absoluteString;
            if (ico.length && ![raster containsObject:ico]) [raster addObject:ico];
            [owner storeFaviconRasterCandidates:raster svgCandidates:nil host:host normHost:normHost urlStr:urlStr page:nil];
        }];
        [task resume];
    }
}

// Mirrors fishFaviconScript: link rel icon / apple-touch-icon / shortcut icon
// candidates, SVG-typed links sorted aside, relative hrefs resolved against
// the document URL.
- (void)collectFaviconCandidatesFromHTML:(NSString *)html
                                baseURL:(NSURL *)baseURL
                                 raster:(NSMutableArray<NSString *> *)raster
                                  apple:(NSMutableArray<NSString *> *)apple
                                    svg:(NSMutableArray<NSString *> *)other {
    static NSRegularExpression *linkRe = nil;
    static NSRegularExpression *hrefRe = nil;
    static NSRegularExpression *relRe = nil;
    static NSRegularExpression *typeRe = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        linkRe = [NSRegularExpression regularExpressionWithPattern:@"(?is)<link\\b[^>]*>" options:0 error:nil];
        hrefRe = [NSRegularExpression regularExpressionWithPattern:@"(?is)\\bhref\\s*=\\s*[\"']([^\"']+)[\"']" options:0 error:nil];
        relRe = [NSRegularExpression regularExpressionWithPattern:@"(?is)\\brel\\s*=\\s*[\"']?([^\"'>]+)[\"']?" options:0 error:nil];
        typeRe = [NSRegularExpression regularExpressionWithPattern:@"(?is)\\btype\\s*=\\s*[\"']?([^\"'>]+)[\"']?" options:0 error:nil];
    });
    NSMutableSet<NSString *> *seen = [NSMutableSet set];
    void (^add)(NSMutableArray<NSString *> *, NSString *) = ^(NSMutableArray<NSString *> *arr, NSString *href) {
        if (!href.length || [seen containsObject:href]) return;
        [seen addObject:href];
        [arr addObject:href];
    };
    NSUInteger linkStart = 0;
    NSTextCheckingResult *linkMatch = nil;
    while (seen.count < 5 && linkStart < html.length &&
           (linkMatch = [linkRe firstMatchInString:html options:0 range:NSMakeRange(linkStart, html.length - linkStart)])) {
        linkStart = linkMatch.range.location + linkMatch.range.length;
        NSString *tag = [html substringWithRange:linkMatch.range];
        NSTextCheckingResult *relMatch = [relRe firstMatchInString:tag options:0 range:NSMakeRange(0, tag.length)];
        NSString *rel = relMatch ? [[tag substringWithRange:[relMatch rangeAtIndex:1]] lowercaseString] : @"";
        BOOL isIcon = [rel rangeOfString:@"icon"].location != NSNotFound;
        if (!isIcon) continue;
        NSTextCheckingResult *hrefMatch = [hrefRe firstMatchInString:tag options:0 range:NSMakeRange(0, tag.length)];
        if (!hrefMatch) continue;
        NSString *raw = [tag substringWithRange:[hrefMatch rangeAtIndex:1]];
        NSURL *abs = [NSURL URLWithString:raw relativeToURL:baseURL];
        NSString *href = abs.absoluteString;
        NSString *type = @"";
        NSTextCheckingResult *typeMatch = [typeRe firstMatchInString:tag options:0 range:NSMakeRange(0, tag.length)];
        if (typeMatch) type = [[tag substringWithRange:[typeMatch rangeAtIndex:1]] lowercaseString];
        NSString *meta = [type stringByAppendingString:href.lowercaseString];
        BOOL isSvg = [meta rangeOfString:@"svg+xml"].location != NSNotFound ||
                     [meta rangeOfString:@".svg"].location != NSNotFound;
        if (isSvg) {
            add(other, href);
        } else if ([rel rangeOfString:@"apple-touch-icon"].location != NSNotFound) {
            add(apple, href);
        } else {
            add(raster, href);
        }
    }
}

- (void)webView:(WKWebView *)page didFinishNavigation:(WKNavigation *)navigation {
    if (page == _glanceWeb) {
        if ([page isKindOfClass:FishPage.class]) {
            FishPage *gp = (FishPage *)page;
            gp.pending = nil;
            gp.intendedURL = page.URL;
        }
        [self updateGlanceURL:page.URL];
        if (_glancePainted) {
            [self finishGlancePaintWatch];
        } else {
            if (_glanceOverlay) _glanceOverlay.hidden = NO;
            [self startGlancePaintWatch];
        }
        return;
    }
    // F25: the reader overlay's own document finishing is the probe's
    // "extraction produced a loadable article" mirror.
    if (page == _readerView) {
        _readerDocReady = YES;
        return;
    }
    if (![page isKindOfClass:FishPage.class]) return;
    if (!fishUsableMarked) { fishUsableMarked = YES; fishPerf(@"first-usable"); }
    FishPage *fishPage = (FishPage *)page;
    for (FishPopupEntry *entry in _popupEntries) {
        if (entry.web != page) continue;
        NSString *host = page.URL.host.length ? page.URL.host : page.title;
        if (host.length) entry.titleLabel.stringValue = host;
    }
    if (fishIsInternalNewTabURL(fishPage.URL)) {
        [self pushNewTabStateToPage:fishPage];
    } else if (![self isPagePrivate:fishPage]) {
        [self recordHistory:fishPage.URL];
    }
    [self captureFaviconForPage:fishPage];
    [self notifyExtensionTabChanged:fishPage];
    if (!fishPage.audioObserved) {
        for (NSNumber *k in _pages.allKeys) {
            if (_pages[k] == page) {
                [self pollPlaybackForKey:k];
                break;
            }
        }
    }
    if (page == self.current) [self updateStoreBannerForPage:(FishPage *)page];
    [self finish:(FishPage *)page navigation:navigation error:nil];
}
- (void)retireFailedDownloadTransient:(WKWebView *)page {
    if (![_downloadTransients containsObject:page]) return;
    // A transient whose download is already running stays alive until the
    // download delegates settle it; only never-started loads retire here.
    for (FishDownloadRecord *record in _downloads) {
        if (record.transientView == page) return;
    }
    [_downloadTransients removeObject:page];
    [page removeFromSuperview];
}

- (void)webView:(WKWebView *)page didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [self retireFailedDownloadTransient:page];
    if (page == _glanceWeb) {
        if ([page isKindOfClass:FishPage.class]) ((FishPage *)page).pending = nil;
        if (!([error.domain isEqual:NSURLErrorDomain] && error.code == NSURLErrorCancelled)) {
            if (_glanceOverlay) {
                _glanceOverlay.hidden = YES;
                _glanceOverlay.image = nil;
            }
            _glancePainted = YES;
        }
        return;
    }
    if (![page isKindOfClass:FishPage.class]) return;
    [self finish:(FishPage *)page navigation:navigation error:error];
}
- (void)webView:(WKWebView *)page didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [self retireFailedDownloadTransient:page];
    if (page == _glanceWeb) {
        if ([page isKindOfClass:FishPage.class]) ((FishPage *)page).pending = nil;
        if (!([error.domain isEqual:NSURLErrorDomain] && error.code == NSURLErrorCancelled)) {
            if (_glanceOverlay) {
                _glanceOverlay.hidden = YES;
                _glanceOverlay.image = nil;
            }
            _glancePainted = YES;
        }
        return;
    }
    if (![page isKindOfClass:FishPage.class]) return;
    [self finish:(FishPage *)page navigation:navigation error:error];
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)view {
    if (view == _glanceWeb) {
        _glancePainted = NO;
        _glancePaintHandled = NO;
        _glancePaintGeneration += 1;
        if (_glanceOverlay) {
            _glanceOverlay.image = nil;
            _glanceOverlay.hidden = NO;
        }
        return;
    }
    if (![view isKindOfClass:FishPage.class]) return;
    FishPage *page = (FishPage *)view;
    page.painted = NO;
    page.paintWatchActive = NO;
    page.paintGeneration += 1;
    page.pending = nil;
    page.failure = @"Web content process stopped";
    page.failureDomain = @"FishKit";
    page.failureCode = 0;
    page.failureURL = page.URL.absoluteString;
    if (page == self.current) [self refresh];
}

// ------------------------------------------------------------------- F13
// Downloads: attachment responses become WKDownload objects instead of
// committed pages. Only main-frame responses reach the response policy, so
// subframe downloads are a deferral; the records array is the mirror Blood
// reads through the fish_download_* getters.

// Extensions a browser normally downloads instead of rendering, whatever
// MIME type the server labels them with (the inline octet-stream .exe is
// the motivating case: WebKit cannot show it, and allowing the navigation
// strands the tab on a failed page). Renderable types (.pdf, images,
// media) are deliberately absent — canShowMIMEType keeps those inline.
static BOOL fishHasDownloadableExtension(NSString *pathOrName) {
    if (!pathOrName.length) return NO;
    NSString *name = pathOrName;
    NSRange cut = [name rangeOfCharacterFromSet:[NSCharacterSet characterSetWithCharactersInString:@"?#"]];
    if (cut.location != NSNotFound) name = [name substringToIndex:cut.location];
    NSString *lower = name.lastPathComponent.lowercaseString;
    static NSArray<NSString *> *extensions;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        extensions = @[@".exe", @".msi", @".dmg", @".pkg", @".deb", @".rpm", @".apk",
                       @".appimage", @".zip", @".tar", @".gz", @".tgz", @".bz2", @".xz",
                       @".7z", @".rar", @".iso", @".img", @".jar", @".war", @".cab",
                       @".crx", @".xpi"];
    });
    for (NSString *ext in extensions) {
        if ([lower hasSuffix:ext]) return YES;
    }
    return NO;
}

static BOOL fishIsExtPackageMIMEOrName(NSString *mime, NSString *nameOrURL) {
    NSString *m = mime.lowercaseString ?: @"";
    if ([m containsString:@"application/x-xpinstall"] ||
        [m containsString:@"application/x-chrome-extension"]) {
        return YES;
    }
    NSString *n = nameOrURL.lowercaseString ?: @"";
    NSRange q = [n rangeOfCharacterFromSet:[NSCharacterSet characterSetWithCharactersInString:@"?#"]];
    if (q.location != NSNotFound) n = [n substringToIndex:q.location];
    return [n hasSuffix:@".xpi"] || [n hasSuffix:@".crx"];
}

// Resolution order: probe env override, then the user's saved setting
// (Blood pushes it via fish_download_set_dir at startup and on change),
// then the platform default — ~/Downloads inside the app bundle, the temp
// fishkit-downloads folder for bare probe binaries.
- (NSString *)downloadsFolder {
    NSString *folder = nil;
    NSString *envDir = NSProcessInfo.processInfo.environment[@"FISHKIT_DOWNLOADS_DIR"];
    if (envDir.length) {
        folder = envDir.stringByExpandingTildeInPath;
    } else if (_downloadDirOverride.length) {
        folder = _downloadDirOverride.stringByExpandingTildeInPath;
    } else if ([NSBundle.mainBundle.bundlePath hasSuffix:@".app"]) {
        folder = NSSearchPathForDirectoriesInDomains(NSDownloadsDirectory, NSUserDomainMask, YES).firstObject
            ?: [NSTemporaryDirectory() stringByAppendingPathComponent:@"fishkit-downloads"];
    } else {
        folder = [NSTemporaryDirectory() stringByAppendingPathComponent:@"fishkit-downloads"];
    }
    [[NSFileManager defaultManager] createDirectoryAtPath:folder withIntermediateDirectories:YES attributes:nil error:nil];
    return folder;
}

// Explicit download of an arbitrary URL (context-menu "Download Linked
// File", target=_blank download links): load it in a hidden transient web
// view so the response policy turns it into a WKDownload without touching
// any visible page. The transient is retired when its download settles.
- (BOOL)startDownloadForURL:(NSURL *)url {
    if (!url || _detached || !_clip) return NO;
    NSString *scheme = url.scheme.lowercaseString ?: @"";
    if (![scheme isEqualToString:@"http"] && ![scheme isEqualToString:@"https"] &&
        ![scheme isEqualToString:@"blob"] && ![scheme isEqualToString:@"data"]) {
        return NO;
    }
    WKWebViewConfiguration *configuration = [WKWebViewConfiguration new];
    fishEnableElementFullscreen(configuration);
    configuration.websiteDataStore = _store ?: WKWebsiteDataStore.defaultDataStore;
    WKWebView *view = [[WKWebView alloc] initWithFrame:NSZeroRect configuration:configuration];
    view.navigationDelegate = self;
    view.hidden = YES;
    [_downloadTransients addObject:view];
    [_clip addSubview:view];
    [view loadRequest:[NSURLRequest requestWithURL:url]];
    return YES;
}

- (void)cleanupDownloadTransientForRecord:(FishDownloadRecord *)record {
    WKWebView *view = record.transientView;
    if (!view) return;
    record.transientView = nil;
    [_downloadTransients removeObject:view];
    [self silenceAndStopWebView:view];
    [view removeFromSuperview];
}

- (void)startDownloadTimerIfNeeded {
    if (_downloadTimer || _detached) return;
    _downloadTimer = [NSTimer timerWithTimeInterval:0.25 target:self
                                            selector:@selector(pollDownloadProgress)
                                            userInfo:nil repeats:YES];
    _downloadTimer.tolerance = 0.05;
    [[NSRunLoop mainRunLoop] addTimer:_downloadTimer forMode:NSRunLoopCommonModes];
}

- (void)stopDownloadTimerIfIdle {
    BOOL anyRunning = NO;
    for (FishDownloadRecord *record in _downloads) {
        if (record.state == 0) { anyRunning = YES; break; }
    }
    if (!anyRunning && _downloadTimer) {
        [_downloadTimer invalidate];
        _downloadTimer = nil;
    }
}

// WKDownload exposes no progress; the destination file's size is the
// received-byte count. Poll it while anything is running and bump the
// revision mirror so Blood re-reads (and wakes) only on real movement.
- (void)pollDownloadProgress {
    BOOL changed = NO;
    BOOL anyRunning = NO;
    for (FishDownloadRecord *record in _downloads) {
        if (record.state != 0) continue;
        anyRunning = YES;
        NSString *path = record.destinationURL.path;
        if (!path.length) continue;
        NSDictionary *attrs = [NSFileManager.defaultManager attributesOfItemAtPath:path error:nil];
        uint64_t size = [attrs[NSFileSize] unsignedLongLongValue];
        if (size != record.receivedBytes) {
            record.receivedBytes = size;
            self.downloadRevision += 1;
            changed = YES;
        }
    }
    if (changed && !_detached) [self wakeBlood];
    if (!anyRunning) [self stopDownloadTimerIfIdle];
}

- (void)webView:(WKWebView *)page decidePolicyForNavigationResponse:(WKNavigationResponse *)response
        decisionHandler:(void (^)(WKNavigationResponsePolicy))reply {
    // Synthesized responses (loadHTMLString fixtures) carry no HTTP headers.
    NSURLResponse *received = response.response;
    NSString *disposition = [received isKindOfClass:NSHTTPURLResponse.class]
        ? [(NSHTTPURLResponse *)received valueForHTTPHeaderField:@"Content-Disposition"] ?: @""
        : @"";
    BOOL isExtPkg = fishIsExtPackageMIMEOrName(received.MIMEType, received.URL.path) ||
                    fishIsExtPackageMIMEOrName(received.MIMEType, received.suggestedFilename);
    // Main-frame downloads: explicit attachment, anything WebKit cannot
    // render (covers inline application/octet-stream), or a known
    // downloadable extension under a misleading label. Extension packages
    // download from any frame, as before.
    BOOL isDownload = isExtPkg;
    if (response.forMainFrame) {
        NSString *mime = received.MIMEType.lowercaseString ?: @"";
        if ([disposition.lowercaseString containsString:@"attachment"] ||
            !response.canShowMIMEType ||
            [mime isEqualToString:@"application/octet-stream"] ||
            fishHasDownloadableExtension(received.URL.path) ||
            fishHasDownloadableExtension(received.suggestedFilename)) {
            isDownload = YES;
        }
    }
    if (isDownload && [page isKindOfClass:FishPage.class]) {
        // Remember the transition so finish: can ignore the provisional
        // failure WebKit emits when the navigation becomes a download, no
        // matter which callback arrives first.
        ((FishPage *)page).downloadTransition = YES;
    }
    reply(isDownload ? WKNavigationResponsePolicyDownload : WKNavigationResponsePolicyAllow);
}

- (void)noteDownloadBecame:(WKDownload *)download page:(WKWebView *)page {
    download.delegate = self;
    if (page) [_downloadSourceViews setObject:page forKey:download];
    if ([page isKindOfClass:FishPage.class]) {
        // Action-level download decisions skip the response policy; flag
        // the transition there too so finish: recognises it either way.
        ((FishPage *)page).downloadTransition = YES;
    }
    // The originating page keeps its committed content: drop the pending
    // navigation so the cancelled provisional navigation is never recorded
    // as a page failure ("Page unavailable").
    if ([page isKindOfClass:FishPage.class]) {
        FishPage *fp = (FishPage *)page;
        BOOL wasCurrent = (fp == self.current);
        fp.pending = nil;
        if (wasCurrent) [self refresh];
    }
}

- (void)webView:(WKWebView *)page navigationAction:(WKNavigationAction *)action
        didBecomeDownload:(WKDownload *)download {
    (void)action;
    [self noteDownloadBecame:download page:page];
}

- (void)webView:(WKWebView *)page navigationResponse:(WKNavigationResponse *)response
        didBecomeDownload:(WKDownload *)download {
    (void)response;
    [self noteDownloadBecame:download page:page];
}

- (void)download:(WKDownload *)download
        decideDestinationUsingResponse:(NSURLResponse *)response
                    suggestedFilename:(NSString *)suggestedFilename
                    completionHandler:(void (^)(NSURL * _Nullable))completion {
    FishDownloadRecord *record = [FishDownloadRecord new];
    record.suggestedFilename = suggestedFilename.lastPathComponent.length
        ? suggestedFilename.lastPathComponent
        : @"download";
    record.state = 0;
    record.download = download;
    record.expectedBytes = response.expectedContentLength > 0 ? response.expectedContentLength : 0;
    record.receivedBytes = 0;
    record.startedAt = [NSDate date];
    WKWebView *sourceView = [_downloadSourceViews objectForKey:download];
    if (sourceView && [_downloadTransients containsObject:sourceView]) {
        record.transientView = sourceView;
    }
    if ([sourceView isKindOfClass:FishPage.class] && response.URL) {
        FishPage *fp = (FishPage *)sourceView;
        // Hold what the page showed before the download. A download that
        // follows the page's current hold keeps the existing hold: the
        // user still sees the same page. Otherwise take the provisional
        // snapshot, skipping anything that is itself the new download URL.
        if ([fp.heldDownloadURL isEqual:response.URL]) {
            // Re-download of the URL the page is already held on: keep it.
        } else {
            NSURL *before = fp.urlBeforeDownload;
            // A prior download's hold is what the page still shows when the
            // page never committed (download-chained navigations): keep it
            // too, unless it is this download's own URL.
            if (!before || [before isEqual:response.URL]) before = fp.heldDownloadURL;
            if (!before || [before isEqual:response.URL]) before = fp.urlBeforeProvisional;
            if (before && [before isEqual:response.URL]) before = nil;
            fp.urlBeforeDownload = before;
        }
        fp.heldDownloadURL = response.URL;
    }
    BOOL isExtPkg = fishIsExtPackageMIMEOrName(response.MIMEType, record.suggestedFilename) ||
                    fishIsExtPackageMIMEOrName(response.MIMEType, response.URL.path);
    record.isExtensionPackage = isExtPkg;
    [self.downloads addObject:record];
    self.downloadRevision += 1;
    NSURL *destination = nil;
    if (isExtPkg) {
        NSString *folder = [NSTemporaryDirectory() stringByAppendingPathComponent:@"fishkit-ext-dl"];
        [[NSFileManager defaultManager] createDirectoryAtPath:folder withIntermediateDirectories:YES attributes:nil error:nil];
        destination = [NSURL fileURLWithPath:[folder stringByAppendingPathComponent:record.suggestedFilename]];
        [[NSFileManager defaultManager] removeItemAtURL:destination error:nil];
    } else {
        destination = fishUniqueDestinationURL([self downloadsFolder], record.suggestedFilename);
    }
    record.destinationURL = destination;
    completion(destination);
    [self startDownloadTimerIfNeeded];
    [self refresh];
}

- (void)downloadDidFinish:(WKDownload *)download {
    FishDownloadRecord *matched = nil;
    for (FishDownloadRecord *record in self.downloads) {
        if (record.download == download) {
            record.state = 1;
            NSDictionary *attrs = [NSFileManager.defaultManager attributesOfItemAtPath:record.destinationURL.path error:nil];
            record.receivedBytes = [attrs[NSFileSize] unsignedLongLongValue];
            matched = record;
            self.downloadRevision += 1;
        }
    }
    if (matched) {
        [_downloadSourceViews removeObjectForKey:download];
        [self cleanupDownloadTransientForRecord:matched];
    }
    [self stopDownloadTimerIfIdle];
    if (matched.isExtensionPackage && matched.destinationURL.path.length) {
        NSString *dlPath = matched.destinationURL.path;
        NSString *rawName = matched.suggestedFilename.stringByDeletingPathExtension;
        if (!rawName.length) rawName = @"extension";
        NSString *folderName = fishSanitizeExtID(rawName);
        BOOL isCRX = [dlPath.pathExtension.lowercaseString isEqualToString:@"crx"] ||
                     [matched.suggestedFilename.lowercaseString hasSuffix:@".crx"];
        NSString *stageDir = [NSTemporaryDirectory() stringByAppendingPathComponent:
            [NSString stringWithFormat:@"fishkit-stage-%u", arc4random()]];
        BOOL ok = isCRX
            ? [self unpackCRXAtPath:dlPath intoDirectory:stageDir]
            : [self unzipArchiveAtPath:dlPath intoDirectory:stageDir];
        [[NSFileManager defaultManager] removeItemAtPath:dlPath error:nil];
        if (!ok) {
            [[NSFileManager defaultManager] removeItemAtPath:stageDir error:nil];
            _extDiagnostic = @"Failed to unpack downloaded extension package";
            [self wakeBlood];
        } else {
            NSString *sourceLabel = isCRX ? @"Downloaded CRX package" : @"Downloaded XPI package";
            [self confirmAndCommitStagedExtensionAtDir:stageDir folderName:folderName sourceLabel:sourceLabel];
        }
    }
    [self refresh];
}

- (void)download:(WKDownload *)download didFailWithError:(NSError *)error resumeData:(NSData *)resumeData {
    (void)resumeData;
    BOOL cancelled = [error.domain isEqualToString:NSURLErrorDomain] && error.code == NSURLErrorCancelled;
    FishDownloadRecord *matched = nil;
    for (FishDownloadRecord *record in self.downloads) {
        if (record.download == download) {
            record.state = cancelled ? 3 : 2;
            record.errorMessage = cancelled ? nil : (error.localizedDescription ?: @"Download failed");
            matched = record;
            self.downloadRevision += 1;
        }
    }
    if (matched) {
        [_downloadSourceViews removeObjectForKey:download];
        [self cleanupDownloadTransientForRecord:matched];
    }
    [self stopDownloadTimerIfIdle];
    [self refresh];
}

// ------------------------------------------------------------------- F15
// Count authentication and media-capture requests in the diagnostics
// mirror Blood polls. Server trust keeps the designed default
// check — verified chains proceed untouched — while an unverifiable one
// (self-signed home-router certs, unknown issuers) asks once per host.

- (void)webView:(WKWebView *)page didReceiveAuthenticationChallenge:(NSURLAuthenticationChallenge *)challenge
        completionHandler:(void (^)(NSURLSessionAuthChallengeDisposition, NSURLCredential * _Nullable))reply {
    (void)page;
    NSString *method = challenge.protectionSpace.authenticationMethod;
    if ([method isEqualToString:NSURLAuthenticationMethodServerTrust]) {
        [self answerServerTrustChallenge:challenge reply:reply];
        return;
    }
    self.challengeCount += 1;
    [self wakeBlood];
    // A 401 can negotiate a system-managed scheme such as PrivateToken.
    // Let WebKit choose how to respond without supplying a fixture password.
    reply(NSURLSessionAuthChallengePerformDefaultHandling, nil);
}

- (void)answerServerTrustChallenge:(NSURLAuthenticationChallenge *)challenge
                             reply:(void (^)(NSURLSessionAuthChallengeDisposition, NSURLCredential * _Nullable))reply {
    SecTrustRef trust = challenge.protectionSpace.serverTrust;
    NSString *host = challenge.protectionSpace.host.lowercaseString;
    if (!trust || !host.length) {
        reply(NSURLSessionAuthChallengePerformDefaultHandling, nil);
        return;
    }
    CFErrorRef trustError = NULL;
    BOOL verified = SecTrustEvaluateWithError(trust, &trustError);
    if (trustError) CFRelease(trustError);
    if (verified) {
        reply(NSURLSessionAuthChallengePerformDefaultHandling, nil);
        return;
    }
    [_unverifiedCertHosts addObject:host];
    if ([self.trustedCertHosts containsObject:host]) {
        reply(NSURLSessionAuthChallengeUseCredential, [NSURLCredential credentialForTrust:trust]);
        return;
    }
    NSMutableArray *queued = [_pendingCertChallenges objectForKey:host];
    if (queued) {
        // This host's prompt is already up: join its queue so the decision
        // answers every pending connection exactly once.
        [queued addObject:@[challenge, reply]];
        return;
    }
    NSMutableArray *queue = [NSMutableArray arrayWithObject:@[challenge, reply]];
    [_pendingCertChallenges setObject:queue forKey:host];
    self.challengeCount += 1;
    [self wakeBlood];
    [self promptUntrustedCertForHost:host queue:queue];
}

- (void)promptUntrustedCertForHost:(NSString *)host queue:(NSMutableArray *)queue {
    const char *promptMode = getenv("FISHKIT_CERT_PROMPT");
    if (promptMode && strcmp(promptMode, "deny") == 0) {
        [_pendingCertChallenges removeObjectForKey:host];
        [self finishCertQueue:queue accepted:NO];
        return;
    }
    NSWindow *win = _clip.window;
    if (!win) {
        [_pendingCertChallenges removeObjectForKey:host];
        [self finishCertQueue:queue accepted:NO];
        return;
    }
    NSAlert *alert = [NSAlert new];
    alert.alertStyle = NSAlertStyleWarning;
    alert.messageText = [NSString stringWithFormat:@"The certificate for \"%@\" can't be verified", host];
    alert.informativeText = @"The site presented a certificate Surffish can't verify — it may be self-signed or from an unknown issuer. Continuing accepts this certificate for this site on this device.";
    [alert addButtonWithTitle:@"Continue"];
    [alert addButtonWithTitle:@"Don't Continue"];
    __weak FishPages *weakSelf = self;
    [alert beginSheetModalForWindow:win completionHandler:^(NSModalResponse resp) {
        FishPages *owner = weakSelf;
        NSMutableArray *pending = owner ? [owner.pendingCertChallenges objectForKey:host] : nil;
        if (owner && pending) [owner.pendingCertChallenges removeObjectForKey:host];
        BOOL accepted = resp == NSAlertFirstButtonReturn;
        if (accepted && owner) [owner rememberTrustedCertHost:host];
        // Answer every queued challenge exactly once even if the owner
        // detached while the sheet was up.
        [(owner ?: self) finishCertQueue:(pending ?: queue) accepted:accepted];
    }];
}

- (void)finishCertQueue:(NSArray *)queue accepted:(BOOL)accepted {
    for (NSArray *entry in queue) {
        NSURLAuthenticationChallenge *challenge = entry[0];
        void (^reply)(NSURLSessionAuthChallengeDisposition, NSURLCredential * _Nullable) = entry[1];
        if (accepted) {
            reply(NSURLSessionAuthChallengeUseCredential,
                  [NSURLCredential credentialForTrust:challenge.protectionSpace.serverTrust]);
        } else {
            // Default handling fails the load like before ("Page unavailable").
            reply(NSURLSessionAuthChallengePerformDefaultHandling, nil);
        }
    }
}

- (void)rememberTrustedCertHost:(NSString *)host {
    if (!host.length) return;
    [self.trustedCertHosts addObject:host];
    NSMutableArray *sorted = [self.trustedCertHosts.allObjects mutableCopy];
    [sorted sortUsingSelector:@selector(compare:)];
    [fishDefaults() setObject:sorted forKey:@"fishkit.certTrustedHosts"];
}

- (void)webView:(WKWebView *)page requestMediaCapturePermissionForOrigin:(WKSecurityOrigin *)origin
        initiatedByFrame:(WKFrameInfo *)frame type:(WKMediaCaptureType)type
        decisionHandler:(void (^)(WKPermissionDecision))reply {
    (void)page;
    (void)origin;
    (void)frame;
    (void)type;
    self.permissionCount += 1;
    [self wakeBlood];
    NSLog(@"F15 permission fired for %@", origin.host);
    reply(WKPermissionDecisionGrant);
}

// F20: geolocation permission — the macOS 27 delegate surface. NSH has no
// precedent here, so FishKit grants and counts like the media prompt.
- (void)webView:(WKWebView *)page requestGeolocationPermissionForOrigin:(WKSecurityOrigin *)origin
        initiatedByFrame:(WKFrameInfo *)frame
        decisionHandler:(void (^)(WKPermissionDecision))reply {
    (void)page;
    (void)origin;
    (void)frame;
    self.geolocationCount += 1;
    [self wakeBlood];
    NSLog(@"F20 geolocation fired for %@", origin.host);
    reply(WKPermissionDecisionGrant);
}

// ------------------------------------------------------------------- F12
// The extension registry: one controller per load, match patterns and
// permissions granted from the bundled manifest natively (the FFI carries
// only u32/u64, so no strings cross it), adapters over the live FishPage
// views and a fresh identifier for every load.

// F13: copy a fixture outside the main bundle; WebKit's extension loader
// misbehaves on URLs inside the running bundle (see loadExtensionFixture).
- (NSURL *)stageFixture:(NSURL *)fixture {
    NSString *staged = [NSTemporaryDirectory() stringByAppendingPathComponent:@"fishwindow-test-ext"];
    NSFileManager *fm = NSFileManager.defaultManager;
    [fm removeItemAtPath:staged error:nil];
    NSError *error;
    if (![fm copyItemAtPath:fixture.path toPath:staged error:&error]) return fixture;
    return [NSURL fileURLWithPath:staged isDirectory:YES];
}

- (NSURL *)resolveExtensionOverride:(NSString *)raw {
    if (!raw.length) return nil;
    NSString *expanded = raw.stringByExpandingTildeInPath;
    NSFileManager *fm = NSFileManager.defaultManager;
    if ([fm fileExistsAtPath:expanded]) return [NSURL fileURLWithPath:expanded isDirectory:YES];
    if (![expanded hasPrefix:@"/"]) {
        // When launched via `open Surffish.app`, cwd is `/`; walk up from the
        // app bundle path so repo-relative overrides like `poc/fishkit/extensions/bramble` work.
        NSString *probe = NSBundle.mainBundle.bundlePath;
        for (int i = 0; i < 6 && probe.length > 1; i++) {
            probe = probe.stringByDeletingLastPathComponent;
            NSString *candidate = [probe stringByAppendingPathComponent:expanded];
            if ([fm fileExistsAtPath:candidate]) return [NSURL fileURLWithPath:candidate isDirectory:YES];
        }
    }
    return [NSURL fileURLWithPath:expanded isDirectory:YES];
}

static NSString *fishExtensionsDirPath(void) {
    NSString *sup = fishSupportDirPath();
    return sup.length ? [sup stringByAppendingPathComponent:@"Extensions"] : nil;
}

static NSString *fishSanitizeExtID(NSString *raw) {
    NSMutableString *out = [NSMutableString string];
    for (NSUInteger i = 0; i < raw.length; i++) {
        unichar c = [raw characterAtIndex:i];
        if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_') {
            [out appendFormat:@"%C", c];
        } else {
            [out appendString:@"-"];
        }
    }
    return out.length ? out : @"extension";
}

static NSString *fishSHA256HexOfFile(NSString *path) {
    NSFileHandle *fh = [NSFileHandle fileHandleForReadingAtPath:path];
    if (!fh) return nil;
    CC_SHA256_CTX ctx;
    CC_SHA256_Init(&ctx);
    while (YES) {
        @autoreleasepool {
            NSData *chunk = [fh readDataOfLength:65536];
            if (!chunk.length) break;
            CC_SHA256_Update(&ctx, chunk.bytes, (CC_LONG)chunk.length);
        }
    }
    [fh closeFile];
    unsigned char digest[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256_Final(digest, &ctx);
    NSMutableString *hex = [NSMutableString stringWithCapacity:CC_SHA256_DIGEST_LENGTH * 2];
    for (int i = 0; i < CC_SHA256_DIGEST_LENGTH; i++) [hex appendFormat:@"%02x", digest[i]];
    return hex;
}

// Store identity for an installed extension folder: the metadata written by
// AMO installs wins, then the manifest's gecko id, then the cws-<id> folder
// convention. Local folder installs have no store key and are not updated.
static NSString *fishStoreKeyForExtensionDir(NSString *dir, NSDictionary *manifest) {
    if (!dir.length) return @"";
    NSString *metaPath = [dir stringByAppendingPathComponent:@".surffish-store.json"];
    NSData *metaData = [NSData dataWithContentsOfFile:metaPath];
    if (metaData.length) {
        id meta = [NSJSONSerialization JSONObjectWithData:metaData options:0 error:nil];
        if ([meta isKindOfClass:NSDictionary.class]) {
            id key = ((NSDictionary *)meta)[@"store_key"];
            if ([key isKindOfClass:NSString.class] && [(NSString *)key length]) return key;
        }
    }
    NSDictionary *gecko = nil;
    id bss = manifest[@"browser_specific_settings"];
    if ([bss isKindOfClass:NSDictionary.class]) gecko = ((NSDictionary *)bss)[@"gecko"];
    if (![gecko isKindOfClass:NSDictionary.class]) {
        id apps = manifest[@"applications"];
        if ([apps isKindOfClass:NSDictionary.class]) gecko = ((NSDictionary *)apps)[@"gecko"];
    }
    if ([gecko isKindOfClass:NSDictionary.class]) {
        id gid = ((NSDictionary *)gecko)[@"id"];
        if ([gid isKindOfClass:NSString.class] && [(NSString *)gid length]) {
            return [@"amo:" stringByAppendingString:(NSString *)gid];
        }
    }
    NSString *folder = dir.lastPathComponent;
    if ([folder hasPrefix:@"cws-"] && folder.length > 4) {
        return [@"cws:" stringByAppendingString:[folder substringFromIndex:4]];
    }
    return @"";
}

static NSString *fishAmoApiBase(void) {
    NSString *override = NSProcessInfo.processInfo.environment[@"FISHKIT_AMO_API_BASE"];
    if (override.length) return override;
    return @"https://addons.mozilla.org/api/v5/addons/addon/";
}

- (BOOL)unzipArchiveAtPath:(NSString *)archivePath intoDirectory:(NSString *)destDir {
    NSFileManager *fm = NSFileManager.defaultManager;
    [fm removeItemAtPath:destDir error:nil];
    [fm createDirectoryAtPath:destDir withIntermediateDirectories:YES attributes:nil error:nil];
    NSTask *task = [NSTask new];
    task.executableURL = [NSURL fileURLWithPath:@"/usr/bin/unzip"];
    task.arguments = @[@"-q", @"-o", archivePath, @"-d", destDir];
    task.standardOutput = [NSPipe pipe];
    task.standardError = [NSPipe pipe];
    if (![task launchAndReturnError:nil]) return NO;
    [task waitUntilExit];
    return task.terminationStatus == 0 &&
        [fm fileExistsAtPath:[destDir stringByAppendingPathComponent:@"manifest.json"]];
}

- (BOOL)unpackCRXAtPath:(NSString *)crxPath intoDirectory:(NSString *)destDir {
    NSData *raw = [NSData dataWithContentsOfFile:crxPath];
    if (raw.length < 16) return NO;
    const uint8_t *b = (const uint8_t *)raw.bytes;
    if (b[0] != 'C' || b[1] != 'r' || b[2] != '2' || b[3] != '4') {
        return [self unzipArchiveAtPath:crxPath intoDirectory:destDir];
    }
    uint32_t ver = (uint32_t)b[4] | ((uint32_t)b[5] << 8) | ((uint32_t)b[6] << 16) | ((uint32_t)b[7] << 24);
    NSUInteger zipOff = 0;
    if (ver == 3) {
        uint32_t hdrLen = (uint32_t)b[8] | ((uint32_t)b[9] << 8) | ((uint32_t)b[10] << 16) | ((uint32_t)b[11] << 24);
        zipOff = (NSUInteger)12 + hdrLen;
    } else if (ver == 2) {
        uint32_t keyLen = (uint32_t)b[8] | ((uint32_t)b[9] << 8) | ((uint32_t)b[10] << 16) | ((uint32_t)b[11] << 24);
        uint32_t sigLen = (uint32_t)b[12] | ((uint32_t)b[13] << 8) | ((uint32_t)b[14] << 16) | ((uint32_t)b[15] << 24);
        zipOff = (NSUInteger)16 + keyLen + sigLen;
    } else {
        return NO;
    }
    if (zipOff + 4 > raw.length) return NO;
    if (b[zipOff] != 'P' || b[zipOff + 1] != 'K') return NO;
    NSData *zipData = [raw subdataWithRange:NSMakeRange(zipOff, raw.length - zipOff)];
    NSString *tmpZip = [NSTemporaryDirectory() stringByAppendingPathComponent:
        [NSString stringWithFormat:@"fishkit-crx-%u.zip", arc4random()]];
    if (![zipData writeToFile:tmpZip atomically:YES]) return NO;
    BOOL ok = [self unzipArchiveAtPath:tmpZip intoDirectory:destDir];
    [[NSFileManager defaultManager] removeItemAtPath:tmpZip error:nil];
    return ok;
}

static BOOL fishIsChromeExtID(NSString *s) {
    if (s.length != 32) return NO;
    for (NSUInteger i = 0; i < 32; i++) {
        unichar c = [s characterAtIndex:i];
        if (c < 'a' || c > 'p') return NO;
    }
    return YES;
}

- (void)updateStoreBannerForPage:(FishPage *)page {
    if (!_storeBanner) return;
    if (!page || page != self.current || page.hidden || !page.URL) {
        _storeBanner.hidden = YES;
        _storeBannerKind = nil;
        _storeBannerID = nil;
        return;
    }
    NSString *urlStr = page.URL.absoluteString ?: @"";
    NSString *host = page.URL.host.lowercaseString ?: @"";
    NSString *path = page.URL.path ?: @"";
    NSString *lowPath = path.lowercaseString;
    NSString *kind = nil;
    NSString *extID = nil;
    NSString *labelText = nil;
    if ([host isEqualToString:@"chromewebstore.google.com"] || [host isEqualToString:@"chrome.google.com"]) {
        NSRange r = [lowPath rangeOfString:@"/detail/"];
        if (r.location != NSNotFound) {
            NSString *rest = [lowPath substringFromIndex:NSMaxRange(r)];
            NSRange q = [rest rangeOfCharacterFromSet:[NSCharacterSet characterSetWithCharactersInString:@"?#"]];
            if (q.location != NSNotFound) rest = [rest substringToIndex:q.location];
            for (NSString *seg in [rest componentsSeparatedByString:@"/"]) {
                if (fishIsChromeExtID(seg)) extID = seg;
            }
            if (extID.length) {
                kind = @"chrome";
                labelText = @"Chrome Web Store extension — WebKit APIs checked before install";
            }
        }
    } else if ([host isEqualToString:@"addons.mozilla.org"]) {
        NSRange r = [lowPath rangeOfString:@"/addon/"];
        if (r.location != NSNotFound) {
            NSString *rest = [path substringFromIndex:NSMaxRange(r)];
            NSRange q = [rest rangeOfCharacterFromSet:[NSCharacterSet characterSetWithCharactersInString:@"?#"]];
            if (q.location != NSNotFound) rest = [rest substringToIndex:q.location];
            for (NSString *seg in [rest componentsSeparatedByString:@"/"]) {
                if (seg.length) {
                    extID = seg;
                    break;
                }
            }
            if (extID.length) {
                kind = @"amo";
                labelText = @"Firefox Add-on — WebKit APIs checked before install";
            }
        }
    }
    if (!kind.length || !extID.length) {
        _storeBanner.hidden = YES;
        _storeBannerKind = nil;
        _storeBannerID = nil;
        if (_storeBannerDismissedURL.length && ![_storeBannerDismissedURL isEqualToString:urlStr]) {
            _storeBannerDismissedURL = nil;
        }
        return;
    }
    if ([_storeBannerDismissedURL isEqualToString:urlStr]) {
        _storeBanner.hidden = YES;
        return;
    }
    if (_storeBannerDismissedURL.length && ![_storeBannerDismissedURL isEqualToString:urlStr]) {
        _storeBannerDismissedURL = nil;
    }
    _storeBannerKind = kind;
    _storeBannerID = extID;
    _storeBannerLabel.stringValue = labelText;
    BOOL wasHidden = _storeBanner.hidden;
    _storeBanner.hidden = NO;
    if (wasHidden && _storeBanner.superview == _clip) {
        [self raiseOverlays];
    }
}

- (void)installFromStoreBanner:(id)sender {
    (void)sender;
    NSString *kind = [_storeBannerKind copy];
    NSString *extID = [_storeBannerID copy];
    _storeBanner.hidden = YES;
    if (!kind.length || !extID.length) return;
    if ([kind isEqualToString:@"chrome"]) {
        [self installExtensionFromChrome:extID];
    } else if ([kind isEqualToString:@"amo"]) {
        [self installExtensionFromAMO:extID];
    }
}

- (void)dismissStoreBanner:(id)sender {
    (void)sender;
    _storeBannerDismissedURL = self.current.URL.absoluteString;
    _storeBanner.hidden = YES;
}

- (void)confirmAndCommitStagedExtensionAtDir:(NSString *)stageDir
                                   folderName:(NSString *)folderName
                                  sourceLabel:(NSString *)sourceLabel {
    NSFileManager *fm = NSFileManager.defaultManager;
    NSString *mp = [stageDir stringByAppendingPathComponent:@"manifest.json"];
    NSData *data = [NSData dataWithContentsOfFile:mp];
    id parsed = data.length ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
    if (![parsed isKindOfClass:NSDictionary.class]) {
        [fm removeItemAtPath:stageDir error:nil];
        _extDiagnostic = data.length ? @"Invalid manifest.json" : @"Missing manifest.json";
        [self wakeBlood];
        return;
    }
    NSDictionary *manifest = (NSDictionary *)parsed;
    NSString *extName = [manifest[@"name"] isKindOfClass:NSString.class] && [manifest[@"name"] length]
        ? manifest[@"name"]
        : folderName;
    NSString *version = [manifest[@"version"] isKindOfClass:NSString.class] && [manifest[@"version"] length]
        ? manifest[@"version"]
        : @"?";
    NSInteger mv = [manifest[@"manifest_version"] respondsToSelector:@selector(integerValue)]
        ? [manifest[@"manifest_version"] integerValue]
        : 0;

    static NSDictionary<NSString *, NSString *> *supportedMap = nil;
    static NSDictionary<NSString *, NSString *> *partialMap = nil;
    static NSDictionary<NSString *, NSString *> *blockerMap = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        supportedMap = @{
            @"storage": @"storage",
            @"tabs": @"tabs",
            @"activetab": @"activeTab",
            @"scripting": @"scripting",
            @"declarativenetrequest": @"declarativeNetRequest",
            @"declarativenetrequestwithhostaccess": @"declarativeNetRequestWithHostAccess",
            @"declarativenetrequestfeedback": @"declarativeNetRequestFeedback",
            @"webnavigation": @"webNavigation",
            @"contextmenus": @"contextMenus",
            @"alarms": @"alarms",
            @"cookies": @"cookies",
            @"commands": @"commands",
            @"nativemessaging": @"nativeMessaging",
            @"idle": @"idle",
            @"unlimitedstorage": @"unlimitedStorage",
            @"clipboardread": @"clipboardRead",
            @"clipboardwrite": @"clipboardWrite",
            @"webrequest": @"webRequest",
            @"action": @"action",
            @"content_scripts": @"content_scripts",
            @"background": @"background",
            @"host access": @"host access",
        };
        partialMap = @{
            @"sidepanel": @"sidePanel",
            @"side_panel": @"side_panel",
            @"offscreen": @"offscreen",
            @"tabgroups": @"tabGroups",
            @"identity": @"identity",
            @"downloads": @"downloads",
            @"notifications": @"notifications",
            @"bookmarks": @"bookmarks",
            @"history": @"history",
            @"sessions": @"sessions",
            @"webrequestblocking": @"webRequestBlocking",
            @"tabcapture": @"tabCapture",
            @"desktopcapture": @"desktopCapture",
            @"privacy": @"privacy",
            @"management": @"management",
            @"topsites": @"topSites",
            @"browsingdata": @"browsingData",
            @"pagecapture": @"pageCapture",
            @"fontsettings": @"fontSettings",
            @"power": @"power",
            @"tts": @"tts",
        };
        blockerMap = @{
            @"debugger": @"debugger",
            @"proxy": @"proxy",
            @"vpnprovider": @"vpnProvider",
            @"platformkeys": @"platformKeys",
            @"filesystemprovider": @"fileSystemProvider",
            @"documentscan": @"documentScan",
            @"loginstate": @"loginState",
        };
    });

    NSMutableSet<NSString *> *supportedSet = [NSMutableSet set];
    NSMutableSet<NSString *> *partialSet = [NSMutableSet set];
    NSMutableSet<NSString *> *unsupportedSet = [NSMutableSet set];

    void (^classify)(NSString *) = ^(NSString *raw) {
        if (![raw isKindOfClass:NSString.class] || !raw.length) return;
        NSString *low = raw.lowercaseString;
        if ([low hasPrefix:@"enterprise."]) {
            [unsupportedSet addObject:raw];
            return;
        }
        NSString *b = blockerMap[low];
        if (b) { [unsupportedSet addObject:b]; return; }
        NSString *pt = partialMap[low];
        if (pt) { [partialSet addObject:pt]; return; }
        NSString *sp = supportedMap[low];
        if (sp) { [supportedSet addObject:sp]; return; }
    };

    NSArray *perms = [manifest[@"permissions"] isKindOfClass:NSArray.class] ? manifest[@"permissions"] : @[];
    for (id p in perms) classify(p);
    NSArray *optPerms = [manifest[@"optional_permissions"] isKindOfClass:NSArray.class] ? manifest[@"optional_permissions"] : @[];
    for (id p in optPerms) classify(p);
    NSArray *hostPerms = [manifest[@"host_permissions"] isKindOfClass:NSArray.class] ? manifest[@"host_permissions"] : @[];
    if (hostPerms.count > 0) [supportedSet addObject:@"host access"];
    if (manifest[@"side_panel"]) [partialSet addObject:@"side_panel"];
    if (manifest[@"action"] || manifest[@"browser_action"]) [supportedSet addObject:@"action"];
    id cs = manifest[@"content_scripts"];
    if (([cs isKindOfClass:NSArray.class] && [cs count] > 0) || (cs && ![cs isKindOfClass:NSArray.class])) {
        [supportedSet addObject:@"content_scripts"];
    }
    if (manifest[@"declarative_net_request"]) [supportedSet addObject:@"declarativeNetRequest"];
    if (manifest[@"background"]) [supportedSet addObject:@"background"];

    NSArray<NSString *> *supported = [supportedSet.allObjects sortedArrayUsingSelector:@selector(localizedCaseInsensitiveCompare:)];
    NSArray<NSString *> *partial = [partialSet.allObjects sortedArrayUsingSelector:@selector(localizedCaseInsensitiveCompare:)];
    NSArray<NSString *> *unsupported = [unsupportedSet.allObjects sortedArrayUsingSelector:@selector(localizedCaseInsensitiveCompare:)];

    __weak FishPages *weakSelf = self;
    void (^commitInstall)(void) = ^{
        FishPages *owner = weakSelf;
        NSFileManager *fmc = NSFileManager.defaultManager;
        if (!owner || owner.detached) {
            [fmc removeItemAtPath:stageDir error:nil];
            return;
        }
        NSString *extRoot = fishExtensionsDirPath();
        if (!extRoot.length) {
            [fmc removeItemAtPath:stageDir error:nil];
            owner.extDiagnostic = @"Extensions directory unavailable";
            [owner wakeBlood];
            return;
        }
        [fmc createDirectoryAtPath:extRoot withIntermediateDirectories:YES attributes:nil error:nil];
        NSString *dest = [extRoot stringByAppendingPathComponent:folderName];
        [fmc removeItemAtPath:dest error:nil];
        NSError *err = nil;
        if (![fmc moveItemAtPath:stageDir toPath:dest error:&err]) {
            err = nil;
            if (![fmc copyItemAtPath:stageDir toPath:dest error:&err]) {
                [fmc removeItemAtPath:stageDir error:nil];
                owner.extDiagnostic = err.localizedDescription ?: @"Install failed";
                [owner wakeBlood];
                return;
            }
            [fmc removeItemAtPath:stageDir error:nil];
        }
        owner.extDiagnostic = [NSString stringWithFormat:@"Installed %@", extName];
        if (![owner postCmd:FISH_CMD_RELOAD_EXTENSIONS arg:0]) {
            [owner loadExtensionFixture];
        }
        [owner wakeBlood];
    };

    NSWindow *win = _clip.window;
    if (!win) {
        if (unsupported.count > 0) {
            [fm removeItemAtPath:stageDir error:nil];
            _extDiagnostic = [NSString stringWithFormat:@"Blocked: unsupported WebKit APIs (%@)",
                [unsupported componentsJoinedByString:@", "]];
            [self wakeBlood];
        } else {
            commitInstall();
        }
        return;
    }

    dispatch_async(dispatch_get_main_queue(), ^{
        FishPages *owner = weakSelf;
        if (!owner || owner.detached) {
            [NSFileManager.defaultManager removeItemAtPath:stageDir error:nil];
            return;
        }
        NSAlert *alert = [NSAlert new];
        NSMutableString *info = [NSMutableString stringWithFormat:@"Source: %@\n", sourceLabel ?: @"Extension package"];
        [info appendFormat:@"Supported WebKit APIs: %@",
            supported.count ? [supported componentsJoinedByString:@", "] : @"None declared"];
        if (partial.count) {
            [info appendFormat:@"\n\nLimited / Partial in WebKit (affected features may not work): %@",
                [partial componentsJoinedByString:@", "]];
        }
        if (unsupported.count) {
            [info appendFormat:@"\n\nUnsupported in WebKit (cannot install): %@",
                [unsupported componentsJoinedByString:@", "]];
            alert.alertStyle = NSAlertStyleCritical;
            alert.messageText = [NSString stringWithFormat:@"Cannot Install %@", extName];
            [alert addButtonWithTitle:@"Close"];
        } else {
            alert.alertStyle = partial.count ? NSAlertStyleWarning : NSAlertStyleInformational;
            alert.messageText = mv > 0
                ? [NSString stringWithFormat:@"Install %@ (%@ · MV%ld)?", extName, version, (long)mv]
                : [NSString stringWithFormat:@"Install %@ (%@)?", extName, version];
            [alert addButtonWithTitle:(partial.count ? @"Install Anyway" : @"Install Extension")];
            [alert addButtonWithTitle:@"Cancel"];
        }
        alert.informativeText = info;
        [alert beginSheetModalForWindow:win completionHandler:^(NSModalResponse resp) {
            FishPages *sOwner = weakSelf;
            if (!sOwner || sOwner.detached) {
                [NSFileManager.defaultManager removeItemAtPath:stageDir error:nil];
                return;
            }
            if (unsupported.count > 0) {
                [NSFileManager.defaultManager removeItemAtPath:stageDir error:nil];
                sOwner.extDiagnostic = [NSString stringWithFormat:@"Blocked: unsupported WebKit APIs (%@)",
                    [unsupported componentsJoinedByString:@", "]];
                [sOwner wakeBlood];
            } else if (resp == NSAlertFirstButtonReturn) {
                commitInstall();
            } else {
                [NSFileManager.defaultManager removeItemAtPath:stageDir error:nil];
                sOwner.extDiagnostic = [NSString stringWithFormat:@"Cancelled installing %@", extName];
                [sOwner wakeBlood];
            }
        }];
    });
}

- (void)installExtensionFromPanel {
    NSWindow *win = _clip.window;
    NSString *extRoot = fishExtensionsDirPath();
    if (!win || !extRoot.length) return;
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.message = @"Select an unpacked extension folder (containing manifest.json) or a .crx / .xpi / .zip package.";
    panel.canChooseDirectories = YES;
    panel.canChooseFiles = YES;
    panel.allowsMultipleSelection = NO;
    __weak FishPages *weakSelf = self;
    [panel beginSheetModalForWindow:win completionHandler:^(NSModalResponse result) {
        FishPages *owner = weakSelf;
        if (!owner || owner.detached || result != NSModalResponseOK || !panel.URL) return;
        NSURL *picked = panel.URL;
        NSFileManager *fm = NSFileManager.defaultManager;
        BOOL isDir = NO;
        if (![fm fileExistsAtPath:picked.path isDirectory:&isDir]) return;
        NSString *name = fishSanitizeExtID(picked.lastPathComponent.stringByDeletingPathExtension);
        NSString *stageDir = [NSTemporaryDirectory() stringByAppendingPathComponent:
            [NSString stringWithFormat:@"fishkit-stage-%u", arc4random()]];
        if (isDir) {
            if (![fm fileExistsAtPath:[picked.path stringByAppendingPathComponent:@"manifest.json"]]) {
                owner.extDiagnostic = @"Selected folder has no manifest.json";
                [owner wakeBlood];
                return;
            }
            [fm removeItemAtPath:stageDir error:nil];
            NSError *err = nil;
            if (![fm copyItemAtPath:picked.path toPath:stageDir error:&err]) {
                [fm removeItemAtPath:stageDir error:nil];
                owner.extDiagnostic = err.localizedDescription ?: @"Copy failed";
                [owner wakeBlood];
                return;
            }
        } else {
            BOOL ok = [picked.pathExtension.lowercaseString isEqualToString:@"crx"]
                ? [owner unpackCRXAtPath:picked.path intoDirectory:stageDir]
                : [owner unzipArchiveAtPath:picked.path intoDirectory:stageDir];
            if (!ok) {
                [fm removeItemAtPath:stageDir error:nil];
                owner.extDiagnostic = @"Archive failed to unpack or lacks manifest.json";
                [owner wakeBlood];
                return;
            }
        }
        [owner confirmAndCommitStagedExtensionAtDir:stageDir folderName:name sourceLabel:@"Local package"];
    }];
}

- (BOOL)installExtensionFromChrome:(NSString *)extID {
    NSString *trimmed = [[extID stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet] lowercaseString];
    NSString *extRoot = fishExtensionsDirPath();
    if (!fishIsChromeExtID(trimmed) || !extRoot.length) return NO;
    NSString *urlStr = [NSString stringWithFormat:
        @"https://clients2.google.com/service/update2/crx?response=redirect&prodversion=131.0.0.0&acceptformat=crx2,crx3&x=id%%3D%@%%26uc",
        trimmed];
    NSURL *crxURL = [NSURL URLWithString:urlStr];
    if (!crxURL) return NO;
    _extDiagnostic = [NSString stringWithFormat:@"Fetching Chrome extension %@…", trimmed];
    [self wakeBlood];
    __weak FishPages *weakSelf = self;
    NSURLSessionDownloadTask *dlTask = [NSURLSession.sharedSession downloadTaskWithURL:crxURL
        completionHandler:^(NSURL *location, NSURLResponse *dlResp, NSError *dlErr) {
        NSInteger status = [dlResp isKindOfClass:NSHTTPURLResponse.class] ? ((NSHTTPURLResponse *)dlResp).statusCode : 0;
        if (dlErr || !location || (status && (status < 200 || status >= 300))) {
            dispatch_async(dispatch_get_main_queue(), ^{
                FishPages *owner = weakSelf;
                if (!owner || owner.detached) return;
                owner.extDiagnostic = dlErr.localizedDescription ?: @"Chrome Web Store download failed";
                [owner wakeBlood];
            });
            return;
        }
        NSString *folderName = [NSString stringWithFormat:@"cws-%@", trimmed];
        NSString *stageDir = [NSTemporaryDirectory() stringByAppendingPathComponent:
            [NSString stringWithFormat:@"fishkit-stage-%u", arc4random()]];
        NSString *tmpCopy = [NSTemporaryDirectory() stringByAppendingPathComponent:[NSString stringWithFormat:@"%@.crx", folderName]];
        [[NSFileManager defaultManager] removeItemAtPath:tmpCopy error:nil];
        [[NSFileManager defaultManager] copyItemAtPath:location.path toPath:tmpCopy error:nil];
        dispatch_async(dispatch_get_main_queue(), ^{
            FishPages *owner = weakSelf;
            if (!owner || owner.detached) {
                [[NSFileManager defaultManager] removeItemAtPath:tmpCopy error:nil];
                return;
            }
            BOOL ok = [owner unpackCRXAtPath:tmpCopy intoDirectory:stageDir];
            [[NSFileManager defaultManager] removeItemAtPath:tmpCopy error:nil];
            if (!ok) {
                [[NSFileManager defaultManager] removeItemAtPath:stageDir error:nil];
                owner.extDiagnostic = @"Failed to unpack Chrome CRX package";
                [owner wakeBlood];
                return;
            }
            [owner confirmAndCommitStagedExtensionAtDir:stageDir folderName:folderName sourceLabel:@"Chrome Web Store"];
        });
    }];
    [dlTask resume];
    return YES;
}

- (void)installExtensionFromStorePrompt {
    NSWindow *win = _clip.window;
    if (!win) return;
    NSAlert *alert = [NSAlert new];
    alert.alertStyle = NSAlertStyleInformational;
    alert.messageText = @"Install Chrome or Firefox Extension";
    alert.informativeText = @"Paste a Chrome Web Store URL, 32-character Chrome extension ID, Firefox Add-ons URL, or AMO add-on ID. Compatible MV3 extensions unpack and load immediately.";
    NSTextField *input = [[NSTextField alloc] initWithFrame:NSMakeRect(0, 0, 360, 24)];
    input.placeholderString = @"https://chromewebstore.google.com/detail/… or addons.mozilla.org/…";
    NSString *clipStr = [[NSPasteboard generalPasteboard] stringForType:NSPasteboardTypeString] ?: @"";
    if ([clipStr.lowercaseString containsString:@"chromewebstore.google.com"] ||
        [clipStr.lowercaseString containsString:@"chrome.google.com/webstore"] ||
        [clipStr.lowercaseString containsString:@"addons.mozilla.org"]) {
        input.stringValue = [clipStr stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    }
    alert.accessoryView = input;
    [alert addButtonWithTitle:@"Install"];
    [alert addButtonWithTitle:@"Cancel"];
    __weak FishPages *weakSelf = self;
    [alert beginSheetModalForWindow:win completionHandler:^(NSModalResponse resp) {
        FishPages *owner = weakSelf;
        if (!owner || owner.detached || resp != NSAlertFirstButtonReturn) return;
        NSString *raw = [input.stringValue stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
        if (!raw.length) return;
        NSString *low = raw.lowercaseString;
        // 1) Chrome Web Store URL or bare 32-char a-p ID
        if ([low containsString:@"chromewebstore.google.com/"] || [low containsString:@"chrome.google.com/webstore/"]) {
            NSRange r = [low rangeOfString:@"/detail/"];
            if (r.location != NSNotFound) {
                NSString *rest = [low substringFromIndex:NSMaxRange(r)];
                NSRange q = [rest rangeOfCharacterFromSet:[NSCharacterSet characterSetWithCharactersInString:@"?#"]];
                if (q.location != NSNotFound) rest = [rest substringToIndex:q.location];
                NSString *cand = nil;
                for (NSString *seg in [rest componentsSeparatedByString:@"/"]) {
                    if (seg.length) cand = seg;
                }
                if (cand.length == 32 && [owner installExtensionFromChrome:cand]) return;
            }
        }
        if (low.length == 32 && [owner installExtensionFromChrome:low]) return;
        // 2) Firefox AMO URL or GUID/slug
        if ([low containsString:@"addons.mozilla.org/"]) {
            NSRange r = [low rangeOfString:@"/addon/"];
            if (r.location != NSNotFound) {
                NSString *rest = [raw substringFromIndex:NSMaxRange(r)];
                NSRange s = [rest rangeOfString:@"/"];
                NSString *slug = s.location != NSNotFound ? [rest substringToIndex:s.location] : rest;
                if (slug.length && [owner installExtensionFromAMO:slug]) return;
            }
        }
        if ([owner installExtensionFromAMO:raw]) return;
        owner.extDiagnostic = @"Unrecognized Chrome Web Store or Firefox Add-ons URL/ID";
        [owner wakeBlood];
    }];
}

- (BOOL)isExtensionPinnedAtIndex:(NSUInteger)index {
    if (index >= _extIDs.count) return NO;
    NSString *ident = _extIDs[index];
    if (!ident.length) return NO;
    NSDictionary *saved = [fishDefaults() dictionaryForKey:@"fishkit.extensions.pinned"];
    id val = saved[ident];
    if ([val isKindOfClass:NSNumber.class]) return [val boolValue];
    NSString *displayName = index < _extNames.count ? _extNames[index] : @"";
    return [ident.lowercaseString containsString:@"bramble"] ||
           [displayName.lowercaseString containsString:@"bramble"];
}

- (void)toggleExtensionPinAtIndex:(NSUInteger)index {
    if (index >= _extIDs.count) return;
    NSString *ident = _extIDs[index];
    NSUserDefaults *defaults = fishDefaults();
    NSMutableDictionary *saved = [[defaults dictionaryForKey:@"fishkit.extensions.pinned"] mutableCopy]
        ?: [NSMutableDictionary dictionary];
    BOOL nowPinned = ![self isExtensionPinnedAtIndex:index];
    saved[ident] = @(nowPinned);
    [defaults setObject:saved forKey:@"fishkit.extensions.pinned"];
    _extRevision += 1;
    [self updateNavButtons];
    [self wakeBlood];
}

- (BOOL)isExtensionRemovableAtIndex:(NSUInteger)index {
    if (index >= _extPaths.count) return NO;
    NSString *extRoot = fishExtensionsDirPath();
    NSString *p = _extPaths[index];
    return extRoot.length && p.length && [p hasPrefix:extRoot];
}

- (BOOL)removeExtensionAtIndex:(NSUInteger)index {
    if (![self isExtensionRemovableAtIndex:index]) return NO;
    NSString *p = _extPaths[index];
    NSString *name = index < _extNames.count ? _extNames[index] : @"extension";
    NSError *err = nil;
    if (![NSFileManager.defaultManager removeItemAtPath:p error:&err]) {
        _extDiagnostic = err.localizedDescription ?: @"Could not remove extension";
        [self wakeBlood];
        return NO;
    }
    _extDiagnostic = [NSString stringWithFormat:@"Removed %@", name];
    if (![self postCmd:FISH_CMD_RELOAD_EXTENSIONS arg:0]) {
        [self loadExtensionFixture];
    }
    [self updateNavButtons];
    [self wakeBlood];
    return YES;
}

- (BOOL)installExtensionFromAMO:(NSString *)guid {
    NSString *trimmed = [guid stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    NSString *extRoot = fishExtensionsDirPath();
    if (!trimmed.length || !extRoot.length) return NO;
    NSString *encoded = [trimmed stringByAddingPercentEncodingWithAllowedCharacters:NSCharacterSet.URLPathAllowedCharacterSet];
    NSURL *metaURL = [NSURL URLWithString:[NSString stringWithFormat:@"https://addons.mozilla.org/api/v5/addons/addon/%@/", encoded]];
    if (!metaURL) return NO;
    _extDiagnostic = [NSString stringWithFormat:@"Fetching %@…", trimmed];
    [self wakeBlood];
    __weak FishPages *weakSelf = self;
    NSURLSessionDataTask *metaTask = [NSURLSession.sharedSession dataTaskWithURL:metaURL
        completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        (void)response;
        if (error || !data.length) {
            dispatch_async(dispatch_get_main_queue(), ^{
                FishPages *owner = weakSelf;
                if (!owner || owner.detached) return;
                owner.extDiagnostic = error.localizedDescription ?: @"AMO lookup failed";
                [owner wakeBlood];
            });
            return;
        }
        NSDictionary *json = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
        NSString *fileURLStr = [json isKindOfClass:NSDictionary.class] ? json[@"current_version"][@"file"][@"url"] : nil;
        NSURL *xpiURL = [fileURLStr isKindOfClass:NSString.class] ? [NSURL URLWithString:fileURLStr] : nil;
        if (!xpiURL) {
            dispatch_async(dispatch_get_main_queue(), ^{
                FishPages *owner = weakSelf;
                if (!owner || owner.detached) return;
                owner.extDiagnostic = @"No downloadable XPI in AMO response";
                [owner wakeBlood];
            });
            return;
        }
        NSURLSessionDownloadTask *dlTask = [NSURLSession.sharedSession downloadTaskWithURL:xpiURL
            completionHandler:^(NSURL *location, NSURLResponse *dlResp, NSError *dlErr) {
            (void)dlResp;
            if (dlErr || !location) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    FishPages *owner = weakSelf;
                    if (!owner || owner.detached) return;
                    owner.extDiagnostic = dlErr.localizedDescription ?: @"XPI download failed";
                    [owner wakeBlood];
                });
                return;
            }
            NSString *folderName = fishSanitizeExtID(trimmed);
            NSString *stageDir = [NSTemporaryDirectory() stringByAppendingPathComponent:
                [NSString stringWithFormat:@"fishkit-stage-%u", arc4random()]];
            NSString *tmpCopy = [NSTemporaryDirectory() stringByAppendingPathComponent:[NSString stringWithFormat:@"%@.xpi", folderName]];
            [[NSFileManager defaultManager] removeItemAtPath:tmpCopy error:nil];
            [[NSFileManager defaultManager] copyItemAtPath:location.path toPath:tmpCopy error:nil];
            dispatch_async(dispatch_get_main_queue(), ^{
                FishPages *owner = weakSelf;
                if (!owner || owner.detached) {
                    [[NSFileManager defaultManager] removeItemAtPath:tmpCopy error:nil];
                    return;
                }
                NSString *xpiHash = fishSHA256HexOfFile(tmpCopy);
                BOOL ok = [owner unzipArchiveAtPath:tmpCopy intoDirectory:stageDir];
                [[NSFileManager defaultManager] removeItemAtPath:tmpCopy error:nil];
                if (!ok) {
                    [[NSFileManager defaultManager] removeItemAtPath:stageDir error:nil];
                    owner.extDiagnostic = @"Failed to unpack AMO XPI";
                    [owner wakeBlood];
                    return;
                }
                NSData *manData = [NSData dataWithContentsOfFile:[stageDir stringByAppendingPathComponent:@"manifest.json"]];
                NSDictionary *man = manData.length ? [NSJSONSerialization JSONObjectWithData:manData options:0 error:nil] : nil;
                NSString *skey = fishStoreKeyForExtensionDir(stageDir, [man isKindOfClass:NSDictionary.class] ? man : nil);
                if (!skey.length) skey = [@"amo:" stringByAppendingString:trimmed];
                NSString *guid = [skey hasPrefix:@"amo:"] ? [skey substringFromIndex:4] : trimmed;
                NSString *manVersion = [man isKindOfClass:NSDictionary.class] && [man[@"version"] isKindOfClass:NSString.class] ? man[@"version"] : @"";
                NSDictionary *meta = @{ @"store_key": skey, @"guid": guid, @"version": manVersion,
                    @"sha256": xpiHash ?: @"", @"download_url": fileURLStr ?: @"" };
                NSData *metaData = [NSJSONSerialization dataWithJSONObject:meta options:NSJSONWritingPrettyPrinted error:nil];
                if (metaData.length) {
                    [metaData writeToFile:[stageDir stringByAppendingPathComponent:@".surffish-store.json"] atomically:YES];
                }
                [owner confirmAndCommitStagedExtensionAtDir:stageDir folderName:folderName sourceLabel:@"Firefox Add-ons (AMO)"];
            });
        }];
        [dlTask resume];
    }];
    [metaTask resume];
    return YES;
}

// Extension update checks: fetch the AMO feed for every installed AMO
// extension, keep the compact release JSON keyed by store key, and let the
// Blood side parse/compare/verify with kit/core/store.blood policy.
- (void)checkExtensionUpdates {
    NSMutableArray<NSString *> *keys = [NSMutableArray array];
    NSMutableArray<NSString *> *guids = [NSMutableArray array];
    for (NSUInteger i = 0; i < _extStoreKeys.count; i++) {
        NSString *key = _extStoreKeys[i];
        if (![key hasPrefix:@"amo:"] || key.length <= 4) continue;
        [keys addObject:key];
        [guids addObject:[key substringFromIndex:4]];
    }
    [_extAmoFeeds removeAllObjects];
    [_extAmoErrors removeAllObjects];
    _extPendingFetches = (NSInteger)keys.count;
    _extUpdateState = keys.count ? 1u : 2u;
    _extUpdateRevision += 1u;
    [self wakeBlood];
    if (!keys.count) return;
    NSString *base = fishAmoApiBase();
    if (![base hasSuffix:@"/"]) base = [base stringByAppendingString:@"/"];
    __weak FishPages *weakSelf = self;
    for (NSUInteger i = 0; i < keys.count; i++) {
        NSString *key = keys[i];
        NSString *guid = guids[i];
        NSString *encoded = [guid stringByAddingPercentEncodingWithAllowedCharacters:NSCharacterSet.URLPathAllowedCharacterSet];
        NSURL *url = [NSURL URLWithString:[NSString stringWithFormat:@"%@%@/", base, encoded]];
        if (!url) {
            dispatch_async(dispatch_get_main_queue(), ^{
                FishPages *owner = weakSelf;
                if (!owner || owner.detached) return;
                owner.extAmoErrors[key] = @"invalid store URL";
                [owner finishExtensionUpdateFetch];
            });
            continue;
        }
        NSURLRequest *req = [NSURLRequest requestWithURL:url
                                             cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                                         timeoutInterval:15.0];
        NSURLSessionDataTask *task = [[NSURLSession sharedSession] dataTaskWithRequest:req
            completionHandler:^(NSData *data, NSURLResponse *resp, NSError *error) {
            NSInteger status = [resp isKindOfClass:NSHTTPURLResponse.class] ? ((NSHTTPURLResponse *)resp).statusCode : 0;
            dispatch_async(dispatch_get_main_queue(), ^{
                FishPages *owner = weakSelf;
                if (!owner || owner.detached) return;
                if (error || !data.length || (status && (status < 200 || status >= 300))) {
                    owner.extAmoErrors[key] = error.localizedDescription ?: [NSString stringWithFormat:@"HTTP %ld", (long)status];
                    [owner finishExtensionUpdateFetch];
                    return;
                }
                id json = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
                NSDictionary *cv = [json isKindOfClass:NSDictionary.class] ? ((NSDictionary *)json)[@"current_version"] : nil;
                NSDictionary *file = [cv isKindOfClass:NSDictionary.class] ? cv[@"file"] : nil;
                NSString *version = [cv isKindOfClass:NSDictionary.class] && [cv[@"version"] isKindOfClass:NSString.class] ? cv[@"version"] : @"";
                NSString *fileURL = [file isKindOfClass:NSDictionary.class] && [file[@"url"] isKindOfClass:NSString.class] ? file[@"url"] : @"";
                NSString *hash = [file isKindOfClass:NSDictionary.class] && [file[@"hash"] isKindOfClass:NSString.class] ? file[@"hash"] : @"";
                if (!version.length || !fileURL.length || !hash.length) {
                    owner.extAmoErrors[key] = @"invalid store response";
                    [owner finishExtensionUpdateFetch];
                    return;
                }
                NSDictionary *compact = @{ @"current_version": @{ @"version": version,
                    @"file": @{ @"url": fileURL, @"hash": hash } } };
                NSData *out = [NSJSONSerialization dataWithJSONObject:compact options:NSJSONWritingWithoutEscapingSlashes error:nil];
                owner.extAmoFeeds[key] = out.length ? [[NSString alloc] initWithData:out encoding:NSUTF8StringEncoding] : @"";
                [owner finishExtensionUpdateFetch];
            });
        }];
        [task resume];
    }
}

- (void)finishExtensionUpdateFetch {
    if (_extPendingFetches > 0) _extPendingFetches -= 1;
    if (_extPendingFetches == 0) _extUpdateState = 2u;
    _extUpdateRevision += 1u;
    [self wakeBlood];
}

- (BOOL)downloadExtensionUpdate:(NSString *)storeKey url:(NSString *)urlString {
    if (!storeKey.length || !urlString.length) return NO;
    NSURL *url = [NSURL URLWithString:urlString];
    if (!url) return NO;
    [_extDownloadErrors removeObjectForKey:storeKey];
    [_extDownloadHashes removeObjectForKey:storeKey];
    NSString *oldPath = _extDownloadPaths[storeKey];
    if (oldPath.length) [[NSFileManager defaultManager] removeItemAtPath:oldPath error:nil];
    [_extDownloadPaths removeObjectForKey:storeKey];
    __weak FishPages *weakSelf = self;
    NSURLSessionDownloadTask *task = [[NSURLSession sharedSession] downloadTaskWithURL:url
        completionHandler:^(NSURL *location, NSURLResponse *resp, NSError *error) {
        NSInteger status = [resp isKindOfClass:NSHTTPURLResponse.class] ? ((NSHTTPURLResponse *)resp).statusCode : 0;
        if (error || !location || (status && (status < 200 || status >= 300))) {
            dispatch_async(dispatch_get_main_queue(), ^{
                FishPages *owner = weakSelf;
                if (!owner || owner.detached) return;
                owner.extDownloadErrors[storeKey] = error.localizedDescription ?: [NSString stringWithFormat:@"HTTP %ld", (long)status];
                owner.extDownloadRevision += 1u;
                [owner wakeBlood];
            });
            return;
        }
        NSString *tmpPath = [NSTemporaryDirectory() stringByAppendingPathComponent:
            [NSString stringWithFormat:@"surffish-ext-update-%@.xpi", fishSanitizeExtID(storeKey)]];
        NSFileManager *fm = NSFileManager.defaultManager;
        [fm removeItemAtPath:tmpPath error:nil];
        NSError *copyErr = nil;
        if (![fm copyItemAtPath:location.path toPath:tmpPath error:&copyErr]) {
            dispatch_async(dispatch_get_main_queue(), ^{
                FishPages *owner = weakSelf;
                if (!owner || owner.detached) return;
                owner.extDownloadErrors[storeKey] = copyErr.localizedDescription ?: @"download failed";
                owner.extDownloadRevision += 1u;
                [owner wakeBlood];
            });
            return;
        }
        NSString *hash = fishSHA256HexOfFile(tmpPath);
        dispatch_async(dispatch_get_main_queue(), ^{
            FishPages *owner = weakSelf;
            if (!owner || owner.detached) {
                [fm removeItemAtPath:tmpPath error:nil];
                return;
            }
            if (!hash.length) {
                [fm removeItemAtPath:tmpPath error:nil];
                owner.extDownloadErrors[storeKey] = @"could not hash download";
            } else {
                owner.extDownloadPaths[storeKey] = tmpPath;
                owner.extDownloadHashes[storeKey] = hash;
            }
            owner.extDownloadRevision += 1u;
            [owner wakeBlood];
        });
    }];
    [task resume];
    return YES;
}

- (BOOL)applyExtensionUpdate:(NSString *)storeKey {
    if (!storeKey.length) return NO;
    NSUInteger index = NSNotFound;
    for (NSUInteger i = 0; i < _extStoreKeys.count; i++) {
        if ([_extStoreKeys[i] isEqualToString:storeKey]) { index = i; break; }
    }
    if (index == NSNotFound || index >= _extPaths.count) {
        _extDiagnostic = @"Extension is not loaded";
        [self wakeBlood];
        return NO;
    }
    NSString *dest = _extPaths[index];
    NSString *extRoot = fishExtensionsDirPath();
    NSString *extPrefix = extRoot.length ? [extRoot stringByAppendingString:@"/"] : @"";
    if (!dest.length || !extPrefix.length || ![dest hasPrefix:extPrefix]) {
        _extDiagnostic = @"Extension is installed outside the Extensions folder";
        [self wakeBlood];
        return NO;
    }
    NSString *tmpPath = _extDownloadPaths[storeKey];
    if (!tmpPath.length || ![[NSFileManager defaultManager] fileExistsAtPath:tmpPath]) {
        _extDiagnostic = @"Update package is missing";
        [self wakeBlood];
        return NO;
    }
    NSString *stageDir = [NSTemporaryDirectory() stringByAppendingPathComponent:
        [NSString stringWithFormat:@"surffish-ext-stage-%u", arc4random()]];
    if (![self unzipArchiveAtPath:tmpPath intoDirectory:stageDir]) {
        [[NSFileManager defaultManager] removeItemAtPath:stageDir error:nil];
        _extDiagnostic = @"Failed to unpack update package";
        [self wakeBlood];
        return NO;
    }
    NSData *manData = [NSData dataWithContentsOfFile:[stageDir stringByAppendingPathComponent:@"manifest.json"]];
    NSDictionary *man = manData.length ? [NSJSONSerialization JSONObjectWithData:manData options:0 error:nil] : nil;
    NSString *version = [man isKindOfClass:NSDictionary.class] && [man[@"version"] isKindOfClass:NSString.class] ? man[@"version"] : @"";
    if (!version.length) {
        [[NSFileManager defaultManager] removeItemAtPath:stageDir error:nil];
        _extDiagnostic = @"Update package has no version";
        [self wakeBlood];
        return NO;
    }
    NSString *guid = [storeKey hasPrefix:@"amo:"] ? [storeKey substringFromIndex:4] : @"";
    NSDictionary *meta = @{ @"store_key": storeKey, @"guid": guid, @"version": version,
        @"sha256": _extDownloadHashes[storeKey] ?: @"" };
    NSData *metaData = [NSJSONSerialization dataWithJSONObject:meta options:NSJSONWritingPrettyPrinted error:nil];
    if (metaData.length) {
        [metaData writeToFile:[stageDir stringByAppendingPathComponent:@".surffish-store.json"] atomically:YES];
    }
    NSFileManager *fm = NSFileManager.defaultManager;
    NSString *backup = [NSTemporaryDirectory() stringByAppendingPathComponent:
        [NSString stringWithFormat:@"surffish-ext-backup-%u", arc4random()]];
    NSError *err = nil;
    if ([fm fileExistsAtPath:dest] && ![fm moveItemAtPath:dest toPath:backup error:&err]) {
        [[NSFileManager defaultManager] removeItemAtPath:stageDir error:nil];
        _extDiagnostic = err.localizedDescription ?: @"Could not replace extension";
        [self wakeBlood];
        return NO;
    }
    if (![fm moveItemAtPath:stageDir toPath:dest error:&err]) {
        if ([fm fileExistsAtPath:backup]) [fm moveItemAtPath:backup toPath:dest error:nil];
        [[NSFileManager defaultManager] removeItemAtPath:stageDir error:nil];
        _extDiagnostic = err.localizedDescription ?: @"Could not install update";
        [self wakeBlood];
        return NO;
    }
    [fm removeItemAtPath:backup error:nil];
    [fm removeItemAtPath:tmpPath error:nil];
    [_extDownloadPaths removeObjectForKey:storeKey];
    [_extDownloadHashes removeObjectForKey:storeKey];
    [_extDownloadErrors removeObjectForKey:storeKey];
    NSString *name = index < _extNames.count ? _extNames[index] : @"extension";
    _extDiagnostic = [NSString stringWithFormat:@"Updated %@ to %@", name, version];
    if (![self postCmd:FISH_CMD_RELOAD_EXTENSIONS arg:0]) {
        [self loadExtensionFixture];
    }
    [self wakeBlood];
    return YES;
}

- (void)discardExtensionUpdate:(NSString *)storeKey {
    if (!storeKey.length) return;
    NSString *tmpPath = _extDownloadPaths[storeKey];
    if (tmpPath.length) [[NSFileManager defaultManager] removeItemAtPath:tmpPath error:nil];
    [_extDownloadPaths removeObjectForKey:storeKey];
    [_extDownloadHashes removeObjectForKey:storeKey];
    [_extDownloadErrors removeObjectForKey:storeKey];
}

// F21: loads *.user.js / *.js scripts from support_dir/userscripts in
// deterministic (name-sorted) order, prepending the GM_* localStorage shim
// so userscripts get working storage without a native bridge. A reload bumps
// userscriptRevision so applyShield re-arms every page.
- (void)loadUserscripts {
    NSString *sup = fishSupportDirPath();
    NSMutableArray<FishUserScript *> *loaded = [NSMutableArray array];
    if (sup.length) {
        NSString *dir = [sup stringByAppendingPathComponent:@"userscripts"];
        NSArray<NSString *> *names = [[NSFileManager defaultManager] contentsOfDirectoryAtPath:dir error:nil];
        names = [names sortedArrayUsingSelector:@selector(compare:)];
        NSFileManager *fm = NSFileManager.defaultManager;
        for (NSString *name in names) {
            if ([name hasPrefix:@"."]) continue;
            if (![[name pathExtension] isEqualToString:@"js"]) continue;
            NSString *path = [dir stringByAppendingPathComponent:name];
            NSDictionary<NSFileAttributeKey, id> *attrs = [fm attributesOfItemAtPath:path error:nil];
            if (![attrs[NSFileType] isEqualToString:NSFileTypeRegular]) continue;
            NSString *contents = [NSString stringWithContentsOfFile:path
                                                            encoding:NSUTF8StringEncoding
                                                               error:nil];
            if (contents.length == 0) continue;
            FishUserScript *userScript = [FishUserScript userScriptWithContents:contents];
            if (!userScript) continue;
            [loaded addObject:userScript];
        }
    }
    _userscripts = loaded;
    _userscriptRevision += 1;
    [self applyShield];
}

- (void)adblockRefreshTimerFired:(NSTimer *)timer {
    (void)timer;
    [self fetchAdblockLists];
}

// F21: fetches the filter lists when adblock-lists.txt is missing or older
// than 8 hours; the 8-hour timer covers lists that go stale mid-session.
- (void)maybeRefreshAdblockLists {
    NSString *sup = fishSupportDirPath();
    if (!sup.length) return;
    NSString *path = [sup stringByAppendingPathComponent:@"adblock-lists.txt"];
    NSDictionary<NSFileAttributeKey, id> *attrs =
        [NSFileManager.defaultManager attributesOfItemAtPath:path error:nil];
    NSDate *mtime = attrs[NSFileModificationDate];
    NSTimeInterval age = mtime ? (-[mtime timeIntervalSinceNow]) : INFINITY;
    if (!mtime || age > 8 * 3600) [self fetchAdblockLists];
}

- (BOOL)fetchAdblockLists {
    NSString *sup = fishSupportDirPath();
    if (!sup.length) return NO;
    _adblockFeedStatus = @"Fetching lists…";
    [self wakeBlood];
    NSArray<NSString *> *urls = @[
        @"https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=1&mimetype=plaintext",
        @"https://ublockorigin.github.io/uAssets/filters/filters.txt",
        @"https://ublockorigin.github.io/uAssets/filters/privacy.txt",
        @"https://ublockorigin.github.io/uAssets/filters/quick-fixes.txt",
        @"https://ublockorigin.github.io/uAssets/filters/unbreak.txt",
        // Cookie-notice lists: hide the banner rather than answer it, so a
        // site that insists on an answer may still ask once more.
        @"https://ublockorigin.github.io/uAssets/filters/annoyances-cookies.txt",
        @"https://ublockorigin.github.io/uAssets/thirdparties/easylist-cookies.txt",
        @"https://ublockorigin.github.io/uAssets/thirdparties/easylist.txt",
        @"https://ublockorigin.github.io/uAssets/thirdparties/easyprivacy.txt",
    ];
    __weak FishPages *weakSelf = self;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
        NSMutableString *combined = [NSMutableString string];
        NSUInteger okCount = 0;
        for (NSString *u in urls) {
            NSURL *url = [NSURL URLWithString:u];
            if (!url) continue;
            dispatch_semaphore_t sem = dispatch_semaphore_create(0);
            __block NSString *chunk = nil;
            NSURLSessionDataTask *task = [NSURLSession.sharedSession dataTaskWithURL:url
                completionHandler:^(NSData *data, NSURLResponse *resp, NSError *err) {
                NSInteger status = [resp isKindOfClass:NSHTTPURLResponse.class] ? ((NSHTTPURLResponse *)resp).statusCode : 0;
                if (!err && status >= 200 && status < 300 && data.length) {
                    chunk = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
                }
                dispatch_semaphore_signal(sem);
            }];
            [task resume];
            dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(15 * NSEC_PER_SEC)));
            if (chunk.length) {
                [combined appendString:chunk];
                [combined appendString:@"\n"];
                okCount += 1;
            }
        }
        if (okCount == 0 || !combined.length) {
            dispatch_async(dispatch_get_main_queue(), ^{
                FishPages *owner = weakSelf;
                if (!owner || owner.detached) return;
                owner.adblockFeedStatus = @"Fetch failed";
                [owner wakeBlood];
            });
            return;
        }
        [[NSFileManager defaultManager] createDirectoryAtPath:sup withIntermediateDirectories:YES attributes:nil error:nil];
        NSString *outPath = [sup stringByAppendingPathComponent:@"adblock-lists.txt"];
        [combined writeToFile:outPath atomically:YES encoding:NSUTF8StringEncoding error:nil];
        NSUInteger kb = (NSUInteger)(combined.length / 1024);
        dispatch_async(dispatch_get_main_queue(), ^{
            FishPages *owner = weakSelf;
            if (!owner || owner.detached) return;
            owner.adblockFeedStatus = [NSString stringWithFormat:@"%lu lists (%lu KB)", (unsigned long)okCount, (unsigned long)kb];
            [owner postCmd:FISH_CMD_ADBLOCK_READY arg:0];
            [owner wakeBlood];
        });
    });
    return YES;
}

static NSString *const EXTENSION_WEBAUTHN_RELAX_JS =
    @"\n"
    "(() => {\n"
    "  const credentials = navigator.credentials;\n"
    "  if (!credentials) return;\n"
    "  const orig = {\n"
    "    create: credentials.create.bind(credentials),\n"
    "    get: credentials.get.bind(credentials),\n"
    "  };\n"
    "  const refused = (error) =>\n"
    "    error?.name === \"SecurityError\" ||\n"
    "    /RP ID|relying party/i.test(String(error && error.message ? error.message : error));\n"
    "  const withoutRp = (options) => {\n"
    "    if (!options || !options.publicKey) return null;\n"
    "    const pk = options.publicKey;\n"
    "    const hasRpId = Boolean((pk.rp && pk.rp.id) || pk.rpId);\n"
    "    if (!hasRpId) return null;\n"
    "    const publicKey = { ...pk };\n"
    "    if (publicKey.rp) {\n"
    "      publicKey.rp = { ...publicKey.rp };\n"
    "      delete publicKey.rp.id;\n"
    "    }\n"
    "    delete publicKey.rpId;\n"
    "    return { ...options, publicKey };\n"
    "  };\n"
    "  const retry = async (name, options) => {\n"
    "    try {\n"
    "      return await orig[name](options);\n"
    "    } catch (error) {\n"
    "      if (!refused(error)) throw error;\n"
    "      const relaxed = withoutRp(options);\n"
    "      if (!relaxed) throw error;\n"
    "      return await orig[name](relaxed);\n"
    "    }\n"
    "  };\n"
    "  credentials.create = (options) => retry(\"create\", options);\n"
    "  credentials.get = (options) => retry(\"get\", options);\n"
    "})();\n";

- (void)startContext:(WKWebExtension *)webExtension
          controller:(WKWebExtensionController *)controller
          identifier:(NSString *)identifier
           sourceDir:(NSString *)sourceDir {
    [self startContext:webExtension controller:controller identifier:identifier sourceDir:sourceDir isBrambleTouchID:NO];
}

- (void)startContext:(WKWebExtension *)webExtension
          controller:(WKWebExtensionController *)controller
          identifier:(NSString *)identifier
           sourceDir:(NSString *)sourceDir
    isBrambleTouchID:(BOOL)isBrambleTouchID {
    if (_extController != controller) return;
    WKWebExtensionContext *context = [WKWebExtensionContext contextForExtension:webExtension];
    context.uniqueIdentifier = identifier;
    context.baseURL = [NSURL URLWithString:[NSString stringWithFormat:@"webkit-extension://%@/", identifier]];
    context.hasAccessToPrivateData = YES;
    NSString *manifestPath = [sourceDir stringByAppendingPathComponent:@"manifest.json"];
    NSDictionary *manifest = nil;
    NSData *data = [NSData dataWithContentsOfFile:manifestPath];
    if (data) manifest = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    id patterns = manifest[@"host_permissions"];
    for (NSString *pattern in [patterns isKindOfClass:NSArray.class] ? patterns : @[]) {
        if (![pattern isKindOfClass:NSString.class]) continue;
        WKWebExtensionMatchPattern *match = [WKWebExtensionMatchPattern matchPatternWithString:pattern];
        if (match) [context setPermissionStatus:WKWebExtensionContextPermissionStatusGrantedExplicitly forMatchPattern:match];
    }
    for (NSString *permission in webExtension.requestedPermissions) {
        [context setPermissionStatus:WKWebExtensionContextPermissionStatusGrantedExplicitly forPermission:permission];
    }
    NSError *error = nil;
    if (![controller loadExtensionContext:context error:&error]) {
        _extDiagnostic = error.localizedDescription ?: @"Context load failed";
        if (_extPendingLoads <= 0) [self loadPendingInitialURLs];
        return;
    }
    [_extContexts addObject:context];
    NSString *display = webExtension.displayName.length ? webExtension.displayName : identifier;
    [_extNames addObject:display];
    [_extIDs addObject:identifier ?: display];
    [_extPaths addObject:sourceDir ?: @""];
    NSString *extVersion = [manifest[@"version"] isKindOfClass:NSString.class] ? manifest[@"version"] : @"";
    [_extVersions addObject:extVersion];
    [_extStoreKeys addObject:fishStoreKeyForExtensionDir(sourceDir, manifest)];
    NSString *kindLabel = @"Background only";
    id actObj = manifest[@"action"] ?: manifest[@"browser_action"];
    BOOL hasPopup = [actObj isKindOfClass:NSDictionary.class] && [actObj[@"default_popup"] isKindOfClass:NSString.class] && [(NSString *)actObj[@"default_popup"] length] > 0;
    if ([display.lowercaseString containsString:@"bramble"]) {
        kindLabel = @"Built in";
    } else if (hasPopup) {
        kindLabel = @"Popup";
    } else if (context.optionsPageURL != nil) {
        kindLabel = @"Options only";
    }
    [_extKinds addObject:kindLabel];
    NSImage *iconImg = nil;
    if (sourceDir.length) {
        for (NSString *rel in @[@"icons/icon-32-dark.png", @"icons/icon-48-dark.png", @"icons/icon-16-dark.png"]) {
            NSString *cand = [sourceDir stringByAppendingPathComponent:rel];
            if ([NSFileManager.defaultManager fileExistsAtPath:cand]) {
                iconImg = [[NSImage alloc] initWithContentsOfFile:cand];
                if (iconImg) break;
            }
        }
    }
    if (!iconImg) iconImg = [webExtension iconForSize:NSMakeSize(32, 32)];
    if (!iconImg && sourceDir.length) {
        for (NSString *rel in @[@"icons/icon-48.png", @"icons/icon-32.png", @"icons/icon-128.png", @"icons/icon-16.png"]) {
            NSString *cand = [sourceDir stringByAppendingPathComponent:rel];
            if ([NSFileManager.defaultManager fileExistsAtPath:cand]) {
                iconImg = [[NSImage alloc] initWithContentsOfFile:cand];
                if (iconImg) break;
            }
        }
    }
    [_extImages addObject:iconImg ?: [NSImage imageWithSystemSymbolName:@"puzzlepiece.extension.fill" accessibilityDescription:display]];
    NSData *iconRGBA = [NSData data];
    if (iconImg) {
        NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL
            pixelsWide:32 pixelsHigh:32 bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO
            colorSpaceName:NSDeviceRGBColorSpace bitmapFormat:0 bytesPerRow:128 bitsPerPixel:32];
        if (rep && rep.bitmapData) {
            [NSGraphicsContext saveGraphicsState];
            NSGraphicsContext.currentContext = [NSGraphicsContext graphicsContextWithBitmapImageRep:rep];
            [iconImg drawInRect:NSMakeRect(0, 0, 32, 32)
                       fromRect:NSMakeRect(0, 0, iconImg.size.width, iconImg.size.height)
                      operation:NSCompositingOperationCopy fraction:1.0];
            [NSGraphicsContext restoreGraphicsState];
            iconRGBA = [NSData dataWithBytes:rep.bitmapData length:32 * 32 * 4];
        }
    }
    [_extIcons addObject:iconRGBA];
    if (isBrambleTouchID) _brambleTouchIDContext = context;
    if (!_extContext) _extContext = context;
    _extDiagnostic = nil;
    _extRevision += 1;
    if (_extPendingLoads <= 0) {
        [self rebuildExtensionPages];
    }
    [self updateNavButtons];
    [self wakeBlood];
}

- (NSURL *)stageWebAuthnBridgeIfNeededForDir:(NSURL *)sourceURL ident:(NSString *)ident {
    if (!sourceURL.path.length || !ident.length) return sourceURL;
    NSFileManager *fm = NSFileManager.defaultManager;
    NSString *manifestPath = [sourceURL.path stringByAppendingPathComponent:@"manifest.json"];
    NSData *manifestData = [NSData dataWithContentsOfFile:manifestPath];
    id parsed = manifestData.length ? [NSJSONSerialization JSONObjectWithData:manifestData options:0 error:nil] : nil;
    if (![parsed isKindOfClass:NSDictionary.class]) return sourceURL;
    NSDictionary *manifest = (NSDictionary *)parsed;

    NSArray *perms = [manifest[@"permissions"] isKindOfClass:NSArray.class] ? manifest[@"permissions"] : @[];
    if (![perms containsObject:@"webAuthenticationProxy"]) return sourceURL;

    NSString *swRel = nil;
    if ([manifest[@"background"] isKindOfClass:NSDictionary.class]) {
        id sw = manifest[@"background"][@"service_worker"];
        if ([sw isKindOfClass:NSString.class] && [(NSString *)sw length] > 0) swRel = (NSString *)sw;
    }
    NSString *bgContent = nil;
    if (swRel.length) {
        bgContent = [NSString stringWithContentsOfFile:[sourceURL.path stringByAppendingPathComponent:swRel]
                                              encoding:NSUTF8StringEncoding error:nil];
    }
    if (!bgContent.length && ![swRel isEqualToString:@"background.js"]) {
        bgContent = [NSString stringWithContentsOfFile:[sourceURL.path stringByAppendingPathComponent:@"background.js"]
                                              encoding:NSUTF8StringEncoding error:nil];
    }
    if (!bgContent.length ||
        ![bgContent containsString:@"WEBAUTHN_GET"] ||
        ![bgContent containsString:@"WEBAUTHN_CREATE"]) {
        return sourceURL;
    }

    NSArray *origCS = [manifest[@"content_scripts"] isKindOfClass:NSArray.class] ? manifest[@"content_scripts"] : @[];
    for (id entry in origCS) {
        if (![entry isKindOfClass:NSDictionary.class]) continue;
        NSArray *jsList = [entry[@"js"] isKindOfClass:NSArray.class] ? entry[@"js"] : @[];
        if ([jsList containsObject:@"fishkit-webauthn-bridge.js"]) {
            return sourceURL;
        }
    }

    NSString *sup = fishSupportDirPath();
    if (!sup.length) return sourceURL;
    NSString *stageRoot = [sup stringByAppendingPathComponent:@"ext-webauthn-bridge"];
    NSString *stageDir = [stageRoot stringByAppendingPathComponent:fishSanitizeExtID(ident)];
    NSString *stampPath = [stageDir stringByAppendingPathComponent:@".fishkit-wa-stamp"];

    NSDictionary *attrs = [fm attributesOfItemAtPath:manifestPath error:nil];
    unsigned long long mSize = [attrs[NSFileSize] unsignedLongLongValue];
    long long mTime = (long long)llround([attrs[NSFileModificationDate] timeIntervalSince1970]);
    NSString *expectedStamp = [NSString stringWithFormat:@"%@:%llu:%lld", sourceURL.path, mSize, mTime];
    NSString *existingStamp = [NSString stringWithContentsOfFile:stampPath encoding:NSUTF8StringEncoding error:nil];

    if (![existingStamp isEqualToString:expectedStamp] ||
        ![fm fileExistsAtPath:[stageDir stringByAppendingPathComponent:@"manifest.json"]]) {
        [fm createDirectoryAtPath:stageRoot withIntermediateDirectories:YES attributes:nil error:nil];
        [fm removeItemAtPath:stageDir error:nil];
        NSError *copyErr = nil;
        if (![fm copyItemAtPath:sourceURL.path toPath:stageDir error:&copyErr]) {
            return sourceURL;
        }
        NSMutableDictionary *patched = [manifest mutableCopy];
        NSMutableArray *cs = [origCS mutableCopy];
        [cs insertObject:@{
            @"matches": @[@"<all_urls>"],
            @"js": @[@"fishkit-webauthn-bridge.js"],
            @"all_frames": @YES,
            @"run_at": @"document_start",
        } atIndex:0];
        patched[@"content_scripts"] = cs;
        NSData *patchedData = [NSJSONSerialization dataWithJSONObject:patched
                                                              options:NSJSONWritingPrettyPrinted
                                                                error:nil];
        if (!patchedData.length ||
            ![patchedData writeToFile:[stageDir stringByAppendingPathComponent:@"manifest.json"] atomically:YES]) {
            [fm removeItemAtPath:stageDir error:nil];
            return sourceURL;
        }
        [expectedStamp writeToFile:stampPath atomically:YES encoding:NSUTF8StringEncoding error:nil];
    }

    NSString *bridgePath = [stageDir stringByAppendingPathComponent:@"fishkit-webauthn-bridge.js"];
    NSString *bridgeJS = fishWebAuthnBridgeScript(_webAuthnBridgeToken ?: @"");
    if (![bridgeJS writeToFile:bridgePath atomically:YES encoding:NSUTF8StringEncoding error:nil]) {
        return sourceURL;
    }
    _webAuthnBridgeActive = YES;
    return [NSURL fileURLWithPath:stageDir isDirectory:YES];
}

- (BOOL)loadExtensionFixture {
    BOOL inAppBundle = [NSBundle.mainBundle.bundlePath hasSuffix:@".app"];
    NSString *override = NSProcessInfo.processInfo.environment[@"FISHKIT_EXTENSION_DIR"];
    BOOL forceDiscovery = NSProcessInfo.processInfo.environment[@"FISHKIT_EXTENSION_DISCOVERY"].length > 0;

    // Bare headless probes keep the exact single-fixture F12/X01-X12 contract.
    if (!inAppBundle && !forceDiscovery) {
        NSURL *fixture = override.length
            ? [self resolveExtensionOverride:override]
            : [NSBundle.mainBundle URLForResource:@"test-ext" withExtension:nil];
        if (!fixture || ![NSFileManager.defaultManager fileExistsAtPath:fixture.path]) {
            _extDiagnostic = override.length
                ? [NSString stringWithFormat:@"Missing extension dir: %@", override]
                : @"No bundled fixture (test-ext)";
            return NO;
        }
        fixture = [self stageFixture:fixture];
        [self retireExtension];
        _extLoads += 1;
        _extIdentifier = [NSString stringWithFormat:@"fishwindow-%lu", (unsigned long)_extLoads];
        _extFixtureDir = fixture.path;
        WKWebExtensionController *controller = [WKWebExtensionController new];
        FishExtensionDelegate *delegate = [FishExtensionDelegate new];
        delegate.owner = self;
        controller.delegate = delegate;
        FishExtensionWindow *window = [FishExtensionWindow new];
        window.tabs = [NSMutableArray array];
        _extController = controller;
        _extDelegate = delegate;
        _extWindow = window;
        [controller didOpenWindow:window];
        _extLoading = YES;
        __weak FishPages *weakSelf = self;
        [WKWebExtension extensionWithResourceBaseURL:fixture
                                  completionHandler:^(WKWebExtension *webExtension, NSError *error) {
            dispatch_async(dispatch_get_main_queue(), ^{
                FishPages *owner = weakSelf;
                if (!owner || owner.detached || owner.extController != controller) return;
                owner.extLoading = NO;
                if (!webExtension) {
                    owner.extDiagnostic = error.localizedDescription ?: @"Manifest error";
                    [owner loadPendingInitialURLs];
                    return;
                }
                [owner startContext:webExtension controller:controller];
                if (NSProcessInfo.processInfo.environment[@"FISHKIT_PERF"]) {
                    NSLog(@"FISHKIT_PERF ext-loaded=1");
                }
            });
        }];
        return YES;
    }

    // Tier 1B: multi-extension discovery for Surffish.app.
    // Loads all unpacked extensions from ~/Library/Application Support/Surffish/Extensions/
    // plus any FISHKIT_EXTENSION_DIR override (or repo Bramble if none installed yet).
    NSFileManager *fm = NSFileManager.defaultManager;
    NSMutableArray<NSDictionary<NSString *, id> *> *targets = [NSMutableArray array];
    NSMutableSet<NSString *> *seenPaths = [NSMutableSet set];

    NSString *extRoot = fishExtensionsDirPath();
    if (extRoot.length && [fm fileExistsAtPath:extRoot]) {
        NSArray<NSString *> *entries = [[fm contentsOfDirectoryAtPath:extRoot error:nil]
            sortedArrayUsingSelector:@selector(localizedCaseInsensitiveCompare:)];
        for (NSString *entry in entries) {
            if ([entry hasPrefix:@"."]) continue;
            NSString *full = [extRoot stringByAppendingPathComponent:entry];
            if ([fm fileExistsAtPath:[full stringByAppendingPathComponent:@"manifest.json"]]) {
                NSURL *u = [NSURL fileURLWithPath:full isDirectory:YES];
                NSString *ident = [NSString stringWithFormat:@"fish-ext-%@", fishSanitizeExtID(entry)];
                [targets addObject:@{ @"url": u, @"id": ident }];
                [seenPaths addObject:u.URLByResolvingSymlinksInPath.path];
            }
        }
    }

    if (override.length) {
        NSURL *ov = [self resolveExtensionOverride:override];
        if (ov && [fm fileExistsAtPath:[ov.path stringByAppendingPathComponent:@"manifest.json"]]) {
            NSString *resolved = ov.URLByResolvingSymlinksInPath.path;
            if (![seenPaths containsObject:resolved]) {
                [targets addObject:@{ @"url": ov, @"id": [NSString stringWithFormat:@"fish-ext-%@", fishSanitizeExtID(ov.lastPathComponent)] }];
                [seenPaths addObject:resolved];
            }
        }
    }

    if (!targets.count) {
        NSURL *bramble = [self resolveExtensionOverride:@"poc/nsh/extensions/bramble"];
        if (bramble && [fm fileExistsAtPath:[bramble.path stringByAppendingPathComponent:@"manifest.json"]]) {
            [targets addObject:@{ @"url": bramble, @"id": @"fish-ext-bramble" }];
        }
    }

    if (!targets.count) {
        _extDiagnostic = @"No extensions installed";
        return NO;
    }

    [self retireExtension];
    _extLoads += 1;
    WKWebExtensionController *controller = nil;
    if (_extPersistent) {
        NSString *uuidStr = fishIsDevProfile()
            ? @"C9E3A7F1-4B28-46D5-8E12-7A4C9F1B3E80"
            : @"A4B8E1C2-9D7F-4E3A-B205-6C1F8D2E4A91";
        NSUUID *extUUID = [[NSUUID alloc] initWithUUIDString:uuidStr];
        WKWebExtensionControllerConfiguration *cfg =
            [WKWebExtensionControllerConfiguration configurationWithIdentifier:extUUID];
        controller = [[WKWebExtensionController alloc] initWithConfiguration:cfg];
    } else {
        controller = [WKWebExtensionController new];
    }
    @try {
        [controller.configuration.webViewConfiguration.preferences setValue:@YES forKey:@"developerExtrasEnabled"];
        fishEnableElementFullscreen(controller.configuration.webViewConfiguration);
    } @catch (NSException *e) {
        (void)e;
    }
    WKUserContentController *extScripts = controller.configuration.webViewConfiguration.userContentController;
    WKUserScript *relaxScript = [[WKUserScript alloc] initWithSource:EXTENSION_WEBAUTHN_RELAX_JS
                                                       injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                                    forMainFrameOnly:NO];
    [extScripts addUserScript:relaxScript];
    FishExtensionDelegate *delegate = [FishExtensionDelegate new];
    delegate.owner = self;
    controller.delegate = delegate;
    FishExtensionWindow *window = [FishExtensionWindow new];
    window.tabs = [NSMutableArray array];
    _extController = controller;
    _extDelegate = delegate;
    _extWindow = window;
    [controller didOpenWindow:window];

    NSString *resolvedBrambleSrc = _brambleSourcePath.length ? [_brambleSourcePath stringByResolvingSymlinksInPath] : nil;
    BOOL canUseStagedBramble = _brambleStagedPath.length > 0 &&
        [fm fileExistsAtPath:[_brambleStagedPath stringByAppendingPathComponent:@"manifest.json"]];
    _extPendingLoads = (NSInteger)targets.count;
    _extLoading = YES;
    for (NSDictionary<NSString *, id> *item in targets) {
        NSURL *dirURL = item[@"url"];
        NSString *ident = item[@"id"];
        if (!_extIdentifier.length) _extIdentifier = ident;
        NSString *resolvedDir = dirURL.URLByResolvingSymlinksInPath.path;
        BOOL isBrambleTouchID = canUseStagedBramble && _brambleSourcePath.length > 0 &&
            ([resolvedDir isEqualToString:resolvedBrambleSrc] || [dirURL.path isEqualToString:_brambleSourcePath]);
        NSURL *loadURL = isBrambleTouchID
            ? [NSURL fileURLWithPath:_brambleStagedPath isDirectory:YES]
            : dirURL;
        loadURL = [self stageWebAuthnBridgeIfNeededForDir:loadURL ident:ident];
        __weak FishPages *weakSelf = self;
        [WKWebExtension extensionWithResourceBaseURL:loadURL
                                  completionHandler:^(WKWebExtension *webExtension, NSError *error) {
            dispatch_async(dispatch_get_main_queue(), ^{
                FishPages *owner = weakSelf;
                if (!owner || owner.detached || owner.extController != controller) return;
                if (owner.extPendingLoads > 0) owner.extPendingLoads -= 1;
                if (owner.extPendingLoads == 0) owner.extLoading = NO;
                if (!webExtension) {
                    owner.extDiagnostic = error.localizedDescription ?: @"Manifest error";
                    if (owner.extPendingLoads == 0) {
                        if (owner.extContexts.count > 0) [owner rebuildExtensionPages];
                        else [owner loadPendingInitialURLs];
                    }
                    [owner wakeBlood];
                    return;
                }
                [owner startContext:webExtension
                         controller:controller
                         identifier:ident
                          sourceDir:dirURL.path
                   isBrambleTouchID:isBrambleTouchID];
                if (NSProcessInfo.processInfo.environment[@"FISHKIT_PERF"]) {
                    NSLog(@"FISHKIT_PERF ext-loaded=1");
                }
            });
        }];
    }
    return YES;
}

- (void)startContext:(WKWebExtension *)webExtension controller:(WKWebExtensionController *)controller {
    [self startContext:webExtension controller:controller identifier:_extIdentifier sourceDir:_extFixtureDir];
}

- (void)retireExtension {
    for (id bridge in _nativePorts.allObjects) {
        if ([bridge respondsToSelector:@selector(close)]) [bridge performSelector:@selector(close)];
    }
    [_nativePorts removeAllObjects];
    [self closeExtensionPopup];
    _brambleTouchIDContext = nil;
    _webAuthnBridgeActive = NO;
    [_extListPopover close];
    _extListPopover = nil;
    if (_extController) {
        for (NSNumber *key in _extTabs.allKeys) [self detachExtensionTab:key];
        [_extWindow.tabs removeAllObjects];
        _extWindow.activeTab = nil;
        [_extController didCloseWindow:_extWindow];
        for (WKWebExtensionContext *ctx in _extContexts) {
            if (ctx.loaded) [_extController unloadExtensionContext:ctx error:nil];
        }
    }
    [_extContexts removeAllObjects];
    [_extNames removeAllObjects];
    [_extIDs removeAllObjects];
    [_extPaths removeAllObjects];
    [_extKinds removeAllObjects];
    [_extVersions removeAllObjects];
    [_extStoreKeys removeAllObjects];
    [_extDownloadHashes removeAllObjects];
    [_extDownloadErrors removeAllObjects];
    for (NSString *tmp in _extDownloadPaths.allValues) {
        [[NSFileManager defaultManager] removeItemAtPath:tmp error:nil];
    }
    [_extDownloadPaths removeAllObjects];
    _extPendingFetches = 0;
    _extUpdateRevision += 1u;
    _extDownloadRevision += 1u;
    [_extImages removeAllObjects];
    [_extIcons removeAllObjects];
    _extController = nil;
    _extContext = nil;
    _extDelegate = nil;
    _extWindow = nil;
    _extIdentifier = nil;
    _extPendingLoads = 0;
    _extLoading = NO;
    _extRevision += 1;
    [self updateNavButtons];
}

- (void)attachExtensionTab:(FishPage *)page identity:(uint32_t)identity {
    if (!_extController || !_extWindow) return;
    FishExtensionTab *tab = [FishExtensionTab new];
    tab.owner = self;
    tab.page = page;
    tab.identity = identity;
    tab.selectedTab = (identity == _selected);
    if (identity == _selected) _extWindow.activeTab = tab;
    [_extWindow.tabs addObject:tab];
    _extTabs[@(identity)] = tab;
    [_extController didOpenTab:tab];
}

- (void)detachExtensionTab:(NSNumber *)key {
    FishExtensionTab *tab = _extTabs[key];
    if (!tab) return;
    [_extWindow.tabs removeObject:tab];
    if (_extWindow.activeTab == tab) _extWindow.activeTab = nil;
    [_extTabs removeObjectForKey:key];
    if (_extController) [_extController didCloseTab:tab windowIsClosing:NO];
}

// Reports the rail selection to the extension window. Called from syncOrder
// after reconciliation, so new adapters never activate twice and the
// notifications fire only when the selection actually moved.
- (void)syncExtensionSelection {
    if (!_extController || !_extWindow) return;
    FishExtensionTab *active = _extTabs[@(_selected)];
    FishExtensionTab *previous = _extWindow.activeTab;
    if (active == previous) return;
    if (_extPopupBackdrop != nil) [self closeExtensionPopup];
    for (FishExtensionTab *tab in _extWindow.tabs) tab.selectedTab = (tab == active);
    _extWindow.activeTab = active;
    if (_extContext && active) {
        [_extController didActivateTab:active previousActiveTab:previous];
        [_extController didSelectTabs:@[active]];
    }
}

- (void)notifyExtensionTabChanged:(FishPage *)page {
    if (!_extController || !page) return;
    for (FishExtensionTab *tab in _extTabs.allValues) {
        if (tab.page == page) {
            [_extController didChangeTabProperties:(WKWebExtensionTabChangedPropertiesURL |
                                                    WKWebExtensionTabChangedPropertiesTitle |
                                                    WKWebExtensionTabChangedPropertiesLoading)
                                            forTab:tab];
            break;
        }
    }
}

- (void)performExtensionFill:(id)sender {
    (void)sender;
    for (WKWebExtensionContext *ctx in _extContexts) {
        if (!ctx.loaded) continue;
        for (WKWebExtensionCommand *cmd in ctx.commands) {
            if ([cmd.identifier isEqualToString:@"fill-login"]) {
                [ctx performCommand:cmd];
                return;
            }
        }
    }
}

// The rail-order identity at a slot, for the probe's page lookups.
- (uint32_t)identityAtSlot:(NSUInteger)slot {
    return slot < _orderList.count ? _orderList[slot].unsignedIntValue : 0;
}

// Start the selected page first when extension setup releases queued loads.
- (void)loadPendingInitialURLs {
    if (_pendingInitialURLs.count == 0) return;
    NSMutableArray<NSNumber *> *keys = [_pendingInitialURLs.allKeys mutableCopy];
    NSUInteger selectedIndex = [keys indexOfObject:@(_selected)];
    if (selectedIndex != NSNotFound) [keys exchangeObjectAtIndex:0 withObjectAtIndex:selectedIndex];
    for (NSNumber *key in keys) {
        FishPage *page = _pages[key];
        NSURL *url = _pendingInitialURLs[key];
        [_pendingInitialURLs removeObjectForKey:key];
        if (!page || !url) continue;
        NSString *current = page.URL.absoluteString;
        if (current.length > 0 && ![current isEqualToString:@"about:blank"]) continue;
        if (key.unsignedIntValue == _selected && _wakeOverlay.hidden) {
            NSImage *snap = [self snapshotForTab:key.unsignedIntValue expectedURL:nil];
            [self showWakeOverlayForTab:key.unsignedIntValue delay:3.0 snapshot:snap];
        }
        page.intendedURL = url;
        [page loadRequest:[NSURLRequest requestWithURL:url]];
    }
}

- (void)rebuildExtensionPages {
    if (!_pages.count || !_extController) return;
    // Skip rebuilding internal new-tab pages that have no web content for
    // content scripts; only rebuild web/extension pages (or pages created
    // before _extController existed that actually host remote/extension URLs).
    BOOL anyNeedsRebuild = NO;
    for (NSNumber *key in _orderList) {
        FishPage *page = _pages[key];
        if (!page) continue;
        NSURL *url = page.intendedURL;
        if (!url && page.URL && allowsHTTP(page.URL)) url = page.URL;
        BOOL isInternalNewTab = (!url && !page.extensionView && fishIsInternalNewTabURL(page.URL));
        // During startup these views were created with this very controller
        // and haven't navigated yet. Their first load will run the newly
        // registered content scripts without tearing down the whole session.
        BOOL queued = !page.extensionView && _pendingInitialURLs[key] &&
            (!page.URL || [page.URL.absoluteString isEqualToString:@"about:blank"]) &&
            (page.isPrivateTab || page.configuration.webExtensionController == _extController);
        if (!isInternalNewTab && !queued) {
            anyNeedsRebuild = YES;
            break;
        }
    }
    if (!anyNeedsRebuild) {
        // Still ensure extension tab adapters exist for all live pages.
        for (NSNumber *key in _orderList) {
            FishPage *page = _pages[key];
            if (page && !_extTabs[key]) [self attachExtensionTab:page identity:key.unsignedIntValue];
        }
        [self syncExtensionSelection];
        [self loadPendingInitialURLs];
        return;
    }
    // Untyped carriers: a missing URL is latched as NSNull so an empty
    // slot never falls through to the fixture path by accident.
    NSMutableArray *urls = [NSMutableArray arrayWithCapacity:_pages.count];
    NSMutableArray<NSString *> *fixtures = [NSMutableArray arrayWithCapacity:_pages.count];
    NSMutableArray<NSNumber *> *extensions = [NSMutableArray arrayWithCapacity:_pages.count];
    for (NSNumber *key in _orderList) {
        FishPage *page = _pages[key];
        NSURL *url = page.intendedURL;
        if (!url && page.URL && allowsHTTP(page.URL)) url = page.URL;
        [urls addObject:url ?: [NSNull null]];
        [fixtures addObject:page.fixture ?: @""];
        [extensions addObject:@(page.extensionView)];
    }
    for (NSNumber *key in _pages.allKeys) [self removePage:key];
    for (NSUInteger i = 0; i < _orderList.count; i++) {
        NSNumber *key = _orderList[i];
        [_pendingInitialURLs removeObjectForKey:key];
        FishPage *page = [self makePage:key.unsignedIntValue extension:[extensions[i] boolValue]];
        NSURL *url = urls[i];
        if (url && url != (NSURL *)[NSNull null]) {
            page.intendedURL = url;
            [page loadRequest:[NSURLRequest requestWithURL:url]];
        } else {
            page.fixture = fixtures[i].length ? fixtures[i] : @"Missing page.html";
            [page loadHTMLString:page.fixture baseURL:NSBundle.mainBundle.resourceURL];
        }
    }
    if (_selected && _pages[@(_selected)] && _wakeOverlay.hidden) {
        NSImage *snap = [self snapshotForTab:_selected expectedURL:nil];
        [self showWakeOverlayForTab:_selected delay:3.0 snapshot:snap];
    }
    [self syncExtensionSelection];
    [self refresh];
    [self loadPendingInitialURLs];
}

// Swaps the selected tab's view for one over the other configuration while
// keeping the tab identity: WebKit requires the swap when navigating to and
// from extension base URLs. The adapter retires and re-attaches over the
// new view, so the worker still sees one tab.
- (void)swapPage:(uint32_t)identity toExtension:(BOOL)extension target:(NSURL *)target {
    FishPage *old = _pages[@(identity)];
    if (!old) return;
    [self unobservePage:old];
    [self detachExtensionTab:@(identity)];
    old.navigationDelegate = nil;
    old.pending = nil;
    [old stopLoading];
    [old removeFromSuperview];
    FishPage *page = [self makePage:identity extension:extension];
    page.intendedURL = target;
    [page loadRequest:[NSURLRequest requestWithURL:target]];
    if (identity == _selected && _wakeOverlay.hidden) {
        NSImage *snap = [self snapshotForTab:identity expectedURL:nil];
        [self showWakeOverlayForTab:identity delay:3.0 snapshot:snap];
    }
    [self syncExtensionSelection];
    [self refresh];
}

// 1 = the selected page now shows the options page, 0 = latched for the
// next ensured page, 2 = nothing loaded to navigate.
- (uint32_t)openExtensionOptions {
    NSURL *options = _extContext.optionsPageURL;
    if (!options) return 2;
    FishPage *page = self.current;
    if (page) {
        if (page.extensionView) {
            page.intendedURL = options;
            [page loadRequest:[NSURLRequest requestWithURL:options]];
        } else {
            [self swapPage:_selected toExtension:YES target:options];
        }
        return 1;
    }
    _extOptionsLatch = YES;
    return 0;
}

// Rich Extensions glass popover (the puzzle button): real icons,
// type subtitles (Built in / Popup / Options only / Background only),
// per-extension toolbar pin toggle, and Manage extensions footer.
- (void)showExtensionMenu {
    if (_extListPopover.isShown) {
        [_extListPopover close];
        return;
    }
    NSWindow *win = _clip.window;
    if (!win) return;
    NSUInteger count = _extContexts.count;
    CGFloat rowH = 44.0;
    CGFloat headerH = 40.0;
    CGFloat footerH = 44.0;
    CGFloat bodyH = count > 0 ? (count * rowH + 8.0) : 44.0;
    CGFloat totalH = MIN(420.0, headerH + bodyH + footerH);
    CGFloat popW = 296.0;

    NSVisualEffectView *root = [[NSVisualEffectView alloc] initWithFrame:NSMakeRect(0, 0, popW, totalH)];
    root.material = NSVisualEffectMaterialPopover;
    root.blendingMode = NSVisualEffectBlendingModeBehindWindow;
    root.state = NSVisualEffectStateActive;
    root.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];

    NSStackView *stack = [NSStackView new];
    stack.orientation = NSUserInterfaceLayoutOrientationVertical;
    stack.alignment = NSLayoutAttributeLeading;
    stack.spacing = 2;
    stack.edgeInsets = NSEdgeInsetsMake(10, 12, 10, 12);
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    [root addSubview:stack];
    [NSLayoutConstraint activateConstraints:@[
        [stack.topAnchor constraintEqualToAnchor:root.topAnchor],
        [stack.bottomAnchor constraintEqualToAnchor:root.bottomAnchor],
        [stack.leadingAnchor constraintEqualToAnchor:root.leadingAnchor],
        [stack.trailingAnchor constraintEqualToAnchor:root.trailingAnchor],
    ]];

    // Header: "Extensions" + "N active"
    NSStackView *hdr = [NSStackView new];
    hdr.orientation = NSUserInterfaceLayoutOrientationHorizontal;
    hdr.alignment = NSLayoutAttributeCenterY;
    hdr.translatesAutoresizingMaskIntoConstraints = NO;
    NSTextField *titleLbl = [NSTextField labelWithString:@"Extensions"];
    titleLbl.font = [NSFont systemFontOfSize:14.0 weight:NSFontWeightSemibold];
    titleLbl.textColor = [NSColor colorWithSRGBRed:0.96 green:0.98 blue:1.0 alpha:0.96];
    NSView *hdrSpacer = [NSView new];
    [hdrSpacer setContentHuggingPriority:1 forOrientation:NSLayoutConstraintOrientationHorizontal];
    NSTextField *cntLbl = [NSTextField labelWithString:[NSString stringWithFormat:@"%lu active", (unsigned long)count]];
    cntLbl.font = [NSFont systemFontOfSize:12.0 weight:NSFontWeightRegular];
    cntLbl.textColor = [NSColor colorWithSRGBRed:0.80 green:0.85 blue:0.92 alpha:0.62];
    [hdr addArrangedSubview:titleLbl];
    [hdr addArrangedSubview:hdrSpacer];
    [hdr addArrangedSubview:cntLbl];
    [stack addArrangedSubview:hdr];
    [hdr.widthAnchor constraintEqualToAnchor:stack.widthAnchor constant:-24].active = YES;
    [hdr.heightAnchor constraintEqualToConstant:26].active = YES;

    if (count == 0) {
        NSTextField *emptyLbl = [NSTextField labelWithString:@"No extensions loaded"];
        emptyLbl.font = [NSFont systemFontOfSize:12.5];
        emptyLbl.textColor = NSColor.secondaryLabelColor;
        [stack addArrangedSubview:emptyLbl];
    } else {
        for (NSUInteger i = 0; i < count; i++) {
            NSString *name = i < _extNames.count ? _extNames[i] : @"Extension";
            NSString *kind = i < _extKinds.count ? _extKinds[i] : @"Extension";
            BOOL pinned = [self isExtensionPinnedAtIndex:i];

            NSView *row = [NSView new];
            row.translatesAutoresizingMaskIntoConstraints = NO;
            [row.heightAnchor constraintEqualToConstant:40].active = YES;

            NSImageView *iv = [NSImageView new];
            iv.translatesAutoresizingMaskIntoConstraints = NO;
            iv.imageScaling = NSImageScaleProportionallyUpOrDown;
            if (i < _extImages.count) iv.image = _extImages[i];
            iv.wantsLayer = YES;
            iv.layer.cornerRadius = 5;
            iv.layer.masksToBounds = YES;

            NSButton *openBtn = [NSButton buttonWithTitle:@"" target:self action:@selector(extPopoverOpen:)];
            openBtn.bordered = NO;
            openBtn.tag = (NSInteger)i;
            openBtn.translatesAutoresizingMaskIntoConstraints = NO;

            NSTextField *nameLbl = [NSTextField labelWithString:name];
            nameLbl.font = [NSFont systemFontOfSize:13.0 weight:NSFontWeightMedium];
            nameLbl.textColor = [NSColor colorWithSRGBRed:0.95 green:0.97 blue:1.0 alpha:0.96];
            nameLbl.lineBreakMode = NSLineBreakByTruncatingTail;
            nameLbl.translatesAutoresizingMaskIntoConstraints = NO;

            NSTextField *subLbl = [NSTextField labelWithString:kind];
            subLbl.font = [NSFont systemFontOfSize:11.0 weight:NSFontWeightRegular];
            subLbl.textColor = [NSColor colorWithSRGBRed:0.78 green:0.84 blue:0.90 alpha:0.60];
            subLbl.translatesAutoresizingMaskIntoConstraints = NO;

            NSButton *pinBtn = [NSButton buttonWithImage:
                [NSImage imageWithSystemSymbolName:(pinned ? @"pin.fill" : @"pin") accessibilityDescription:@"Pin to toolbar"]
                target:self action:@selector(extPopoverTogglePin:)];
            pinBtn.bordered = NO;
            pinBtn.tag = (NSInteger)i;
            pinBtn.contentTintColor = pinned
                ? [NSColor colorWithSRGBRed:0.494 green:0.910 blue:0.855 alpha:0.96]
                : [NSColor colorWithSRGBRed:0.78 green:0.84 blue:0.90 alpha:0.45];
            pinBtn.toolTip = pinned ? @"Unpin from toolbar" : @"Pin to toolbar";
            pinBtn.translatesAutoresizingMaskIntoConstraints = NO;

            [row addSubview:openBtn];
            [row addSubview:iv];
            [row addSubview:nameLbl];
            [row addSubview:subLbl];
            [row addSubview:pinBtn];
            [NSLayoutConstraint activateConstraints:@[
                [openBtn.leadingAnchor constraintEqualToAnchor:row.leadingAnchor],
                [openBtn.trailingAnchor constraintEqualToAnchor:pinBtn.leadingAnchor constant:-4],
                [openBtn.topAnchor constraintEqualToAnchor:row.topAnchor],
                [openBtn.bottomAnchor constraintEqualToAnchor:row.bottomAnchor],
                [iv.leadingAnchor constraintEqualToAnchor:row.leadingAnchor constant:2],
                [iv.centerYAnchor constraintEqualToAnchor:row.centerYAnchor],
                [iv.widthAnchor constraintEqualToConstant:22],
                [iv.heightAnchor constraintEqualToConstant:22],
                [nameLbl.leadingAnchor constraintEqualToAnchor:iv.trailingAnchor constant:10],
                [nameLbl.trailingAnchor constraintLessThanOrEqualToAnchor:pinBtn.leadingAnchor constant:-8],
                [nameLbl.topAnchor constraintEqualToAnchor:row.topAnchor constant:4],
                [subLbl.leadingAnchor constraintEqualToAnchor:nameLbl.leadingAnchor],
                [subLbl.topAnchor constraintEqualToAnchor:nameLbl.bottomAnchor constant:1],
                [pinBtn.trailingAnchor constraintEqualToAnchor:row.trailingAnchor constant:-2],
                [pinBtn.centerYAnchor constraintEqualToAnchor:row.centerYAnchor],
                [pinBtn.widthAnchor constraintEqualToConstant:24],
                [pinBtn.heightAnchor constraintEqualToConstant:24],
            ]];
            [stack addArrangedSubview:row];
            [row.widthAnchor constraintEqualToAnchor:stack.widthAnchor constant:-24].active = YES;
        }
    }

    NSBox *sep = [NSBox new];
    sep.boxType = NSBoxSeparator;
    sep.translatesAutoresizingMaskIntoConstraints = NO;
    [stack addArrangedSubview:sep];
    [sep.widthAnchor constraintEqualToAnchor:stack.widthAnchor constant:-24].active = YES;

    NSButton *manageBtn = [NSButton buttonWithTitle:@"  Manage extensions"
        image:[NSImage imageWithSystemSymbolName:@"gearshape" accessibilityDescription:@"Manage extensions"]
        target:self action:@selector(extPopoverManage:)];
    manageBtn.bordered = NO;
    manageBtn.imagePosition = NSImageLeft;
    manageBtn.alignment = NSTextAlignmentLeft;
    manageBtn.font = [NSFont systemFontOfSize:13.0 weight:NSFontWeightMedium];
    manageBtn.contentTintColor = [NSColor colorWithSRGBRed:0.92 green:0.96 blue:1.0 alpha:0.92];
    manageBtn.translatesAutoresizingMaskIntoConstraints = NO;
    [stack addArrangedSubview:manageBtn];
    [manageBtn.widthAnchor constraintEqualToAnchor:stack.widthAnchor constant:-24].active = YES;
    [manageBtn.heightAnchor constraintEqualToConstant:30].active = YES;

    NSViewController *vc = [NSViewController new];
    vc.view = root;
    _extListPopover = [NSPopover new];
    _extListPopover.behavior = NSPopoverBehaviorTransient;
    _extListPopover.contentViewController = vc;
    _extListPopover.animates = !NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
    CGFloat w = _clip.bounds.size.width;
    CGFloat h = _clip.bounds.size.height;
    CGRect anchor = NSMakeRect(MAX(0, w - 60), MAX(0, h - 2), 28, 2);
    [_extListPopover showRelativeToRect:anchor ofView:_clip preferredEdge:NSRectEdgeMaxY];
}

- (void)extPopoverOpen:(NSButton *)sender {
    NSUInteger index = (NSUInteger)sender.tag;
    [_extListPopover close];
    if (index >= _extContexts.count) return;
    WKWebExtensionContext *ctx = _extContexts[index];
    NSString *kind = index < _extKinds.count ? _extKinds[index] : @"";
    if ([kind isEqualToString:@"Options only"] && ctx.optionsPageURL) {
        _extContext = ctx;
        [_pendingNewTabURLs addObject:ctx.optionsPageURL.absoluteString];
        [self postCmd:FISH_CMD_OPEN_URL_TAB arg:0];
        return;
    }
    FishExtensionTab *tab = _extTabs[@(_selected)];
    if (tab && ctx.loaded) [ctx performActionForTab:tab];
    [self wakeBlood];
}

- (void)extPopoverTogglePin:(NSButton *)sender {
    NSUInteger index = (NSUInteger)sender.tag;
    [self toggleExtensionPinAtIndex:index];
    [_extListPopover close];
    [self showExtensionMenu];
}

- (void)extPopoverManage:(id)sender {
    (void)sender;
    [_extListPopover close];
    [self postCmd:FISH_CMD_OPEN_SETTINGS_SECTION arg:3];
}

- (void)extensionMenuAction:(NSMenuItem *)item {
    (void)item;
}

// Right/bottom edge resize: AppKit gives titled full-size-content
// windows corner and titlebar resize zones but no right/bottom edge
// zones, and our stage WKWebView sits inside those edges. A local
// monitor claims mouse-downs in the outermost 6pt right/bottom bands
// (skipped during Glance/fullscreen) and drives the frame directly;
// Blood's setFrameSize relayout adopts the new size.
- (void)installEdgeResizeMonitors {
    __weak FishPages *weakSelf = self;
    if (!_extPopupKeyMon) {
        _extPopupKeyMon = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown
            handler:^NSEvent *(NSEvent *event) {
                FishPages *owner = weakSelf;
                if (!owner || owner.detached || event.window != owner.clip.window) return event;
                if (event.keyCode == 53) {
                    if (owner.glanceBackdrop != nil) {
                        [owner closeGlance];
                        return nil;
                    }
                    if (owner.extPopupBackdrop != nil && !owner.extPopupPinned) {
                        [owner closeExtensionPopup];
                        return nil;
                    }
                }
                return event;
            }];
    }
    if (_edgeDownMon) return;
    _edgeDownMon = [NSEvent addLocalMonitorForEventsMatchingMask:(NSEventMaskLeftMouseDown | NSEventMaskRightMouseDown)
        handler:^NSEvent *(NSEvent *event) {
            FishPages *owner = weakSelf;
            NSWindow *window = event.window;
            if (!owner || !window || window != owner.clip.window) return event;
            if (owner.detached || owner.glanceWeb.superview != nil) return event;
            NSView *root = window.contentView;
            if (event.type == NSEventTypeRightMouseDown && root) {
                NSPoint pt = [root convertPoint:event.locationInWindow fromView:nil];
                CGFloat bloodY = root.isFlipped ? pt.y : (root.bounds.size.height - pt.y);
                if (pt.x >= 0 && pt.x <= owner.left.constant && bloodY >= 44.0) {
                    int64_t fx = (int64_t)llround(pt.x * 16.0);
                    int64_t fy = (int64_t)llround(bloodY * 16.0);
                    blood_ui_post_event(owner.host, 4u, (1uLL << 16), fx, fy);
                    blood_ui_post_event(owner.host, 5u, (1uLL << 16), fx, fy);
                    return nil;
                }
                return event;
            }
            if (window.styleMask & NSWindowStyleMaskFullScreen) return event;
            if (event.type == NSEventTypeLeftMouseDown && event.clickCount == 2 && root &&
                owner.glanceBackdrop == nil && owner.extPopupBackdrop == nil) {
                NSPoint pt = [root convertPoint:event.locationInWindow fromView:nil];
                CGFloat bloodY = root.isFlipped ? pt.y : (root.bounds.size.height - pt.y);
                if (bloodY >= 0.0 && bloodY < 44.0 && pt.x > 76.0 &&
                    pt.x < root.bounds.size.width - [owner topbarRightStripWidth]) {
                    NSView *hit = [root hitTest:pt];
                    BOOL inAddress = hit && (hit == owner.addressBox || (owner.addressBox && [hit isDescendantOf:owner.addressBox]));
                    BOOL inNav = hit && (hit == owner.navCluster || (owner.navCluster && [hit isDescendantOf:owner.navCluster]));
                    if (!inAddress && !inNav) {
                        NSString *action = [NSUserDefaults.standardUserDefaults stringForKey:@"AppleActionOnDoubleClick"];
                        if ([action isEqualToString:@"None"]) return event;
                        if ([action isEqualToString:@"Minimize"]) {
                            [window performMiniaturize:nil];
                            return nil;
                        }
                        [window performZoom:nil];
                        return nil;
                    }
                }
            }
            NSPoint point = event.locationInWindow;
            NSSize size = window.frame.size;
            const CGFloat band = 6.0;
            NSInteger sides = 0;
            if (point.x > size.width - band) sides |= 1;
            if (point.y < band) sides |= 2;
            if (!sides) return event;
            owner.edgeSides = sides;
            owner.edgeStartPt = point;
            owner.edgeStartFrame = window.frame;
            if (owner.edgeDragMon || owner.edgeUpMon) return nil;
            owner.edgeDragMon = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskLeftMouseDragged
                handler:^NSEvent *(NSEvent *drag) {
                    FishPages *dragOwner = weakSelf;
                    if (!dragOwner || drag.window != window) return drag;
                    NSPoint now = drag.locationInWindow;
                    NSRect frame = dragOwner.edgeStartFrame;
                    CGFloat dx = now.x - dragOwner.edgeStartPt.x;
                    CGFloat dy = now.y - dragOwner.edgeStartPt.y;
                    if (dragOwner.edgeSides & 1) frame.size.width += dx;
                    if (dragOwner.edgeSides & 2) {
                        frame.origin.y += dy;
                        frame.size.height -= dy;
                    }
                    NSSize minSize = window.contentMinSize;
                    NSRect content = [window contentRectForFrameRect:frame];
                    if (minSize.width > 0 && content.size.width < minSize.width) {
                        content.size.width = minSize.width;
                        if (dragOwner.edgeSides & 1) frame = [window frameRectForContentRect:content];
                    }
                    if (minSize.height > 0 && content.size.height < minSize.height) {
                        content.size.height = minSize.height;
                        frame = [window frameRectForContentRect:content];
                        if (dragOwner.edgeSides & 2) frame.origin.y = dragOwner.edgeStartFrame.origin.y + dragOwner.edgeStartFrame.size.height - frame.size.height;
                    }
                    [window setFrame:frame display:NO];
                    [dragOwner clampWindowToVisibleFrame:NO];
                    return nil;
                }];
            owner.edgeUpMon = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskLeftMouseUp
                handler:^NSEvent *(NSEvent *up) {
                    FishPages *upOwner = weakSelf;
                    if (upOwner.edgeDragMon) [NSEvent removeMonitor:upOwner.edgeDragMon];
                    if (upOwner.edgeUpMon) [NSEvent removeMonitor:upOwner.edgeUpMon];
                    upOwner.edgeDragMon = nil;
                    upOwner.edgeUpMon = nil;
                    upOwner.edgeSides = 0;
                    return up;
                }];
            return nil;
        }];
}

- (void)applyProxyToStore:(WKWebsiteDataStore *)store {
    if (!store || ![store respondsToSelector:@selector(setProxyConfigurations:)]) return;
    if (!_proxyActive || _proxyPort < 1024 || _proxyPort > 65535) {
        store.proxyConfigurations = @[];
        return;
    }
    char portBuf[16];
    snprintf(portBuf, sizeof(portBuf), "%u", _proxyPort);
    nw_endpoint_t ep = nw_endpoint_create_host("127.0.0.1", portBuf);
    if (!ep) return;
    nw_proxy_config_t cfg = nw_proxy_config_create_socksv5(ep);
    if (!cfg) return;
    nw_proxy_config_set_failover_allowed(cfg, false);
    if (_proxyExclusions.length) {
        for (NSString *part in [_proxyExclusions componentsSeparatedByString:@","]) {
            NSString *host = [part stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
            if (host.length) nw_proxy_config_add_excluded_domain(cfg, host.UTF8String);
        }
    }
    store.proxyConfigurations = @[cfg];
}

static void fishIgnoreSIGPIPE(void) {
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        signal(SIGPIPE, SIG_IGN);
    });
}

static void fishSetNoSigPipe(int fd) {
    int one = 1;
    setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof(one));
}

static void fishSetNoDelay(int fd) {
    int one = 1;
    setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof(one));
}

static void fishSetNonBlocking(int fd, BOOL nonBlocking) {
    int flags = fcntl(fd, F_GETFL, 0);
    if (flags < 0) return;
    if (nonBlocking) flags |= O_NONBLOCK;
    else flags &= ~O_NONBLOCK;
    fcntl(fd, F_SETFL, flags);
}

static uint64_t fishNowMs(void) {
    return clock_gettime_nsec_np(CLOCK_UPTIME_RAW) / 1000000ULL;
}

static int fishConnectLoopback(uint32_t port, int timeoutMs) {
    if (port < 1 || port > 65535) return -1;
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) return -1;
    fishSetNoSigPipe(fd);
    fishSetNonBlocking(fd, YES);
    struct sockaddr_in addr = {0};
    addr.sin_len = sizeof(addr);
    addr.sin_family = AF_INET;
    addr.sin_port = htons((uint16_t)port);
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    int rc = connect(fd, (struct sockaddr *)&addr, sizeof(addr));
    if (rc == 0) {
        fishSetNonBlocking(fd, NO);
        return fd;
    }
    if (errno != EINPROGRESS) {
        close(fd);
        return -1;
    }
    uint64_t deadline = fishNowMs() + (uint64_t)MAX(1, timeoutMs);
    for (;;) {
        uint64_t now = fishNowMs();
        if (now >= deadline) {
            close(fd);
            return -1;
        }
        int rem = (int)(deadline - now);
        struct pollfd pfd = { .fd = fd, .events = POLLOUT, .revents = 0 };
        int pr = poll(&pfd, 1, rem);
        if (pr < 0 && errno == EINTR) continue;
        if (pr <= 0) {
            close(fd);
            return -1;
        }
        int soErr = 0;
        socklen_t soLen = sizeof(soErr);
        if (getsockopt(fd, SOL_SOCKET, SO_ERROR, &soErr, &soLen) != 0 || soErr != 0) {
            close(fd);
            return -1;
        }
        fishSetNonBlocking(fd, NO);
        return fd;
    }
}

static BOOL fishPortListening(uint32_t port, int timeoutMs) {
    int fd = fishConnectLoopback(port, timeoutMs);
    if (fd < 0) return NO;
    close(fd);
    return YES;
}

static int fishConnectRemote(const char *host, uint16_t port, int timeoutMs) {
    if (!host || !host[0] || port == 0) return -1;
    char portBuf[16];
    snprintf(portBuf, sizeof(portBuf), "%u", (unsigned)port);
    struct addrinfo hints = {0};
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;
    struct addrinfo *res = NULL;
    if (getaddrinfo(host, portBuf, &hints, &res) != 0 || !res) return -1;
    uint64_t overallDeadline = fishNowMs() + (uint64_t)MAX(1, timeoutMs);
    int connectedFD = -1;
    for (struct addrinfo *ai = res; ai != NULL; ai = ai->ai_next) {
        uint64_t now = fishNowMs();
        if (now >= overallDeadline) break;
        int fd = socket(ai->ai_family, ai->ai_socktype, ai->ai_protocol);
        if (fd < 0) continue;
        fishSetNoSigPipe(fd);
        fishSetNonBlocking(fd, YES);
        int rc = connect(fd, ai->ai_addr, ai->ai_addrlen);
        if (rc == 0) {
            fishSetNonBlocking(fd, NO);
            fishSetNoDelay(fd);
            connectedFD = fd;
            break;
        }
        if (errno != EINPROGRESS) {
            close(fd);
            continue;
        }
        int rem = (int)MIN((uint64_t)4000, overallDeadline - now);
        uint64_t tryDeadline = now + (uint64_t)MAX(1, rem);
        BOOL ok = NO;
        for (;;) {
            uint64_t tNow = fishNowMs();
            if (tNow >= tryDeadline) break;
            struct pollfd pfd = { .fd = fd, .events = POLLOUT, .revents = 0 };
            int pr = poll(&pfd, 1, (int)(tryDeadline - tNow));
            if (pr < 0 && errno == EINTR) continue;
            if (pr <= 0) break;
            int soErr = 0;
            socklen_t soLen = sizeof(soErr);
            if (getsockopt(fd, SOL_SOCKET, SO_ERROR, &soErr, &soLen) == 0 && soErr == 0) {
                ok = YES;
            }
            break;
        }
        if (ok) {
            fishSetNonBlocking(fd, NO);
            fishSetNoDelay(fd);
            connectedFD = fd;
            break;
        }
        close(fd);
    }
    freeaddrinfo(res);
    return connectedFD;
}

static BOOL fishWriteAllTimeout(int fd, const uint8_t *buf, size_t len, int timeoutMs) {
    size_t sent = 0;
    uint64_t deadline = fishNowMs() + (uint64_t)MAX(1, timeoutMs);
    while (sent < len) {
        uint64_t now = fishNowMs();
        if (now >= deadline) return NO;
        struct pollfd pfd = { .fd = fd, .events = POLLOUT, .revents = 0 };
        int pr = poll(&pfd, 1, (int)(deadline - now));
        if (pr < 0 && errno == EINTR) continue;
        if (pr <= 0) return NO;
        ssize_t n = send(fd, buf + sent, len - sent, 0);
        if (n < 0 && (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK)) continue;
        if (n <= 0) return NO;
        sent += (size_t)n;
    }
    return YES;
}

static ssize_t fishReadSomeTimeout(int fd, uint8_t *buf, size_t len, int timeoutMs) {
    uint64_t deadline = fishNowMs() + (uint64_t)MAX(1, timeoutMs);
    for (;;) {
        uint64_t now = fishNowMs();
        if (now >= deadline) return -1;
        struct pollfd pfd = { .fd = fd, .events = POLLIN, .revents = 0 };
        int pr = poll(&pfd, 1, (int)(deadline - now));
        if (pr < 0 && errno == EINTR) continue;
        if (pr <= 0) return -1;
        ssize_t n = recv(fd, buf, len, 0);
        if (n < 0 && (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK)) continue;
        return n;
    }
}

static BOOL fishReadExactTimeout(int fd, uint8_t *buf, size_t len, int timeoutMs) {
    size_t got = 0;
    uint64_t deadline = fishNowMs() + (uint64_t)MAX(1, timeoutMs);
    while (got < len) {
        uint64_t now = fishNowMs();
        if (now >= deadline) return NO;
        ssize_t n = fishReadSomeTimeout(fd, buf + got, len - got, (int)(deadline - now));
        if (n <= 0) return NO;
        got += (size_t)n;
    }
    return YES;
}

static BOOL fishProbeSOCKS5(uint32_t port) {
    int fd = fishConnectLoopback(port, 250);
    if (fd < 0) return NO;
    const uint8_t greet[3] = {0x05, 0x01, 0x00};
    uint8_t resp[2] = {0};
    BOOL ok = fishWriteAllTimeout(fd, greet, sizeof(greet), 250) &&
              fishReadExactTimeout(fd, resp, sizeof(resp), 250) &&
              resp[0] == 0x05 && resp[1] == 0x00;
    close(fd);
    return ok;
}

static uint32_t fishAllocateEphemeralPort(void) {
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

static NSString *fishSSHLogFilePath(void) {
    NSString *sup = fishSupportDirPath();
    return sup.length ? [sup stringByAppendingPathComponent:@"ssh-proxy.log"] : nil;
}

static NSString *fishLaunchctlAuthSock(void) {
    NSTask *task = [NSTask new];
    task.executableURL = [NSURL fileURLWithPath:@"/bin/launchctl"];
    task.arguments = @[@"getenv", @"SSH_AUTH_SOCK"];
    NSPipe *out = [NSPipe pipe];
    task.standardOutput = out;
    task.standardError = [NSPipe pipe];
    dispatch_semaphore_t sem = dispatch_semaphore_create(0);
    task.terminationHandler = ^(NSTask *t) {
        (void)t;
        dispatch_semaphore_signal(sem);
    };
    if (![task launchAndReturnError:nil]) return nil;
    long waited = dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.0 * NSEC_PER_SEC)));
    if (waited != 0) {
        if (task.isRunning) [task terminate];
        return nil;
    }
    if (task.terminationStatus != 0) return nil;
    NSData *data = [out.fileHandleForReading readDataToEndOfFile];
    NSString *str = data.length ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
    str = [str stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    return str.length ? str : nil;
}

static BOOL fishIsTerminalSSHError(NSString *text) {
    NSString *low = text.lowercaseString ?: @"";
    static NSArray<NSString *> *markers = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        markers = @[
            @"permission denied",
            @"host key verification failed",
            @"remote host identification has changed",
            @"too many authentication failures",
            @"bad configuration option",
            @"invalid user",
            @"no such identity",
        ];
    });
    for (NSString *m in markers) {
        if ([low containsString:m]) return YES;
    }
    return NO;
}

static void fishSendSOCKSFail(int clientFD) {
    uint8_t buf[260] = {0};
    ssize_t n = fishReadSomeTimeout(clientFD, buf, sizeof(buf), 250);
    if (n >= 2 && buf[0] == 0x05) {
        const uint8_t methodOK[2] = {0x05, 0x00};
        if (fishWriteAllTimeout(clientFD, methodOK, sizeof(methodOK), 250)) {
            uint8_t req[260] = {0};
            (void)fishReadSomeTimeout(clientFD, req, sizeof(req), 250);
        }
    }
    const uint8_t failReply[10] = {0x05, 0x01, 0x00, 0x01, 0, 0, 0, 0, 0, 0};
    (void)fishWriteAllTimeout(clientFD, failReply, sizeof(failReply), 250);
}

static BOOL fishSendAllBlocking(int fd, const uint8_t *buf, size_t len) {
    size_t sent = 0;
    while (sent < len) {
        ssize_t n = send(fd, buf + sent, len - sent, 0);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return NO;
        sent += (size_t)n;
    }
    return YES;
}

- (void)recordSocksBytes:(uint64_t)bytes upload:(BOOL)upload {
    if (bytes == 0) return;
    uint64_t nowSec = (uint64_t)floor(CFAbsoluteTimeGetCurrent());
    NSUInteger idx = (NSUInteger)(nowSec % 4u);
    os_unfair_lock_lock(&_socksStatsLock);
    if (upload) _socksTotalUp += bytes;
    else _socksTotalDown += bytes;
    if (_socksBucketSec[idx] != nowSec) {
        _socksBucketSec[idx] = nowSec;
        _socksBucketUp[idx] = 0;
        _socksBucketDown[idx] = 0;
    }
    if (upload) _socksBucketUp[idx] += bytes;
    else _socksBucketDown[idx] += bytes;
    os_unfair_lock_unlock(&_socksStatsLock);
}

- (void)appendSSHLog:(NSString *)line {
    if (!line.length || !_sshLogQueue) return;
    NSString *trimmed = [line stringByTrimmingCharactersInSet:NSCharacterSet.newlineCharacterSet];
    if (!trimmed.length) return;
    __weak FishPages *weakSelf = self;
    dispatch_async(_sshLogQueue, ^{
        FishPages *owner = weakSelf;
        if (!owner) return;
        time_t now = time(NULL);
        struct tm tmBuf = {0};
        localtime_r(&now, &tmBuf);
        NSString *entry = [NSString stringWithFormat:@"[%02d:%02d:%02d] %@",
                           tmBuf.tm_hour, tmBuf.tm_min, tmBuf.tm_sec, trimmed];
        @synchronized(owner.sshLogLines) {
            [owner.sshLogLines addObject:entry];
            if (owner.sshLogLines.count > 80) {
                [owner.sshLogLines removeObjectsInRange:NSMakeRange(0, owner.sshLogLines.count - 80)];
            }
        }
        NSString *logPath = fishSSHLogFilePath();
        if (logPath.length) {
            NSFileManager *fm = NSFileManager.defaultManager;
            NSString *dir = [logPath stringByDeletingLastPathComponent];
            [fm createDirectoryAtPath:dir withIntermediateDirectories:YES attributes:nil error:nil];
            NSDictionary *attrs = [fm attributesOfItemAtPath:logPath error:nil];
            if ([attrs fileSize] > 512 * 1024) {
                NSData *existing = [NSData dataWithContentsOfFile:logPath];
                if (existing.length > 64 * 1024) {
                    NSData *tail = [existing subdataWithRange:NSMakeRange(existing.length - 64 * 1024, 64 * 1024)];
                    [tail writeToFile:logPath atomically:YES];
                } else {
                    [@"" writeToFile:logPath atomically:YES encoding:NSUTF8StringEncoding error:nil];
                }
            }
            NSData *data = [[entry stringByAppendingString:@"\n"] dataUsingEncoding:NSUTF8StringEncoding];
            if (data.length) {
                if (![fm fileExistsAtPath:logPath]) {
                    [data writeToFile:logPath atomically:YES];
                } else {
                    NSFileHandle *fh = [NSFileHandle fileHandleForWritingAtPath:logPath];
                    if (fh) {
                        [fh seekToEndOfFile];
                        [fh writeData:data];
                        [fh closeFile];
                    }
                }
            }
        }
    });
}

- (NSString *)sshLogTailText {
    @synchronized(_sshLogLines) {
        return [_sshLogLines componentsJoinedByString:@"\n"] ?: @"";
    }
}

- (uint32_t)fillSSHStats:(uint64_t *)dst cap:(uint64_t)cap {
    if (!dst || cap < 5) return 0;
    uint64_t nowSec = (uint64_t)floor(CFAbsoluteTimeGetCurrent());
    uint64_t upSum = 0;
    uint64_t downSum = 0;
    os_unfair_lock_lock(&_socksStatsLock);
    uint64_t activeConns = _socksActiveConns;
    uint64_t totalUp = _socksTotalUp;
    uint64_t totalDown = _socksTotalDown;
    for (NSUInteger i = 0; i < 4; i++) {
        uint64_t bs = _socksBucketSec[i];
        if (bs > 0 && bs <= nowSec && (nowSec - bs) < 3) {
            upSum += _socksBucketUp[i];
            downSum += _socksBucketDown[i];
        }
    }
    os_unfair_lock_unlock(&_socksStatsLock);
    dst[0] = activeConns;
    dst[1] = upSum / 3u;
    dst[2] = downSum / 3u;
    dst[3] = totalUp;
    dst[4] = totalDown;
    return _socksListenFD >= 0 ? 1u : 0u;
}

- (uint32_t)revealSSHLog {
    NSString *logPath = fishSSHLogFilePath();
    if (!logPath.length) return 0;
    NSFileManager *fm = NSFileManager.defaultManager;
    if (![fm fileExistsAtPath:logPath]) {
        NSString *dir = [logPath stringByDeletingLastPathComponent];
        [fm createDirectoryAtPath:dir withIntermediateDirectories:YES attributes:nil error:nil];
        [@"" writeToFile:logPath atomically:YES encoding:NSUTF8StringEncoding error:nil];
    }
    [NSWorkspace.sharedWorkspace activateFileViewerSelectingURLs:@[[NSURL fileURLWithPath:logPath]]];
    return 1;
}

- (void)closeSharedBroker {
    _brokerGeneration += 1;
    dispatch_semaphore_t sem = _brokerClosedSem;
    _brokerClosedSem = nil;
    _brokerPort = 0;
    if (_socksListenSource) {
        dispatch_source_t src = _socksListenSource;
        _socksListenSource = nil;
        _socksListenFD = -1;
        dispatch_source_cancel(src);
        if (sem != nil) {
            dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.0 * NSEC_PER_SEC)));
        }
    } else if (_socksListenFD >= 0) {
        close(_socksListenFD);
        _socksListenFD = -1;
        if (sem != nil) dispatch_semaphore_signal(sem);
    }
    NSArray<NSNumber *> *activeFDs = nil;
    @synchronized(_socksActiveFDs) {
        activeFDs = _socksActiveFDs.allObjects;
    }
    for (NSNumber *n in activeFDs) {
        shutdown(n.intValue, SHUT_RDWR);
    }
}

- (void)relayClientFD:(int)clientFD upstreamFD:(int)upFD brokerGen:(uint64_t)expectedGen {
    if (self.brokerGeneration != expectedGen || self.detached) {
        close(upFD);
        close(clientFD);
        return;
    }
    fishSetNoDelay(clientFD);
    fishSetNoSigPipe(clientFD);
    fishSetNoDelay(upFD);
    fishSetNoSigPipe(upFD);
    fishSetNonBlocking(clientFD, NO);
    fishSetNonBlocking(upFD, NO);
    @synchronized(_socksActiveFDs) {
        [_socksActiveFDs addObject:@(clientFD)];
        [_socksActiveFDs addObject:@(upFD)];
    }
    os_unfair_lock_lock(&_socksStatsLock);
    _socksActiveConns += 1;
    os_unfair_lock_unlock(&_socksStatsLock);

    uint8_t buf[16384];
    struct pollfd pfds[2] = {
        { .fd = clientFD, .events = POLLIN, .revents = 0 },
        { .fd = upFD, .events = POLLIN, .revents = 0 },
    };
    while (self.brokerGeneration == expectedGen && !self.detached) {
        pfds[0].revents = 0;
        pfds[1].revents = 0;
        // Block indefinitely: every teardown path (broker close, kill-switch
        // re-arm, detach) shuts the pair down, which wakes poll via POLLHUP.
        // A finite timeout made N idle connections cost 2N wakeups/second.
        int pr = poll(pfds, 2, -1);
        if (pr < 0) {
            if (errno == EINTR) continue;
            break;
        }
        if (pr == 0) continue;
        if (pfds[0].revents & (POLLIN | POLLHUP | POLLERR)) {
            ssize_t n = recv(clientFD, buf, sizeof(buf), 0);
            if (n < 0 && errno == EINTR) continue;
            if (n <= 0) break;
            if (!fishSendAllBlocking(upFD, buf, (size_t)n)) break;
            [self recordSocksBytes:(uint64_t)n upload:YES];
        }
        if (pfds[1].revents & (POLLIN | POLLHUP | POLLERR)) {
            ssize_t n = recv(upFD, buf, sizeof(buf), 0);
            if (n < 0 && errno == EINTR) continue;
            if (n <= 0) break;
            if (!fishSendAllBlocking(clientFD, buf, (size_t)n)) break;
            [self recordSocksBytes:(uint64_t)n upload:NO];
        }
    }

    os_unfair_lock_lock(&_socksStatsLock);
    if (_socksActiveConns > 0) _socksActiveConns -= 1;
    os_unfair_lock_unlock(&_socksStatsLock);
    @synchronized(_socksActiveFDs) {
        [_socksActiveFDs removeObject:@(clientFD)];
        [_socksActiveFDs removeObject:@(upFD)];
    }
    close(upFD);
    close(clientFD);
}

- (void)handleSocksDirectClient:(int)clientFD brokerGen:(uint64_t)expectedGen {
    uint8_t greetHdr[2] = {0};
    if (!fishReadExactTimeout(clientFD, greetHdr, 2, 3000) || greetHdr[0] != 0x05 || greetHdr[1] == 0) {
        close(clientFD);
        return;
    }
    uint8_t methods[256] = {0};
    if (!fishReadExactTimeout(clientFD, methods, greetHdr[1], 3000)) {
        close(clientFD);
        return;
    }
    BOOL hasNoAuth = NO;
    for (uint16_t i = 0; i < greetHdr[1]; i++) {
        if (methods[i] == 0x00) {
            hasNoAuth = YES;
            break;
        }
    }
    if (!hasNoAuth) {
        const uint8_t noAccept[2] = {0x05, 0xFF};
        (void)fishWriteAllTimeout(clientFD, noAccept, sizeof(noAccept), 1000);
        close(clientFD);
        return;
    }
    const uint8_t methodOK[2] = {0x05, 0x00};
    if (!fishWriteAllTimeout(clientFD, methodOK, sizeof(methodOK), 3000)) {
        close(clientFD);
        return;
    }
    uint8_t reqHdr[4] = {0};
    if (!fishReadExactTimeout(clientFD, reqHdr, 4, 3000) || reqHdr[0] != 0x05) {
        close(clientFD);
        return;
    }
    if (reqHdr[1] != 0x01) {
        const uint8_t unsupCmd[10] = {0x05, 0x07, 0x00, 0x01, 0, 0, 0, 0, 0, 0};
        (void)fishWriteAllTimeout(clientFD, unsupCmd, sizeof(unsupCmd), 1000);
        close(clientFD);
        return;
    }
    char hostBuf[260] = {0};
    uint8_t atyp = reqHdr[3];
    if (atyp == 0x01) {
        uint8_t addr4[4] = {0};
        if (!fishReadExactTimeout(clientFD, addr4, 4, 3000) ||
            !inet_ntop(AF_INET, addr4, hostBuf, sizeof(hostBuf))) {
            close(clientFD);
            return;
        }
    } else if (atyp == 0x03) {
        uint8_t dlen = 0;
        if (!fishReadExactTimeout(clientFD, &dlen, 1, 3000) || dlen == 0) {
            const uint8_t badAddr[10] = {0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0};
            (void)fishWriteAllTimeout(clientFD, badAddr, sizeof(badAddr), 1000);
            close(clientFD);
            return;
        }
        if (!fishReadExactTimeout(clientFD, (uint8_t *)hostBuf, dlen, 3000)) {
            close(clientFD);
            return;
        }
        hostBuf[dlen] = '\0';
    } else if (atyp == 0x04) {
        uint8_t addr6[16] = {0};
        if (!fishReadExactTimeout(clientFD, addr6, 16, 3000) ||
            !inet_ntop(AF_INET6, addr6, hostBuf, sizeof(hostBuf))) {
            close(clientFD);
            return;
        }
    } else {
        const uint8_t badAddr[10] = {0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0};
        (void)fishWriteAllTimeout(clientFD, badAddr, sizeof(badAddr), 1000);
        close(clientFD);
        return;
    }
    uint8_t portBytes[2] = {0};
    if (!fishReadExactTimeout(clientFD, portBytes, 2, 3000)) {
        close(clientFD);
        return;
    }
    uint16_t targetPort = (uint16_t)(((uint16_t)portBytes[0] << 8) | portBytes[1]);
    if (self.brokerGeneration != expectedGen || self.detached || self.proxyKillSwitch) {
        const uint8_t failReply[10] = {0x05, 0x01, 0x00, 0x01, 0, 0, 0, 0, 0, 0};
        (void)fishWriteAllTimeout(clientFD, failReply, sizeof(failReply), 1000);
        close(clientFD);
        return;
    }
    int upFD = fishConnectRemote(hostBuf, targetPort, 10000);
    if (upFD < 0) {
        const uint8_t refusedReply[10] = {0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0};
        (void)fishWriteAllTimeout(clientFD, refusedReply, sizeof(refusedReply), 1000);
        close(clientFD);
        return;
    }
    const uint8_t okReply[10] = {0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0};
    if (!fishWriteAllTimeout(clientFD, okReply, sizeof(okReply), 3000)) {
        close(upFD);
        close(clientFD);
        return;
    }
    [self relayClientFD:clientFD upstreamFD:upFD brokerGen:expectedGen];
}

- (void)handleSocksClient:(int)clientFD brokerGen:(uint64_t)expectedGen {
    fishSetNoSigPipe(clientFD);
    if (self.brokerGeneration != expectedGen || self.detached) {
        close(clientFD);
        return;
    }
    uint32_t phase = self.sshPhase;
    uint32_t privPort = self.sshPrivatePort;
    if (phase == 2 && privPort > 0) {
        int upFD = fishConnectLoopback(privPort, 3000);
        if (upFD < 0) {
            fishSendSOCKSFail(clientFD);
            close(clientFD);
            return;
        }
        [self relayClientFD:clientFD upstreamFD:upFD brokerGen:expectedGen];
        return;
    }
    if (self.proxyDirectFallback && !self.proxyKillSwitch) {
        [self handleSocksDirectClient:clientFD brokerGen:expectedGen];
        return;
    }
    fishSendSOCKSFail(clientFD);
    close(clientFD);
}

- (BOOL)startSharedBrokerOnPort:(uint32_t)port error:(NSString **)outError {
    fishIgnoreSIGPIPE();
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) {
        if (outError) *outError = [NSString stringWithFormat:@"Could not create SOCKS5 broker socket (%s)", strerror(errno)];
        return NO;
    }
    int one = 1;
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
    fishSetNoSigPipe(fd);
    fishSetNonBlocking(fd, YES);
    struct sockaddr_in addr = {0};
    addr.sin_len = sizeof(addr);
    addr.sin_family = AF_INET;
    addr.sin_port = htons((uint16_t)port);
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (bind(fd, (struct sockaddr *)&addr, sizeof(addr)) != 0) {
        if (outError) *outError = [NSString stringWithFormat:@"Could not bind 127.0.0.1:%u (%s)", port, strerror(errno)];
        close(fd);
        return NO;
    }
    if (listen(fd, 64) != 0) {
        if (outError) *outError = [NSString stringWithFormat:@"Could not listen on 127.0.0.1:%u (%s)", port, strerror(errno)];
        close(fd);
        return NO;
    }
    uint64_t gen = ++_brokerGeneration;
    dispatch_semaphore_t closedSem = dispatch_semaphore_create(0);
    _brokerClosedSem = closedSem;
    _brokerPort = port;
    _socksListenFD = fd;
    dispatch_source_t src = dispatch_source_create(DISPATCH_SOURCE_TYPE_READ, (uintptr_t)fd, 0, _socksBrokerQueue);
    __weak FishPages *weakSelf = self;
    dispatch_source_set_event_handler(src, ^{
        FishPages *owner = weakSelf;
        if (!owner || owner.detached || owner.brokerGeneration != gen) return;
        for (;;) {
            struct sockaddr_in clientAddr = {0};
            socklen_t clientLen = sizeof(clientAddr);
            int clientFD = accept(fd, (struct sockaddr *)&clientAddr, &clientLen);
            if (clientFD < 0) {
                if (errno == EINTR) continue;
                break;
            }
            dispatch_async(owner.socksRelayQueue, ^{
                FishPages *relayOwner = weakSelf;
                if (!relayOwner) {
                    close(clientFD);
                    return;
                }
                [relayOwner handleSocksClient:clientFD brokerGen:gen];
            });
        }
    });
    dispatch_source_set_cancel_handler(src, ^{
        close(fd);
        dispatch_semaphore_signal(closedSem);
    });
    _socksListenSource = src;
    dispatch_resume(src);
    [self appendSSHLog:[NSString stringWithFormat:@"Shared SOCKS5 broker listening on 127.0.0.1:%u", port]];
    return YES;
}

- (void)handleSSHStderrData:(NSData *)chunk {
    if (!chunk.length) return;
    NSString *text = [[NSString alloc] initWithData:chunk encoding:NSUTF8StringEncoding];
    if (!text) text = [[NSString alloc] initWithData:chunk encoding:NSISOLatin1StringEncoding];
    if (!text.length) return;
    __weak FishPages *weakSelf = self;
    dispatch_async(_sshLogQueue, ^{
        FishPages *owner = weakSelf;
        if (!owner) return;
        [owner.sshStderrBuffer appendString:text];
        for (;;) {
            NSRange nl = [owner.sshStderrBuffer rangeOfString:@"\n"];
            if (nl.location == NSNotFound) break;
            NSString *line = [[owner.sshStderrBuffer substringToIndex:nl.location]
                stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
            [owner.sshStderrBuffer deleteCharactersInRange:NSMakeRange(0, nl.location + 1)];
            [owner processSSHStderrLine:line];
        }
    });
}

- (void)flushSSHStderrBuffer {
    __weak FishPages *weakSelf = self;
    dispatch_async(_sshLogQueue, ^{
        FishPages *owner = weakSelf;
        if (!owner) return;
        NSString *rem = [owner.sshStderrBuffer stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
        [owner.sshStderrBuffer setString:@""];
        if (rem.length) [owner processSSHStderrLine:rem];
    });
}

- (void)processSSHStderrLine:(NSString *)line {
    if (!line.length) return;
    [self appendSSHLog:line];
    [_sshAllStderrTail appendString:line];
    [_sshAllStderrTail appendString:@"\n"];
    if (_sshAllStderrTail.length > 8192) {
        [_sshAllStderrTail deleteCharactersInRange:NSMakeRange(0, _sshAllStderrTail.length - 8192)];
    }
    NSString *low = line.lowercaseString;
    BOOL isDebug = [low hasPrefix:@"debug1:"] || [low hasPrefix:@"debug2:"] || [low hasPrefix:@"debug3:"];
    if (!isDebug) {
        _sshCandidateError = [line copy];
    }
}

- (void)launchSSHTunnelForGeneration:(uint64_t)gen {
    if (_detached || _sshStopping || _sshGeneration != gen) return;
    uint32_t privatePort = fishAllocateEphemeralPort();
    if (privatePort == 0) {
        _sshLastError = @"Could not allocate private ephemeral port";
        _sshPhase = 5;
        [self appendSSHLog:_sshLastError];
        if (!_proxyDirectFallback) [self closeSharedBroker];
        [self wakeBlood];
        return;
    }
    _sshPrivatePort = privatePort;
    _sshCandidateError = nil;
    __weak FishPages *weakSelf = self;
    dispatch_async(_sshLogQueue, ^{
        FishPages *owner = weakSelf;
        if (!owner) return;
        [owner.sshStderrBuffer setString:@""];
        [owner.sshAllStderrTail setString:@""];
    });

    NSMutableDictionary<NSString *, NSString *> *env = [NSProcessInfo.processInfo.environment mutableCopy] ?: [NSMutableDictionary dictionary];
    if (!env[@"SSH_AUTH_SOCK"].length) {
        NSString *sock = fishLaunchctlAuthSock();
        if (sock.length) env[@"SSH_AUTH_SOCK"] = sock;
    }
    NSString *extraPath = @"/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";
    NSString *curPath = env[@"PATH"];
    env[@"PATH"] = curPath.length ? [NSString stringWithFormat:@"%@:%@", extraPath, curPath] : extraPath;

    NSString *target = _sshTarget ?: @"";
    NSTask *task = [NSTask new];
    task.executableURL = [NSURL fileURLWithPath:@"/usr/bin/ssh"];
    task.environment = env;
    task.arguments = @[
        @"-v",
        @"-N",
        @"-T",
        @"-D", [NSString stringWithFormat:@"127.0.0.1:%u", privatePort],
        @"-o", @"ExitOnForwardFailure=yes",
        @"-o", @"BatchMode=yes",
        @"-o", @"ConnectTimeout=10",
        @"-o", @"ServerAliveInterval=30",
        @"-o", @"ServerAliveCountMax=3",
        @"-o", @"ControlPath=none",
        @"-o", @"ForkAfterAuthentication=no",
        @"--",
        target,
    ];
    NSPipe *outPipe = [NSPipe pipe];
    NSPipe *errPipe = [NSPipe pipe];
    task.standardOutput = outPipe;
    task.standardError = errPipe;
    errPipe.fileHandleForReading.readabilityHandler = ^(NSFileHandle *handle) {
        NSData *chunk = handle.availableData;
        if (!chunk.length) {
            handle.readabilityHandler = nil;
            return;
        }
        [weakSelf handleSSHStderrData:chunk];
    };
    task.terminationHandler = ^(NSTask *ended) {
        errPipe.fileHandleForReading.readabilityHandler = nil;
        NSData *rest = nil;
        @try { rest = [errPipe.fileHandleForReading readDataToEndOfFile]; } @catch (NSException *ex) { (void)ex; }
        FishPages *owner0 = weakSelf;
        if (rest.length) [owner0 handleSSHStderrData:rest];
        [owner0 flushSSHStderrBuffer];
        dispatch_async(dispatch_get_main_queue(), ^{
            FishPages *owner = weakSelf;
            if (!owner || owner.detached || owner.sshGeneration != gen || owner.sshStopping) return;
            owner.sshTask = nil;
            owner.sshStderrPipe = nil;
            owner.sshPrivatePort = 0;
            dispatch_async(owner.sshLogQueue, ^{
                NSString *cand = owner.sshCandidateError;
                NSString *tail = [owner.sshAllStderrTail copy];
                dispatch_async(dispatch_get_main_queue(), ^{
                    if (!owner || owner.detached || owner.sshGeneration != gen || owner.sshStopping) return;
                    NSString *detail = cand.length
                        ? cand
                        : [NSString stringWithFormat:@"OpenSSH exited (%d)", ended.terminationStatus];
                    NSString *combined = [NSString stringWithFormat:@"%@\n%@", detail, tail ?: @""];
                    if (fishIsTerminalSSHError(combined)) {
                        owner.sshPhase = 5;
                        owner.sshLastError = detail;
                        [owner appendSSHLog:[NSString stringWithFormat:@"SSH terminal error: %@", detail]];
                        if (!owner.proxyDirectFallback) [owner closeSharedBroker];
                        [owner wakeBlood];
                        return;
                    }
                    static const uint32_t kDelays[6] = {1, 2, 5, 10, 20, 30};
                    uint32_t delay = kDelays[MIN(owner.sshRetryAttempt, 5u)];
                    owner.sshRetryAttempt += 1;
                    owner.sshPhase = 3; // Retrying
                    owner.sshLastError = [NSString stringWithFormat:@"%@ · retrying in %us", detail, delay];
                    [owner appendSSHLog:owner.sshLastError];
                    [owner wakeBlood];
                    if (owner.sshRetryTimer) {
                        dispatch_source_cancel(owner.sshRetryTimer);
                        owner.sshRetryTimer = nil;
                    }
                    dispatch_source_t timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
                    dispatch_source_set_timer(timer, dispatch_time(DISPATCH_TIME_NOW, (int64_t)delay * NSEC_PER_SEC), DISPATCH_TIME_FOREVER, (int64_t)(0.1 * NSEC_PER_SEC));
                    dispatch_source_set_event_handler(timer, ^{
                        dispatch_source_cancel(timer);
                        if (!owner || owner.detached || owner.sshStopping || owner.sshGeneration != gen) return;
                        owner.sshRetryTimer = nil;
                        owner.sshPhase = 1;
                        uint64_t nextGen = ++owner.sshGeneration;
                        [owner wakeBlood];
                        [owner launchSSHTunnelForGeneration:nextGen];
                    });
                    owner.sshRetryTimer = timer;
                    dispatch_resume(timer);
                });
            });
        });
    };

    [self appendSSHLog:[NSString stringWithFormat:@"Starting OpenSSH to %@ (private 127.0.0.1:%u)", target, privatePort]];
    NSError *err = nil;
    if (![task launchAndReturnError:&err]) {
        errPipe.fileHandleForReading.readabilityHandler = nil;
        _sshLastError = err.localizedDescription ?: @"Failed to launch /usr/bin/ssh";
        _sshPhase = 5;
        [self appendSSHLog:_sshLastError];
        if (!_proxyDirectFallback) [self closeSharedBroker];
        [self wakeBlood];
        return;
    }
    _sshTask = task;
    _sshStderrPipe = errPipe;

    uint32_t sharedPort = _proxyPort;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
        uint64_t deadline = fishNowMs() + 15000ULL;
        while (fishNowMs() < deadline) {
            FishPages *owner = weakSelf;
            if (!owner || owner.detached || owner.sshStopping || owner.sshGeneration != gen || owner.sshTask != task || !task.isRunning) {
                return;
            }
            if (fishProbeSOCKS5(privatePort)) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    FishPages *readyOwner = weakSelf;
                    if (!readyOwner || readyOwner.detached || readyOwner.sshStopping ||
                        readyOwner.sshGeneration != gen || readyOwner.sshTask != task || !task.isRunning) {
                        return;
                    }
                    readyOwner.sshPhase = 2; // Connected
                    readyOwner.proxyPort = sharedPort;
                    readyOwner.proxyActive = YES;
                    readyOwner.sshWasConnected = YES;
                    readyOwner.sshLastError = @"";
                    readyOwner.sshRetryAttempt = 0;
                    [readyOwner applyProxyToStore:readyOwner.store];
                    [readyOwner applyProxyToStore:readyOwner.privateStore];
                    [readyOwner appendSSHLog:[NSString stringWithFormat:@"SSH SOCKS5 tunnel ready (private 127.0.0.1:%u, shared 127.0.0.1:%u)", privatePort, sharedPort]];
                    [readyOwner wakeBlood];
                });
                return;
            }
            usleep(150000);
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            FishPages *toOwner = weakSelf;
            if (!toOwner || toOwner.detached || toOwner.sshStopping ||
                toOwner.sshGeneration != gen || toOwner.sshTask != task || !task.isRunning) {
                return;
            }
            [toOwner appendSSHLog:@"Timed out waiting for SSH SOCKS5 tunnel readiness (15s)"];
            if (!toOwner.sshCandidateError.length) {
                toOwner.sshCandidateError = @"Timed out waiting for SSH SOCKS5 tunnel";
            }
            [task terminate];
        });
    });
}

- (uint32_t)startSSHTest {
    uint32_t port = _brokerPort ? _brokerPort : _proxyPort;
    if (port < 1024 || port > 65535) {
        _sshTestResult = @"Failed: No proxy port configured";
        [self appendSSHLog:[NSString stringWithFormat:@"Test %@", _sshTestResult]];
        [self wakeBlood];
        return 0;
    }
    uint32_t phaseAtTest = _sshPhase;
    BOOL ksAtTest = _proxyKillSwitch;
    _sshTestResult = @"Testing…";
    [self appendSSHLog:[NSString stringWithFormat:@"Testing SOCKS5 proxy via 127.0.0.1:%u…", port]];
    [self wakeBlood];
    __weak FishPages *weakSelf = self;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
        uint64_t t0 = fishNowMs();
        NSString *result = nil;
        int fd = fishConnectLoopback(port, 5000);
        if (fd < 0) {
            result = [NSString stringWithFormat:@"Failed: Could not connect to 127.0.0.1:%u", port];
        } else {
            fishSetNoSigPipe(fd);
            const uint8_t greet[3] = {0x05, 0x01, 0x00};
            uint8_t greetResp[2] = {0};
            if (!fishWriteAllTimeout(fd, greet, sizeof(greet), 5000) ||
                !fishReadExactTimeout(fd, greetResp, sizeof(greetResp), 5000) ||
                greetResp[0] != 0x05 || greetResp[1] != 0x00) {
                result = @"Failed: SOCKS5 greeting rejected";
            } else {
                const uint8_t req[10] = {0x05, 0x01, 0x00, 0x01, 1, 1, 1, 1, 0x01, 0xBB};
                uint8_t hdr[4] = {0};
                if (!fishWriteAllTimeout(fd, req, sizeof(req), 5000) ||
                    !fishReadExactTimeout(fd, hdr, sizeof(hdr), 5000)) {
                    result = @"Failed: Timed out waiting for CONNECT reply";
                } else if (hdr[0] != 0x05 || hdr[1] != 0x00) {
                    if (phaseAtTest != 2 && ksAtTest) {
                        result = @"Blocked by Kill Switch (SSH disconnected)";
                    } else {
                        result = [NSString stringWithFormat:@"Failed: SOCKS5 error code %u", hdr[1]];
                    }
                } else {
                    long ms = (long)(fishNowMs() - t0);
                    if (phaseAtTest == 2) {
                        result = [NSString stringWithFormat:@"Connected via SSH tunnel on 127.0.0.1:%u (%ld ms)", port, ms];
                    } else {
                        result = [NSString stringWithFormat:@"Direct passthrough via 127.0.0.1:%u (%ld ms · SSH off)", port, ms];
                    }
                }
            }
            close(fd);
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            FishPages *owner = weakSelf;
            if (!owner || owner.detached) return;
            owner.sshTestResult = result;
            [owner appendSSHLog:[NSString stringWithFormat:@"Test %@", result]];
            [owner wakeBlood];
        });
    });
    return 1;
}

- (void)handleSystemWake:(NSNotification *)note {
    (void)note;
    if (_detached || _sshStopping || !_sshTarget.length || _sshPhase == 0) return;
    [self appendSSHLog:@"System woke from sleep — reconnecting SSH tunnel"];
    _sshRetryAttempt = 0;
    if (_sshRetryTimer) {
        dispatch_source_cancel(_sshRetryTimer);
        _sshRetryTimer = nil;
    }
    if (_sshStderrPipe) {
        _sshStderrPipe.fileHandleForReading.readabilityHandler = nil;
        _sshStderrPipe = nil;
    }
    if (_sshTask) {
        NSTask *old = _sshTask;
        _sshTask = nil;
        if (old.isRunning) [old terminate];
    }
    _sshPrivatePort = 0;
    uint64_t gen = ++_sshGeneration;
    _sshPhase = 3; // Retrying
    _sshLastError = @"System woke from sleep — reconnecting…";
    [self wakeBlood];
    __weak FishPages *weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.5 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        FishPages *owner = weakSelf;
        if (!owner || owner.detached || owner.sshStopping || owner.sshGeneration != gen) return;
        if (owner.socksListenFD < 0 && owner.proxyPort >= 1024 && owner.proxyPort <= 65535) {
            NSString *brokerErr = nil;
            if (![owner startSharedBrokerOnPort:owner.proxyPort error:&brokerErr]) {
                [owner appendSSHLog:brokerErr ?: @"Failed to restart shared SOCKS5 broker after wake"];
            }
        }
        owner.sshPhase = 1; // Connecting
        [owner wakeBlood];
        [owner launchSSHTunnelForGeneration:gen];
    });
}

- (void)stopSSHKeepingBroker:(BOOL)keepBroker {
    _sshStopping = YES;
    _sshGeneration += 1;
    if (_sshRetryTimer) {
        dispatch_source_cancel(_sshRetryTimer);
        _sshRetryTimer = nil;
    }
    if (_sshStderrPipe) {
        _sshStderrPipe.fileHandleForReading.readabilityHandler = nil;
        _sshStderrPipe = nil;
    }
    if (_sshTask) {
        NSTask *old = _sshTask;
        _sshTask = nil;
        if (old.isRunning) [old terminate];
    }
    _sshPrivatePort = 0;
    _sshWasConnected = NO;
    _sshRetryAttempt = 0;
    _sshTestResult = @"";
    if (!keepBroker) {
        [self closeSharedBroker];
    } else {
        [self appendSSHLog:[NSString stringWithFormat:@"SSH tunnel stopped — shared SOCKS5 broker stays on 127.0.0.1:%u (%@)",
            _brokerPort, _proxyKillSwitch ? @"kill switch blocking" : @"direct passthrough"]];
    }
    _sshPhase = 0;
    [self wakeBlood];
}

- (void)stopSSH {
    BOOL keep = _proxyDirectFallback && _socksListenFD >= 0 && _brokerPort >= 1024;
    [self stopSSHKeepingBroker:keep];
}

- (uint32_t)configureBrokerOnPort:(uint32_t)port directFallback:(BOOL)directFallback killSwitch:(BOOL)killSwitch {
    BOOL armingKillSwitch = (!_proxyKillSwitch && killSwitch && _sshPhase != 2);
    _proxyDirectFallback = directFallback;
    _proxyKillSwitch = killSwitch;
    if (armingKillSwitch) {
        NSArray<NSNumber *> *activeFDs = nil;
        @synchronized(_socksActiveFDs) {
            activeFDs = _socksActiveFDs.allObjects;
        }
        for (NSNumber *n in activeFDs) {
            shutdown(n.intValue, SHUT_RDWR);
        }
    }
    BOOL wantBroker = (port >= 1024 && port <= 65535) &&
        (directFallback || _sshPhase == 1 || _sshPhase == 2 || _sshPhase == 3);
    if (wantBroker) {
        if (_socksListenFD >= 0 && _brokerPort == port) return 1;
        if (_socksListenFD >= 0) [self closeSharedBroker];
        if (fishPortListening(port, 250)) {
            [self appendSSHLog:[NSString stringWithFormat:@"Shared SOCKS5 broker port %u already in use", port]];
            return 0;
        }
        NSString *err = nil;
        if (![self startSharedBrokerOnPort:port error:&err]) {
            [self appendSSHLog:err ?: [NSString stringWithFormat:@"Failed to bind shared SOCKS5 port %u", port]];
            return 0;
        }
        _proxyPort = port;
        return 1;
    }
    if (_socksListenFD >= 0) [self closeSharedBroker];
    return 0;
}

- (uint32_t)startSSH:(NSString *)target port:(uint32_t)port {
    BOOL reuseBroker = (_socksListenFD >= 0 && _brokerPort == port);
    [self stopSSHKeepingBroker:reuseBroker];
    _sshTestResult = @"";
    if (!target.length || port < 1024 || port > 65535) {
        _sshLastError = @"Invalid SSH target or proxy port (must be 1024–65535).";
        _sshPhase = 5;
        [self appendSSHLog:_sshLastError];
        [self wakeBlood];
        return 0;
    }
    if (!reuseBroker) {
        if (fishPortListening(port, 250)) {
            _sshLastError = [NSString stringWithFormat:@"Port %u is already in use by another app — choose a free port.", port];
            _sshPhase = 5;
            [self appendSSHLog:_sshLastError];
            [self wakeBlood];
            return 0;
        }
        NSString *brokerErr = nil;
        if (![self startSharedBrokerOnPort:port error:&brokerErr]) {
            _sshLastError = brokerErr ?: [NSString stringWithFormat:@"Failed to bind shared SOCKS5 port %u.", port];
            _sshPhase = 5;
            [self appendSSHLog:_sshLastError];
            [self wakeBlood];
            return 0;
        }
    }
    _proxyPort = port;
    _sshTarget = [target copy];
    _sshStopping = NO;
    _sshWasConnected = NO;
    _sshRetryAttempt = 0;
    _sshLastError = @"";
    _sshPhase = 1; // Connecting
    uint64_t gen = ++_sshGeneration;
    [self wakeBlood];
    [self launchSSHTunnelForGeneration:gen];
    return 1;
}

- (void)updateGlanceURL:(NSURL *)url {
    if (!_glanceTitle) return;
    NSString *text = url.absoluteString ?: @"";
    if (!text.length) text = url.host ?: @"";
    _glanceTitle.stringValue = text;
    _glanceTitle.toolTip = text.length ? text : nil;
}

// Tier 1A: window.open with window features opens a floating popup card
// sized from the features instead of a blank tab. The card hosts a real
// FishPage returned from createWebViewWithConfiguration so WebKit keeps the
// opener chain; the sheet posts its result back to its opener from there.
- (FishPopupEntry *)openPopupEntryForURL:(NSURL *)url
                                features:(WKWindowFeatures *)features
                                 srcPriv:(BOOL)srcPriv
                              config:(WKWebViewConfiguration *)configuration {
    NSView *root = _clip.superview;
    if (!root) return nil;
    CGFloat wantW = (features.width != nil && features.width.doubleValue > 0)
        ? features.width.doubleValue : 480;
    CGFloat wantH = (features.height != nil && features.height.doubleValue > 0)
        ? features.height.doubleValue : 640;
    CGFloat maxW = MAX(360, root.bounds.size.width - 160);
    CGFloat maxH = MAX(420, root.bounds.size.height - 160);
    CGFloat width = MIN(MAX(wantW, 360), maxW);
    CGFloat height = MIN(MAX(wantH, 420), maxH);

    FishPopupEntry *entry = [FishPopupEntry new];
    FishGlanceBackdrop *backdrop = [FishGlanceBackdrop new];
    backdrop.wantsLayer = YES;
    backdrop.layer.backgroundColor = [NSColor colorWithSRGBRed:0.03 green:0.05 blue:0.08 alpha:0.56].CGColor;
    backdrop.translatesAutoresizingMaskIntoConstraints = NO;
    __weak FishPages *weakSelf = self;
    __weak FishPopupEntry *weakEntry = entry;
    backdrop.onDismiss = ^{ [weakSelf closePopupEntry:weakEntry]; };

    NSView *card = [NSView new];
    card.wantsLayer = YES;
    card.layer.cornerRadius = 14.0;
    card.layer.cornerCurve = kCACornerCurveContinuous;
    card.layer.masksToBounds = YES;
    card.layer.borderWidth = 1.0;
    card.layer.borderColor = [NSColor colorWithSRGBRed:1.0 green:1.0 blue:1.0 alpha:0.18].CGColor;
    card.layer.backgroundColor = [NSColor colorWithSRGBRed:0.067 green:0.082 blue:0.110 alpha:1.0].CGColor;
    card.translatesAutoresizingMaskIntoConstraints = NO;

    NSVisualEffectView *header = [NSVisualEffectView new];
    header.material = NSVisualEffectMaterialHUDWindow;
    header.blendingMode = NSVisualEffectBlendingModeWithinWindow;
    header.state = NSVisualEffectStateActive;
    header.translatesAutoresizingMaskIntoConstraints = NO;

    NSView *urlBox = [NSView new];
    urlBox.wantsLayer = YES;
    urlBox.layer.cornerRadius = 10.0;
    urlBox.layer.cornerCurve = kCACornerCurveContinuous;
    urlBox.layer.backgroundColor = [NSColor colorWithSRGBRed:1.0 green:1.0 blue:1.0 alpha:0.09].CGColor;
    urlBox.layer.borderWidth = 0.5;
    urlBox.layer.borderColor = [NSColor colorWithSRGBRed:1.0 green:1.0 blue:1.0 alpha:0.14].CGColor;
    urlBox.translatesAutoresizingMaskIntoConstraints = NO;

    NSTextField *title = [NSTextField labelWithString:url.host ?: url.absoluteString];
    title.font = [NSFont systemFontOfSize:12.5 weight:NSFontWeightRegular];
    title.textColor = [NSColor colorWithSRGBRed:0.97 green:0.99 blue:1.0 alpha:0.98];
    title.alignment = NSTextAlignmentLeft;
    title.lineBreakMode = NSLineBreakByTruncatingMiddle;
    title.usesSingleLineMode = YES;
    title.translatesAutoresizingMaskIntoConstraints = NO;
    [title setContentCompressionResistancePriority:NSLayoutPriorityDefaultLow forOrientation:NSLayoutConstraintOrientationHorizontal];
    [title setAccessibilityLabel:@"Popup URL"];
    [urlBox addSubview:title];

    NSButton *closeBtn = [NSButton buttonWithImage:[NSImage imageWithSystemSymbolName:@"xmark" accessibilityDescription:@"Close Popup"] target:self action:@selector(popupCloseAction:)];
    closeBtn.bordered = NO;
    closeBtn.contentTintColor = [NSColor colorWithSRGBRed:0.95 green:0.98 blue:1.0 alpha:0.88];
    closeBtn.toolTip = @"Close Popup";
    closeBtn.translatesAutoresizingMaskIntoConstraints = NO;
    [header addSubview:urlBox];
    [header addSubview:closeBtn];

    FishPage *web = [[FishPage alloc] initWithFrame:NSZeroRect configuration:configuration];
    fishApplyDarkWebViewDefaults(web);
    web.extensionView = NO;
    web.isPrivateTab = srcPriv;
    web.downloadOwner = (id<FishDownloadStarting>)self;
    web.appliedShieldInitialized = YES;
    web.appliedShieldRevision = _rules.revision;
    web.appliedScriptletRevision = _rules.scriptletRevision;
    web.appliedShieldProtected = _shield;
    web.appliedUserscriptRevision = _userscriptRevision;
    web.appliedUserscriptSig = [FishPages userscriptSignature:@[]];
    web.navigationDelegate = self;
    web.UIDelegate = self;
    web.translatesAutoresizingMaskIntoConstraints = NO;

    [card addSubview:header];
    [backdrop addSubview:card];
    [root addSubview:backdrop];

    [NSLayoutConstraint activateConstraints:@[
        [backdrop.leadingAnchor constraintEqualToAnchor:root.leadingAnchor],
        [backdrop.trailingAnchor constraintEqualToAnchor:root.trailingAnchor],
        [backdrop.topAnchor constraintEqualToAnchor:root.topAnchor],
        [backdrop.bottomAnchor constraintEqualToAnchor:root.bottomAnchor],
        [card.centerXAnchor constraintEqualToAnchor:backdrop.centerXAnchor],
        [card.centerYAnchor constraintEqualToAnchor:backdrop.centerYAnchor],
        [card.widthAnchor constraintEqualToConstant:width],
        [card.heightAnchor constraintEqualToConstant:height],
        [header.topAnchor constraintEqualToAnchor:card.topAnchor],
        [header.leadingAnchor constraintEqualToAnchor:card.leadingAnchor],
        [header.trailingAnchor constraintEqualToAnchor:card.trailingAnchor],
        [header.heightAnchor constraintEqualToConstant:38],
        [urlBox.leadingAnchor constraintEqualToAnchor:header.leadingAnchor constant:10],
        [urlBox.trailingAnchor constraintEqualToAnchor:closeBtn.leadingAnchor constant:-10],
        [urlBox.centerYAnchor constraintEqualToAnchor:header.centerYAnchor],
        [urlBox.heightAnchor constraintEqualToConstant:28],
        [title.leadingAnchor constraintEqualToAnchor:urlBox.leadingAnchor constant:10],
        [title.trailingAnchor constraintEqualToAnchor:urlBox.trailingAnchor constant:-10],
        [title.centerYAnchor constraintEqualToAnchor:urlBox.centerYAnchor],
        [closeBtn.trailingAnchor constraintEqualToAnchor:header.trailingAnchor constant:-10],
        [closeBtn.centerYAnchor constraintEqualToAnchor:header.centerYAnchor],
        [closeBtn.widthAnchor constraintEqualToConstant:24],
        [closeBtn.heightAnchor constraintEqualToConstant:24],
    ]];

    entry.backdrop = backdrop;
    entry.card = card;
    entry.titleLabel = title;
    entry.web = web;
    if (!_popupEntries) _popupEntries = [NSMutableArray array];
    [self.popupEntries addObject:entry];
    NSWindow *win = root.window;
    if (win) [win makeKeyAndOrderFront:nil];
    // WebKit's createNewPage rejects a returned web view that already has a
    // superview, so the card adopts it on the next main-loop turn.
    __weak FishPage *weakWeb = web;
    dispatch_async(dispatch_get_main_queue(), ^{
        FishPage *adopted = weakWeb;
        if (!adopted || !entry.card) return;
        [entry.card addSubview:adopted];
        [NSLayoutConstraint activateConstraints:@[
            [adopted.topAnchor constraintEqualToAnchor:entry.card.topAnchor constant:38],
            [adopted.leadingAnchor constraintEqualToAnchor:entry.card.leadingAnchor],
            [adopted.trailingAnchor constraintEqualToAnchor:entry.card.trailingAnchor],
            [adopted.bottomAnchor constraintEqualToAnchor:entry.card.bottomAnchor],
        ]];
    });
    return entry;
}

- (void)closePopupEntry:(FishPopupEntry *)entry {
    if (!entry) return;
    [self.popupEntries removeObject:entry];
    if (entry.web) {
        entry.web.navigationDelegate = nil;
        entry.web.UIDelegate = nil;
        [self silenceAndStopWebView:entry.web];
        entry.web = nil;
    }
    [entry.card removeFromSuperview];
    [entry.backdrop removeFromSuperview];
    if (!_detached && self.current && !self.current.hidden) {
        [_clip.window makeFirstResponder:self.current];
    }
    [self wakeBlood];
}

- (void)popupCloseAction:(id)sender {
    (void)sender;
    NSView *button = [sender isKindOfClass:NSView.class] ? (NSView *)sender : nil;
    NSView *header = button.superview;
    NSView *card = header.superview;
    for (FishPopupEntry *entry in [self.popupEntries copy]) {
        if (entry.card == card) [self closePopupEntry:entry];
    }
}

- (void)closeAllPopupEntries {
    for (FishPopupEntry *entry in [self.popupEntries copy]) [self closePopupEntry:entry];
}

- (void)openGlanceURL:(NSURL *)url {
    if (!url || !allowsHTTP(url)) return;
    NSView *root = _clip.superview;
    if (!root) return;
    [self closeGlance];

    FishGlanceBackdrop *backdrop = [FishGlanceBackdrop new];
    backdrop.wantsLayer = YES;
    backdrop.layer.backgroundColor = [NSColor colorWithSRGBRed:0.03 green:0.05 blue:0.08 alpha:0.56].CGColor;
    backdrop.translatesAutoresizingMaskIntoConstraints = NO;
    __weak FishPages *weakSelf = self;
    backdrop.onDismiss = ^{
        [weakSelf closeGlance];
    };

    NSView *card = [NSView new];
    card.wantsLayer = YES;
    card.layer.cornerRadius = 14.0;
    card.layer.cornerCurve = kCACornerCurveContinuous;
    card.layer.masksToBounds = YES;
    card.layer.borderWidth = 1.0;
    card.layer.borderColor = [NSColor colorWithSRGBRed:1.0 green:1.0 blue:1.0 alpha:0.18].CGColor;
    card.layer.backgroundColor = [NSColor colorWithSRGBRed:0.067 green:0.082 blue:0.110 alpha:1.0].CGColor;
    card.translatesAutoresizingMaskIntoConstraints = NO;

    NSVisualEffectView *header = [NSVisualEffectView new];
    header.material = NSVisualEffectMaterialHUDWindow;
    header.blendingMode = NSVisualEffectBlendingModeWithinWindow;
    header.state = NSVisualEffectStateActive;
    header.translatesAutoresizingMaskIntoConstraints = NO;

    NSButton *backBtn = [NSButton buttonWithImage:[NSImage imageWithSystemSymbolName:@"chevron.left" accessibilityDescription:@"Back"] target:self action:@selector(glanceBack:)];
    NSButton *fwdBtn = [NSButton buttonWithImage:[NSImage imageWithSystemSymbolName:@"chevron.right" accessibilityDescription:@"Forward"] target:self action:@selector(glanceForward:)];
    NSButton *reloadBtn = [NSButton buttonWithImage:[NSImage imageWithSystemSymbolName:@"arrow.clockwise" accessibilityDescription:@"Reload"] target:self action:@selector(glanceReload:)];
    NSButton *promoteBtn = [NSButton buttonWithTitle:@"Open in Tab" target:self action:@selector(glancePromote:)];
    NSButton *closeBtn = [NSButton buttonWithImage:[NSImage imageWithSystemSymbolName:@"xmark" accessibilityDescription:@"Close Glance"] target:self action:@selector(glanceCloseAction:)];
    for (NSButton *b in @[backBtn, fwdBtn, reloadBtn, closeBtn]) {
        b.bordered = NO;
        b.contentTintColor = [NSColor colorWithSRGBRed:0.95 green:0.98 blue:1.0 alpha:0.88];
        b.translatesAutoresizingMaskIntoConstraints = NO;
    }
    backBtn.toolTip = @"Back";
    fwdBtn.toolTip = @"Forward";
    reloadBtn.toolTip = @"Reload";
    closeBtn.toolTip = @"Close Glance";
    promoteBtn.bezelStyle = NSBezelStyleAccessoryBarAction;
    promoteBtn.font = [NSFont systemFontOfSize:11.5 weight:NSFontWeightMedium];
    promoteBtn.translatesAutoresizingMaskIntoConstraints = NO;
    [promoteBtn setContentHuggingPriority:NSLayoutPriorityDefaultHigh forOrientation:NSLayoutConstraintOrientationHorizontal];
    [promoteBtn setContentCompressionResistancePriority:NSLayoutPriorityDefaultHigh forOrientation:NSLayoutConstraintOrientationHorizontal];

    NSView *urlBox = [NSView new];
    urlBox.wantsLayer = YES;
    urlBox.layer.cornerRadius = 10.0;
    urlBox.layer.cornerCurve = kCACornerCurveContinuous;
    urlBox.layer.backgroundColor = [NSColor colorWithSRGBRed:1.0 green:1.0 blue:1.0 alpha:0.09].CGColor;
    urlBox.layer.borderWidth = 0.5;
    urlBox.layer.borderColor = [NSColor colorWithSRGBRed:1.0 green:1.0 blue:1.0 alpha:0.14].CGColor;
    urlBox.translatesAutoresizingMaskIntoConstraints = NO;

    NSTextField *title = [NSTextField labelWithString:@""];
    title.font = [NSFont systemFontOfSize:12.5 weight:NSFontWeightRegular];
    title.textColor = [NSColor colorWithSRGBRed:0.97 green:0.99 blue:1.0 alpha:0.98];
    title.alignment = NSTextAlignmentLeft;
    title.lineBreakMode = NSLineBreakByTruncatingMiddle;
    title.usesSingleLineMode = YES;
    title.translatesAutoresizingMaskIntoConstraints = NO;
    [title setContentCompressionResistancePriority:NSLayoutPriorityDefaultLow forOrientation:NSLayoutConstraintOrientationHorizontal];
    [title setAccessibilityLabel:@"Glance URL"];
    [urlBox addSubview:title];

    for (NSView *sub in @[backBtn, fwdBtn, reloadBtn, urlBox, promoteBtn, closeBtn]) {
        [header addSubview:sub];
    }

    // A glance page is a full FishPage from the start so Open in Tab can
    // adopt the live web view into a tab without reloading it.
    FishPage *web = [[FishPage alloc] initWithFrame:NSZeroRect configuration:[self configurationForExtension:NO privateTab:NO]];
    fishApplyDarkWebViewDefaults(web);
    web.extensionView = NO;
    web.isPrivateTab = NO;
    web.downloadOwner = (id<FishDownloadStarting>)self;
    web.appliedShieldInitialized = YES;
    web.appliedShieldRevision = _rules.revision;
    web.appliedScriptletRevision = _rules.scriptletRevision;
    web.appliedShieldProtected = _shield;
    web.appliedUserscriptRevision = _userscriptRevision;
    web.appliedUserscriptSig = [FishPages userscriptSignature:@[]];
    web.intendedURL = url;
    web.allowsBackForwardNavigationGestures = YES;
    web.allowsMagnification = YES;
    web.navigationDelegate = self;
    web.UIDelegate = self;
    web.translatesAutoresizingMaskIntoConstraints = NO;
    [web loadRequest:[NSURLRequest requestWithURL:url]];

    NSImageView *overlay = [NSImageView new];
    overlay.translatesAutoresizingMaskIntoConstraints = NO;
    overlay.imageScaling = NSImageScaleAxesIndependently;
    overlay.wantsLayer = YES;
    overlay.layer.backgroundColor = [NSColor colorWithSRGBRed:0.067 green:0.082 blue:0.110 alpha:1.0].CGColor;

    [card addSubview:header];
    [card addSubview:web];
    [card addSubview:overlay];
    [backdrop addSubview:card];
    [root addSubview:backdrop];

    [NSLayoutConstraint activateConstraints:@[
        [backdrop.leadingAnchor constraintEqualToAnchor:root.leadingAnchor],
        [backdrop.trailingAnchor constraintEqualToAnchor:root.trailingAnchor],
        [backdrop.topAnchor constraintEqualToAnchor:root.topAnchor],
        [backdrop.bottomAnchor constraintEqualToAnchor:root.bottomAnchor],
        [card.centerXAnchor constraintEqualToAnchor:backdrop.centerXAnchor],
        [card.centerYAnchor constraintEqualToAnchor:backdrop.centerYAnchor],
        [card.widthAnchor constraintEqualToAnchor:backdrop.widthAnchor multiplier:0.84],
        [card.heightAnchor constraintEqualToAnchor:backdrop.heightAnchor multiplier:0.84],
        [header.topAnchor constraintEqualToAnchor:card.topAnchor],
        [header.leadingAnchor constraintEqualToAnchor:card.leadingAnchor],
        [header.trailingAnchor constraintEqualToAnchor:card.trailingAnchor],
        [header.heightAnchor constraintEqualToConstant:38],
        [backBtn.leadingAnchor constraintEqualToAnchor:header.leadingAnchor constant:10],
        [backBtn.centerYAnchor constraintEqualToAnchor:header.centerYAnchor],
        [backBtn.widthAnchor constraintEqualToConstant:24],
        [backBtn.heightAnchor constraintEqualToConstant:24],
        [fwdBtn.leadingAnchor constraintEqualToAnchor:backBtn.trailingAnchor constant:4],
        [fwdBtn.centerYAnchor constraintEqualToAnchor:header.centerYAnchor],
        [fwdBtn.widthAnchor constraintEqualToConstant:24],
        [fwdBtn.heightAnchor constraintEqualToConstant:24],
        [reloadBtn.leadingAnchor constraintEqualToAnchor:fwdBtn.trailingAnchor constant:4],
        [reloadBtn.centerYAnchor constraintEqualToAnchor:header.centerYAnchor],
        [reloadBtn.widthAnchor constraintEqualToConstant:24],
        [reloadBtn.heightAnchor constraintEqualToConstant:24],
        [closeBtn.trailingAnchor constraintEqualToAnchor:header.trailingAnchor constant:-10],
        [closeBtn.centerYAnchor constraintEqualToAnchor:header.centerYAnchor],
        [closeBtn.widthAnchor constraintEqualToConstant:24],
        [closeBtn.heightAnchor constraintEqualToConstant:24],
        [promoteBtn.trailingAnchor constraintEqualToAnchor:closeBtn.leadingAnchor constant:-10],
        [promoteBtn.centerYAnchor constraintEqualToAnchor:header.centerYAnchor],
        [promoteBtn.heightAnchor constraintEqualToConstant:24],
        [promoteBtn.widthAnchor constraintGreaterThanOrEqualToConstant:24],
        [urlBox.leadingAnchor constraintEqualToAnchor:reloadBtn.trailingAnchor constant:10],
        [urlBox.trailingAnchor constraintEqualToAnchor:promoteBtn.leadingAnchor constant:-10],
        [urlBox.centerYAnchor constraintEqualToAnchor:header.centerYAnchor],
        [urlBox.heightAnchor constraintEqualToConstant:28],
        [title.leadingAnchor constraintEqualToAnchor:urlBox.leadingAnchor constant:10],
        [title.trailingAnchor constraintEqualToAnchor:urlBox.trailingAnchor constant:-10],
        [title.centerYAnchor constraintEqualToAnchor:urlBox.centerYAnchor],
        [web.topAnchor constraintEqualToAnchor:header.bottomAnchor],
        [web.leadingAnchor constraintEqualToAnchor:card.leadingAnchor],
        [web.trailingAnchor constraintEqualToAnchor:card.trailingAnchor],
        [web.bottomAnchor constraintEqualToAnchor:card.bottomAnchor],
        [overlay.topAnchor constraintEqualToAnchor:header.bottomAnchor],
        [overlay.leadingAnchor constraintEqualToAnchor:card.leadingAnchor],
        [overlay.trailingAnchor constraintEqualToAnchor:card.trailingAnchor],
        [overlay.bottomAnchor constraintEqualToAnchor:card.bottomAnchor],
    ]];

    _glanceBackdrop = backdrop;
    _glanceCard = card;
    _glanceWeb = web;
    _glanceTitle = title;
    _glancePromote = promoteBtn;
    _glanceClose = closeBtn;
    _glanceOverlay = overlay;
    [self updateGlanceURL:url];
    _glancePreview = nil;
    _glancePainted = NO;
    _glancePaintHandled = NO;
    _glancePaintGeneration = 0;
    NSWindow *win = root.window;
    if (win) {
        [win makeKeyAndOrderFront:nil];
        [win makeFirstResponder:web];
    }
    [self startGlancePaintWatch];
    [self wakeBlood];
}

- (void)closeGlance {
    _glancePaintGeneration += 1;
    _glancePainted = NO;
    _glancePaintHandled = NO;
    _glancePreview = nil;
    if (_glanceWeb) {
        [self silenceAndStopWebView:_glanceWeb];
        _glanceWeb = nil;
    }
    [_glanceOverlay removeFromSuperview];
    _glanceOverlay = nil;
    [_glanceBackdrop removeFromSuperview];
    _glanceBackdrop = nil;
    _glanceCard = nil;
    _glanceTitle = nil;
    _glancePromote = nil;
    _glanceClose = nil;
    if (!_detached && !_extPopupBackdrop && self.current && !self.current.hidden) {
        [_clip.window makeFirstResponder:self.current];
    }
    [self wakeBlood];
}

- (void)glanceBack:(id)sender { (void)sender; [_glanceWeb goBack]; }
- (void)glanceForward:(id)sender { (void)sender; [_glanceWeb goForward]; }
- (void)glanceReload:(id)sender { (void)sender; [_glanceWeb reload]; }
- (void)glanceCloseAction:(id)sender { (void)sender; [self closeGlance]; }
- (void)glancePromote:(id)sender {
    (void)sender;
    NSString *u = _glanceWeb.URL.absoluteString;
    if (!u.length) {
        [self closeGlance];
        return;
    }
    _glancePromoteURL = [u copy];
    // Keep the live glance page alive until Blood opens the tab and asks
    // native to adopt it; only an unadoptable glance closes up front so the
    // URL-open fallback still works.
    BOOL adoptable = [_glanceWeb isKindOfClass:FishPage.class];
    if (!adoptable) [self closeGlance];
    if (![self postCmd:FISH_CMD_GLANCE_PROMOTE arg:0]) {
        [self closeGlance];
    }
}

// Moves the live glance page into the tab identified by `identity` without
// stopping it, reloading it, or silencing its media. Returns NO when there is
// no adoptable glance page (the caller then falls back to opening the URL).
- (BOOL)adoptGlanceIntoIdentity:(uint32_t)identity {
    if (_detached || !identity) return NO;
    FishPage *page = [_glanceWeb isKindOfClass:FishPage.class] ? (FishPage *)_glanceWeb : nil;
    if (!page) return NO;
    if ([_privateTabIDs containsObject:@(identity)]) return NO;
    BOOL wasPainted = _glancePainted;
    // Retire any page already occupying the identity (e.g. promoting into
    // the selected tab) before the glance page takes its place.
    FishPage *existing = _pages[@(identity)];
    if (existing && existing != page) {
        [self removePage:@(identity)];
    }
    // Detach the live page from the glance card without stopping or
    // silencing it, then reparent it into the clip in one step so its
    // WebKit content and media keep running.
    NSView *card = _glanceCard;
    if (card) {
        for (NSLayoutConstraint *c in [card.constraints copy]) {
            if (c.firstItem == page || c.secondItem == page) c.active = NO;
        }
    }
    page.translatesAutoresizingMaskIntoConstraints = YES;
    page.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    page.frame = _clip.bounds;
    page.extensionView = NO;
    page.isPrivateTab = NO;
    page.downloadOwner = (id<FishDownloadStarting>)self;
    page.navigationDelegate = self;
    page.UIDelegate = self;
    if (!page.intendedURL && page.URL) page.intendedURL = page.URL;
    page.failure = nil;
    page.failureDomain = nil;
    page.failureCode = 0;
    page.failureURL = nil;
    page.retryURL = nil;
    page.painted = wasPainted;
    page.paintGeneration += 1;
    [self observePage:page];
    _pages[@(identity)] = page;
    page.hidden = (identity != _selected);
    [_clip addSubview:page];
    [self raiseOverlays];
    [self attachExtensionTab:page identity:identity];
    // Clear the glance pointer before closeGlance so it tears down only the
    // overlay chrome and never silences the adopted page.
    _glanceWeb = nil;
    [self closeGlance];
    [self pollPlaybackForKey:@(identity)];
    [self captureFaviconForPage:page];
    [self notifyExtensionTabChanged:page];
    if (!page.painted) [self startPaintWatchForPage:page];
    if (identity == _selected) {
        [self refresh];
        [_clip.window makeFirstResponder:page];
    }
    [self wakeBlood];
    return YES;
}

// ---------------------------------------------------------------------------
// Shelf notes: one general multiline text view on transparent glass. Blood
// draws surface slot 2 inside the Notes shelf panel and pushes the slot rect
// through fish_notes_rect; every edit wakes Blood, which mirrors the text and
// persists it to notes.json.
// ---------------------------------------------------------------------------
- (void)ensureNotesView {
    if (_notesScroll) return;
    NSScrollView *scroll = [[NSScrollView alloc] initWithFrame:NSZeroRect];
    scroll.drawsBackground = NO;
    scroll.borderType = NSNoBorder;
    scroll.hasVerticalScroller = YES;
    scroll.scrollerStyle = NSScrollerStyleOverlay;
    scroll.hidden = YES;
    NSTextView *tv = [[FishNotesTextView alloc] initWithFrame:NSZeroRect];
    tv.autoresizingMask = NSViewWidthSizable;
    tv.drawsBackground = NO;
    tv.font = [NSFont systemFontOfSize:12.5];
    tv.textColor = [NSColor colorWithWhite:0.92 alpha:1.0];
    tv.insertionPointColor = [NSColor colorWithWhite:0.92 alpha:0.9];
    tv.textContainerInset = NSMakeSize(4, 6);
    tv.textContainer.widthTracksTextView = YES;
    tv.delegate = self;
    scroll.documentView = tv;
    _notesScroll = scroll;
    _notesView = tv;
    NSView *root = _clip.superview;
    if (root) [root addSubview:scroll];
}

- (void)setNotesText:(NSString *)text {
    [self ensureNotesView];
    NSString *next = text ?: @"";
    if ([_notesView.string isEqualToString:next]) return;
    _notesView.string = next;
}

- (void)notesRectX:(int32_t)x y:(int32_t)y width:(int32_t)w height:(int32_t)h {
    [self ensureNotesView];
    NSView *root = _clip.superview;
    if (!root) return;
    if (w <= 0 || h <= 0) {
        _notesScroll.hidden = YES;
        return;
    }
    // Blood rects are top-left origin; AppKit frames are bottom-left.
    _notesScroll.hidden = NO;
    _notesScroll.frame = NSMakeRect((CGFloat)x, root.bounds.size.height - (CGFloat)(y + h), (CGFloat)w, (CGFloat)h);
}

- (void)textDidChange:(NSNotification *)note {
    if (note.object != _notesView) return;
    _notesRevision += 1;
    [self wakeBlood];
}

- (void)detach {
    _detached = YES;
    [NSNotificationCenter.defaultCenter removeObserver:self];
    [_downloadTimer invalidate];
    _downloadTimer = nil;
    for (WKWebView *t in _downloadTransients) {
        [self silenceAndStopWebView:t];
        [t removeFromSuperview];
    }
    [_downloadTransients removeAllObjects];
    [_downloadSourceViews removeAllObjects];
    if (_edgeDownMon) [NSEvent removeMonitor:_edgeDownMon];
    if (_edgeDragMon) [NSEvent removeMonitor:_edgeDragMon];
    if (_edgeUpMon) [NSEvent removeMonitor:_edgeUpMon];
    if (_extPopupKeyMon) [NSEvent removeMonitor:_extPopupKeyMon];
    _edgeDownMon = nil;
    _edgeDragMon = nil;
    _edgeUpMon = nil;
    _extPopupKeyMon = nil;
    [self closeGlance];
    [self closeAllPopupEntries];
    [self stopSSHKeepingBroker:NO];
    for (WKWebView *r in _popupRedirectors.allObjects) {
        [self silenceAndStopWebView:r];
        [r removeFromSuperview];
    }
    [_popupRedirectors removeAllObjects];
    [_privatePopupRedirectors removeAllObjects];
    [_backgroundPopupRedirectors removeAllObjects];
    _newTabBridge.owner = nil;
    [_pendingInitialURLs removeAllObjects];
    [_faviconPrefetchQueue removeAllObjects];
    _faviconPrefetchInFlight = 0;
    [_playbackTimer invalidate];
    [_adblockRefreshTimer invalidate];
    _adblockRefreshTimer = nil;
    [self retireExtension];
    [NSWorkspace.sharedWorkspace.notificationCenter removeObserver:self];
    if (_memorySource) {
        dispatch_source_cancel(_memorySource);
        _memorySource = nil;
    }
    [_details close];
    [self closeSuggestions];
    [_browserMenu.menu removeItem:_browserMenu];
    for (NSNumber *key in _pages.allKeys) [self removePage:key];
    [_wakeOverlay removeFromSuperview];
    _wakeOverlay = nil;
    _wakeOverlayTabID = 0;
    [_notesScroll removeFromSuperview];
    _notesScroll = nil;
    _notesView = nil;
    [_savedInteractionStates removeAllObjects];
    [_savedSleepURLs removeAllObjects];
    [_savedScrollPositions removeAllObjects];
    [_tabSnapshots removeAllObjects];
    [_tabSnapshotURLs removeAllObjects];
    [_tabSnapshotOrder removeAllObjects];
    _tabSnapshotBytes = 0;
    [_sleepingTabIDs removeAllObjects];
    [_audioSleepAbortIDs removeAllObjects];
    [_playbackInFlight removeAllObjects];
    [_storeBanner removeFromSuperview];
    _storeBanner = nil;
    [_railGrip removeFromSuperview];
    [_navCluster removeFromSuperview];
    [_addressBox removeFromSuperview];
    [_address removeFromSuperview];
    [_clip removeFromSuperview];
}
@end

@implementation FishNewTabBridge
- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
    (void)userContentController;
    [self.owner handleNewTabScriptMessage:message];
}
@end

@implementation FishReadAloudBridge
- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
    (void)userContentController;
    [self.owner handleReadAloudScriptMessage:message];
}
@end

// One WebKit tab adapter over a live FishPage view. The view, not the
// adapter, owns the WebKit objects; index and selection come from the rail
// so the worker sees the same order the user sees.
@implementation FishExtensionTab

- (id <WKWebExtensionWindow>)windowForWebExtensionContext:(WKWebExtensionContext *)context {
    return self.owner.extWindow;
}

- (NSUInteger)indexInWindowForWebExtensionContext:(WKWebExtensionContext *)context {
    NSUInteger at = [self.owner.extWindow.tabs indexOfObject:self];
    return at == NSNotFound ? 0 : at;
}

- (WKWebView *)webViewForWebExtensionContext:(WKWebExtensionContext *)context { return self.page; }
- (NSString *)titleForWebExtensionContext:(WKWebExtensionContext *)context { return self.page.title; }
- (NSURL *)urlForWebExtensionContext:(WKWebExtensionContext *)context { return self.page.URL; }
- (NSURL *)pendingURLForWebExtensionContext:(WKWebExtensionContext *)context { return self.page.URL; }
- (BOOL)isLoadingCompleteForWebExtensionContext:(WKWebExtensionContext *)context { return !self.page.isLoading; }
- (BOOL)isSelectedForWebExtensionContext:(WKWebExtensionContext *)context { return self.selectedTab; }

- (void)setSelected:(BOOL)selected forWebExtensionContext:(WKWebExtensionContext *)context
    completionHandler:(void (^)(NSError *))completionHandler {
    self.selectedTab = selected;
    completionHandler(nil);
}

- (void)activateForWebExtensionContext:(WKWebExtensionContext *)context
    completionHandler:(void (^)(NSError *))completionHandler {
    (void)context;
    FishPages *owner = self.owner;
    if (owner && !owner.detached && self.identity) {
        [owner postCmd:FISH_CMD_ACTIVATE_TAB_ID arg:(int64_t)self.identity];
    }
    completionHandler(nil);
}

- (void)loadURL:(NSURL *)url forWebExtensionContext:(WKWebExtensionContext *)context
    completionHandler:(void (^)(NSError *))completionHandler {
    (void)context;
    FishPages *owner = self.owner;
    if (owner && !owner.detached && url) {
        WKWebExtensionContext *extCtx = [owner extensionContextForURL:url];
        if (extCtx) {
            owner.extContext = extCtx;
            if (self.page.extensionView) {
                self.page.intendedURL = url;
                [self.page loadRequest:[NSURLRequest requestWithURL:url]];
            } else {
                [owner swapPage:self.identity toExtension:YES target:url];
            }
        } else if (allowsHTTP(url)) {
            if (self.page.extensionView) {
                [owner swapPage:self.identity toExtension:NO target:url];
            } else {
                self.page.intendedURL = url;
                [self.page loadRequest:[NSURLRequest requestWithURL:url]];
            }
        }
    }
    completionHandler(nil);
}

- (void)closeForWebExtensionContext:(WKWebExtensionContext *)context
    completionHandler:(void (^)(NSError *))completionHandler {
    FishPages *owner = self.owner;
    if (owner && !owner.detached) [owner removePage:@(self.identity)];
    completionHandler(nil);
}
@end

@implementation FishExtensionWindow

- (NSArray<id <WKWebExtensionTab>> *)tabsForWebExtensionContext:(WKWebExtensionContext *)context {
    return self.tabs.copy;
}
- (id <WKWebExtensionTab>)activeTabForWebExtensionContext:(WKWebExtensionContext *)context { return self.activeTab; }
- (WKWebExtensionWindowType)windowTypeForWebExtensionContext:(WKWebExtensionContext *)context {
    return WKWebExtensionWindowTypeNormal;
}
- (BOOL)isPrivateForWebExtensionContext:(WKWebExtensionContext *)context { return NO; }
- (CGRect)frameForWebExtensionContext:(WKWebExtensionContext *)context { return NSMakeRect(0, 0, 1100, 760); }
@end

@implementation FishExtensionPopupWindow

- (WKWebExtensionWindowType)windowTypeForWebExtensionContext:(WKWebExtensionContext *)context {
    (void)context;
    return WKWebExtensionWindowTypePopup;
}
- (NSArray<id <WKWebExtensionTab>> *)tabsForWebExtensionContext:(WKWebExtensionContext *)context {
    (void)context;
    return self.tab ? @[self.tab] : @[];
}
- (id <WKWebExtensionTab>)activeTabForWebExtensionContext:(WKWebExtensionContext *)context {
    (void)context;
    return self.tab;
}
- (BOOL)isPrivateForWebExtensionContext:(WKWebExtensionContext *)context {
    (void)context;
    return NO;
}
- (CGRect)frameForWebExtensionContext:(WKWebExtensionContext *)context {
    (void)context;
    return self.popupFrame;
}
- (void)focusForWebExtensionContext:(WKWebExtensionContext *)context
                  completionHandler:(void (^)(NSError *))completionHandler {
    (void)context;
    [self.owner focusExtensionPopup];
    completionHandler(nil);
}
- (void)closeForWebExtensionContext:(WKWebExtensionContext *)context
                  completionHandler:(void (^)(NSError *))completionHandler {
    (void)context;
    [self.owner closeExtensionPopup];
    completionHandler(nil);
}
@end

@implementation FishExtensionPopupTab

- (id <WKWebExtensionWindow>)windowForWebExtensionContext:(WKWebExtensionContext *)context {
    (void)context;
    return self.popupWindow;
}
- (NSUInteger)indexInWindowForWebExtensionContext:(WKWebExtensionContext *)context {
    (void)context;
    return 0;
}
- (WKWebView *)webViewForWebExtensionContext:(WKWebExtensionContext *)context {
    (void)context;
    return self.webView;
}
- (NSString *)titleForWebExtensionContext:(WKWebExtensionContext *)context {
    (void)context;
    return self.webView.title;
}
- (NSURL *)urlForWebExtensionContext:(WKWebExtensionContext *)context {
    (void)context;
    return self.webView.URL;
}
- (NSURL *)pendingURLForWebExtensionContext:(WKWebExtensionContext *)context {
    (void)context;
    return self.webView.URL;
}
- (BOOL)isLoadingCompleteForWebExtensionContext:(WKWebExtensionContext *)context {
    (void)context;
    return !self.webView.isLoading;
}
- (BOOL)isSelectedForWebExtensionContext:(WKWebExtensionContext *)context {
    (void)context;
    return YES;
}
- (void)closeForWebExtensionContext:(WKWebExtensionContext *)context
                  completionHandler:(void (^)(NSError *))completionHandler {
    (void)context;
    [self.owner closeExtensionPopup];
    completionHandler(nil);
}
@end

static NSString *const kFishBrambleNativeHost = @"app.bramble.desktop";
static NSString *const kFishBrambleNativeOrigin = @"chrome-extension://kmokhdhoggbdcgoepifeckhgbfakaknm/";
static NSString *const kFishBrambleFirefoxID = @"firefox@bramble.app";
static const uint32_t kFishBrambleMaxFrame = 1024u * 1024u;

static NSString *fishDiscoverBrambleProxyPath(void) {
    NSFileManager *fm = NSFileManager.defaultManager;
    NSString *home = NSHomeDirectory();
    NSString *appSup = [home stringByAppendingPathComponent:@"Library/Application Support"];
    NSArray<NSString *> *browsers = @[
        @"Mozilla",
        @"Google/Chrome",
        @"Google/Chrome Beta",
        @"Google/Chrome Canary",
        @"Chromium",
        @"BraveSoftware/Brave-Browser",
        @"Microsoft Edge",
        @"Vivaldi",
        @"Arc/User Data",
        @"Orion",
        @"com.operasoftware.Opera",
    ];
    for (NSString *browser in browsers) {
        NSString *manifestPath = [[appSup stringByAppendingPathComponent:browser]
            stringByAppendingPathComponent:@"NativeMessagingHosts/app.bramble.desktop.json"];
        NSData *data = [NSData dataWithContentsOfFile:manifestPath];
        if (!data.length) continue;
        id parsed = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
        if (![parsed isKindOfClass:NSDictionary.class]) continue;
        NSDictionary *dict = (NSDictionary *)parsed;
        if (![dict[@"name"] isEqual:kFishBrambleNativeHost]) continue;
        if (![dict[@"type"] isEqual:@"stdio"]) continue;
        NSString *exe = [dict[@"path"] isKindOfClass:NSString.class] ? dict[@"path"] : nil;
        if (!exe.length || ![fm isExecutableFileAtPath:exe]) continue;
        NSArray *origins = [dict[@"allowed_origins"] isKindOfClass:NSArray.class] ? dict[@"allowed_origins"] : @[];
        NSArray *exts = [dict[@"allowed_extensions"] isKindOfClass:NSArray.class] ? dict[@"allowed_extensions"] : @[];
        if ([origins containsObject:kFishBrambleNativeOrigin] || [exts containsObject:kFishBrambleFirefoxID]) {
            return exe;
        }
    }
    NSArray<NSString *> *fallbacks = @[
        [home stringByAppendingPathComponent:@"Applications/Bramble.app/Contents/Helpers/bramble-proxy"],
        @"/Applications/Bramble.app/Contents/Helpers/bramble-proxy",
        [home stringByAppendingPathComponent:@"Applications/Bramble.app/Contents/MacOS/bramble-proxy"],
        @"/Applications/Bramble.app/Contents/MacOS/bramble-proxy",
    ];
    for (NSString *cand in fallbacks) {
        if ([fm isExecutableFileAtPath:cand]) return cand;
    }
    return nil;
}

// Length-prefixed JSON stdio bridge between WKWebExtensionMessagePort and
// Bramble's desktop-app proxy (app.bramble.desktop). Mirrors Electron's
// src/main/bramble-native-messaging.ts without parsing vault contents.
@interface FishBrambleNativePort : NSObject
@property(nonatomic, weak) FishPages *owner;
@property(nonatomic, strong) WKWebExtensionMessagePort *port;
@property(nonatomic, strong) NSTask *task;
@property(nonatomic, strong) NSPipe *stdinPipe;
@property(nonatomic, strong) NSPipe *stdoutPipe;
@property(nonatomic, strong) NSPipe *stderrPipe;
@property(nonatomic, strong) NSMutableData *buffer;
@property(nonatomic, strong) dispatch_queue_t ioQueue;
@property(nonatomic) BOOL closed;
- (instancetype)initWithPort:(WKWebExtensionMessagePort *)port proxyPath:(NSString *)proxyPath owner:(FishPages *)owner;
- (void)close;
@end

@implementation FishBrambleNativePort
- (instancetype)initWithPort:(WKWebExtensionMessagePort *)port proxyPath:(NSString *)proxyPath owner:(FishPages *)owner {
    if (!(self = [super init])) return nil;
    _owner = owner;
    _port = port;
    _buffer = [NSMutableData data];
    _ioQueue = dispatch_queue_create("com.pylotlight.surffish.bramble.native", DISPATCH_QUEUE_SERIAL);
    _stdinPipe = [NSPipe pipe];
    _stdoutPipe = [NSPipe pipe];
    _stderrPipe = [NSPipe pipe];

    NSTask *task = [NSTask new];
    task.executableURL = [NSURL fileURLWithPath:proxyPath];
    task.arguments = @[kFishBrambleNativeOrigin];
    task.standardInput = _stdinPipe;
    task.standardOutput = _stdoutPipe;
    task.standardError = _stderrPipe;
    _task = task;

    __weak FishBrambleNativePort *weakSelf = self;
    _stdoutPipe.fileHandleForReading.readabilityHandler = ^(NSFileHandle *handle) {
        NSData *chunk = [handle availableData];
        FishBrambleNativePort *strong = weakSelf;
        if (!strong) return;
        if (!chunk.length) {
            handle.readabilityHandler = nil;
            dispatch_async(dispatch_get_main_queue(), ^{
                [strong closeWithReason:@"Native messaging host closed stdout"];
            });
            return;
        }
        dispatch_async(strong.ioQueue, ^{
            if (strong.closed) return;
            [strong.buffer appendData:chunk];
            while (strong.buffer.length >= 4) {
                uint32_t frameLen = 0;
                [strong.buffer getBytes:&frameLen length:4];
                frameLen = CFSwapInt32LittleToHost(frameLen);
                if (frameLen == 0 || frameLen > kFishBrambleMaxFrame) {
                    dispatch_async(dispatch_get_main_queue(), ^{
                        [strong closeWithReason:@"Invalid Bramble native frame length"];
                    });
                    return;
                }
                if (strong.buffer.length < (NSUInteger)4 + frameLen) break;
                NSData *body = [strong.buffer subdataWithRange:NSMakeRange(4, frameLen)];
                [strong.buffer replaceBytesInRange:NSMakeRange(0, 4 + frameLen) withBytes:NULL length:0];
                NSError *jsonErr = nil;
                id parsed = [NSJSONSerialization JSONObjectWithData:body options:0 error:&jsonErr];
                if (parsed && !jsonErr) {
                    dispatch_async(dispatch_get_main_queue(), ^{
                        if (!strong.closed && !strong.port.isDisconnected) {
                            [strong.port sendMessage:parsed completionHandler:nil];
                        }
                    });
                }
            }
        });
    };

    port.messageHandler = ^(id message, NSError *error) {
        FishBrambleNativePort *strong = weakSelf;
        if (!strong || strong.closed || error || !message) return;
        NSError *serErr = nil;
        NSData *json = [NSJSONSerialization dataWithJSONObject:message options:0 error:&serErr];
        if (!json || serErr || json.length > kFishBrambleMaxFrame) return;
        uint32_t leLen = CFSwapInt32HostToLittle((uint32_t)json.length);
        NSMutableData *frame = [NSMutableData dataWithCapacity:4 + json.length];
        [frame appendBytes:&leLen length:4];
        [frame appendData:json];
        dispatch_async(strong.ioQueue, ^{
            if (strong.closed) return;
            @try {
                [strong.stdinPipe.fileHandleForWriting writeData:frame];
            } @catch (NSException *ex) {
                (void)ex;
                dispatch_async(dispatch_get_main_queue(), ^{
                    [strong closeWithReason:@"Bramble native pipe closed"];
                });
            }
        });
    };

    port.disconnectHandler = ^(NSError *error) {
        (void)error;
        [weakSelf close];
    };

    task.terminationHandler = ^(NSTask *ended) {
        int code = ended.terminationStatus;
        dispatch_async(dispatch_get_main_queue(), ^{
            [weakSelf closeWithReason:[NSString stringWithFormat:@"Native messaging host exited (%d)", code]];
        });
    };

    NSError *launchErr = nil;
    if (![task launchAndReturnError:&launchErr]) {
        _closed = YES;
        _stdoutPipe.fileHandleForReading.readabilityHandler = nil;
        [port disconnectWithError:launchErr];
        return nil;
    }
    return self;
}

- (void)closeWithReason:(NSString *)reason {
    if (_closed) return;
    _closed = YES;
    _stdoutPipe.fileHandleForReading.readabilityHandler = nil;
    _port.messageHandler = nil;
    _port.disconnectHandler = nil;
    @try { [_stdinPipe.fileHandleForWriting closeFile]; } @catch (NSException *e) { (void)e; }
    if (_task.isRunning) [_task terminate];
    if (!_port.isDisconnected) {
        NSError *err = reason.length
            ? [NSError errorWithDomain:WKWebExtensionMessagePortErrorDomain
                                  code:WKWebExtensionMessagePortErrorNotConnected
                              userInfo:@{ NSLocalizedDescriptionKey: reason }]
            : nil;
        [_port disconnectWithError:err];
    }
    [_owner.nativePorts removeObject:self];
}

- (void)close {
    [self closeWithReason:nil];
}
@end

@implementation FishExtensionDelegate

- (instancetype)init {
    if (!(self = [super init])) return nil;
    _openedTabs = [NSMutableArray array];
    _appMessages = [NSMutableArray array];
    _portMessages = [NSMutableArray array];
    return self;
}

- (NSArray<id <WKWebExtensionWindow>> *)webExtensionController:(WKWebExtensionController *)controller
                                openWindowsForExtensionContext:(WKWebExtensionContext *)context {
    (void)controller; (void)context;
    FishPages *owner = self.owner;
    if (!owner) return @[];
    if (owner.extPopoutWindow && owner.extWindow) return @[owner.extWindow, owner.extPopoutWindow];
    if (owner.extWindow) return @[owner.extWindow];
    return owner.extPopoutWindow ? @[owner.extPopoutWindow] : @[];
}

- (id <WKWebExtensionWindow>)webExtensionController:(WKWebExtensionController *)controller
                    focusedWindowForExtensionContext:(WKWebExtensionContext *)context {
    (void)controller; (void)context;
    FishPages *owner = self.owner;
    return owner.extPopoutWindow ?: owner.extWindow;
}

- (void)webExtensionController:(WKWebExtensionController *)controller
    openNewTabUsingConfiguration:(WKWebExtensionTabConfiguration *)configuration
    forExtensionContext:(WKWebExtensionContext *)extensionContext
    completionHandler:(void (^)(id <WKWebExtensionTab>, NSError *))completionHandler {
    (void)controller;
    (void)extensionContext;
    NSString *urlStr = configuration.url.absoluteString ?: @"";
    [self.openedTabs addObject:urlStr];
    FishPages *owner = self.owner;
    if (owner && !owner.detached && urlStr.length && [NSBundle.mainBundle.bundlePath hasSuffix:@".app"]) {
        [owner.pendingNewTabURLs addObject:urlStr];
        [owner postCmd:FISH_CMD_OPEN_URL_TAB arg:0];
    }
    completionHandler(nil, nil);
}

- (void)webExtensionController:(WKWebExtensionController *)controller
               didUpdateAction:(WKWebExtensionAction *)action
             forExtensionContext:(WKWebExtensionContext *)context {
    self.actionUpdated = YES;
    self.badgeText = action.badgeText;
    self.actionLabel = action.label;
}

// runtime.openOptionsPage() (Bramble's setup entry when no screen is
// named): navigate the selected tab to the extension's options page over
// its own configuration, the same latch/swap path as the settings rows.
- (void)webExtensionController:(WKWebExtensionController *)controller
    openOptionsPageForExtensionContext:(WKWebExtensionContext *)extensionContext
                     completionHandler:(void (^)(NSError *))completionHandler {
    (void)controller;
    FishPages *owner = self.owner;
    if (owner && !owner.detached) {
        owner.extContext = extensionContext;
        NSURL *options = extensionContext.optionsPageURL;
        if (options && [NSBundle.mainBundle.bundlePath hasSuffix:@".app"]) {
            [owner.pendingNewTabURLs addObject:options.absoluteString];
            [owner postCmd:FISH_CMD_OPEN_URL_TAB arg:0];
        } else {
            [owner openExtensionOptions];
        }
    }
    completionHandler(nil);
}

- (void)webExtensionController:(WKWebExtensionController *)controller
           presentPopupForAction:(WKWebExtensionAction *)action
              forExtensionContext:(WKWebExtensionContext *)context
                completionHandler:(void (^)(NSError *))completionHandler {
    (void)controller;
    FishPages *owner = self.owner;
    self.popupRequests += 1;
    WKWebView *popup = action.popupWebView;
    if (owner && owner.extPopupAction == action && owner.extPopupBackdrop != nil && owner.extPopupWebView == popup) {
        [owner focusExtensionPopup];
        completionHandler(nil);
        return;
    }
    if (popup && owner && !owner.detached && owner.clip.window) {
        [owner closeExtensionPopup];
        owner.extPopupAction = action;
        owner.extPopupContext = context;
        owner.extPopupWebView = popup;
        owner.extPopupPinned = NO;
        BOOL isBramble = [context.webExtension.displayName.lowercaseString containsString:@"bramble"];
        [owner presentFloatingExtensionWebView:popup width:(isBramble ? 500.0 : 400.0) height:(isBramble ? 550.0 : 520.0)];
        // F19: the Bramble ceremony runs over the real popup — the body
        // needs the popup document, so the trigger waits for its commit.
        if (isBramble) {
            [owner runBrambleCeremonyOverPopup:popup attempt:0];
        }
    }
    completionHandler(nil);
}

- (void)webExtensionController:(WKWebExtensionController *)controller
                   sendMessage:(id)message
      toApplicationWithIdentifier:(NSString *)applicationIdentifier
            forExtensionContext:(WKWebExtensionContext *)extensionContext
                   replyHandler:(void (^)(id, NSError *))replyHandler {
    // F19: the real Bramble's touchid quick-unlock channel is answered by
    // the shared ObjC key store; every other message keeps the generic
    // app-reply round trip.
    if ([applicationIdentifier isEqualToString:FishBrambleChannel()]) {
        FishPages *owner = self.owner;
        if ([NSBundle.mainBundle.bundlePath hasSuffix:@".app"] &&
            (!owner || extensionContext != owner.brambleTouchIDContext)) {
            replyHandler(@{ @"error": @"Untrusted extension context." }, nil);
            return;
        }
        NSDictionary *request = [message isKindOfClass:NSDictionary.class] ? message : @{};
        [owner setExtensionPopupPinned:YES];
        __weak FishPages *weakOwner = owner;
        [owner.touchidKeys handle:request
                completionHandler:^(NSDictionary *reply) {
                    if ([NSThread isMainThread]) {
                        [weakOwner setExtensionPopupPinned:NO];
                        replyHandler(reply, nil);
                    } else {
                        dispatch_async(dispatch_get_main_queue(), ^{
                            [weakOwner setExtensionPopupPinned:NO];
                            replyHandler(reply, nil);
                        });
                    }
                }];
        return;
    }
    [self.appMessages addObject:[NSString stringWithFormat:@"%@:%@",
                                 applicationIdentifier ?: @"nil", [message description] ?: @""]];
    replyHandler(@{ @"type": @"app-reply" }, nil);
}

- (void)webExtensionController:(WKWebExtensionController *)controller
    openNewWindowUsingConfiguration:(WKWebExtensionWindowConfiguration *)configuration
    forExtensionContext:(WKWebExtensionContext *)extensionContext
    completionHandler:(void (^)(id <WKWebExtensionWindow>, NSError *))completionHandler {
    FishPages *owner = self.owner;
    if (owner && !owner.detached && [NSBundle.mainBundle.bundlePath hasSuffix:@".app"]) {
        if (configuration.windowType == WKWebExtensionWindowTypePopup && configuration.tabURLs.count > 0) {
            [owner closeExtensionPopup];
            WKWebViewConfiguration *cfg = extensionContext.webViewConfiguration ?: [owner configurationForExtension:NO privateTab:NO];
            fishEnableElementFullscreen(cfg);
            WKWebView *web = [[WKWebView alloc] initWithFrame:NSZeroRect configuration:cfg];
            fishApplyDarkWebViewDefaults(web);
            web.UIDelegate = owner;
            web.navigationDelegate = owner;
            CGFloat reqW = isnan(configuration.frame.size.width) || configuration.frame.size.width < 200 ? 500.0 : configuration.frame.size.width;
            CGFloat reqH = isnan(configuration.frame.size.height) || configuration.frame.size.height < 200 ? 560.0 : configuration.frame.size.height;
            FishExtensionPopupWindow *popWin = [FishExtensionPopupWindow new];
            FishExtensionPopupTab *popTab = [FishExtensionPopupTab new];
            popWin.owner = owner;
            popWin.tab = popTab;
            popWin.popupFrame = NSMakeRect(0, 0, reqW, reqH);
            popTab.owner = owner;
            popTab.popupWindow = popWin;
            popTab.webView = web;
            owner.extPopoutWindow = popWin;
            owner.extPopoutTab = popTab;
            owner.extPopupContext = extensionContext;
            owner.extPopupWebView = web;
            owner.extPopupPinned = NO;
            [controller didOpenWindow:popWin];
            [controller didOpenTab:popTab];
            [owner presentFloatingExtensionWebView:web width:reqW height:reqH];
            [web loadRequest:[NSURLRequest requestWithURL:configuration.tabURLs.firstObject]];
            if ([extensionContext.webExtension.displayName.lowercaseString containsString:@"bramble"]) {
                [owner runBrambleCeremonyOverPopup:web attempt:0];
            }
            completionHandler(popWin, nil);
            return;
        }
        for (NSURL *u in configuration.tabURLs) {
            NSString *urlStr = u.absoluteString ?: @"";
            if (urlStr.length) {
                [owner.pendingNewTabURLs addObject:urlStr];
                [owner postCmd:FISH_CMD_OPEN_URL_TAB arg:0];
            }
        }
        completionHandler(owner.extWindow, nil);
        return;
    }
    completionHandler(nil, nil);
}

- (void)webExtensionController:(WKWebExtensionController *)controller
    promptForPermissions:(NSSet<WKWebExtensionPermission> *)permissions
    inTab:(id <WKWebExtensionTab>)tab
    forExtensionContext:(WKWebExtensionContext *)extensionContext
    completionHandler:(void (^)(NSSet<WKWebExtensionPermission> *, NSDate *))completionHandler {
    (void)controller;
    (void)tab;
    FishPages *owner = self.owner;
    if (!owner || owner.detached || ![NSBundle.mainBundle.bundlePath hasSuffix:@".app"] || !owner.clip.window) {
        completionHandler([NSSet set], nil);
        return;
    }
    NSString *extName = extensionContext.webExtension.displayName ?: @"Extension";
    BOOL asksNative = [permissions containsObject:WKWebExtensionPermissionNativeMessaging];
    NSAlert *alert = [NSAlert new];
    alert.alertStyle = NSAlertStyleInformational;
    if (asksNative && [extName.lowercaseString containsString:@"bramble"]) {
        alert.messageText = @"Allow Bramble to connect to the desktop app?";
        alert.informativeText = @"Bramble in Surffish will use the Bramble desktop app on this computer for your vault. Only allow this if you trust the desktop app.";
    } else {
        NSArray<NSString *> *sorted = [[permissions allObjects] sortedArrayUsingSelector:@selector(localizedCaseInsensitiveCompare:)];
        alert.messageText = [NSString stringWithFormat:@"Allow %@ additional permissions?", extName];
        alert.informativeText = [NSString stringWithFormat:@"Requested: %@", [sorted componentsJoinedByString:@", "]];
    }
    [alert addButtonWithTitle:@"Allow"];
    [alert addButtonWithTitle:@"Don’t Allow"];
    [alert beginSheetModalForWindow:owner.clip.window completionHandler:^(NSModalResponse response) {
        completionHandler(response == NSAlertFirstButtonReturn ? permissions : [NSSet set], nil);
    }];
}

- (void)webExtensionController:(WKWebExtensionController *)controller
            connectUsingMessagePort:(WKWebExtensionMessagePort *)port
                forExtensionContext:(WKWebExtensionContext *)extensionContext
                  completionHandler:(void (^)(NSError *))completionHandler {
    (void)controller;
    (void)extensionContext;
    FishPages *owner = self.owner;
    if (owner && !owner.detached && [NSBundle.mainBundle.bundlePath hasSuffix:@".app"] &&
        [port.applicationIdentifier isEqualToString:kFishBrambleNativeHost]) {
        NSString *proxyPath = fishDiscoverBrambleProxyPath();
        if (!proxyPath.length) {
            NSError *err = [NSError errorWithDomain:WKWebExtensionMessagePortErrorDomain
                                               code:WKWebExtensionMessagePortErrorNotConnected
                                           userInfo:@{ NSLocalizedDescriptionKey: @"No such native application app.bramble.desktop" }];
            completionHandler(err);
            return;
        }
        FishBrambleNativePort *bridge = [[FishBrambleNativePort alloc] initWithPort:port proxyPath:proxyPath owner:owner];
        if (!bridge) {
            NSError *err = [NSError errorWithDomain:WKWebExtensionMessagePortErrorDomain
                                               code:WKWebExtensionMessagePortErrorNotConnected
                                           userInfo:@{ NSLocalizedDescriptionKey: @"Failed to launch Bramble desktop proxy" }];
            completionHandler(err);
            return;
        }
        [owner.nativePorts addObject:bridge];
        completionHandler(nil);
        return;
    }
    // Headless probe contract (X01-X12): keep the port-reply echo stub.
    __weak WKWebExtensionMessagePort *weakPort = port;
    port.messageHandler = ^(id message, NSError *error) {
        (void)error;
        [self.portMessages addObject:[message description] ?: @""];
        [weakPort sendMessage:@{ @"type": @"port-reply" } completionHandler:nil];
    };
    completionHandler(nil);
}
@end

// Deliberately one host in this probe. No window lookup by title or key status.
// `open -a Surffish <url>` and default-browser clicks arrive as kAEGetURL
// Apple Events. Queue them until a window attaches, then open a tab.
@interface FishOpenURLHandler : NSObject
+ (instancetype)shared;
- (void)handleGetURLEvent:(NSAppleEventDescriptor *)event withReplyEvent:(NSAppleEventDescriptor *)replyEvent;
@end

static NSMutableArray<NSString *> *g_pendingOpenURLs = nil;

static void fishOpenExternalURL(NSString *urlString) {
    if (!urlString.length) return;
    if (![NSThread isMainThread]) {
        dispatch_async(dispatch_get_main_queue(), ^{ fishOpenExternalURL(urlString); });
        return;
    }
    if (!g_pendingOpenURLs) g_pendingOpenURLs = [NSMutableArray array];
    FishPages *target = active;
    if (target && !target.detached) {
        [target.pendingNewTabURLs addObject:urlString];
        [target postCmd:FISH_CMD_OPEN_URL_TAB arg:0];
    } else {
        [g_pendingOpenURLs addObject:urlString];
    }
}

static void fishFlushPendingOpenURLs(FishPages *pages) {
    if (!pages || !g_pendingOpenURLs.count) return;
    for (NSString *urlString in g_pendingOpenURLs) {
        [pages.pendingNewTabURLs addObject:urlString];
    }
    [g_pendingOpenURLs removeAllObjects];
    [pages postCmd:FISH_CMD_OPEN_URL_TAB arg:0];
}

@implementation FishOpenURLHandler
+ (instancetype)shared {
    static FishOpenURLHandler *shared = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{ shared = [FishOpenURLHandler new]; });
    return shared;
}
- (void)handleGetURLEvent:(NSAppleEventDescriptor *)event withReplyEvent:(NSAppleEventDescriptor *)replyEvent {
    (void)replyEvent;
    NSString *urlString = [[event paramDescriptorForKeyword:keyDirectObject] stringValue];
    if (urlString.length) fishOpenExternalURL(urlString);
}
@end

__attribute__((constructor)) static void fishInstallOpenURLHandler(void) {
    NSAppleEventManager *manager = [NSAppleEventManager sharedAppleEventManager];
    [manager setEventHandler:[FishOpenURLHandler shared]
                 andSelector:@selector(handleGetURLEvent:withReplyEvent:)
               forEventClass:kInternetEventClass
                  andEventID:kAEGetURL];
}

// Crash journal for AppKit exceptions. Apple's .ips redacts the exception
// reason and the unified log rotates, so this process — the one place that
// knows the real reason — appends every uncaught exception to
// <support>/crash-log.jsonl with its stack and host context, keeping the
// last 20 entries. Signal crashes stay with Blood's handler and the .ips.
// The app still terminates normally after the entry lands.
static NSString *fishCrashLogPath(void) {
    NSString *sup = fishSupportDirPath();
    return sup.length ? [sup stringByAppendingPathComponent:@"crash-log.jsonl"] : nil;
}

static void fishJournalUncaughtException(NSException *exception) {
    NSString *path = fishCrashLogPath();
    if (!path.length) return;
    @autoreleasepool {
        NSMutableArray<NSString *> *lines = [NSMutableArray new];
        NSString *existing = [NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:nil];
        for (NSString *line in [existing componentsSeparatedByString:@"\n"]) {
            if (line.length > 0) [lines addObject:line];
        }
        while ((NSInteger)lines.count > 19) [lines removeObjectAtIndex:0];

        NSMutableDictionary *entry = [NSMutableDictionary new];
        NSISO8601DateFormatter *stamp = [NSISO8601DateFormatter new];
        // The pre-rename enum case: declared by every SDK from 10.12 through 27.x (the
        // NSISO8601DateFormatterOption* spelling only exists in the macOS 26 SDKs).
        stamp.formatOptions = NSISO8601DateFormatWithInternetDateTime;
        stamp.timeZone = [NSTimeZone localTimeZone];
        entry[@"ts"] = [stamp stringFromDate:[NSDate date]] ?: @"";
        entry[@"app"] = NSBundle.mainBundle.infoDictionary[@"CFBundleShortVersionString"] ?: @"dev";
        NSDictionary *userInfo = exception.userInfo ?: @{};
        id userInfoEntry = [NSJSONSerialization isValidJSONObject:userInfo] ? userInfo : userInfo.description;
        entry[@"exception"] = @{
            @"name": exception.name ?: @"",
            @"reason": exception.reason ?: @"",
            @"userInfo": userInfoEntry ?: [NSNull null],
        };
        NSArray<NSString *> *stack = [NSThread callStackSymbols];
        entry[@"stack"] = stack.count > 40 ? [stack subarrayWithRange:(NSRange){0, 40}] : stack;

        NSMutableDictionary *context = [NSMutableDictionary new];
        FishPages *owner = active;
        if (owner) {
            context[@"selectedTab"] = @(owner.selected);
            FishPage *page = [owner current];
            if (page.URL.absoluteString.length > 0) context[@"tabURL"] = page.URL.absoluteString;
            NSWindow *window = owner.clip.window;
            if (window) {
                context[@"windowFrame"] = NSStringFromRect(window.frame);
                context[@"screen"] = window.screen.localizedName ?: @"";
            }
            context[@"clampSchedules"] = @(owner.clampSchedules);
            context[@"clampsApplied"] = @(owner.clampsApplied);
        }
        entry[@"context"] = context;

        NSData *data = [NSJSONSerialization dataWithJSONObject:entry options:0 error:nil];
        NSString *line = data.length ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
        if (line.length > 0) [lines addObject:line];
        NSMutableString *out = [NSMutableString new];
        for (NSString *kept in lines) {
            [out appendString:kept];
            [out appendString:@"\n"];
        }
        [out writeToFile:path atomically:YES encoding:NSUTF8StringEncoding error:nil];
    }
}

__attribute__((constructor)) static void fishInstallCrashJournal(void) {
    NSSetUncaughtExceptionHandler(&fishJournalUncaughtException);
}

uint32_t fish_attach(uint64_t host) {
    if (![NSThread isMainThread] || !host || fishPagesFor(host)) return 0;
    @autoreleasepool {
        if (!fishStart) fishStart = NSProcessInfo.processInfo.systemUptime;
        NSWindow *window = (__bridge NSWindow *)blood_mac_nswindow(host);
        if (!window.contentView) return 0;
        if (!g_fishHosts) g_fishHosts = [NSMutableDictionary dictionary];
        FishPages *pages = [FishPages new];
        pages.host = host;
        pages.material = UINT32_MAX;
        g_fishHosts[@(host)] = pages;
        active = pages;
        [[NSNotificationCenter defaultCenter] addObserver:pages
                                                 selector:@selector(windowBecameKey:)
                                                     name:NSWindowDidBecomeKeyNotification
                                                   object:window];
        [pages attach:window.contentView];
        [pages installEdgeResizeMonitors];
        [pages checkUpdates];
        fishFlushPendingOpenURLs(pages);
        // Probe seam: journal one synthetic exception so crash-log.jsonl can
        // be verified without waiting for a real uncaught throw.
        if (getenv("FISHKIT_JOURNAL_SMOKE")) {
            fishJournalUncaughtException([NSException exceptionWithName:@"JournalSmoke"
                                                                reason:@"probe"
                                                              userInfo:@{@"probe": @YES}]);
        }
        fishPerf(@"attach");
        return 1;
    }
}

void fish_navigate(uint64_t host, uint32_t identity, uint32_t action) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !identity || !active || active.selected != identity) return;
    switch (action) {
        case 1: [active back:nil]; break;
        case 2: [active forward:nil]; break;
        case 3: [active reload:nil]; break;
        case 4: active.current.pending = nil; [active.current stopLoading]; [active refresh]; break;
    }
}

uint32_t fish_enabled(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    return ![NSThread isMainThread] || !active ? 0 : (active.settings.enabled ? 1 : 0);
}

uint64_t fish_exception(uint64_t host, uint32_t slot) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || slot >= active.settings.exceptions.count) return 0;
    return active.settings.exceptions[slot].unsignedLongLongValue;
}

// F21: variable-length exception slots replace the fixed e0..e3 ABI.
void fish_save(uint64_t host, uint32_t enabled, const uint64_t *excs, uint64_t exc_count) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    NSMutableArray *exceptions = [NSMutableArray arrayWithCapacity:exc_count];
    for (uint64_t i = 0; i < exc_count; i++) {
        if (excs[i]) [exceptions addObject:@(excs[i])];
    }
    active.settings.enabled = enabled != 0;
    [active.settings setExceptions:exceptions];
    [active setShield:enabled != 0 exceptions:exceptions];
    [active applyShield];
}

uint64_t fish_host_id(uint64_t host, uint32_t identity) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    FishPage *page = active.pages[@(identity)];
    return page.URL.host.length ? FishHostID(page.URL.host) : 0;
}

uint32_t fish_rule_state(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return (active.rules.ruleList ? 1u : 0u) |
        (active.rules.diagnostic ? 2u : 0u) |
        ((active.rules.compiling || active.shieldApplying) ? 4u : 0u);
}

// F10: FishWindow session restore. fish_session_count arms the URL latch in
// rail order and reports how many tabs Blood must replay; a missing record
// clears the latch so the default launch stays intact.
uint32_t fish_session_count(uint64_t host, uint32_t persistent) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    NSArray<NSString *> *urls = [active sessionURLs:persistent != 0];
    if (!urls) {
        active.restoreQueue = nil;
        return 0;
    }
    if (urls.count > 64) urls = [urls subarrayWithRange:NSMakeRange(0, 64)];
    active.restoreQueue = urls;
    return (uint32_t)urls.count;
}

uint32_t fish_session_selected(uint64_t host, uint32_t persistent) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return [active sessionSelected:persistent != 0];
}

uint64_t fish_session_url(uint64_t host, uint32_t persistent, uint32_t index, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !dst || !cap) return 0;
    // Blood manages URL-by-URL lazy restore once it queries fish_session_url,
    // so clear the legacy sequential restoreQueue to avoid double-consuming.
    active.restoreQueue = nil;
    NSArray<NSString *> *urls = [active sessionURLs:persistent != 0];
    if (!urls || (NSUInteger)index >= urls.count) return 0;
    NSString *u = urls[(NSUInteger)index];
    return [u isKindOfClass:NSString.class] ? fishCopyUTF8(u, dst, cap) : 0;
}

void fish_save_session_urls(uint64_t host, uint32_t persistent, const uint8_t *payload, uint64_t len, uint32_t selected) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    @autoreleasepool {
        NSMutableArray<NSString *> *urls = [NSMutableArray array];
        if (payload && len > 0) {
            NSString *raw = [[NSString alloc] initWithBytes:payload length:(NSUInteger)len encoding:NSUTF8StringEncoding];
            if (raw.length) {
                for (NSString *line in [raw componentsSeparatedByString:@"\n"]) {
                    NSURL *u = line.length ? [NSURL URLWithString:line] : nil;
                    [urls addObject:(u && allowsHTTP(u)) ? line : @""];
                }
            }
        }
        [active saveSessionURLs:urls selected:selected persistent:(persistent != 0)];
    }
}

uint32_t fish_ext_revision(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return active.extRevision;
}

uint32_t fish_download_revision(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return active.downloadRevision;
}

void fish_perf_mark(uint64_t host, const uint8_t *nameBytes, uint64_t len) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !nameBytes || !len) return ;
    if (!NSProcessInfo.processInfo.environment[@"FISHKIT_PERF"]) return;
    @autoreleasepool {
        NSString *name = [[NSString alloc] initWithBytes:nameBytes length:(NSUInteger)len encoding:NSUTF8StringEncoding];
        if (name.length) fishPerf(name);
    }
}

// Same gate, explicit value: Blood emits derived measurements (animation
// frame pacing) whose value is the measurement, not the uptime since launch.
// The value is fixed-point microseconds — u64 marshals without float doubt.
void fish_perf_mark_value(uint64_t host, const uint8_t *nameBytes, uint64_t len, uint64_t value_micros) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !nameBytes || !len) return ;
    if (!NSProcessInfo.processInfo.environment[@"FISHKIT_PERF"]) return;
    @autoreleasepool {
        NSString *name = [[NSString alloc] initWithBytes:nameBytes length:(NSUInteger)len encoding:NSUTF8StringEncoding];
        if (name.length) printf("FISHKIT_PERF %s=%f\n", name.UTF8String, (double)value_micros / 1000000.0);
        fflush(stdout);
    }
}

// F13: the native find bar and page zoom. The probe helpers sit outside
// ffi.symbols like the other PageHost test seams.
uint32_t fish_find_toggle(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    [active toggleFind];
    return active.findOpen ? 1 : 0;
}

uint32_t fish_zoom_percent(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    WKWebView *page = active.current;
    return page ? (uint32_t)llround(page.pageZoom * 100) : 0;
}

uint32_t fish_zoom(uint64_t host, uint32_t direction) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    [active changeZoom:direction == 1 ? 1.2 : (1 / 1.2)];
    return fish_zoom_percent(host);
}

void fish_find_set(uint64_t host, const char *query) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    active.findQuery = [NSString stringWithUTF8String:query];
    active.findField.stringValue = active.findQuery;
}

uint32_t fish_find_run(uint64_t host, uint32_t backwards) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    active.findCount.stringValue = @"";
    [active runFind:backwards != 0];
    return 1;
}

uint32_t fish_find_settled(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (!active) return 0;
    return active.findCount.stringValue.length ? 1 : 0;
}

uint32_t fish_find_hit(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (!active) return 0;
    return [active.findCount.stringValue isEqual:@"match"] ? 1 : 0;
}

// F13: the download ledger mirror. Blood polls these every sync; the probe
// reads the suggested filename to pin the WebKit handoff. The manager list
// hides extension-package records (they unpack into the registry, they are
// not user files); indices are most-recent-first over the visible list.
static NSArray<FishDownloadRecord *> *fishUserDownloads(void) {
    NSMutableArray<FishDownloadRecord *> *out = [NSMutableArray array];
    if (!active) return out;
    for (FishDownloadRecord *record in active.downloads) {
        if (!record.isExtensionPackage) [out addObject:record];
    }
    return out;
}

static FishDownloadRecord *fishUserDownloadAt(uint64_t host, uint32_t index) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return nil;
    NSArray<FishDownloadRecord *> *list = fishUserDownloads();
    if ((NSUInteger)index >= list.count) return nil;
    return list[list.count - 1 - (NSUInteger)index];
}

static uint32_t fish_download_count(uint64_t host, NSUInteger state) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    uint32_t count = 0;
    for (FishDownloadRecord *record in fishUserDownloads()) {
        if (state == NSUIntegerMax || record.state == state) count += 1;
    }
    return count;
}

uint32_t fish_download_total(uint64_t host) { return fish_download_count(host, NSUIntegerMax); }
uint32_t fish_download_running(uint64_t host) { return fish_download_count(host, 0); }
uint32_t fish_download_done(uint64_t host) { return fish_download_count(host, 1); }
uint32_t fish_download_failed(uint64_t host) { return fish_download_count(host, 2); }
uint32_t fish_download_cancelled(uint64_t host) { return fish_download_count(host, 3); }

uint64_t fish_download_name(uint64_t host, uint32_t index, uint8_t *dst, uint64_t cap) {
    FishDownloadRecord *rec = fishUserDownloadAt(host, index);
    if (!rec) return 0;
    return fishCopyUTF8(rec.suggestedFilename ?: @"", dst, cap);
}

uint32_t fish_download_state(uint64_t host, uint32_t index) {
    FishDownloadRecord *rec = fishUserDownloadAt(host, index);
    return rec ? (uint32_t)rec.state : 0;
}

uint64_t fish_download_received(uint64_t host, uint32_t index) {
    FishDownloadRecord *rec = fishUserDownloadAt(host, index);
    return rec ? rec.receivedBytes : 0;
}

uint64_t fish_download_expected(uint64_t host, uint32_t index) {
    FishDownloadRecord *rec = fishUserDownloadAt(host, index);
    return (rec && rec.expectedBytes > 0) ? (uint64_t)rec.expectedBytes : 0;
}

uint64_t fish_download_error(uint64_t host, uint32_t index, uint8_t *dst, uint64_t cap) {
    FishDownloadRecord *rec = fishUserDownloadAt(host, index);
    if (!rec) return 0;
    return fishCopyUTF8(rec.errorMessage ?: @"", dst, cap);
}

// The headless downloads probe runs without a scene: handing a download to
// Finder or LaunchServices pops a window over the probe's own. The probe
// sets FISHKIT_DOWNLOADS_QUIET for its process; the live shell never does,
// so "Show in Finder" and open still work there.
static BOOL fishDownloadsQuiet(void) {
    return getenv("FISHKIT_DOWNLOADS_QUIET") != nil;
}

uint32_t fish_download_reveal(uint64_t host, uint32_t index) {
    FishDownloadRecord *rec = fishUserDownloadAt(host, index);
    if (!rec || !rec.destinationURL) return 0;
    if (fishDownloadsQuiet()) return 1;
    if ([NSFileManager.defaultManager fileExistsAtPath:rec.destinationURL.path]) {
        [NSWorkspace.sharedWorkspace activateFileViewerSelectingURLs:@[rec.destinationURL]];
    } else {
        [NSWorkspace.sharedWorkspace openURL:[rec.destinationURL URLByDeletingLastPathComponent]];
    }
    return 1;
}

// Opens a completed download with its default application.
uint32_t fish_download_open(uint64_t host, uint32_t index) {
    FishDownloadRecord *rec = fishUserDownloadAt(host, index);
    if (!rec || rec.state != 1 || !rec.destinationURL) return 0;
    if (![NSFileManager.defaultManager fileExistsAtPath:rec.destinationURL.path]) return 0;
    if (fishDownloadsQuiet()) return 1;
    return [NSWorkspace.sharedWorkspace openURL:rec.destinationURL] ? 1 : 0;
}

// Cancels the WKDownload and settles the record immediately: WebKit's
// completion callback (and hence didFailWithError:) can lag or never fire,
// so the mirror must not depend on it. The partial file stays on disk —
// remove-from-list leaves files untouched everywhere.
uint32_t fish_download_cancel(uint64_t host, uint32_t index) {
    FishDownloadRecord *rec = fishUserDownloadAt(host, index);
    if (!rec || rec.state != 0 || !rec.download) return 0;
    [rec.download cancel:^(NSData *resumeData) { (void)resumeData; }];
    if (rec.state == 0) {
        rec.state = 3;
        active.downloadRevision += 1;
        [active stopDownloadTimerIfIdle];
    }
    return 1;
}

// Removes one finished/failed/cancelled entry from the manager list. The
// downloaded file on disk is left untouched.
uint32_t fish_download_remove(uint64_t host, uint32_t index) {
    FishDownloadRecord *rec = fishUserDownloadAt(host, index);
    if (!rec || rec.state == 0) return 0;
    if (rec.download) [active.downloadSourceViews removeObjectForKey:rec.download];
    [active.downloads removeObject:rec];
    active.downloadRevision += 1;
    return 1;
}

uint32_t fish_download_clear_finished(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    uint32_t removed = 0;
    for (FishDownloadRecord *rec in [active.downloads reverseObjectEnumerator]) {
        if (!rec.isExtensionPackage && rec.state != 0) {
            if (rec.download) [active.downloadSourceViews removeObjectForKey:rec.download];
            [active.downloads removeObject:rec];
            removed += 1;
        }
    }
    if (removed) active.downloadRevision += 1;
    return removed;
}

uint32_t fish_download_open_folder(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    NSString *folder = [active downloadsFolder];
    if (!folder.length) return 0;
    if (fishDownloadsQuiet()) return 1;
    return [NSWorkspace.sharedWorkspace openURL:[NSURL fileURLWithPath:folder]] ? 1 : 0;
}

void fish_download_set_dir(uint64_t host, const uint8_t *bytes, uint64_t len) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    @autoreleasepool {
        NSString *dir = (bytes && len)
            ? [[NSString alloc] initWithBytes:bytes length:(NSUInteger)len encoding:NSUTF8StringEncoding]
            : nil;
        active.downloadDirOverride = dir.length ? dir : nil;
    }
}

uint64_t fish_pick_download_dir(uint64_t host, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !dst || !cap) return 0;
    @autoreleasepool {
        NSOpenPanel *panel = [NSOpenPanel openPanel];
        panel.message = @"New downloads will save to the selected folder by default.";
        panel.prompt = @"Choose";
        panel.canChooseFiles = NO;
        panel.canChooseDirectories = YES;
        panel.allowsMultipleSelection = NO;
        panel.directoryURL = [NSURL fileURLWithPath:[active downloadsFolder]];
        if ([panel runModal] != NSModalResponseOK || !panel.URL) return 0;
        return fishCopyUTF8(panel.URL.path ?: @"", dst, cap);
    }
}

// Shelf notes: the native multiline view is the source of truth while
// editing; Blood mirrors it through fish_notes_text and seeds it once with
// fish_notes_set_text, then glues its frame to the Blood surface slot.
void fish_notes_set_text(uint64_t host, const uint8_t *bytes, uint64_t len) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    @autoreleasepool {
        NSString *raw = (bytes && len)
            ? [[NSString alloc] initWithBytes:bytes length:(NSUInteger)len encoding:NSUTF8StringEncoding]
            : @"";
        [active setNotesText:raw ?: @""];
    }
}

uint64_t fish_notes_text(uint64_t host, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !dst || !cap) return 0;
    return fishCopyUTF8(active.notesView.string ?: @"", dst, cap);
}

uint32_t fish_notes_revision(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return active.notesRevision;
}

void fish_notes_rect(uint64_t host, int32_t x, int32_t y, int32_t w, int32_t h) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    @autoreleasepool {
        [active notesRectX:x y:y width:w height:h];
    }
}

// Probe seam (like fish_download_suggested): explicit URL download through
// the transient path the context menu uses.
uint32_t fish_download_url(uint64_t host, const uint8_t *bytes, uint64_t len) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !bytes || !len) return 0;
    @autoreleasepool {
        NSString *raw = [[NSString alloc] initWithBytes:bytes length:(NSUInteger)len encoding:NSUTF8StringEncoding];
        NSURL *url = [NSURL URLWithString:raw ?: @""];
        return (url && [active startDownloadForURL:url]) ? 1 : 0;
    }
}

// Probe seam for the oversized-window clamp.
void fish_clamp_window(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    [active clampWindowToVisibleFrame:YES];
}

uint64_t fish_pending_new_tab_url(uint64_t host, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !active.pendingNewTabURLs.count) return 0;
    NSString *first = active.pendingNewTabURLs.firstObject;
    [active.pendingNewTabURLs removeObjectAtIndex:0];
    return fishCopyUTF8(first ?: @"", dst, cap);
}

void fish_mark_private(uint64_t host, uint32_t identity) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !identity) return ;
    [active.privateTabIDs addObject:@(identity)];
    FishPage *page = active.pages[@(identity)];
    if (page) page.isPrivateTab = YES;
}

void fish_set_newtab_pins(uint64_t host, const uint8_t *jsonBytes, uint64_t len) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    @autoreleasepool {
        NSString *json = (jsonBytes && len)
            ? [[NSString alloc] initWithBytes:jsonBytes length:(NSUInteger)len encoding:NSUTF8StringEncoding]
            : nil;
        active.newTabPinsJSON = json.length ? json : @"{\"schema\":1,\"pins\":[]}";
        [active pushNewTabStateToAllNewTabs];
    }
}

uint64_t fish_pending_newtab_pin(uint64_t host, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !active.pendingNewTabPinActions.count) return 0;
    NSString *first = active.pendingNewTabPinActions.firstObject;
    [active.pendingNewTabPinActions removeObjectAtIndex:0];
    return fishCopyUTF8(first ?: @"", dst, cap);
}

const char *fish_download_suggested(uint64_t host) {
    static char buffer[256];
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return "";
    FishDownloadRecord *record = active.downloads.lastObject;
    if (!record) return "";
    snprintf(buffer, sizeof(buffer), "%s", record.suggestedFilename.UTF8String ?: "");
    return buffer;
}

// F15: the certificate and permission mirrors Blood polls every sync.
uint32_t fish_challenge_count(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return active.challengeCount;
}

uint32_t fish_cert_allow_visible(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !active.current) return 0;
    [active updateErrorViewForPage:active.current];
    return active.errorView && !active.errorView.hidden &&
        active.allowCertBtn && !active.allowCertBtn.hidden ? 1 : 0;
}

uint32_t fish_cert_allow(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    if (!fish_cert_allow_visible(host)) return 0;
    [active allowCert:nil];
    return 1;
}

uint32_t fish_permission_count(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return active.permissionCount;
}

uint32_t fish_geolocation_count(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return active.geolocationCount;
}

// F18: the playback and fullscreen mirrors Blood polls every sync.
uint32_t fish_audio_count(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return active.audioCount;
}

uint32_t fish_fullscreen_count(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return active.fullscreenCount;
}

void fish_set_insets(uint64_t host, uint32_t left, uint32_t right) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    active.left.constant = (CGFloat)left;
    active.right.constant = -(CGFloat)right;
    if (!active.gripManual) active.railGrip.hidden = left < 140;
    [active.clip.superview layoutSubtreeIfNeeded];
}

void fish_set_insets_anim(uint64_t host, uint32_t left, uint32_t right,
                          uint32_t target_left, uint32_t target_right, uint32_t animating) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    if (animating != 0) {
        if (!active.insetAnimating) {
            active.insetAnimating = YES;
            NSView *root = active.clip.superview;
            if (root) {
                CGFloat widestW = MAX(1.0, root.bounds.size.width - (CGFloat)MIN(left, target_left) - (CGFloat)MIN(right, target_right));
                CGFloat h = MAX(1.0, root.bounds.size.height - 44.0 - 8.0);
                FishPage *page = active.current;
                if (page) {
                    page.autoresizingMask = 0;
                    page.frame = NSMakeRect(0, 0, widestW, h);
                }
            }
        }
        [CATransaction begin];
        [CATransaction setDisableActions:YES];
        active.left.constant = (CGFloat)left;
        active.right.constant = -(CGFloat)right;
        if (!active.gripManual) active.railGrip.hidden = YES;
        [active.clip.superview layoutSubtreeIfNeeded];
        [CATransaction commit];
    } else {
        BOOL wasAnimating = active.insetAnimating;
        active.insetAnimating = NO;
        active.left.constant = (CGFloat)left;
        active.right.constant = -(CGFloat)right;
        if (!active.gripManual) active.railGrip.hidden = left < 140;
        [active.clip.superview layoutSubtreeIfNeeded];
        if (wasAnimating) {
            // refresh re-snaps every page frame (and re-applies the split
            // halves) against the post-animation clip bounds.
            [active refresh];
        }
    }
}

// Overlay sidebar: Blood drives the rail-resize grip from the animated rail
// width (the page clip stays pinned), so the grip is no longer glued to the
// clip's leading edge. First call latches manual mode for the host.
void fish_set_rail_grip(uint64_t host, uint32_t x, uint32_t visible) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    active.gripManual = YES;
    active.gripX.constant = (CGFloat)x;
    BOOL wantHidden = visible == 0u;
    if (active.railGrip.hidden != wantHidden) {
        active.railGrip.hidden = wantHidden;
        [active.clip.superview layoutSubtreeIfNeeded];
    }
}

// Overlay sidebar: Blood pushes the animated rail width; the page clip keeps
// its rect but is masked from that edge rightwards so the window's own glass
// frame shows under the rail. visible = 0 (push mode) removes the mask.
void fish_set_rail_mask(uint64_t host, uint32_t x, uint32_t visible) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    active.railMaskX = (CGFloat)x;
    active.railMaskVisible = visible != 0u;
    [active updateRailMask];
}

void fish_sync_tabs(uint64_t host, uint32_t left, uint32_t right,
                    const uint32_t *ids, uint64_t count,
                    uint32_t selected, uint32_t material, uint32_t profile, uint32_t shield,
                    const uint64_t *excs, uint64_t exc_count,
                    uint32_t split, uint32_t companion,
                    const uint32_t *all_ids, uint64_t all_count) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    @autoreleasepool {
        BOOL wasAnimating = active.insetAnimating;
        if (wasAnimating) active.insetAnimating = NO;
        BOOL insetsChanged = active.left.constant != (CGFloat)left || active.right.constant != -(CGFloat)right;
        BOOL gripChanged = !active.gripManual && active.railGrip.hidden != (left < 140);
        active.left.constant = left;
        active.right.constant = -(CGFloat)right;
        active.addressBox.hidden = NO;
        if (!active.gripManual) active.railGrip.hidden = left < 140;
        active.splitActive = split != 0;
        active.splitCompanion = companion;
        NSMutableArray *exceptions = [NSMutableArray arrayWithCapacity:exc_count];
        for (uint64_t i = 0; i < exc_count; i++) {
            if (excs[i]) [exceptions addObject:@(excs[i])];
        }
        [active setShield:shield != 0 exceptions:exceptions];
        [active syncOrder:ids count:(uint32_t)count selected:selected persistent:profile != 0
                    known:all_ids knownCount:(uint32_t)all_count];
        if (material != active.material) {
            active.material = material;
            [active refreshBackdrop:nil];
        }
        if (insetsChanged || gripChanged || wasAnimating) {
            [active.clip.superview layoutSubtreeIfNeeded];
        }
        if (wasAnimating) {
            // refresh re-snaps every page frame (and re-applies the split
            // halves) against the post-animation clip bounds.
            [active refresh];
        }
        if (!fishLayoutMarked) { fishLayoutMarked = YES; fishPerf(@"first-layout"); }
    }
}

void fish_layout(uint64_t host, uint32_t left, uint32_t right, uint32_t count,
                 uint32_t i0, uint32_t i1, uint32_t i2, uint32_t i3,
                 uint32_t i4, uint32_t i5, uint32_t i6, uint32_t i7,
                 uint32_t selected, uint32_t material, uint32_t profile, uint32_t shield,
                 const uint64_t *excs, uint64_t exc_count,
                 uint32_t split, uint32_t companion) {
    const uint32_t ids[8] = {i0, i1, i2, i3, i4, i5, i6, i7};
    if (count > 8) count = 8;
    // Probe-only path: its id list is the full store, so it doubles as the
    // known-identity set for the closed-tab sweep.
    fish_sync_tabs(host, left, right, ids, count, selected, material, profile, shield, excs, exc_count, split, companion, ids, count);
}

void fish_open_url(uint64_t host, uint32_t identity, const uint8_t *urlBytes, uint64_t len) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !urlBytes || !len) return ;
    @autoreleasepool {
        NSString *raw = [[NSString alloc] initWithBytes:urlBytes length:(NSUInteger)len encoding:NSUTF8StringEncoding];
        NSURL *url = raw.length ? [NSURL URLWithString:raw] : nil;
        BOOL isExt = [url.scheme.lowercaseString isEqualToString:@"webkit-extension"];
        if (!url || fishIsInternalNewTabURL(url) || (!allowsHTTP(url) && !isExt)) return;
        uint32_t tid = identity ?: active.selected;
        if (!tid) return;
        FishPage *page = active.pages[@(tid)];
        if (!page) {
            active.pendingInitialURLs[@(tid)] = url;
            return;
        }
        [page stopLoading];
        // Extension setup pages (tabs.create with a getURL target, e.g.
        // Bramble's options.html?screen=...) only commit inside a page
        // built over the owning context's configuration; swap to it the
        // same way the options latch does instead of loading the
        // webkit-extension:// URL into a regular page (which never
        // commits and used to fall through to the new-tab fixture).
        WKWebExtensionContext *extCtx = [active extensionContextForURL:url];
        if (extCtx) {
            active.extContext = extCtx;
            if (page.extensionView) {
                page.intendedURL = url;
                [page loadRequest:[NSURLRequest requestWithURL:url]];
            } else {
                [active swapPage:tid toExtension:YES target:url];
            }
            return;
        }
        if ((page.extensionView || (!page.isPrivateTab && active.extController && page.configuration.webExtensionController != active.extController)) && allowsHTTP(url)) {
            [active swapPage:tid toExtension:NO target:url];
            return;
        }
        page.triedHTTPFallback = NO;
        page.intendedURL = url;
        [page loadRequest:[NSURLRequest requestWithURL:url]];
    }
}

uint64_t fish_tab_title(uint64_t host, uint32_t identity, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    FishPage *page = active.pages[@(identity)];
    if (!page) return 0;
    if (fishIsInternalNewTabURL(page.URL)) {
        NSString *t = page.title.length ? page.title : @"New Tab";
        return fishCopyUTF8(t, dst, cap);
    }
    NSString *title = page.title.length ? page.title : (page.URL.host.length ? page.URL.host : @"");
    return fishCopyUTF8(title, dst, cap);
}

uint64_t fish_tab_url(uint64_t host, uint32_t identity, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    FishPage *page = active.pages[@(identity)];
    if (!page) {
        NSURL *saved = active.savedSleepURLs[@(identity)] ?: active.pendingInitialURLs[@(identity)];
        if (!saved || fishIsInternalNewTabURL(saved)) return 0;
        return saved.absoluteString.length ? fishCopyUTF8(saved.absoluteString, dst, cap) : 0;
    }
    NSURL *u = page.retryURL ?: [active effectiveURLForPage:page];
    if (fishIsInternalNewTabURL(u)) {
        if (page.intendedURL && !fishIsInternalNewTabURL(page.intendedURL)) {
            u = page.intendedURL;
        } else {
            return 0;
        }
    }
    NSString *url = u.absoluteString ?: @"";
    return fishCopyUTF8(url, dst, cap);
}

uint32_t fish_tab_flags(uint64_t host, uint32_t identity) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    FishPage *page = active.pages[@(identity)];
    if (!page) return 0;
    uint32_t flags = 0;
    if (page.isLoading) flags |= 1u;
    if ([active.audioPlaying containsObject:@(identity)]) flags |= 2u;
    WKFullscreenState fs = page.fullscreenState;
    if (fs == WKFullscreenStateEnteringFullscreen || fs == WKFullscreenStateInFullscreen) flags |= 4u;
    if (page.canGoBack) flags |= 8u;
    if (page.canGoForward) flags |= 16u;
    return flags;
}

uint64_t fish_tab_favicon(uint64_t host, uint32_t identity, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !dst) return 0;
    FishPage *page = active.pages[@(identity)];
    NSData *fav = page.faviconRGBA;
    if (!fav.length && [page.URL.scheme.lowercaseString isEqualToString:@"webkit-extension"]) {
        for (NSUInteger i = 0; i < active.extContexts.count && i < active.extIcons.count; i++) {
            if ([active.extContexts[i].baseURL.host isEqualToString:page.URL.host]) {
                fav = active.extIcons[i];
                break;
            }
        }
    }
    if (!fav.length) return 0;
    uint64_t n = (uint64_t)fav.length < cap ? (uint64_t)fav.length : cap;
    memcpy(dst, fav.bytes, (size_t)n);
    return n;
}

uint64_t fish_pending_input(uint64_t host, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !active.pendingInput.length) return 0;
    uint64_t written = fishCopyUTF8(active.pendingInput, dst, cap);
    active.pendingInput = nil;
    return written;
}

uint64_t fish_pending_shield_allow(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return active.pendingShieldAllow;
}

uint64_t fish_pending_shield_allow_name(uint64_t host, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    uint64_t n = fishCopyUTF8(active.pendingShieldAllowName ?: @"", dst, cap);
    active.pendingShieldAllow = 0;
    active.pendingShieldAllowName = nil;
    return n;
}

uint64_t fish_pending_history_delete(uint64_t host, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active.pendingHistoryDeletes.count) return 0;
    NSString *url = active.pendingHistoryDeletes.firstObject;
    [active.pendingHistoryDeletes removeObjectAtIndex:0];
    // A truncated prefix could delete a different URL.
    if ([url lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > cap) return 0;
    return fishCopyUTF8(url, dst, cap);
}

void fish_copy_text(const uint8_t *src, uint64_t len) {
    if (![NSThread isMainThread] || !src || !len) return;
    @autoreleasepool {
        NSString *text = [[NSString alloc] initWithBytes:src length:(NSUInteger)len encoding:NSUTF8StringEncoding];
        if (!text.length) return;
        [NSPasteboard.generalPasteboard clearContents];
        [NSPasteboard.generalPasteboard setString:text forType:NSPasteboardTypeString];
    }
}

void fish_zoom_reset(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    if (active.current) {
        active.current.pageZoom = 1.0;
        active.current.magnification = 1.0;
    }
    [active wakeBlood];
}

void fish_focus_address(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    [active focus:nil];
}

uint32_t fish_rule_count(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return (uint32_t)active.rules.ruleCount;
}

uint64_t fish_bramble_status(uint64_t host, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return fishCopyUTF8(active.brambleNote ?: @"off", dst, cap);
}

static BOOL fishIsBrambleExtensionDir(NSString *dir) {
    if (!dir.length) return NO;
    NSString *manifestPath = [dir stringByAppendingPathComponent:@"manifest.json"];
    NSData *data = [NSData dataWithContentsOfFile:manifestPath];
    if (!data.length) return NO;
    id parsed = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if (![parsed isKindOfClass:NSDictionary.class]) return NO;
    NSDictionary *manifest = (NSDictionary *)parsed;
    id name = manifest[@"name"];
    if ([name isKindOfClass:NSString.class] &&
        [[(NSString *)name lowercaseString] isEqualToString:@"bramble"]) {
        return YES;
    }
    id bss = manifest[@"browser_specific_settings"];
    if ([bss isKindOfClass:NSDictionary.class]) {
        id gecko = bss[@"gecko"];
        if ([gecko isKindOfClass:NSDictionary.class] &&
            [gecko[@"id"] isKindOfClass:NSString.class] &&
            [(NSString *)gecko[@"id"] isEqualToString:kFishBrambleFirefoxID]) {
            return YES;
        }
    }
    return NO;
}

uint64_t fish_bramble_source_dir(uint64_t host, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !dst || !cap) return 0;
    @autoreleasepool {
        NSFileManager *fm = NSFileManager.defaultManager;
        BOOL hasInstalledExts = NO;
        NSString *extRoot = fishExtensionsDirPath();
        if (extRoot.length) {
            NSString *installed = [extRoot stringByAppendingPathComponent:@"bramble"];
            if (fishIsBrambleExtensionDir(installed)) {
                return fishCopyUTF8(installed, dst, cap);
            }
            NSArray<NSString *> *entries = [[fm contentsOfDirectoryAtPath:extRoot error:nil]
                sortedArrayUsingSelector:@selector(localizedCaseInsensitiveCompare:)];
            for (NSString *entry in entries) {
                if ([entry hasPrefix:@"."]) continue;
                NSString *full = [extRoot stringByAppendingPathComponent:entry];
                if ([fm fileExistsAtPath:[full stringByAppendingPathComponent:@"manifest.json"]]) {
                    hasInstalledExts = YES;
                    if (fishIsBrambleExtensionDir(full)) {
                        return fishCopyUTF8(full, dst, cap);
                    }
                }
            }
        }
        NSString *override = NSProcessInfo.processInfo.environment[@"FISHKIT_EXTENSION_DIR"];
        if (override.length) {
            NSURL *ov = [active resolveExtensionOverride:override];
            if (ov && fishIsBrambleExtensionDir(ov.path)) {
                return fishCopyUTF8(ov.path, dst, cap);
            }
            return 0;
        }
        // Only fall back to the repo Bramble tree when loadExtensionFixture will
        // actually load it (i.e. no user extensions are installed in extRoot).
        if (!hasInstalledExts) {
            NSURL *repo = [active resolveExtensionOverride:@"poc/nsh/extensions/bramble"];
            if (repo && fishIsBrambleExtensionDir(repo.path)) {
                return fishCopyUTF8(repo.path, dst, cap);
            }
        }
        return 0;
    }
}

uint64_t fish_app_version(uint8_t *dst, uint64_t cap) {
    if (!dst || !cap) return 0;
    @autoreleasepool {
        id raw = NSBundle.mainBundle.infoDictionary[@"CFBundleShortVersionString"];
        NSString *ver = ([raw isKindOfClass:NSString.class] && [(NSString *)raw length] > 0)
            ? (NSString *)raw : @"dev";
        return fishCopyUTF8(ver, dst, cap);
    }
}

uint64_t fish_resource_path(const uint8_t *name, uint64_t nlen, uint8_t *dst, uint64_t cap) {
    if (!name || !nlen || !dst || !cap) return 0;
    @autoreleasepool {
        NSString *resName = [[NSString alloc] initWithBytes:name length:(NSUInteger)nlen encoding:NSUTF8StringEncoding];
        if (!resName.length) return 0;
        NSFileManager *fm = NSFileManager.defaultManager;
        NSString *resDir = NSBundle.mainBundle.resourcePath;
        if (resDir.length) {
            NSString *cand = [resDir stringByAppendingPathComponent:resName];
            if ([fm fileExistsAtPath:cand]) return fishCopyUTF8(cand, dst, cap);
        }
        NSString *rel = [@"resources" stringByAppendingPathComponent:resName];
        if ([fm fileExistsAtPath:rel]) {
            return fishCopyUTF8([fm.currentDirectoryPath stringByAppendingPathComponent:rel], dst, cap);
        }
        NSString *probe = NSBundle.mainBundle.bundlePath;
        for (int i = 0; i < 6 && probe.length > 1; i++) {
            probe = probe.stringByDeletingLastPathComponent;
            NSString *cand = [probe stringByAppendingPathComponent:rel];
            if ([fm fileExistsAtPath:cand]) return fishCopyUTF8(cand, dst, cap);
            NSString *candWindow = [probe stringByAppendingPathComponent:[@"poc/fishkit/window" stringByAppendingPathComponent:rel]];
            if ([fm fileExistsAtPath:candWindow]) return fishCopyUTF8(candWindow, dst, cap);
        }
        return 0;
    }
}

void fish_set_bramble_stage(uint64_t host, const uint8_t *src, uint64_t slen, const uint8_t *staged, uint64_t stlen) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    @autoreleasepool {
        active.brambleSourcePath = (src && slen)
            ? [[NSString alloc] initWithBytes:src length:(NSUInteger)slen encoding:NSUTF8StringEncoding]
            : nil;
        active.brambleStagedPath = (staged && stlen)
            ? [[NSString alloc] initWithBytes:staged length:(NSUInteger)stlen encoding:NSUTF8StringEncoding]
            : nil;
    }
}

void fish_tab_menu(uint64_t host, uint32_t identity, uint32_t pinned, const uint8_t *groups, uint64_t groups_len) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !identity) return ;
    @autoreleasepool {
        active.contextTabID = identity;
        NSMenu *menu = [[NSMenu alloc] initWithTitle:@"Tab"];

        NSMenuItem *copyRoot = [menu addItemWithTitle:@"Copy Link" action:nil keyEquivalent:@""];
        NSMenu *copySub = [[NSMenu alloc] initWithTitle:@"Copy Link"];
        [copySub addItemWithTitle:@"Copy URL" action:@selector(contextMenuCopy:) keyEquivalent:@""].target = active;
        [copySub addItemWithTitle:@"Copy Clean Link" action:@selector(contextMenuCopyClean:) keyEquivalent:@""].target = active;
        copyRoot.submenu = copySub;

        [menu addItem:NSMenuItem.separatorItem];
        [menu addItemWithTitle:@"Bookmark Tab" action:@selector(contextMenuBookmark:) keyEquivalent:@""].target = active;
        [menu addItemWithTitle:@"Add to Reading List" action:@selector(contextMenuReading:) keyEquivalent:@""].target = active;
        FishPage *menuPage = active.pages[@(identity)];
        if (menuPage && allowsHTTP(menuPage.URL)) {
            [menu addItemWithTitle:@"Pin to New Tab" action:@selector(ctxPinToNewTab:) keyEquivalent:@""].target = active;
        }
        [menu addItemWithTitle:pinned ? @"Unpin Tab" : @"Pin Tab" action:@selector(contextMenuPin:) keyEquivalent:@""].target = active;
        [menu addItemWithTitle:@"Duplicate Tab" action:@selector(contextMenuDuplicate:) keyEquivalent:@""].target = active;
        [menu addItemWithTitle:@"Reload Tab" action:@selector(contextMenuReload:) keyEquivalent:@""].target = active;

        [menu addItem:NSMenuItem.separatorItem];
        [menu addItemWithTitle:@"Sleep Tab" action:@selector(contextMenuSleep:) keyEquivalent:@""].target = active;

        NSMenuItem *spaceRoot = [menu addItemWithTitle:@"Move to Space" action:nil keyEquivalent:@""];
        NSMenu *spaceSub = [[NSMenu alloc] initWithTitle:@"Move to Space"];
        NSArray<NSString *> *spaces = @[@"Home", @"Work", @"Play"];
        for (NSInteger sp = 0; sp < 3; sp++) {
            NSMenuItem *si = [spaceSub addItemWithTitle:spaces[(NSUInteger)sp] action:@selector(contextMenuMoveSpace:) keyEquivalent:@""];
            si.target = active;
            si.tag = sp;
        }
        spaceRoot.submenu = spaceSub;

        // Group submenu: "New Group" creates a group holding this tab, each
        // existing group moves the tab into it, "Ungroup" removes membership.
        // Payload: per-group "id US name US color US collapsed" records
        // (US = unit separator 0x1F) joined by record separator 0x1E.
        NSMenuItem *groupRoot = [menu addItemWithTitle:@"Group" action:nil keyEquivalent:@""];
        NSMenu *groupSub = [[NSMenu alloc] initWithTitle:@"Group"];
        NSMenuItem *newGroup = [groupSub addItemWithTitle:@"New Group" action:@selector(contextMenuNewGroup:) keyEquivalent:@""];
        newGroup.target = active;
        if (groups_len > 0) {
            NSString *enc = [[NSString alloc] initWithBytes:groups length:groups_len encoding:NSUTF8StringEncoding];
            for (NSString *rec in [enc componentsSeparatedByString:@"\u001E"]) {
                NSArray<NSString *> *fields = [rec componentsSeparatedByString:@"\u001F"];
                if (fields.count < 4) continue;
                NSInteger gid = fields[0].integerValue;
                NSString *name = fields[1];
                if (gid <= 0 || name.length == 0) continue;
                NSMenuItem *gi = [groupSub addItemWithTitle:name action:@selector(contextMenuGroup:) keyEquivalent:@""];
                gi.target = active;
                gi.tag = gid;
            }
        }
        NSMenuItem *ungroup = [groupSub addItemWithTitle:@"Ungroup" action:@selector(contextMenuUngroup:) keyEquivalent:@""];
        ungroup.target = active;
        groupRoot.submenu = groupSub;

        [menu addItemWithTitle:@"Close Other Tabs" action:@selector(contextMenuCloseOthers:) keyEquivalent:@""].target = active;
        [menu addItem:NSMenuItem.separatorItem];
        [menu addItemWithTitle:@"Close Tab" action:@selector(contextMenuClose:) keyEquivalent:@""].target = active;

        [menu popUpMenuPositioningItem:nil atLocation:NSEvent.mouseLocation inView:nil];
    }
}

// F25: reader view — toggle the extracted-article overlay over the clip and
// mirror its state for probes and the Blood side.
uint32_t fish_reader_toggle(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    [active toggleReader];
    return active.readerOpen ? 1 : 0;
}

uint32_t fish_reader_active(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return active.readerOpen ? 1 : 0;
}

uint32_t fish_reader_ready(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return (active.readerOpen && active.readerDocReady) ? 1 : 0;
}

// F26: capture the current page to a PNG in the downloads folder and reveal
// it; the counter mirror lets probes wait for the async completion.
uint32_t fish_screenshot(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    if (!active.current) return 0;
    [active saveScreenshot];
    return 1;
}

uint32_t fish_screenshot_saved(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return active.screenshotCount;
}

// F27: read-aloud — start/stop inject the page's speech state machine; the
// mirrors let probes and Blood watch the active flag and the sentence
// progress (sentence << 32 | total).
uint32_t fish_read_aloud_start(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    if (!active.current) return 0;
    [active startReadAloud];
    return 1;
}

uint32_t fish_read_aloud_stop(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    if (!active.current) return 0;
    [active stopReadAloud];
    return 1;
}

uint32_t fish_read_aloud_active(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return active.readAloudActive ? 1 : 0;
}

uint64_t fish_read_aloud_progress(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return ((uint64_t)active.readAloudSentence << 32) | (uint64_t)active.readAloudTotal;
}

// F28: update check — start the GitHub latest-release fetch and pull the
// status string ("", "checking", "up-to-date", "available:<tag>", "error:*").
uint32_t fish_check_updates(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    [active checkUpdates];
    return 1;
}

uint64_t fish_update_status(uint64_t host, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (!active || !dst || !cap) return 0;
    NSString *status = active.updateStatus;
    if (!status.length) return 0;
    return fishCopyUTF8(status, dst, cap);
}

void fish_proxy_apply(uint64_t host, uint32_t enabled, uint32_t port, const uint8_t *exclusions, uint64_t len) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    @autoreleasepool {
        if (port != active.proxyPort) active.sshTestResult = @"";
        active.proxyActive = enabled != 0;
        active.proxyPort = port;
        active.proxyExclusions = (exclusions && len)
            ? [[NSString alloc] initWithBytes:exclusions length:(NSUInteger)len encoding:NSUTF8StringEncoding]
            : @"";
        [active applyProxyToStore:active.store];
        [active applyProxyToStore:active.privateStore];
    }
}

uint32_t fish_broker_configure(uint64_t host, uint32_t port, uint32_t direct_fallback, uint32_t kill_switch) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    @autoreleasepool {
        return [active configureBrokerOnPort:port directFallback:(direct_fallback != 0) killSwitch:(kill_switch != 0)];
    }
}

uint32_t fish_ssh_start(uint64_t host, const uint8_t *target, uint64_t tlen, uint32_t port) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !target || !tlen) return 0;
    @autoreleasepool {
        NSString *t = [[NSString alloc] initWithBytes:target length:(NSUInteger)tlen encoding:NSUTF8StringEncoding];
        return [active startSSH:t port:port];
    }
}

void fish_ssh_stop(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    [active stopSSH];
}

uint32_t fish_ssh_phase(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return active.sshPhase;
}

uint64_t fish_ssh_last_error(uint64_t host, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return fishCopyUTF8(active.sshLastError ?: @"", dst, cap);
}

uint64_t fish_ssh_log_tail(uint64_t host, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return fishCopyUTF8([active sshLogTailText], dst, cap);
}

uint32_t fish_ssh_stats(uint64_t host, uint64_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return [active fillSSHStats:dst cap:cap];
}

uint32_t fish_ssh_test(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return [active startSSHTest];
}

uint64_t fish_ssh_test_result(uint64_t host, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return fishCopyUTF8(active.sshTestResult ?: @"", dst, cap);
}

uint32_t fish_ssh_reveal_log(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return [active revealSSHLog];
}

uint32_t fish_compile_custom_rules(uint64_t host, const uint8_t *json, uint64_t len) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !json || !len) return 0;
    @autoreleasepool {
        NSString *custom = [[NSString alloc] initWithBytes:json length:(NSUInteger)len encoding:NSUTF8StringEncoding];
        if (!custom.length) return 0;
        NSString *combined = FishCombinedShieldJSON(custom);
        __weak FishPages *weakSelf = active;
        [active wakeBlood];
        [active.rules compileRulesJSON:combined completion:^(BOOL installed) {
            (void)installed;
            FishPages *owner = weakSelf;
            if (!owner || owner.detached) return;
            [owner applyShield];
            [owner wakeBlood];
        }];
        return 1;
    }
}

uint32_t fish_compile_rule_shards(uint64_t host, const uint8_t *payload, uint64_t len) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !payload || !len) return 0;
    @autoreleasepool {
        NSString *raw = [[NSString alloc] initWithBytes:payload length:(NSUInteger)len encoding:NSUTF8StringEncoding];
        if (!raw.length) return 0;
        NSArray<NSString *> *parts = [raw componentsSeparatedByString:@"\n"];
        NSMutableArray<NSString *> *shards = [NSMutableArray array];
        for (NSString *part in parts) {
            NSString *trimmed = [part stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
            if (trimmed.length > 2) {
                [shards addObject:shards.count == 0 ? FishCombinedShieldJSON(trimmed) : trimmed];
            }
        }
        if (!shards.count) return 0;
        __weak FishPages *weakSelf = active;
        [active wakeBlood];
        [active.rules compileRuleShards:shards completion:^(BOOL installed) {
            (void)installed;
            FishPages *owner = weakSelf;
            if (!owner || owner.detached) return;
            [owner applyShield];
            [owner wakeBlood];
        }];
        return (uint32_t)shards.count;
    }
}

void fish_set_shield_script(uint64_t host, const uint8_t *jsBytes, uint64_t len) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    @autoreleasepool {
        active.rules.scriptletJS = (jsBytes && len)
            ? [[NSString alloc] initWithBytes:jsBytes length:(NSUInteger)len encoding:NSUTF8StringEncoding]
            : nil;
        [active applyShield];
    }
}

void fish_sleep_tab(uint64_t host, uint32_t identity) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !identity || identity == active.selected) return ;
    @autoreleasepool {
        [active sleepTabWithIdentity:identity];
    }
}

uint32_t fish_glance_open(uint64_t host, const uint8_t *urlBytes, uint64_t len) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !urlBytes || !len) return 0;
    @autoreleasepool {
        NSString *raw = [[NSString alloc] initWithBytes:urlBytes length:(NSUInteger)len encoding:NSUTF8StringEncoding];
        NSURL *url = raw.length ? [NSURL URLWithString:raw] : nil;
        if (!url || !allowsHTTP(url)) return 0;
        [active openGlanceURL:url];
        return 1;
    }
}

void fish_glance_close(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    @autoreleasepool {
        [active closeGlance];
    }
}

uint32_t fish_glance_active(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return active.glanceBackdrop != nil ? 1 : 0;
}

uint64_t fish_glance_promote_url(uint64_t host, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !active.glancePromoteURL.length) return 0;
    uint64_t n = fishCopyUTF8(active.glancePromoteURL, dst, cap);
    active.glancePromoteURL = nil;
    return n;
}

// Adopts the live glance page into the tab identified by `identity` without
// reloading it. Returns 1 on success; on failure the glance is closed so the
// caller can fall back to opening the URL in a fresh tab.
uint32_t fish_glance_adopt(uint64_t host, uint32_t identity) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    @autoreleasepool {
        if ([active adoptGlanceIntoIdentity:identity]) return 1;
        [active closeGlance];
        return 0;
    }
}

void fish_set_glance_shift(uint64_t host, uint32_t enabled) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    active.glanceShiftClick = enabled != 0;
}

uint64_t fish_pick_bookmark_file(uint64_t host, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !dst || !cap) return 0;
    @autoreleasepool {
        NSOpenPanel *panel = [NSOpenPanel openPanel];
        panel.message = @"Select a Netscape HTML bookmarks export (.html) from Chrome, Safari, or Surffish.";
        panel.canChooseFiles = YES;
        panel.canChooseDirectories = NO;
        panel.allowsMultipleSelection = NO;
        if ([panel runModal] != NSModalResponseOK || !panel.URL) return 0;
        return fishCopyUTF8(panel.URL.path ?: @"", dst, cap);
    }
}

void fish_detach(uint64_t host) {
    // NB: the local must NOT shadow `active` — the fallback reassigns the
    // global so menu routing follows a surviving window.
    FishPages *pages = fishPagesFor(host);
    if (![NSThread isMainThread] || !pages) return;
    @autoreleasepool {
        [pages detach];
        if (g_fishHosts) [g_fishHosts removeObjectForKey:@(host)];
        // Fall back to any surviving window so menus keep routing.
        if (active == pages) {
            active = nil;
            if (g_fishHosts) {
                for (NSNumber *key in g_fishHosts.allKeys) {
                    active = g_fishHosts[key];
                    break;
                }
            }
        }
    }
}

// F12: the FishWindow extension surface. The first four back the Blood
// toolbar and diagnostics; the rest exist for tests/PageExtensions.m only.
// The FFI carries only u32/u64, so identifiers, badges and messages stay
// native and never cross the boundary.

// 0 = load started, 1 = no host, 2 = no fixture.
uint32_t fish_extension_load(uint64_t host, uint32_t persistent) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 1;
    active.extPersistent = persistent != 0;
    return [active loadExtensionFixture] ? 0 : 2;
}

// Bit 0 loaded, bit 1 popup requested, bit 2 action updated.
uint32_t fish_extension_state(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return (active.extContext.loaded ? 1u : 0u) | (active.extDelegate.popupRequests ? 2u : 0u) |
           (active.extDelegate.actionUpdated ? 4u : 0u);
}

uint32_t fish_extension_loading(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return (active.extLoading || active.extPendingLoads > 0) ? 1u : 0u;
}

// Performs the selected tab's action; returns whether a popup was requested
// (WebKit may deliver the request asynchronously, so poll the state bit).
uint32_t fish_extension_perform(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    FishExtensionTab *tab = active.extTabs[@(active.selected)];
    if (!tab || !active.extContext.loaded) return 0;
    [active.extContext performActionForTab:tab];
    return active.extDelegate.popupRequests ? 1 : 0;
}

// 1 = navigated the selected page, 0 = latched for the next ensured page,
// 2 = nothing loaded to navigate.
uint32_t fish_extension_options(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 2;
    return [active openExtensionOptions];
}

uint32_t fish_extension_count(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return (uint32_t)active.extContexts.count;
}

uint64_t fish_extension_name(uint64_t host, uint32_t index, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    if ((NSUInteger)index >= active.extNames.count) return 0;
    return fishCopyUTF8(active.extNames[(NSUInteger)index] ?: @"", dst, cap);
}

uint64_t fish_extension_icon(uint64_t host, uint32_t index, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !dst || cap < 32 * 32 * 4) return 0;
    if ((NSUInteger)index >= active.extIcons.count) return 0;
    NSData *rgba = active.extIcons[(NSUInteger)index];
    if (rgba.length != 32 * 32 * 4) return 0;
    memcpy(dst, rgba.bytes, 32 * 32 * 4);
    return 32 * 32 * 4;
}

uint64_t fish_extension_kind(uint64_t host, uint32_t index, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    if ((NSUInteger)index >= active.extKinds.count) return 0;
    return fishCopyUTF8(active.extKinds[(NSUInteger)index] ?: @"Extension", dst, cap);
}

uint32_t fish_extension_pinned(uint64_t host, uint32_t index) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return [active isExtensionPinnedAtIndex:(NSUInteger)index] ? 1 : 0;
}

void fish_extension_toggle_pin(uint64_t host, uint32_t index) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    [active toggleExtensionPinAtIndex:(NSUInteger)index];
}

uint32_t fish_extension_removable(uint64_t host, uint32_t index) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return [active isExtensionRemovableAtIndex:(NSUInteger)index] ? 1 : 0;
}

uint32_t fish_extension_remove(uint64_t host, uint32_t index) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    BOOL ok = [active removeExtensionAtIndex:(NSUInteger)index];
    if (ok) active.extRevision += 1;
    return ok ? 1 : 0;
}

uint64_t fish_extension_status(uint64_t host, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return fishCopyUTF8(active.extDiagnostic ?: @"", dst, cap);
}

uint32_t fish_extension_install_chrome(uint64_t host, const uint8_t *idBytes, uint64_t len) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !idBytes || !len) return 0;
    @autoreleasepool {
        NSString *eid = [[NSString alloc] initWithBytes:idBytes length:(NSUInteger)len encoding:NSUTF8StringEncoding];
        return [active installExtensionFromChrome:eid] ? 1 : 0;
    }
}

void fish_extension_install_store_prompt(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    [active installExtensionFromStorePrompt];
}

uint32_t fish_extension_perform_index(uint64_t host, uint32_t index) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    if ((NSUInteger)index >= active.extContexts.count) return 0;
    FishExtensionTab *tab = active.extTabs[@(active.selected)];
    WKWebExtensionContext *ctx = active.extContexts[(NSUInteger)index];
    if (active.extPopupBackdrop != nil && active.extPopupContext == ctx) {
        [active closeExtensionPopup];
        return 1;
    }
    if (!tab || !ctx.loaded) return 0;
    [ctx performActionForTab:tab];
    return active.extDelegate.popupRequests ? 1 : 0;
}

uint32_t fish_extension_options_index(uint64_t host, uint32_t index) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 2;
    if ((NSUInteger)index >= active.extContexts.count) return 2;
    WKWebExtensionContext *ctx = active.extContexts[(NSUInteger)index];
    NSURL *options = ctx.optionsPageURL;
    if (!options) return 2;
    FishPage *page = active.current;
    if (page) {
        active.extContext = ctx;
        if (page.extensionView) {
            page.intendedURL = options;
            [page loadRequest:[NSURLRequest requestWithURL:options]];
        } else {
            [active swapPage:active.selected toExtension:YES target:options];
        }
        return 1;
    }
    return 0;
}

void fish_extension_menu(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    [active showExtensionMenu];
}

uint32_t fish_extension_install_folder(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    [active installExtensionFromPanel];
    return 1;
}

uint32_t fish_extension_install_amo(uint64_t host, const uint8_t *guidBytes, uint64_t len) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !guidBytes || !len) return 0;
    @autoreleasepool {
        NSString *guid = [[NSString alloc] initWithBytes:guidBytes length:(NSUInteger)len encoding:NSUTF8StringEncoding];
        return [active installExtensionFromAMO:guid] ? 1 : 0;
    }
}

uint64_t fish_extension_version(uint64_t host, uint32_t index, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    if ((NSUInteger)index >= active.extVersions.count) return 0;
    return fishCopyUTF8(active.extVersions[(NSUInteger)index] ?: @"", dst, cap);
}

uint64_t fish_extension_store_key(uint64_t host, uint32_t index, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    if ((NSUInteger)index >= active.extStoreKeys.count) return 0;
    return fishCopyUTF8(active.extStoreKeys[(NSUInteger)index] ?: @"", dst, cap);
}

uint32_t fish_extension_check_updates(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    [active checkExtensionUpdates];
    return 1;
}

uint32_t fish_extension_update_state(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return active.extUpdateState;
}

uint32_t fish_extension_update_revision(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return active.extUpdateRevision;
}

uint64_t fish_extension_amo_feed(uint64_t host, uint32_t index, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    if ((NSUInteger)index >= active.extStoreKeys.count) return 0;
    NSString *key = active.extStoreKeys[(NSUInteger)index];
    NSString *feed = key.length ? active.extAmoFeeds[key] : nil;
    return feed.length ? fishCopyUTF8(feed, dst, cap) : 0;
}

uint64_t fish_extension_amo_error(uint64_t host, uint32_t index, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    if ((NSUInteger)index >= active.extStoreKeys.count) return 0;
    NSString *key = active.extStoreKeys[(NSUInteger)index];
    NSString *err = key.length ? active.extAmoErrors[key] : nil;
    return err.length ? fishCopyUTF8(err, dst, cap) : 0;
}

uint32_t fish_extension_download_update(uint64_t host, const uint8_t *keyBytes, uint64_t keyLen, const uint8_t *urlBytes, uint64_t urlLen) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !keyBytes || !keyLen || !urlBytes || !urlLen) return 0;
    @autoreleasepool {
        NSString *key = [[NSString alloc] initWithBytes:keyBytes length:(NSUInteger)keyLen encoding:NSUTF8StringEncoding];
        NSString *url = [[NSString alloc] initWithBytes:urlBytes length:(NSUInteger)urlLen encoding:NSUTF8StringEncoding];
        return [active downloadExtensionUpdate:key url:url] ? 1 : 0;
    }
}

uint32_t fish_extension_download_revision(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return active.extDownloadRevision;
}

uint64_t fish_extension_download_hash(uint64_t host, const uint8_t *keyBytes, uint64_t keyLen, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !keyBytes || !keyLen) return 0;
    @autoreleasepool {
        NSString *key = [[NSString alloc] initWithBytes:keyBytes length:(NSUInteger)keyLen encoding:NSUTF8StringEncoding];
        NSString *hash = key.length ? active.extDownloadHashes[key] : nil;
        return hash.length ? fishCopyUTF8(hash, dst, cap) : 0;
    }
}

uint64_t fish_extension_download_error(uint64_t host, const uint8_t *keyBytes, uint64_t keyLen, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !keyBytes || !keyLen) return 0;
    @autoreleasepool {
        NSString *key = [[NSString alloc] initWithBytes:keyBytes length:(NSUInteger)keyLen encoding:NSUTF8StringEncoding];
        NSString *err = key.length ? active.extDownloadErrors[key] : nil;
        return err.length ? fishCopyUTF8(err, dst, cap) : 0;
    }
}

uint32_t fish_extension_apply_update(uint64_t host, const uint8_t *keyBytes, uint64_t keyLen) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !keyBytes || !keyLen) return 0;
    @autoreleasepool {
        NSString *key = [[NSString alloc] initWithBytes:keyBytes length:(NSUInteger)keyLen encoding:NSUTF8StringEncoding];
        return [active applyExtensionUpdate:key] ? 1 : 0;
    }
}

void fish_extension_discard_update(uint64_t host, const uint8_t *keyBytes, uint64_t keyLen) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !keyBytes || !keyLen) return;
    @autoreleasepool {
        NSString *key = [[NSString alloc] initWithBytes:keyBytes length:(NSUInteger)keyLen encoding:NSUTF8StringEncoding];
        [active discardExtensionUpdate:key];
    }
}

uint32_t fish_adblock_fetch_lists(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return [active fetchAdblockLists] ? 1 : 0;
}

uint64_t fish_adblock_feed_status(uint64_t host, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return fishCopyUTF8(active.adblockFeedStatus ?: @"Curated v1", dst, cap);
}

// F21: installs the compiled $removeparam navigation rules.
void fish_set_nav_rules(uint64_t host, const uint8_t *json, uint64_t len) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    @autoreleasepool {
        NSString *raw = (json && len)
            ? [[NSString alloc] initWithBytes:json length:(NSUInteger)len encoding:NSUTF8StringEncoding]
            : nil;
        active.navRuleEngine = raw.length ? [FishNavRuleEngine engineWithJSON:raw] : nil;
    }
}

// F21: the last rule-compile diagnostic, for the settings readout.
uint64_t fish_rule_diagnostic(uint64_t host, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return fishCopyUTF8(active.rules.diagnostic ?: @"", dst, cap);
}

uint32_t fish_userscript_count(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return (uint32_t)active.userscripts.count;
}

uint32_t fish_userscript_reload(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    [active loadUserscripts];
    return (uint32_t)active.userscripts.count;
}

uint64_t fish_host_favicon(uint64_t host, const uint8_t *hostBytes, uint64_t len, uint8_t *dst, uint64_t cap) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !hostBytes || !len || !dst || !cap) return 0;
    @autoreleasepool {
        NSString *h = [[NSString alloc] initWithBytes:hostBytes length:(NSUInteger)len encoding:NSUTF8StringEncoding];
        if (!h.length) return 0;
        NSData *fav = [active cachedFaviconForHost:h];
        if (!fav.length) return 0;
        uint64_t n = (uint64_t)fav.length < cap ? (uint64_t)fav.length : cap;
        memcpy(dst, fav.bytes, (size_t)n);
        return n;
    }
}

// Newline-joined URLs of the tabs a window restored asleep; each host whose
// favicon is not cached yet gets an off-main prefetch (see
// -[FishPages prefetchFaviconForURLString:]).
void fish_favicon_prefetch(uint64_t host, const uint8_t *bytes, uint64_t len) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !bytes || !len) return;
    NSString *payload = [[NSString alloc] initWithBytes:bytes length:(NSUInteger)len encoding:NSUTF8StringEncoding];
    for (NSString *raw in [payload componentsSeparatedByString:@"\n"]) {
        NSString *urlStr = [raw stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
        if (!urlStr.length) continue;
        [active prefetchFaviconForURLString:urlStr];
    }
}

void fish_toggle_inspector(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    [active toggleInspector:nil];
}

uint64_t fish_support_dir(uint8_t *dst, uint64_t cap) {
    if (!dst || !cap) return 0;
    @autoreleasepool {
        return fishCopyUTF8(fishSupportDirPath() ?: @"", dst, cap);
    }
}

uint32_t fish_is_dev_profile(void) {
    @autoreleasepool {
        return fishIsDevProfile() ? 1u : 0u;
    }
}

// --- probe helpers (not part of the Blood extern service) ---------------

uint32_t fish_extension_tabs(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return (uint32_t)active.extTabs.count;
}

uint32_t fish_extension_loads(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return active.extLoads;
}

uint32_t fish_extension_opened_tabs(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return 0;
    return (uint32_t)active.extDelegate.openedTabs.count;
}

const char *fish_extension_identifier(uint64_t host) {
    static char buffer[96];
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || !active.extIdentifier.length) return "";
    snprintf(buffer, sizeof(buffer), "%s", active.extIdentifier.UTF8String ?: "");
    return buffer;
}

WKWebView *fish_extension_page(uint64_t host, uint32_t slot) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active || slot >= active.orderList.count) return nil;
    return active.pages[@([active identityAtSlot:slot])];
}

WKWebView *fish_extension_popup(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return nil;
    FishExtensionTab *tab = active.extTabs[@(active.selected)];
    if (!tab) return nil;
    return [active.extContext actionForTab:tab].popupWebView;
}

void fish_extension_unload(uint64_t host) {
    FishPages *active = fishPagesFor(host);
    if (![NSThread isMainThread] || !active) return;
    @autoreleasepool {
        [active retireExtension];
        [active loadPendingInitialURLs];
    }
}
