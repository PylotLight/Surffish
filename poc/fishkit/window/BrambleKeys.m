#import "BrambleKeys.h"

#import <LocalAuthentication/LocalAuthentication.h>
#import <Security/Security.h>

@implementation FishBrambleKeyEntry
@end

NSString *FishBrambleChannel(void) {
    return @"com.pylotlight.surffish.touchid";
}

static NSString *const kFishBrambleService = @"com.pylotlight.surffish.bramble.v1";

static void fishLogError(NSString *step, NSError *error) {
    if (!error) return;
    fprintf(stderr, "[bramble-touch-id] %s failed: %s (%ld): %s\n",
            step.UTF8String,
            error.domain.UTF8String ?: "unknown",
            (long)error.code,
            error.localizedDescription.UTF8String ?: "");
}

static BOOL fishIsMissingEntitlement(NSError *error) {
    while (error) {
        if (error.code == errSecMissingEntitlement) {
            return YES;
        }
        id underlying = error.userInfo[NSUnderlyingErrorKey];
        error = [underlying isKindOfClass:NSError.class] ? underlying : nil;
    }
    return NO;
}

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
        fprintf(stderr, "[bramble-touch-id] keychain save failed: OSStatus %d\n", (int)status);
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
    if (status != errSecSuccess) {
        fprintf(stderr, "[bramble-touch-id] keychain read failed: OSStatus %d\n", (int)status);
        if (result) CFRelease(result);
        return nil;
    }
    NSData *data = CFBridgingRelease(result);
    return ([data isKindOfClass:NSData.class] && data.length == 32) ? data : nil;
}

- (BOOL)containsId:(NSString *)identifier {
    NSMutableDictionary *attrs = [[self queryId:identifier] mutableCopy];
    attrs[(id)kSecReturnAttributes] = @YES;
    attrs[(id)kSecMatchLimit] = (id)kSecMatchLimitOne;
    CFTypeRef result = NULL;
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)attrs, &result);
    if (result) CFRelease(result);
    if (status != errSecSuccess && status != errSecItemNotFound) {
        fprintf(stderr, "[bramble-touch-id] keychain lookup failed: OSStatus %d\n", (int)status);
    }
    return status == errSecSuccess;
}

@end

static NSData *fishRandomBytes(NSUInteger count) {
    NSMutableData *data = [NSMutableData dataWithLength:count];
    arc4random_buf(data.mutableBytes, count);
    return data;
}

static void fishAuthorizeWithBiometrics(NSString *reason, void (^done)(BOOL allowed)) {
    LAContext *context = [LAContext new];
    NSError *policyError = nil;
    if (![context canEvaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics
                              error:&policyError]) {
        fishLogError(@"canEvaluatePolicy", policyError);
        done(NO);
        return;
    }
    [context evaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics
          localizedReason:reason
                    reply:^(BOOL success, NSError *error) {
                        if (!success || error) {
                            fishLogError(@"evaluatePolicy", error);
                        }
                        done(success && !error);
                    }];
}

static void fishOpenRight(LAPersistedRight *right,
                          NSString *keyID,
                          BOOL enrolling,
                          void (^finish)(NSDictionary *reply)) {
    NSString *reason = enrolling
        ? @"Add a local Touch ID key for Bramble in Surffish"
        : @"Unlock Bramble in Surffish";
    [right authorizeWithLocalizedReason:reason completion:^(NSError *error) {
        if (error) {
            fishLogError(enrolling ? @"enroll authorize" : @"open authorize", error);
            if (enrolling) {
                [LARightStore.sharedStore removeRight:right completion:^(NSError *ignored) {
                    (void)ignored;
                }];
            }
            finish(@{@"error": @"Touch ID was cancelled or unavailable. Use your master password."});
            return;
        }
        [right.secret loadDataWithCompletion:^(NSData *value, NSError *readError) {
            [right deauthorizeWithCompletion:^{}];
            if (readError || value.length != 32) {
                if (readError) {
                    fishLogError(@"load secret", readError);
                } else {
                    fprintf(stderr, "[bramble-touch-id] load secret failed: unexpected length %lu\n",
                            (unsigned long)value.length);
                }
                if (enrolling) {
                    [LARightStore.sharedStore removeRight:right completion:^(NSError *ignored) {
                        (void)ignored;
                    }];
                }
                finish(@{@"error": @"Unable to read the local key. Use your master password."});
                return;
            }
            finish(@{@"id": keyID, @"value": [value base64EncodedStringWithOptions:0]});
        }];
    }];
}

