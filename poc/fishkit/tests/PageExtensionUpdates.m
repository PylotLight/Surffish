// Headless extension update probe. Compiles the real native adapter
// (window/PageHost.m) with stubbed Blood ui seams, points the AMO feed at a
// loopback fixture server, and drives the update surface through its C
// functions: installed metadata, feed check (success + offline/error),
// download, SHA-256 hash, replace, metadata write, reload and discard.
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#include "mac/ui_types.h"

uint32_t fish_attach(uint64_t host);
void fish_detach(uint64_t host);
uint32_t fish_extension_load(uint64_t host, uint32_t persistent);
uint32_t fish_extension_state(uint64_t host);
uint32_t fish_extension_count(uint64_t host);
uint64_t fish_extension_name(uint64_t host, uint32_t index, uint8_t *dst, uint64_t cap);
uint64_t fish_extension_version(uint64_t host, uint32_t index, uint8_t *dst, uint64_t cap);
uint64_t fish_extension_store_key(uint64_t host, uint32_t index, uint8_t *dst, uint64_t cap);
uint32_t fish_extension_check_updates(uint64_t host);
uint32_t fish_extension_update_state(uint64_t host);
uint32_t fish_extension_update_revision(uint64_t host);
uint64_t fish_extension_amo_feed(uint64_t host, uint32_t index, uint8_t *dst, uint64_t cap);
uint64_t fish_extension_amo_error(uint64_t host, uint32_t index, uint8_t *dst, uint64_t cap);
uint32_t fish_extension_download_update(uint64_t host, const uint8_t *key, uint64_t keyLen,
                                        const uint8_t *url, uint64_t urlLen);
uint32_t fish_extension_download_revision(uint64_t host);
uint64_t fish_extension_download_hash(uint64_t host, const uint8_t *key, uint64_t keyLen,
                                      uint8_t *dst, uint64_t cap);
uint64_t fish_extension_download_error(uint64_t host, const uint8_t *key, uint64_t keyLen,
                                       uint8_t *dst, uint64_t cap);
uint32_t fish_extension_apply_update(uint64_t host, const uint8_t *key, uint64_t keyLen);
void fish_extension_discard_update(uint64_t host, const uint8_t *key, uint64_t keyLen);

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

static NSString *readString(uint64_t (*fn)(uint64_t, uint32_t, uint8_t *, uint64_t),
                            uint64_t host, uint32_t index) {
    uint8_t buf[4096];
    memset(buf, 0, sizeof(buf));
    uint64_t n = fn(host, index, buf, sizeof(buf));
    if (n == 0 || n >= sizeof(buf)) return @"";
    return [[NSString alloc] initWithBytes:buf length:(NSUInteger)n encoding:NSUTF8StringEncoding] ?: @"";
}

