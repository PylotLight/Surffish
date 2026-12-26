// Scratch probe: run the shipping (non-injected) open path of FishBrambleKeys
// against the real store, with the keychain slots dumped from `security dump-keychain`.
// Usage: probe_bramble_open <account> [<account> ...]
#import "BrambleKeys.h"
#import <Foundation/Foundation.h>

int main(int argc, char **argv) {
    @autoreleasepool {
        if (argc > 1 && strcmp(argv[1], "--load") == 0) {
            // Store-only probe: read each account straight from the default
            // file store (with legacy Keychain migration), no biometric gate.
            id<FishBrambleSecretStore> store = [FishBrambleFileStore new];
            for (int i = 2; i < argc; i++) {
                NSString *account = [NSString stringWithUTF8String:argv[i]];
                NSData *data = [store loadId:account];
                printf("loadId %s -> %lu bytes\n", account.UTF8String,
                       (unsigned long)data.length);
            }
            return 0;
        }
        NSMutableArray *entries = [NSMutableArray array];
        NSString *prefix = @"com.pylotlight.surffish.bramble.v1.";
        NSString *operation = @"open";
        int first = 1;
        if (argc > 1 && strcmp(argv[1], "enroll") == 0) {
            operation = @"enroll";
            first = 3;
            [entries addObject:@{@"id": @"", @"salt": [NSString stringWithUTF8String:argv[2]]}];
        }
        for (int i = first; i < argc; i++) {
            NSString *account = [NSString stringWithUTF8String:argv[i]];
            // account = <service>.<id b64>.<salt b64>; base64 never contains "."
            NSRange dot = [account rangeOfString:@"." options:0
                                           range:NSMakeRange(prefix.length, account.length - prefix.length)];
            NSString *idB64 = [account substringWithRange:NSMakeRange(prefix.length, dot.location - prefix.length)];
            NSString *saltB64 =
                [account substringWithRange:NSMakeRange(dot.location + 1, account.length - dot.location - 1)];
            [entries addObject:@{@"id": idB64, @"salt": saltB64}];
        }
        FishBrambleKeys *keys = [FishBrambleKeys new];
        __block NSDictionary *reply = nil;
        [keys handle:@{@"operation": operation, @"entries": entries}
     completionHandler:^(NSDictionary *r) {
         reply = r;
     }];
        // finish() hops to the main queue; pump the main run loop until it lands.
        NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:20];
        while (!reply && [deadline timeIntervalSinceNow] > 0) {
            CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.05, false);
        }
        printf("reply: %s\n", reply.debugDescription.UTF8String);
    }
    return 0;
}