static void fishOpenKeychainFallback(id<FishBrambleSecretStore> store,
                                     NSString *account,
                                     NSString *keyID,
                                     NSData *newSecret,
                                     void (^finish)(NSDictionary *reply)) {
    const BOOL enrolling = newSecret != nil;
    NSString *reason = enrolling
        ? @"Add a local Touch ID key for Bramble in Surffish"
        : @"Unlock Bramble in Surffish";
    fishAuthorizeWithBiometrics(reason, ^(BOOL allowed) {
        if (!allowed) {
            finish(@{@"error": @"Touch ID was cancelled or unavailable. Use your master password."});
            return;
        }
        NSData *value = nil;
        if (enrolling) {
            NSError *saveError = nil;
            if (![store saveId:account secret:newSecret error:&saveError]) {
                finish(@{@"error": @"macOS could not save a local key in Keychain. Use your master password."});
                return;
            }
            value = newSecret;
        } else {
            value = [store loadId:account];
            if (value.length != 32) {
                finish(@{@"error": @"Unable to read the local key. Use your master password."});
                return;
            }
        }
        finish(@{@"id": keyID, @"value": [value base64EncodedStringWithOptions:0]});
    });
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
    fishAuthorizeWithBiometrics(reason, done);
}

static void fishFindKeychainFallback(NSArray<FishBrambleKeyEntry *> *entries,
                                     id<FishBrambleSecretStore> store,
                                     BOOL fallbackLogged,
                                     void (^finish)(NSDictionary *reply)) {
    for (FishBrambleKeyEntry *entry in entries) {
        NSString *account = [FishBrambleKeys accountId:entry.identifier salt:entry.salt];
        if ([store containsId:account]) {
            if (!fallbackLogged) {
                fprintf(stderr, "[bramble-touch-id] falling back to LAContext + login Keychain\n");
            }
            fishOpenKeychainFallback(store, account, entry.identifier, nil, finish);
            return;
        }
    }
    finish(@{@"error": @"No matching local key available. Use your master password."});
}

static void fishFindRight(NSArray<FishBrambleKeyEntry *> *entries,
                          NSUInteger index,
                          id<FishBrambleSecretStore> store,
                          void (^finish)(NSDictionary *reply)) {
    if (index == entries.count) {
        fishFindKeychainFallback(entries, store, NO, finish);
        return;
    }
    FishBrambleKeyEntry *entry = entries[index];
    NSString *account = [FishBrambleKeys accountId:entry.identifier salt:entry.salt];
    [LARightStore.sharedStore rightForIdentifier:account
                                      completion:^(LAPersistedRight *right, NSError *error) {
        if (right && !error) {
            fishOpenRight(right, entry.identifier, NO, finish);
            return;
        }
        if (error && fishIsMissingEntitlement(error)) {
            fishLogError(@"rightForIdentifier", error);
            fprintf(stderr, "[bramble-touch-id] falling back to LAContext + login Keychain\n");
            fishFindKeychainFallback(entries, store, YES, finish);
            return;
        }
        if (error && error.code != errSecItemNotFound) {
            fishLogError(@"rightForIdentifier", error);
        }
        fishFindRight(entries, index + 1, store, finish);
    }];
}

