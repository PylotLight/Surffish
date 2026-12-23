#import "BrambleKeys.h"

#import <LocalAuthentication/LAContext.h>
#import <Security/Security.h>

@implementation FishBrambleKeyEntry
@end

NSString *FishBrambleChannel(void) {
    return @"com.pylotlight.surffish.touchid";
}

static NSString *const kFishBrambleService = @"com.pylotlight.surffish.bramble.v1";

@implementation FishBrambleKeychainStore

- (NSDictionary *)queryId:(NSString *)identifier {
    return @{(id)kSecClass: (id)kSecClassGenericPassword,
             (id)kSecAttrService: kFishBrambleService,
             (id)kSecAttrAccount: identifier};
}

- (BOOL)saveId:(NSString *)identifier secret:(NSData *)secret error:(NSError **)error {
    NSMutableDictionary *attrs = [[self queryId:identifier] mutableCopy];
    attrs[(id)kSecValueData] = secret;
    attrs[(id)kSecAttrAccessible] = (id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly;
    OSStatus status = SecItemAdd((__bridge CFDictionaryRef)attrs, NULL);
    if (status == errSecDuplicateItem) {
        status = SecItemUpdate((__bridge CFDictionaryRef)[self queryId:identifier],
                               (__bridge CFDictionaryRef)(@{(id)kSecValueData: secret}));
    }
    if (status != errSecSuccess) {
        if (error) {
            *error = [NSError errorWithDomain:@"FishBrambleKeys" code:(NSInteger)status
                                     userInfo:nil];
        }
        return NO;
    }
    return YES;
}

- (NSData *)loadId:(NSString *)identifier {
    NSMutableDictionary *attrs = [[self queryId:identifier] mutableCopy];
    attrs[(id)kSecReturnData] = @YES;
    attrs[(id)kSecMatchLimit] = (id)kSecMatchLimitOne;
    CFTypeRef result = NULL;
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)attrs, &result);
    if (status != errSecSuccess) return nil;
    NSData *data = (__bridge NSData *)result;
    CFRelease(result);
    return data.length == 32 ? data : nil;
}

- (BOOL)containsId:(NSString *)identifier {
    NSMutableDictionary *attrs = [[self queryId:identifier] mutableCopy];
    attrs[(id)kSecReturnAttributes] = @YES;
    attrs[(id)kSecMatchLimit] = (id)kSecMatchLimitOne;
    CFTypeRef result = NULL;
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)attrs, &result);
    if (result) CFRelease(result);
    return status == errSecSuccess;
}

@end

static NSData *fishRandomBytes(NSUInteger count) {
    NSMutableData *data = [NSMutableData dataWithLength:count];
    arc4random_buf(data.mutableBytes, count);
    return data;
}

@implementation FishBrambleKeys

- (instancetype)init {
    if ((self = [super init])) {
        _store = [FishBrambleKeychainStore new];
    }
    return self;
}

+ (nullable NSData *)decoded:(id)value size:(NSUInteger)size {
    if (![value isKindOfClass:NSString.class]) return nil;
    NSString *string = value;
    if (string.length > 64) return nil;
    NSData *data = [[NSData alloc] initWithBase64EncodedString:string options:0];
    return data.length == size ? data : nil;
}

+ (NSString *)accountId:(NSString *)identifier salt:(NSString *)salt {
    return [NSString stringWithFormat:@"%@.%@.%@", kFishBrambleService, identifier, salt];
}

- (void)gate:(NSString *)reason done:(void (^)(BOOL allowed))done {
    if (self.authorize) {
        self.authorize(reason, done);
        return;
    }
    LAContext *context = [LAContext new];
    NSError *policyError = nil;
    if (![context canEvaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics
                              error:&policyError]) {
        done(NO);
        return;
    }
    [context evaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics
          localizedReason:reason
                    reply:^(BOOL success, NSError *error) {
                        done(success);
                    }];
}

