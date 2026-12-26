#import "BrambleKeys.h"

#import <LocalAuthentication/LocalAuthentication.h>
#import <Security/Security.h>
#import <errno.h>
#import <fcntl.h>
#import <stdlib.h>
#import <string.h>
#import <sys/stat.h>
#import <unistd.h>

@implementation FishBrambleKeyEntry
@end

NSString *FishBrambleChannel(void) {
    return @"com.pylotlight.surffish.touchid";
}

static NSString *const kFishBrambleService = @"com.pylotlight.surffish.bramble.v1";
static NSString *const kFishBrambleKeysFilename = @"bramble-keys.json";
static const NSUInteger kFishBrambleMaxFileBytes = 1024 * 1024;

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

static BOOL fishBrambleIsDevProfile(void) {
    NSDictionary<NSString *, NSString *> *env = NSProcessInfo.processInfo.environment;
    NSString *mode = env[@"FISHKIT_PROFILE"].lowercaseString;
    if ([mode isEqualToString:@"dev"]) return YES;
    if ([mode isEqualToString:@"live"] || [mode isEqualToString:@"prod"]) return NO;
    if (env[@"FISHKIT_SUPPORT_DIR"].length > 0) return NO;
    NSString *bp = NSBundle.mainBundle.bundlePath ?: @"";
    return [bp hasSuffix:@".app"] &&
           ([bp containsString:@"/poc/fishkit/out/"] || [bp containsString:@"/out/Surffish.app"]);
}

static NSString *fishBrambleDefaultFilePath(void) {
    NSString *override = NSProcessInfo.processInfo.environment[@"FISHKIT_SUPPORT_DIR"];
    NSString *supportDir = nil;
    if (override.length > 0) {
        supportDir = override.stringByExpandingTildeInPath;
    } else {
        NSString *appSup =
            NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES)
                .firstObject;
        if (!appSup.length) {
            appSup = [NSHomeDirectory() stringByAppendingPathComponent:@"Library/Application Support"];
        }
        supportDir = [appSup stringByAppendingPathComponent:
                                 (fishBrambleIsDevProfile() ? @"Surffish-Dev" : @"Surffish")];
    }
    return [supportDir stringByAppendingPathComponent:kFishBrambleKeysFilename];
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

@implementation FishBrambleFileStore

- (instancetype)initWithFilePath:(NSString *)filePath
                     legacyStore:(nullable id<FishBrambleSecretStore>)legacyStore {
    if ((self = [super init])) {
        _filePath = [filePath copy];
        _legacyStore = legacyStore;
    }
    return self;
}

- (instancetype)init {
    return [self initWithFilePath:fishBrambleDefaultFilePath()
                      legacyStore:[FishBrambleKeychainStore new]];
}

