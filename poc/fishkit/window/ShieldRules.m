#import "ShieldRules.h"

static NSString *fishContentHash(NSString *text) {
    const uint8_t *bytes = (const uint8_t *)text.UTF8String;
    NSUInteger length = [text lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
    uint64_t hash = UINT64_C(1469598103934665603);
    for (NSUInteger i = 0; i < length; i++) {
        hash ^= bytes[i];
        hash *= UINT64_C(1099511628211);
    }
    return [NSString stringWithFormat:@"%016llx", (unsigned long long)hash];
}

NSString *FishDefaultShieldJSON(void) {
    NSArray *rules = @[
        // WebKit's content-rule regex rejects alternation, so block each
        // candidate resource with its own rule.
        @{
            @"trigger": @{
                @"url-filter": @"^https?://[^/]+/guard/ad\\.js",
                @"resource-type": @[@"script"],
            },
            @"action": @{@"type": @"block"},
        },
        @{
            @"trigger": @{
                @"url-filter": @"^https?://[^/]+/guard/pixel\\.png",
                @"resource-type": @[@"image"],
            },
            @"action": @{@"type": @"block"},
        },
        @{
            @"trigger": @{@"url-filter": @"^https?://"},
            @"action": @{@"type": @"css-display-none", @"selector": @".cosmetic-ad"},
        },
    ];
    NSData *data = [NSJSONSerialization dataWithJSONObject:rules options:0 error:nil];
    return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

NSString *FishCuratedAdblockJSON(void) {
    NSURL *url = [NSBundle.mainBundle URLForResource:@"adblock-v1" withExtension:@"json"];
    if (!url) {
        url = [NSURL fileURLWithPath:@"resources/adblock-v1.json"];
    }
    if (!url || ![[NSFileManager defaultManager] fileExistsAtPath:url.path]) return nil;
    return [NSString stringWithContentsOfURL:url encoding:NSUTF8StringEncoding error:nil];
}

NSString *FishCuratedAdblockVersion(void) {
    // The version is the resource's own tag: adblock-v1.json -> "v1".
    NSURL *url = [NSBundle.mainBundle URLForResource:@"adblock-v1" withExtension:@"json"];
    if (!url) url = [NSURL fileURLWithPath:@"resources/adblock-v1.json"];
    if (!url || ![[NSFileManager defaultManager] fileExistsAtPath:url.path]) return nil;
    return @"v1";
}

NSString *FishCombinedShieldJSON(NSString *curatedJSON) {
    NSArray *fixture = [NSJSONSerialization
        JSONObjectWithData:[FishDefaultShieldJSON() dataUsingEncoding:NSUTF8StringEncoding]
                   options:0 error:nil];
    NSArray *curated = curatedJSON.length
        ? [NSJSONSerialization JSONObjectWithData:[curatedJSON dataUsingEncoding:NSUTF8StringEncoding]
                                          options:0 error:nil]
        : nil;
    NSMutableArray *rules = [NSMutableArray array];
    for (id rule in fixture ?: @[]) [rules addObject:rule];
    for (id rule in curated ?: @[]) [rules addObject:rule];
    NSData *data = [NSJSONSerialization dataWithJSONObject:rules options:0 error:nil];
    return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

uint64_t FishHostID(NSString *host) {
    if (!host.length) return 0;
    NSString *normalized = host.lowercaseString;
    while ([normalized hasSuffix:@"."]) normalized = [normalized substringToIndex:normalized.length - 1];
    const uint8_t *bytes = (const uint8_t *)normalized.UTF8String;
    NSUInteger length = [normalized lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
    uint64_t hash = UINT64_C(1469598103934665603);
    for (NSUInteger i = 0; i < length; i++) {
        hash ^= bytes[i];
        hash *= UINT64_C(1099511628211);
    }
    return hash ?: 1;
}

@interface FishRuleManager ()
@property(nonatomic, copy) NSString *prefix;
@property(nonatomic, copy) FishRuleCompiler compiler;
@property(nonatomic) NSUInteger generation;
@property(nonatomic, copy, nullable) NSString *identifier;
@property(nonatomic, copy, nullable) NSString *diagnostic;
@property(nonatomic, strong, nullable) WKContentRuleList *ruleList;
@property(nonatomic, readwrite) NSUInteger ruleCount;
@property(nonatomic) NSUInteger revision;
@property(nonatomic, copy, nullable) void (^pendingCompletion)(BOOL installed);
@end

@implementation FishRuleManager

- (instancetype)init {
    return [self initWithIdentifierPrefix:@"fishkit.shield" compiler:nil];
}

- (instancetype)initWithIdentifierPrefix:(NSString *)prefix compiler:(nullable FishRuleCompiler)compiler {
    if (!(self = [super init])) return nil;
    _prefix = [prefix copy];
    _identifier = [prefix copy];
    if (compiler) {
        _compiler = [compiler copy];
    } else {
        __weak FishRuleManager *weakSelf = self;
        _compiler = [^(NSString *identifier, NSString *json, void (^done)(WKContentRuleList *, NSError *)) {
            (void)weakSelf;
            [[WKContentRuleListStore defaultStore] compileContentRuleListForIdentifier:identifier
                encodedContentRuleList:json completionHandler:done];
        } copy];
    }
    return self;
}

- (void)compileRulesJSON:(NSString *)json {
    [self compileRulesJSON:json completion:nil];
}

- (void)compileRulesJSON:(NSString *)json completion:(nullable void (^)(BOOL installed))completion {
    self.generation += 1;
    NSUInteger generation = self.generation;
    self.pendingCompletion = completion;
    NSString *candidate = [NSString stringWithFormat:@"%@-%@", self.prefix, fishContentHash(json ?: @"")];
    __weak FishRuleManager *weakSelf = self;
    self.compiler(candidate, json ?: @"", ^(WKContentRuleList *list, NSError *error) {
        FishRuleManager *owner = weakSelf;
        if (!owner || generation != owner.generation) {
            if (completion) completion(NO);
            return;
        }
        void (^pending)(BOOL) = owner.pendingCompletion;
        owner.pendingCompletion = nil;
        if (error || !list) {
            owner.diagnostic = error.localizedDescription ?: @"Rule compilation failed";
            if (pending) pending(NO);
            return;
        }
        owner.ruleList = list;
        owner.identifier = candidate;
        owner.revision += 1;
        NSArray *rules = [NSJSONSerialization
            JSONObjectWithData:[json dataUsingEncoding:NSUTF8StringEncoding]
                       options:0 error:nil];
        owner.ruleCount = [rules isKindOfClass:NSArray.class] ? rules.count : 0;
        owner.diagnostic = nil;
        if (pending) pending(YES);
    });
}

- (void)applyToController:(WKUserContentController *)controller protected:(BOOL)protected {
    [controller removeAllContentRuleLists];
    if (protected && self.ruleList) [controller addContentRuleList:self.ruleList];
}
@end

@interface FishShieldSettings ()
@property(nonatomic, strong) NSUserDefaults *defaults;
@end

@implementation FishShieldSettings

- (instancetype)init {
    return [self initWithDefaults:NSUserDefaults.standardUserDefaults];
}

- (instancetype)initWithDefaults:(NSUserDefaults *)defaults {
    if (!(self = [super init])) return nil;
    _defaults = defaults;
    return self;
}

- (BOOL)enabled {
    id value = [self.defaults objectForKey:@"FishKitShieldEnabled"];
    return value ? [self.defaults boolForKey:@"FishKitShieldEnabled"] : YES;
}

- (void)setEnabled:(BOOL)enabled {
    [self.defaults setBool:enabled forKey:@"FishKitShieldEnabled"];
}

- (NSArray<NSNumber *> *)exceptions {
    NSArray *saved = [self.defaults arrayForKey:@"FishKitShieldExceptions"] ?: @[];
    NSMutableArray<NSNumber *> *out = [NSMutableArray arrayWithCapacity:4];
    for (NSUInteger i = 0; i < 4; i++) {
        NSNumber *value = i < saved.count && [saved[i] isKindOfClass:NSNumber.class] ? saved[i] : @0;
        [out addObject:value];
    }
    return out;
}

- (void)setExceptions:(NSArray<NSNumber *> *)exceptions {
    NSMutableArray<NSNumber *> *out = [NSMutableArray arrayWithCapacity:4];
    for (NSUInteger i = 0; i < 4; i++) {
        [out addObject:i < exceptions.count ? exceptions[i] : @0];
    }
    [self.defaults setObject:out forKey:@"FishKitShieldExceptions"];
}

- (BOOL)isExceptedHostID:(uint64_t)hostID {
    if (!hostID) return NO;
    for (NSNumber *value in self.exceptions) {
        if (value.unsignedLongLongValue == hostID) return YES;
    }
    return NO;
}
@end
