#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

// The touchid channel NSH's bramble_touch_id.js sends on; both host
// families answer it through FishBrambleKeys. Exported as the single source
// for the name — and as the audit's native marker for this object.
FOUNDATION_EXPORT NSString *FishBrambleChannel(void);

// F19: Bramble's local unlock keys — the port of NSH's bramble_touch_id.m
// and of lab/BrambleKeys.swift, moved to Objective-C so the FishWindow
// binary (Blood + the native adapter, no Swift) can answer the touchid
// channel too. The credential contract matches bramble_touch_id.js: a local
// key is a base64 36-byte id whose first four bytes are "SFT1" plus a
// base64 32-byte salt, and the released value is a base64 32-byte secret.
// NSH prefers LARightStore and falls back to LAContext + an app-owned 0600
// secret store under ~/Library/Application Support/Surffish/ when the build
// lacks the Data Protection entitlement (with automatic read-fallback and
// migration from legacy login Keychain items so updates never trigger
// per-build login Keychain partition prompts). The authorizer and the secret
// store are injected so headless probes exercise enroll, open, cancel and
// validation without biometrics.

/// One key slot from a touchid channel message: the base64 id (empty when
/// enrolling) and the base64 salt.
@interface FishBrambleKeyEntry : NSObject
@property(nonatomic, copy) NSString *identifier;
@property(nonatomic, copy) NSString *salt;
@end

/// Persists secrets under the account key. Probes inject a script.
@protocol FishBrambleSecretStore <NSObject>
- (BOOL)saveId:(NSString *)identifier secret:(NSData *)secret error:(NSError **)error;
- (nullable NSData *)loadId:(NSString *)identifier;
- (BOOL)containsId:(NSString *)identifier;
@end

/// The legacy login keychain store (service com.pylotlight.surffish.bramble.v1,
/// account per credential id). Kept for read-fallback and one-time migration
/// into FishBrambleFileStore.
@interface FishBrambleKeychainStore : NSObject <FishBrambleSecretStore>
@end

/// App-owned 0600 secret file store under ~/Library/Application Support/Surffish/
/// (or Surffish-Dev/ for dev builds). Reads check the local file first and
/// optionally fall back to a legacy store (defaulting to FishBrambleKeychainStore),
/// migrating any matched secret into the 0600 file on first successful read.
@interface FishBrambleFileStore : NSObject <FishBrambleSecretStore>
@property(nonatomic, readonly, copy) NSString *filePath;
@property(nonatomic, readonly, strong, nullable) id<FishBrambleSecretStore> legacyStore;
- (instancetype)initWithFilePath:(NSString *)filePath
                     legacyStore:(nullable id<FishBrambleSecretStore>)legacyStore
    NS_DESIGNATED_INITIALIZER;
- (instancetype)init;
- (BOOL)containsLocalId:(NSString *)identifier;
@end

/// The ported `SurffishBrambleTouchID` handler: validates the message, then
/// enrolls (fresh SFT1 key + secret) or opens, each behind the injected
/// authorizer. Open walks the supplied slots in read order (0600-file keys
/// first) and answers the first secret that actually reads: a slot that
/// contains but cannot read — a legacy login Keychain item whose ACL names
/// an older build — is skipped instead of shadowing a readable one or
/// failing the whole ceremony. Replies are the
/// {id, value} / {error} dicts bramble_touch_id.js expects. Main-thread like
/// the hosts that call it: the Touch ID sheet is a main-thread ceremony.
@interface FishBrambleKeys : NSObject

/// Biometric gate; NSH's LAContext evaluatePolicy. When nil the default
/// LAContext ceremony runs. The block calls `done` when the gate resolves.
@property(nonatomic, copy, nullable)
    void (^authorize)(NSString *reason, void (^done)(BOOL allowed));

/// The secret store; defaults to FishBrambleFileStore (with legacy login
/// Keychain migration fallback).
@property(nonatomic, strong) id<FishBrambleSecretStore> store;

/// Handles one `com.pylotlight.surffish.touchid` message dict and answers
/// on the main queue with the reply dict. MainActor in Swift: the Touch ID
/// sheet is a main-thread ceremony, and the hosts call it from there. The
/// reply block carries the same isolation so the hosts' continuations
/// resume without a region crossing.
- (void)handle:(NSDictionary *)message
    completionHandler:(NS_SWIFT_UI_ACTOR void (^)(NSDictionary *reply))completion
    NS_SWIFT_UI_ACTOR;

@end

NS_ASSUME_NONNULL_END
