// Exercise the real restore queue and disk cache without a window or server.
#import <AppKit/AppKit.h>
#include "mac/ui_types.h"

void *blood_mac_nswindow(uint64_t host) { return NULL; }
uint64_t blood_ui_set_glass(uint64_t host, const GlassKnobs *knobs, uint64_t count) { return 0; }
uint64_t blood_ui_post_event(uint64_t host, uint64_t kind, uint64_t mods, int64_t a, int64_t b) { return 0; }

@interface FishPages : NSObject
@property(nonatomic, readonly) NSUInteger faviconPrefetchInFlight;
@property(nonatomic, readonly) dispatch_queue_t faviconIOQueue;
- (NSData *)cachedFaviconForHost:(NSString *)host;
- (void)prefetchFaviconForURLString:(NSString *)url;
@end

static int requests;
@interface IconProtocol : NSURLProtocol
@end
@implementation IconProtocol
+ (BOOL)canInitWithRequest:(NSURLRequest *)request { return [request.URL.host hasSuffix:@".test"]; }
+ (NSURLRequest *)canonicalRequestForRequest:(NSURLRequest *)request { return request; }
- (void)stopLoading {}
- (void)startLoading {
    @synchronized (IconProtocol.class) { requests++; }
    NSURL *url = self.request.URL;
    NSString *mime = @"text/html";
    NSString *body = @"";
    if ([url.host isEqual:@"apple.test"]) {
        body = @"<link rel='apple-touch-icon' href='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='>";
    } else if ([url.path isEqual:@"/icon.svg"]) {
        mime = @"image/svg+xml";
        body = @"<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32'><rect width='32' height='32' fill='red'/></svg>";
    } else if ([url.host isEqual:@"svg.test"] && [url.path isEqual:@"/"]) {
        body = @"<link rel='icon' href='/icon.svg'>";
    }
    NSData *data = [body dataUsingEncoding:NSUTF8StringEncoding];
    NSURLResponse *response = [[NSURLResponse alloc] initWithURL:url MIMEType:mime expectedContentLength:data.length textEncodingName:nil];
    [self.client URLProtocol:self didReceiveResponse:response cacheStoragePolicy:NSURLCacheStorageNotAllowed];
    [self.client URLProtocol:self didLoadData:data];
    [self.client URLProtocolDidFinishLoading:self];
}
@end

@interface ProbePages : FishPages
@property(nonatomic, strong) NSURLSession *faviconURLSession;
@end
@implementation ProbePages
@end

int main(void) {
    @autoreleasepool {
        assert(getenv("FISHKIT_SUPPORT_DIR"));
        NSURLSessionConfiguration *config = NSURLSessionConfiguration.ephemeralSessionConfiguration;
        config.protocolClasses = @[IconProtocol.class];
        ProbePages *pages = [ProbePages new];
        pages.faviconURLSession = [NSURLSession sessionWithConfiguration:config];
        assert(![pages cachedFaviconForHost:@"www.APPLE.test."]);
        [pages prefetchFaviconForURLString:@"https://apple.test/"];
        [pages prefetchFaviconForURLString:@"https://apple.test/duplicate"];
        [pages prefetchFaviconForURLString:@"https://missing.test/"];
        [pages prefetchFaviconForURLString:@"https://svg.test/"];
        assert(pages.faviconPrefetchInFlight == 2);
        NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:6];
        while (pages.faviconPrefetchInFlight && deadline.timeIntervalSinceNow > 0) {
            [[NSRunLoop mainRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
        }
        assert(!pages.faviconPrefetchInFlight);
        assert([pages cachedFaviconForHost:@"apple.test"].length == 4096);
        assert([pages cachedFaviconForHost:@"svg.test"].length == 4096);
        assert(![pages cachedFaviconForHost:@"missing.test"]);
        [pages prefetchFaviconForURLString:@"https://missing.test/"];
        assert(!pages.faviconPrefetchInFlight);
        dispatch_sync(pages.faviconIOQueue, ^{});
        FishPages *restored = [FishPages new];
        [restored prefetchFaviconForURLString:@"https://www.apple.test/"];
        assert(!restored.faviconPrefetchInFlight);
        assert([[restored cachedFaviconForHost:@"apple.test"] isEqualToData:[pages cachedFaviconForHost:@"apple.test"]]);
        assert(requests == 5); // Three documents, one SVG and one missing /favicon.ico.
        puts("Passed favicon restore, deduplication, fallback and disk cache probe");
    }
}
