// Native local unlock keys for the opt-in Bramble extension build.
// Only a fresh, OS-authorized persisted right can release a secret. Neither
// the master password nor the vault encryption key enters this interface.
#import <AppKit/AppKit.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <Security/Security.h>
#import <WebKit/WebKit.h>
#include <stdbool.h>

typedef void (^Reply)(id, NSError *);
typedef void (^Finish)(NSDictionary *);

extern void surffish_bramble_popup_pinned(bool pinned);

static void logError(NSString *step, NSError *error) {
    if (!error) return;
    fprintf(stderr, "[bramble-touch-id] %s failed: %s (%ld): %s\n",
            step.UTF8String,
            error.domain.UTF8String ?: "unknown",
            (long)error.code,
            error.localizedDescription.UTF8String ?: "");
}

static NSDictionary *failure(NSString *message) {
    return @{@"error": message};
}

static NSData *decode(id string, NSUInteger size) {
    if (![string isKindOfClass:NSString.class] || [string length] > 64) return nil;
    NSData *data = [[NSData alloc] initWithBase64EncodedString:string options:0];
    return data.length == size ? data : nil;
}

static NSString *identifier(NSDictionary *entry) {
    // Bind the local right to the exact credential and vault slot salt.
    return [NSString stringWithFormat:@"com.pylotlight.surffish.bramble.v1.%@.%@",
            entry[@"id"], entry[@"salt"]];
}

static void openRight(LAPersistedRight *right, NSDictionary *entry, BOOL enrolling, Finish finish) {
    NSString *reason = enrolling ? @"Add a local Touch ID key for Bramble in Surffish"
                                 : @"Unlock Bramble in Surffish";
    [right authorizeWithLocalizedReason:reason completion:^(NSError *error) {
        if (error) {
            logError(enrolling ? @"enroll authorize" : @"open authorize", error);
            if (enrolling) {
                [LARightStore.sharedStore removeRight:right completion:^(NSError *ignored) { (void)ignored; }];
            }
            finish(failure(@"Touch ID was cancelled or unavailable. Use your master password."));
            return;
        }
        [right.secret loadDataWithCompletion:^(NSData *value, NSError *readError) {
            [right deauthorizeWithCompletion:^{}];
            if (readError || value.length != 32) {
                logError(@"load secret", readError);
                if (enrolling) {
                    [LARightStore.sharedStore removeRight:right completion:^(NSError *ignored) { (void)ignored; }];
                }
                finish(failure(@"Unable to read the local key. Use your master password."));
                return;
            }
            finish(@{@"id": entry[@"id"], @"value": [value base64EncodedStringWithOptions:0]});
        }];
    }];
}

static NSString * const kKeychainService = @"com.pylotlight.surffish.bramble.v1";

static BOOL isMissingEntitlement(NSError *error) {
    return error && [error.domain isEqualToString:NSOSStatusErrorDomain] &&
           error.code == errSecMissingEntitlement;
}

static NSDictionary *keychainQuery(NSDictionary *entry) {
    return @{
        (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService: kKeychainService,
        (__bridge id)kSecAttrAccount: identifier(entry),
    };
}

static BOOL keychainItemExists(NSDictionary *entry) {
    NSMutableDictionary *query = [keychainQuery(entry) mutableCopy];
    query[(__bridge id)kSecReturnAttributes] = @YES;
    query[(__bridge id)kSecMatchLimit] = (__bridge id)kSecMatchLimitOne;
    CFTypeRef result = NULL;
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &result);
    if (result) CFRelease(result);
    if (status != errSecSuccess && status != errSecItemNotFound) {
        fprintf(stderr, "[bramble-touch-id] keychain lookup failed: OSStatus %d\n", (int)status);
    }
    return status == errSecSuccess;
}

static NSData *loadKeychainSecret(NSDictionary *entry) {
    NSMutableDictionary *query = [keychainQuery(entry) mutableCopy];
    query[(__bridge id)kSecReturnData] = @YES;
    query[(__bridge id)kSecMatchLimit] = (__bridge id)kSecMatchLimitOne;
    CFTypeRef result = NULL;
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &result);
    if (status != errSecSuccess) {
        fprintf(stderr, "[bramble-touch-id] keychain read failed: OSStatus %d\n", (int)status);
        if (result) CFRelease(result);
        return nil;
    }
    NSData *data = CFBridgingRelease(result);
    return ([data isKindOfClass:NSData.class] && data.length == 32) ? data : nil;
}