static NSString *readKeyString(uint64_t (*fn)(uint64_t, const uint8_t *, uint64_t, uint8_t *, uint64_t),
                               uint64_t host, NSString *key) {
    uint8_t buf[4096];
    memset(buf, 0, sizeof(buf));
    const char *raw = key.UTF8String;
    uint64_t n = fn(host, (const uint8_t *)raw, strlen(raw), buf, sizeof(buf));
    if (n == 0 || n >= sizeof(buf)) return @"";
    return [[NSString alloc] initWithBytes:buf length:(NSUInteger)n encoding:NSUTF8StringEncoding] ?: @"";
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc < 5) {
            printf("Usage: check-extension-updates API_BASE EXPECTED_SHA256 THIRD_SHA256 SUPPORT_DIR\n");
            return 2;
        }
        NSString *apiBase = [NSString stringWithUTF8String:argv[1]];
        NSString *expectedHash = [NSString stringWithUTF8String:argv[2]];
        NSString *thirdHash = [NSString stringWithUTF8String:argv[3]];
        NSString *supportDir = [NSString stringWithUTF8String:argv[4]];
        setenv("FISHKIT_SUPPORT_DIR", supportDir.UTF8String, 1);
        setenv("FISHKIT_EXTENSION_DISCOVERY", "1", 1);
        setenv("FISHKIT_AMO_API_BASE", apiBase.UTF8String, 1);

        probeWindow = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 800, 480)
                                                  styleMask:NSWindowStyleMaskTitled
                                                    backing:NSBackingStoreBuffered
                                                      defer:YES];
        CHECK(fish_attach(1) == 1, 1);
        CHECK(fish_extension_load(1, 0) == 0, 2);
        CHECK(settle(30, ^BOOL { return fish_extension_count(1) == 3u && (fish_extension_state(1) & 1u) != 0; }), 3);

        uint32_t brambleIndex = 0u;
        uint32_t otherIndex = 0u;
        uint32_t thirdIndex = 0u;
        for (uint32_t i = 0; i < fish_extension_count(1); i++) {
            NSString *key = readString(fish_extension_store_key, 1, i);
            if ([key isEqualToString:@"amo:firefox@bramble.app"]) brambleIndex = i;
            if ([key isEqualToString:@"amo:other@example.com"]) otherIndex = i;
            if ([key isEqualToString:@"amo:third@example.com"]) thirdIndex = i;
        }
        CHECK(readString(fish_extension_store_key, 1, brambleIndex).length > 0, 4);
        CHECK([readString(fish_extension_store_key, 1, brambleIndex) isEqualToString:@"amo:firefox@bramble.app"], 5);
        CHECK([readString(fish_extension_version, 1, brambleIndex) isEqualToString:@"1.48.1"], 6);
        CHECK([readString(fish_extension_store_key, 1, otherIndex) isEqualToString:@"amo:other@example.com"], 7);
        CHECK([readString(fish_extension_version, 1, otherIndex) isEqualToString:@"1.0.0"], 8);
        CHECK([readString(fish_extension_store_key, 1, thirdIndex) isEqualToString:@"amo:third@example.com"], 30);
        CHECK([readString(fish_extension_version, 1, thirdIndex) isEqualToString:@"1.0.0"], 31);

        // Check: Bramble's feed succeeds; the other extension's feed returns 500.
        uint32_t rev = fish_extension_update_revision(1);
        CHECK(fish_extension_check_updates(1) == 1, 9);
        CHECK(settle(30, ^BOOL {
            return fish_extension_update_revision(1) != rev && fish_extension_update_state(1) == 2u;
        }), 10);
        NSString *feed = readString(fish_extension_amo_feed, 1, brambleIndex);
        CHECK([feed containsString:@"1.49.0"], 11);
        CHECK([feed containsString:expectedHash], 12);
        CHECK([feed containsString:@"/downloads/bramble-1.49.0.xpi"], 13);
        CHECK(readString(fish_extension_amo_error, 1, otherIndex).length > 0, 14);
        NSString *thirdFeed = readString(fish_extension_amo_feed, 1, thirdIndex);
        CHECK([thirdFeed containsString:@"2.0.0"], 32);
        CHECK([thirdFeed containsString:thirdHash], 33);

        // Download: the native side computes the SHA-256 of the XPI.
        NSURLComponents *apiParts = [NSURLComponents componentsWithString:apiBase];
        NSString *origin = [NSString stringWithFormat:@"%@://%@:%@", apiParts.scheme, apiParts.host, apiParts.port];
        NSString *downloadURL = [origin stringByAppendingString:@"/downloads/bramble-1.49.0.xpi"];
        const char *keyRaw = "amo:firefox@bramble.app";
        uint32_t dlRev = fish_extension_download_revision(1);
        CHECK(fish_extension_download_update(1, (const uint8_t *)keyRaw, strlen(keyRaw),
                                             (const uint8_t *)downloadURL.UTF8String,
                                             strlen(downloadURL.UTF8String)) == 1, 15);
        CHECK(settle(30, ^BOOL { return fish_extension_download_revision(1) != dlRev; }), 16);
        NSString *hash = readKeyString(fish_extension_download_hash, 1, @"amo:firefox@bramble.app");
        CHECK([hash isEqualToString:expectedHash], 17);
        CHECK(readKeyString(fish_extension_download_error, 1, @"amo:firefox@bramble.app").length == 0, 18);

        // Apply: replace the installed folder, write metadata, reload.
        uint32_t extRev = 0u;
        (void)extRev;
        CHECK(fish_extension_apply_update(1, (const uint8_t *)keyRaw, strlen(keyRaw)) == 1, 19);
        CHECK(settle(30, ^BOOL {
            return fish_extension_count(1) == 3u &&
                   (fish_extension_state(1) & 1u) != 0 &&
                   [readString(fish_extension_version, 1, brambleIndex) isEqualToString:@"1.49.0"];
        }), 20);
        NSString *installedDir = [supportDir stringByAppendingPathComponent:@"Extensions/bramble"];
        NSData *manifestData = [NSData dataWithContentsOfFile:[installedDir stringByAppendingPathComponent:@"manifest.json"]];
        NSDictionary *manifest = manifestData.length ? [NSJSONSerialization JSONObjectWithData:manifestData options:0 error:nil] : nil;
        CHECK([manifest isKindOfClass:NSDictionary.class] && [manifest[@"version"] isEqualToString:@"1.49.0"], 21);
        NSData *metaData = [NSData dataWithContentsOfFile:[installedDir stringByAppendingPathComponent:@".surffish-store.json"]];
        NSDictionary *meta = metaData.length ? [NSJSONSerialization JSONObjectWithData:metaData options:0 error:nil] : nil;
        CHECK([meta isKindOfClass:NSDictionary.class], 22);
        CHECK([meta[@"store_key"] isEqualToString:@"amo:firefox@bramble.app"], 23);
        CHECK([meta[@"sha256"] isEqualToString:expectedHash], 24);

        // Feeds survive the reload so a queued second update can still apply.
        NSString *thirdFeedAfter = readString(fish_extension_amo_feed, 1, thirdIndex);
        CHECK([thirdFeedAfter containsString:@"2.0.0"], 34);
        NSString *thirdURL = [origin stringByAppendingString:@"/downloads/third-2.0.0.xpi"];
        const char *thirdKeyRaw = "amo:third@example.com";
        dlRev = fish_extension_download_revision(1);
        CHECK(fish_extension_download_update(1, (const uint8_t *)thirdKeyRaw, strlen(thirdKeyRaw),
                                             (const uint8_t *)thirdURL.UTF8String,
                                             strlen(thirdURL.UTF8String)) == 1, 35);
        CHECK(settle(30, ^BOOL { return fish_extension_download_revision(1) != dlRev; }), 36);
        CHECK([readKeyString(fish_extension_download_hash, 1, @"amo:third@example.com") isEqualToString:thirdHash], 37);
        CHECK(fish_extension_apply_update(1, (const uint8_t *)thirdKeyRaw, strlen(thirdKeyRaw)) == 1, 38);
        CHECK(settle(30, ^BOOL {
            return fish_extension_count(1) == 3u &&
                   (fish_extension_state(1) & 1u) != 0 &&
                   [readString(fish_extension_version, 1, thirdIndex) isEqualToString:@"2.0.0"];
        }), 39);
        NSData *thirdMetaData = [NSData dataWithContentsOfFile:
            [supportDir stringByAppendingPathComponent:@"Extensions/third/.surffish-store.json"]];
        NSDictionary *thirdMeta = thirdMetaData.length ? [NSJSONSerialization JSONObjectWithData:thirdMetaData options:0 error:nil] : nil;
        CHECK([thirdMeta isKindOfClass:NSDictionary.class] && [thirdMeta[@"sha256"] isEqualToString:thirdHash], 40);

        // Download error: a missing package reports an error instead of hanging.
        NSString *missingURL = [origin stringByAppendingString:@"/downloads/missing.xpi"];
        dlRev = fish_extension_download_revision(1);
        CHECK(fish_extension_download_update(1, (const uint8_t *)keyRaw, strlen(keyRaw),
                                             (const uint8_t *)missingURL.UTF8String,
                                             strlen(missingURL.UTF8String)) == 1, 25);
        CHECK(settle(30, ^BOOL { return fish_extension_download_revision(1) != dlRev; }), 26);
        CHECK(readKeyString(fish_extension_download_error, 1, @"amo:firefox@bramble.app").length > 0, 27);

        // Discard clears the staged download state.
        fish_extension_discard_update(1, (const uint8_t *)keyRaw, strlen(keyRaw));
        CHECK(readKeyString(fish_extension_download_hash, 1, @"amo:firefox@bramble.app").length == 0, 28);
        CHECK(readKeyString(fish_extension_download_error, 1, @"amo:firefox@bramble.app").length == 0, 29);

        fish_detach(1);
        printf("Passed extension update check, download, SHA-256 hash, replace, metadata and reload\n");
        return 0;
    }
}