- (NSMutableDictionary<NSString *, NSString *> *)loadRawKeysLocked {
    NSMutableDictionary<NSString *, NSString *> *out = [NSMutableDictionary dictionary];
    const char *cpath = self.filePath.fileSystemRepresentation;
    if (!cpath || !cpath[0]) return out;

    struct stat st;
    if (lstat(cpath, &st) != 0) {
        if (errno != ENOENT) {
            fprintf(stderr, "[bramble-touch-id] secret store stat failed: %s\n", strerror(errno));
        }
        return out;
    }
    if (!S_ISREG(st.st_mode)) {
        fprintf(stderr, "[bramble-touch-id] secret store is not a regular file: %s\n", cpath);
        return out;
    }
    if ((st.st_mode & 0777) != 0600) {
        (void)chmod(cpath, 0600);
    }
    if (st.st_size < 0 || (NSUInteger)st.st_size > kFishBrambleMaxFileBytes) {
        fprintf(stderr, "[bramble-touch-id] secret store size out of bounds: %lld\n",
                (long long)st.st_size);
        return out;
    }

    int fd = open(cpath, O_RDONLY | O_NOFOLLOW);
    if (fd < 0) {
        fprintf(stderr, "[bramble-touch-id] secret store open failed: %s\n", strerror(errno));
        return out;
    }
    NSMutableData *raw = [NSMutableData dataWithCapacity:(NSUInteger)st.st_size];
    uint8_t buf[4096];
    for (;;) {
        ssize_t n = read(fd, buf, sizeof(buf));
        if (n > 0) {
            if (raw.length + (NSUInteger)n > kFishBrambleMaxFileBytes) {
                close(fd);
                return out;
            }
            [raw appendBytes:buf length:(NSUInteger)n];
        } else if (n == 0) {
            break;
        } else if (errno != EINTR) {
            fprintf(stderr, "[bramble-touch-id] secret store read failed: %s\n", strerror(errno));
            close(fd);
            return out;
        }
    }
    close(fd);
    if (raw.length == 0) return out;

    NSError *jsonError = nil;
    id parsed = [NSJSONSerialization JSONObjectWithData:raw options:0 error:&jsonError];
    if (![parsed isKindOfClass:NSDictionary.class]) {
        fishLogError(@"secret store parse", jsonError);
        return out;
    }
    id keysObj = ((NSDictionary *)parsed)[@"keys"];
    if (![keysObj isKindOfClass:NSDictionary.class]) {
        return out;
    }
    NSDictionary *keysDict = (NSDictionary *)keysObj;
    for (id key in keysDict) {
        id val = keysDict[key];
        if (![key isKindOfClass:NSString.class] || ![val isKindOfClass:NSString.class]) continue;
        NSData *decoded = [[NSData alloc] initWithBase64EncodedString:(NSString *)val options:0];
        if (decoded.length == 32) {
            out[(NSString *)key] = (NSString *)val;
        }
    }
    return out;
}

- (nullable NSData *)loadLocalSecretLocked:(NSString *)identifier {
    if (!identifier.length) return nil;
    NSDictionary<NSString *, NSString *> *keys = [self loadRawKeysLocked];
    NSString *b64 = keys[identifier];
    if (!b64.length) return nil;
    NSData *data = [[NSData alloc] initWithBase64EncodedString:b64 options:0];
    return data.length == 32 ? data : nil;
}

- (BOOL)writeRawKeysLocked:(NSDictionary<NSString *, NSString *> *)keys error:(NSError **)error {
    NSString *parent = self.filePath.stringByDeletingLastPathComponent;
    if (!parent.length) {
        if (error) {
            *error = [NSError errorWithDomain:@"FishBrambleKeys" code:EINVAL userInfo:nil];
        }
        return NO;
    }
    NSFileManager *fm = NSFileManager.defaultManager;
    BOOL isDir = NO;
    if (![fm fileExistsAtPath:parent isDirectory:&isDir]) {
        if (![fm createDirectoryAtPath:parent
           withIntermediateDirectories:YES
                            attributes:@{NSFilePosixPermissions: @(0700)}
                                 error:error]) {
            return NO;
        }
    } else if (!isDir) {
        if (error) {
            *error = [NSError errorWithDomain:NSPOSIXErrorDomain code:ENOTDIR userInfo:nil];
        }
        return NO;
    }

    NSDictionary *payload = @{@"version": @1, @"keys": keys};
    NSData *json = [NSJSONSerialization dataWithJSONObject:payload
                                                   options:NSJSONWritingSortedKeys
                                                     error:error];
    if (!json) return NO;

    NSString *tmpTemplate = [parent stringByAppendingPathComponent:@".bramble-keys.XXXXXX"];
    const char *tmplFS = tmpTemplate.fileSystemRepresentation;
    size_t tmplLen = strlen(tmplFS);
    char *tmpPath = malloc(tmplLen + 1);
    if (!tmpPath) {
        if (error) {
            *error = [NSError errorWithDomain:NSPOSIXErrorDomain code:ENOMEM userInfo:nil];
        }
        return NO;
    }
    memcpy(tmpPath, tmplFS, tmplLen + 1);

    int fd = mkstemp(tmpPath);
    if (fd < 0) {
        int err = errno;
        free(tmpPath);
        if (error) {
            *error = [NSError errorWithDomain:NSPOSIXErrorDomain code:err userInfo:nil];
        }
        return NO;
    }
    if (fchmod(fd, 0600) != 0) {
        int err = errno;
        close(fd);
        unlink(tmpPath);
        free(tmpPath);
        if (error) {
            *error = [NSError errorWithDomain:NSPOSIXErrorDomain code:err userInfo:nil];
        }
        return NO;
    }

    const uint8_t *bytes = (const uint8_t *)json.bytes;
    NSUInteger remaining = json.length;
    while (remaining > 0) {
        ssize_t written = write(fd, bytes, remaining);
        if (written < 0) {
            if (errno == EINTR) continue;
            int err = errno;
            close(fd);
            unlink(tmpPath);
            free(tmpPath);
            if (error) {
                *error = [NSError errorWithDomain:NSPOSIXErrorDomain code:err userInfo:nil];
            }
            return NO;
        }
        bytes += (NSUInteger)written;
        remaining -= (NSUInteger)written;
    }

    if (fsync(fd) != 0) {
        int err = errno;
        close(fd);
        unlink(tmpPath);
        free(tmpPath);
        if (error) {
            *error = [NSError errorWithDomain:NSPOSIXErrorDomain code:err userInfo:nil];
        }
        return NO;
    }
    if (close(fd) != 0) {
        int err = errno;
        unlink(tmpPath);
        free(tmpPath);
        if (error) {
            *error = [NSError errorWithDomain:NSPOSIXErrorDomain code:err userInfo:nil];
        }
        return NO;
    }

    const char *finalFS = self.filePath.fileSystemRepresentation;
    if (rename(tmpPath, finalFS) != 0) {
        int err = errno;
        unlink(tmpPath);
        free(tmpPath);
        if (error) {
            *error = [NSError errorWithDomain:NSPOSIXErrorDomain code:err userInfo:nil];
        }
        return NO;
    }
    free(tmpPath);
    return YES;
}