static BOOL saveKeychainSecret(NSDictionary *entry, NSData *secret) {
    NSMutableDictionary *attrs = [keychainQuery(entry) mutableCopy];
    attrs[(__bridge id)kSecValueData] = secret;
    attrs[(__bridge id)kSecAttrAccessible] = (__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly;
    OSStatus status = SecItemAdd((__bridge CFDictionaryRef)attrs, NULL);
    if (status == errSecDuplicateItem) {
        NSDictionary *update = @{(__bridge id)kSecValueData: secret};
        status = SecItemUpdate((__bridge CFDictionaryRef)keychainQuery(entry),
                               (__bridge CFDictionaryRef)update);
    }
    if (status != errSecSuccess) {
        fprintf(stderr, "[bramble-touch-id] keychain save failed: OSStatus %d\n", (int)status);
        return NO;
    }
    return YES;
}

static void authorizeWithBiometrics(NSString *reason, void (^completion)(BOOL ok)) {
    LAContext *auth = [LAContext new];
    NSError *bioError = nil;
    if (![auth canEvaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics error:&bioError]) {
        logError(@"canEvaluatePolicy", bioError);
        completion(NO);
        return;
    }
    [auth evaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics
         localizedReason:reason
                   reply:^(BOOL success, NSError *error) {
                       if (!success) logError(@"evaluatePolicy", error);
                       completion(success && !error);
                   }];
}

static void openKeychainFallback(NSDictionary *entry, NSData *newSecret, Finish finish) {
    BOOL enrolling = newSecret != nil;
    NSString *reason = enrolling ? @"Add a local Touch ID key for Bramble in Surffish"
                                 : @"Unlock Bramble in Surffish";
    authorizeWithBiometrics(reason, ^(BOOL ok) {
        if (!ok) {
            finish(failure(@"Touch ID was cancelled or unavailable. Use your master password."));
            return;
        }
        NSData *value = nil;
        if (enrolling) {
            if (!saveKeychainSecret(entry, newSecret)) {
                finish(failure(@"macOS could not save a local key in Keychain. Use your master password."));
                return;
            }
            value = newSecret;
        } else {
            value = loadKeychainSecret(entry);
            if (!value) {
                finish(failure(@"Unable to read the local key. Use your master password."));
                return;
            }
        }
        finish(@{@"id": entry[@"id"], @"value": [value base64EncodedStringWithOptions:0]});
    });
}

static void findRight(NSArray *entries, NSUInteger index, Finish finish) {
    if (index == entries.count) {
        finish(failure(@"No matching local key available. Use your master password."));
        return;
    }
    NSDictionary *entry = entries[index];
    [LARightStore.sharedStore rightForIdentifier:identifier(entry)
        completion:^(LAPersistedRight *right, NSError *error) {
            if (right && !error) {
                openRight(right, entry, NO, finish);
                return;
            }
            if (error && error.code != errSecItemNotFound && !isMissingEntitlement(error)) {
                logError(@"rightForIdentifier", error);
            }
            if (keychainItemExists(entry)) {
                openKeychainFallback(entry, nil, finish);
                return;
            }
            findRight(entries, index + 1, finish);
        }];
}

// Called on the main thread after Rust has matched the exact loaded context.
// Never retain a JS callback past unload with authority to release a result.
void SurffishBrambleTouchID(id message, WKWebExtensionContext *context, Reply reply) {
    static BOOL busy = NO;
    if (busy || !context.loaded || !NSApp.active || ![message isKindOfClass:NSDictionary.class]) {
        reply(failure(@"Open Bramble in the active window and try again."), nil);
        return;
    }
    NSArray *entries = message[@"entries"];
    BOOL enroll = [message[@"operation"] isEqual:@"enroll"];
    if ((!enroll && ![message[@"operation"] isEqual:@"open"]) ||
        ![entries isKindOfClass:NSArray.class] || !entries.count || entries.count > 8 ||
        (enroll && entries.count != 1)) {
        reply(failure(@"Invalid Bramble key request."), nil);
        return;
    }
    for (NSDictionary *entry in entries) {
        if (![entry isKindOfClass:NSDictionary.class] || !decode(entry[@"salt"], 32)) {
            reply(failure(@"Invalid Bramble slot."), nil);
            return;
        }
        NSData *keyID = decode(entry[@"id"], 36);
        if (enroll ? ![entry[@"id"] isEqual:@""] : (!keyID || memcmp(keyID.bytes, "SFT1", 4))) {
            reply(failure(@"Invalid Bramble key identifier."), nil);
            return;
        }
    }
    busy = YES;
    surffish_bramble_popup_pinned(true);
    Finish finish = ^(NSDictionary *result) {
        dispatch_async(dispatch_get_main_queue(), ^{
            busy = NO;
            surffish_bramble_popup_pinned(false);
            reply(context.loaded ? result : failure(@"Bramble closed."), nil);
        });
    };
    if (!enroll) {
        findRight(entries, 0, finish);
        return;
    }
    LAContext *auth = [LAContext new];
    NSError *bioError = nil;
    if (![auth canEvaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics error:&bioError]) {
        logError(@"canEvaluatePolicy", bioError);
        finish(failure(@"Touch ID is unavailable. Check your Mac’s biometric settings."));
        return;
    }
    NSMutableData *keyID = [NSMutableData dataWithLength:36];
    memcpy(keyID.mutableBytes, "SFT1", 4);
    NSMutableData *secret = [NSMutableData dataWithLength:32];
    if (SecRandomCopyBytes(kSecRandomDefault, 32, (uint8_t *)keyID.mutableBytes + 4) ||
        SecRandomCopyBytes(kSecRandomDefault, 32, secret.mutableBytes)) {
        finish(failure(@"Cannot generate a local key."));
        return;
    }
    NSDictionary *entry = @{@"id": [keyID base64EncodedStringWithOptions:0],
                            @"salt": entries.firstObject[@"salt"]};
    LARight *right = [[LARight alloc] initWithRequirement:LAAuthenticationRequirement.biometryCurrentSetRequirement];
    [LARightStore.sharedStore saveRight:right identifier:identifier(entry) secret:secret
        completion:^(LAPersistedRight *saved, NSError *error) {
            if (!saved || error) {
                logError(@"saveRight", error);
                if (isMissingEntitlement(error)) {
                    // Ad hoc builds lack the Data Protection Keychain entitlement.
                    // Fall back to explicit LAContext verification + login Keychain.
                    fprintf(stderr, "[bramble-touch-id] falling back to LAContext + login Keychain\n");
                    openKeychainFallback(entry, secret, finish);
                    return;
                }
                finish(failure(@"macOS could not save a biometric key for this build. Use your master password."));
                return;
            }
            openRight(saved, entry, YES, finish);
        }];
}