- (void)handle:(NSDictionary *)message
    completionHandler:(void (^)(NSDictionary *reply))completion {
    NSData *prefix = [NSData dataWithBytes:"SFT1" length:4];
    id rawValue = message[@"entries"];
    if (![rawValue isKindOfClass:NSArray.class]) {
        completion(@{@"error": @"Invalid Bramble key request."});
        return;
    }
    NSArray *rawEntries = rawValue;
    if (rawEntries.count == 0 || rawEntries.count > 8) {
        completion(@{@"error": @"Invalid Bramble key request."});
        return;
    }
    NSString *operation = [message[@"operation"] isKindOfClass:NSString.class]
                               ? message[@"operation"] : nil;
    const BOOL enrolling = [operation isEqualToString:@"enroll"];
    const BOOL opening = [operation isEqualToString:@"open"];
    if (!enrolling && !opening) {
        completion(@{@"error": @"Invalid Bramble key request."});
        return;
    }
    if (enrolling && rawEntries.count != 1) {
        completion(@{@"error": @"Invalid Bramble key request."});
        return;
    }
    NSMutableArray<FishBrambleKeyEntry *> *entries = [NSMutableArray array];
    for (id raw in rawEntries) {
        if (![raw isKindOfClass:NSDictionary.class]) {
            completion(@{@"error": @"Invalid Bramble key request."});
            return;
        }
        NSData *salt = [[self class] decoded:raw[@"salt"] size:32];
        if (!salt) {
            completion(@{@"error": @"Invalid Bramble slot."});
            return;
        }
        NSString *identifier = [raw[@"id"] isKindOfClass:NSString.class] ? raw[@"id"] : @"";
        if (enrolling) {
            if (identifier.length) {
                completion(@{@"error": @"Invalid Bramble key identifier."});
                return;
            }
        } else {
            NSData *identifierData = [[self class] decoded:identifier size:36];
            if (!identifierData ||
                ![[identifierData subdataWithRange:NSMakeRange(0, 4)] isEqualToData:prefix]) {
                completion(@{@"error": @"Invalid Bramble key identifier."});
                return;
            }
        }
        FishBrambleKeyEntry *entry = [FishBrambleKeyEntry new];
        entry.identifier = identifier;
        entry.salt = [salt base64EncodedStringWithOptions:0];
        [entries addObject:entry];
    }

    NSString *reason = enrolling
        ? @"Add a local Touch ID key for Bramble in Surffish"
        : @"Unlock Bramble in Surffish";
    __weak FishBrambleKeys *weakSelf = self;
    if (enrolling) {
        [self gate:reason done:^(BOOL allowed) {
            FishBrambleKeys *owner = weakSelf;
            if (!owner) return;
            dispatch_async(dispatch_get_main_queue(), ^{
                NSMutableData *keyID = [prefix mutableCopy];
                [keyID appendData:fishRandomBytes(32)];
                NSData *secret = fishRandomBytes(32);
                NSString *account = [FishBrambleKeys accountId:[keyID base64EncodedStringWithOptions:0]
                                                           salt:entries[0].salt];
                NSError *saveError = nil;
                if (!allowed || ![owner.store saveId:account secret:secret error:&saveError]) {
                    completion(@{@"error": @"Touch ID was cancelled or unavailable. Use your master password."});
                    return;
                }
                completion(@{@"id": [keyID base64EncodedStringWithOptions:0],
                             @"value": [secret base64EncodedStringWithOptions:0]});
            });
        }];
        return;
    }
    // Open: find the first stored secret before spending the gate, exactly
    // like the Swift port — a missing key must not raise the sheet.
    FishBrambleKeyEntry *match = nil;
    NSData *matchSecret = nil;
    for (FishBrambleKeyEntry *entry in entries) {
        NSString *account = [FishBrambleKeys accountId:entry.identifier salt:entry.salt];
        if (![self.store containsId:account]) continue;
        NSData *secret = [self.store loadId:account];
        if (secret.length != 32) continue;
        match = entry;
        matchSecret = secret;
        break;
    }
    if (!match) {
        completion(@{@"error": @"No matching local key available. Use your master password."});
        return;
    }
    [self gate:reason done:^(BOOL allowed) {
        FishBrambleKeys *owner = weakSelf;
        if (!owner) return;
        dispatch_async(dispatch_get_main_queue(), ^{
            if (!allowed) {
                completion(@{@"error": @"Touch ID was cancelled or unavailable. Use your master password."});
                return;
            }
            completion(@{@"id": match.identifier, @"value": [matchSecret base64EncodedStringWithOptions:0]});
        });
    }];
}

@end