- (BOOL)saveId:(NSString *)identifier secret:(NSData *)secret error:(NSError **)error {
    if (!identifier.length || secret.length != 32) {
        if (error) {
            *error = [NSError errorWithDomain:@"FishBrambleKeys" code:EINVAL userInfo:nil];
        }
        return NO;
    }
    @synchronized(self) {
        NSMutableDictionary<NSString *, NSString *> *keys = [self loadRawKeysLocked];
        keys[identifier] = [secret base64EncodedStringWithOptions:0];
        BOOL ok = [self writeRawKeysLocked:keys error:error];
        if (!ok) {
            fishLogError(@"secret store save", error ? *error : nil);
        }
        return ok;
    }
}

- (BOOL)containsLocalId:(NSString *)identifier {
    @synchronized(self) {
        return [self loadLocalSecretLocked:identifier] != nil;
    }
}

- (BOOL)containsId:(NSString *)identifier {
    if ([self containsLocalId:identifier]) return YES;
    return self.legacyStore ? [self.legacyStore containsId:identifier] : NO;
}

- (nullable NSData *)loadId:(NSString *)identifier {
    @synchronized(self) {
        NSData *local = [self loadLocalSecretLocked:identifier];
        if (local.length == 32) return local;
        if (!self.legacyStore) return nil;
        NSData *legacy = [self.legacyStore loadId:identifier];
        if (legacy.length != 32) return nil;
        NSMutableDictionary<NSString *, NSString *> *keys = [self loadRawKeysLocked];
        keys[identifier] = [legacy base64EncodedStringWithOptions:0];
        NSError *migrateError = nil;
        if ([self writeRawKeysLocked:keys error:&migrateError]) {
            fprintf(stderr, "[bramble-touch-id] migrated key from login Keychain to %s\n",
                    self.filePath.UTF8String);
        } else {
            fishLogError(@"migrate key to app secret store", migrateError);
        }
        return legacy;
    }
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

static NSString *const kFishBrambleCancelled =
    @"Touch ID was cancelled or unavailable. Use your master password.";
static NSString *const kFishBrambleUnreadable =
    @"Unable to read the local key. Use your master password.";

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
            finish(@{@"error": kFishBrambleCancelled});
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
                finish(@{@"error": kFishBrambleUnreadable});
                return;
            }
            finish(@{@"id": keyID, @"value": [value base64EncodedStringWithOptions:0]});
        }];
    }];
}

