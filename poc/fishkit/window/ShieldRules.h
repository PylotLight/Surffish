#import <Foundation/Foundation.h>
#import <WebKit/WebKit.h>

NS_ASSUME_NONNULL_BEGIN

typedef void (^FishRuleCompiler)(NSString *identifier, NSString *json,
    void (^done)(WKContentRuleList * _Nullable list, NSError * _Nullable error));

FOUNDATION_EXPORT NSString *FishDefaultShieldJSON(void);
/// F16: the bundled curated adblock list (resources/adblock-v1.json, NSH's
/// 21 rules), or nil when neither the bundle nor the repo path has it.
FOUNDATION_EXPORT NSString * _Nullable FishCuratedAdblockJSON(void);
/// F16: the curated list's version tag ("v1" for adblock-v1.json), or nil
/// when the list is absent.
FOUNDATION_EXPORT NSString * _Nullable FishCuratedAdblockVersion(void);
/// F16: fixture rules followed by the curated rules, as one rule-array JSON;
/// bad or missing curated JSON degrades to the fixture list alone.
FOUNDATION_EXPORT NSString *FishCombinedShieldJSON(NSString *curatedJSON);
FOUNDATION_EXPORT uint64_t FishHostID(NSString * _Nullable host);

// Owns the compiled WebKit rule list and the last-good revision. A compile
// completion is accepted only when its generation is still current.
NS_SWIFT_UI_ACTOR
@interface FishRuleManager : NSObject
@property(nonatomic, copy, readonly) NSString *identifier;
@property(nonatomic, copy, readonly, nullable) NSString *diagnostic;
@property(nonatomic, strong, readonly, nullable) WKContentRuleList *ruleList;
@property(nonatomic, copy, readonly) NSArray<WKContentRuleList *> *ruleLists;
@property(nonatomic, copy, nullable) NSString *scriptletJS;
/// F16: how many rules the installed list was compiled from; 0 until the
/// first successful compile.
@property(nonatomic, readonly) NSUInteger ruleCount;
@property(nonatomic, readonly) NSUInteger revision;
@property(nonatomic, readonly) NSUInteger scriptletRevision;
- (instancetype)init;
- (instancetype)initWithIdentifierPrefix:(NSString *)prefix
                                compiler:(nullable FishRuleCompiler)compiler NS_DESIGNATED_INITIALIZER;
- (void)compileRulesJSON:(NSString *)json;
- (void)compileRulesJSON:(NSString *)json completion:(nullable void (^)(BOOL installed))completion;
- (void)compileRuleShards:(NSArray<NSString *> *)jsonShards completion:(nullable void (^)(BOOL installed))completion;
- (void)applyToController:(WKUserContentController *)controller protected:(BOOL)protected;
@end

// App-level persisted settings. Callers pass the profile/test defaults; no
// browsing data or host names are stored here, only a shield bit and four IDs.
NS_SWIFT_UI_ACTOR
@interface FishShieldSettings : NSObject
@property(nonatomic) BOOL enabled;
@property(nonatomic, copy) NSArray<NSNumber *> *exceptions;
- (instancetype)initWithDefaults:(NSUserDefaults *)defaults NS_DESIGNATED_INITIALIZER;
- (instancetype)init;
- (BOOL)isExceptedHostID:(uint64_t)hostID;
@end

NS_ASSUME_NONNULL_END
