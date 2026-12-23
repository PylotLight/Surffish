#import <Foundation/Foundation.h>
#import <WebKit/WebKit.h>

NS_ASSUME_NONNULL_BEGIN

typedef void (^FishRuleCompiler)(NSString *identifier, NSString *json,
    void (^done)(WKContentRuleList * _Nullable list, NSError * _Nullable error));

FOUNDATION_EXPORT NSString *FishDefaultShieldJSON(void);
FOUNDATION_EXPORT uint64_t FishHostID(NSString * _Nullable host);

// Owns the compiled WebKit rule list and the last-good revision. A compile
// completion is accepted only when its generation is still current.
NS_SWIFT_UI_ACTOR
@interface FishRuleManager : NSObject
@property(nonatomic, copy, readonly) NSString *identifier;
@property(nonatomic, copy, readonly, nullable) NSString *diagnostic;
@property(nonatomic, strong, readonly, nullable) WKContentRuleList *ruleList;
@property(nonatomic, readonly) NSUInteger revision;
- (instancetype)init;
- (instancetype)initWithIdentifierPrefix:(NSString *)prefix
                                compiler:(nullable FishRuleCompiler)compiler NS_DESIGNATED_INITIALIZER;
- (void)compileRulesJSON:(NSString *)json;
- (void)compileRulesJSON:(NSString *)json completion:(nullable void (^)(BOOL installed))completion;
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