/// Enroll behind LAContext + the app secret store (no Data Protection
/// entitlement for LARightStore to persist a right).
static void fishEnrollSecretStoreFallback(id<FishBrambleSecretStore> store,
                                          NSString *account,
                                          NSString *keyID,
                                          NSData *newSecret,
                                          void (^finish)(NSDictionary *reply)) {
    fishAuthorizeWithBiometrics(@"Add a local Touch ID key for Bramble in Surffish",
                                ^(BOOL allowed) {
        if (!allowed) {
            finish(@{@"error": kFishBrambleCancelled});
            return;
        }
        NSError *saveError = nil;
        if (![store saveId:account secret:newSecret error:&saveError]) {
            finish(@{@"error": @"macOS could not save a local key. Use your master password."});
            return;
        }
        finish(@{@"id": keyID, @"value": [newSecret base64EncodedStringWithOptions:0]});
    });
}

@implementation FishBrambleKeys

- (instancetype)init {
    if ((self = [super init])) {
        _store = [FishBrambleFileStore new];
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

/// Every supplied slot whose key exists, in read order: 0600-file keys first
/// (no Keychain ACL in the way), then legacy Keychain keys in Bramble's order.
/// Contains-based so a missing key never raises the sheet; the secrets are
/// loaded after the gate, and an entry that contains but cannot read (a
/// legacy item whose ACL names an older build) is skipped there instead of
/// shadowing a readable one behind it.
static NSArray<FishBrambleKeyEntry *> *fishCandidateEntries(
    NSArray<FishBrambleKeyEntry *> *entries, id<FishBrambleSecretStore> store) {
    NSMutableArray<FishBrambleKeyEntry *> *local = [NSMutableArray array];
    NSMutableArray<FishBrambleKeyEntry *> *legacy = [NSMutableArray array];
    NSMutableSet<NSString *> *seen = [NSMutableSet set];
    FishBrambleFileStore *fileStore =
        [store isKindOfClass:FishBrambleFileStore.class] ? (FishBrambleFileStore *)store : nil;
    for (FishBrambleKeyEntry *entry in entries) {
        NSString *account = [FishBrambleKeys accountId:entry.identifier salt:entry.salt];
        if ([seen containsObject:account]) continue;
        [seen addObject:account];
        if (fileStore && [fileStore containsLocalId:account]) {
            [local addObject:entry];
        } else if ([store containsId:account]) {
            [legacy addObject:entry];
        }
    }
    NSMutableArray<FishBrambleKeyEntry *> *candidates = [NSMutableArray array];
    [candidates addObjectsFromArray:local];
    [candidates addObjectsFromArray:legacy];
    return candidates;
}

/// Open behind LAContext + the app secret store: the gate first, then the
/// first candidate whose secret actually reads wins.
static void fishOpenEveryCandidate(NSArray<FishBrambleKeyEntry *> *entries,
                                   id<FishBrambleSecretStore> store,
                                   BOOL fallbackLogged,
                                   void (^finish)(NSDictionary *reply)) {
    NSArray<FishBrambleKeyEntry *> *candidates = fishCandidateEntries(entries, store);
    if (!candidates.count) {
        finish(@{@"error": @"No matching local key available. Use your master password."});
        return;
    }
    if (!fallbackLogged) {
        fprintf(stderr, "[bramble-touch-id] falling back to LAContext + app secret store\n");
    }
    fishAuthorizeWithBiometrics(@"Unlock Bramble in Surffish", ^(BOOL allowed) {
        if (!allowed) {
            finish(@{@"error": kFishBrambleCancelled});
            return;
        }
        for (FishBrambleKeyEntry *entry in candidates) {
            NSString *account = [FishBrambleKeys accountId:entry.identifier salt:entry.salt];
            NSData *value = [store loadId:account];
            if (value.length == 32) {
                finish(@{@"id": entry.identifier,
                         @"value": [value base64EncodedStringWithOptions:0]});
                return;
            }
        }
        finish(@{@"error": kFishBrambleUnreadable});
    });
}

static void fishFindRight(NSArray<FishBrambleKeyEntry *> *entries,
                          NSUInteger index,
                          id<FishBrambleSecretStore> store,
                          void (^finish)(NSDictionary *reply)) {
    if (index == entries.count) {
        fishOpenEveryCandidate(entries, store, NO, finish);
        return;
    }
    FishBrambleKeyEntry *entry = entries[index];
    NSString *account = [FishBrambleKeys accountId:entry.identifier salt:entry.salt];
    [LARightStore.sharedStore rightForIdentifier:account
                                      completion:^(LAPersistedRight *right, NSError *error) {
        if (right && !error) {
            fishOpenRight(right, entry.identifier, NO, ^(NSDictionary *reply) {
                if ([reply[@"error"] isEqual:kFishBrambleUnreadable]) {
                    // This right's secret is unreadable (an ACL left behind
                    // by an older build): try the next slot, then the app
                    // secret store, before giving up.
                    fishFindRight(entries, index + 1, store, finish);
                    return;
                }
                finish(reply);
            });
            return;
        }
        if (error && fishIsMissingEntitlement(error)) {
            fishLogError(@"rightForIdentifier", error);
            fprintf(stderr, "[bramble-touch-id] falling back to LAContext + app secret store\n");
            fishOpenEveryCandidate(entries, store, YES, finish);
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

    const BOOL isDefaultStore =
        [self.store isKindOfClass:FishBrambleFileStore.class] ||
        [self.store isKindOfClass:FishBrambleKeychainStore.class];
    const BOOL useInjected = self.authorize != nil || !isDefaultStore;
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
                        completion(@{@"error": kFishBrambleCancelled});
                        return;
                    }
                    completion(@{@"id": [keyID base64EncodedStringWithOptions:0],
                                 @"value": [secret base64EncodedStringWithOptions:0]});
                });
            }];
            return;
        }
        // Open: collect the stored slots before spending the gate so a
        // missing key never raises the sheet, and defer loadId: (and any
        // legacy Keychain migration) until after the gate succeeds. An
        // unreadable slot is skipped post-gate, never fatal on its own.
        NSArray<FishBrambleKeyEntry *> *candidates =
            fishCandidateEntries(entries, self.store);
        if (!candidates.count) {
            finish(@{@"error": @"No matching local key available. Use your master password."});
            return;
        }
        [self gate:reason done:^(BOOL allowed) {
            FishBrambleKeys *owner = weakSelf;
            if (!owner) return;
            dispatch_async(dispatch_get_main_queue(), ^{
                if (!allowed) {
                    completion(@{@"error": kFishBrambleCancelled});
                    return;
                }
                for (FishBrambleKeyEntry *entry in candidates) {
                    NSString *account =
                        [FishBrambleKeys accountId:entry.identifier salt:entry.salt];
                    NSData *secret = [owner.store loadId:account];
                    if (secret.length == 32) {
                        completion(@{@"id": entry.identifier,
                                     @"value": [secret base64EncodedStringWithOptions:0]});
                        return;
                    }
                }
                completion(@{@"error": kFishBrambleUnreadable});
            });
        }];
        return;
    }

    // Shipping app path: prefer LARightStore when the build has the Data
    // Protection entitlement, falling back to LAContext + the app-owned 0600
    // secret store (with automatic migration from legacy login Keychain items).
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
                fprintf(stderr, "[bramble-touch-id] falling back to LAContext + app secret store\n");
                fishEnrollSecretStoreFallback(store, account, keyIDString, secret, finish);
                return;
            }
            finish(@{@"error": @"macOS could not save a biometric key for this build. Use your master password."});
            return;
        }
        fishOpenRight(saved, keyIDString, YES, ^(NSDictionary *reply) {
            if ([reply[@"error"] isEqual:kFishBrambleUnreadable]) {
                // The right saved but its secret did not read back: keep the
                // new key in the app-owned file so open never depends on the
                // right again.
                NSError *saveError = nil;
                if ([store saveId:account secret:secret error:&saveError]) {
                    finish(@{@"id": keyIDString,
                             @"value": [secret base64EncodedStringWithOptions:0]});
                    return;
                }
                fishLogError(@"secret store save", saveError);
            }
            finish(reply);
        });
    }];
}

@end