- (void)handle:(NSDictionary *)message
    completionHandler:(void (^)(NSDictionary *reply))completion {
    void (^finish)(NSDictionary *) = ^(NSDictionary *result) {
        dispatch_async(dispatch_get_main_queue(), ^{
            completion(result);
        });
    };
    NSData *prefix = [NSData dataWithBytes:"SFT1" length:4];
    id rawValue = message[@"entries"];
    if (![rawValue isKindOfClass:NSArray.class]) {
        finish(@{@"error": @"Invalid Bramble key request."});
        return;
    }
    NSArray *rawEntries = rawValue;
    if (rawEntries.count == 0 || rawEntries.count > 8) {
        finish(@{@"error": @"Invalid Bramble key request."});
        return;
    }
    NSString *operation = [message[@"operation"] isKindOfClass:NSString.class]
                               ? message[@"operation"] : nil;
    const BOOL enrolling = [operation isEqualToString:@"enroll"];
    const BOOL opening = [operation isEqualToString:@"open"];
    if (!enrolling && !opening) {
        finish(@{@"error": @"Invalid Bramble key request."});
        return;
    }
    if (enrolling && rawEntries.count != 1) {
        finish(@{@"error": @"Invalid Bramble key request."});
        return;
    }
    NSMutableArray<FishBrambleKeyEntry *> *entries = [NSMutableArray array];
    for (id raw in rawEntries) {
        if (![raw isKindOfClass:NSDictionary.class]) {
            finish(@{@"error": @"Invalid Bramble key request."});
            return;
        }
        NSData *salt = [[self class] decoded:raw[@"salt"] size:32];
        if (!salt) {
            finish(@{@"error": @"Invalid Bramble slot."});
            return;
        }
        NSString *identifier = [raw[@"id"] isKindOfClass:NSString.class] ? raw[@"id"] : @"";
        if (enrolling) {
            if (identifier.length) {
                finish(@{@"error": @"Invalid Bramble key identifier."});
                return;
            }
        } else {
            NSData *identifierData = [[self class] decoded:identifier size:36];
            if (!identifierData ||
                ![[identifierData subdataWithRange:NSMakeRange(0, 4)] isEqualToData:prefix]) {
                finish(@{@"error": @"Invalid Bramble key identifier."});
                return;
            }
        }
        FishBrambleKeyEntry *entry = [FishBrambleKeyEntry new];
        entry.identifier = identifier;
        entry.salt = [salt base64EncodedStringWithOptions:0];
        [entries addObject:entry];
    }

    const BOOL useInjected = self.authorize != nil ||
                             ![self.store isKindOfClass:FishBrambleKeychainStore.class];
    if (useInjected) {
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
                    NSString *account =
                        [FishBrambleKeys accountId:[keyID base64EncodedStringWithOptions:0]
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
            finish(@{@"error": @"No matching local key available. Use your master password."});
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
                completion(@{@"id": match.identifier,
                             @"value": [matchSecret base64EncodedStringWithOptions:0]});
            });
        }];
        return;
    }

    // Shipping app path: prefer LARightStore, falling back to LAContext +
    // login Keychain when the build lacks the Data Protection entitlement.
    id<FishBrambleSecretStore> store = self.store;
    if (!enrolling) {
        fishFindRight(entries, 0, store, finish);
        return;
    }
    LAContext *auth = [LAContext new];
    NSError *bioError = nil;
    if (![auth canEvaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics
                           error:&bioError]) {
        fishLogError(@"canEvaluatePolicy", bioError);
        finish(@{@"error": @"Touch ID is unavailable. Check your Mac’s biometric settings."});
        return;
    }
    NSMutableData *keyID = [NSMutableData dataWithLength:36];
    memcpy(keyID.mutableBytes, "SFT1", 4);
    NSMutableData *secret = [NSMutableData dataWithLength:32];
    if (SecRandomCopyBytes(kSecRandomDefault, 32, (uint8_t *)keyID.mutableBytes + 4) != errSecSuccess ||
        SecRandomCopyBytes(kSecRandomDefault, 32, secret.mutableBytes) != errSecSuccess) {
        finish(@{@"error": @"Cannot generate a local key."});
        return;
    }
    NSString *keyIDString = [keyID base64EncodedStringWithOptions:0];
    NSString *account = [FishBrambleKeys accountId:keyIDString salt:entries[0].salt];
    LARight *right = [[LARight alloc]
        initWithRequirement:LAAuthenticationRequirement.biometryCurrentSetRequirement];
    [LARightStore.sharedStore saveRight:right
                             identifier:account
                                 secret:secret
                             completion:^(LAPersistedRight *saved, NSError *error) {
        if (!saved || error) {
            fishLogError(@"saveRight", error);
            if (fishIsMissingEntitlement(error)) {
                fprintf(stderr, "[bramble-touch-id] falling back to LAContext + login Keychain\n");
                fishOpenKeychainFallback(store, account, keyIDString, secret, finish);
                return;
            }
            finish(@{@"error": @"macOS could not save a biometric key for this build. Use your master password."});
            return;
        }
        fishOpenRight(saved, keyIDString, YES, finish);
    }];
}

@end
