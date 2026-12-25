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

static NSUInteger fishCountRulesInJSON(NSString *json) {
    if (!json.length) return 0;
    const char *p = json.UTF8String;
    if (!p) return 0;
    static const char needle[] = "\"trigger\"";
    const size_t nlen = sizeof(needle) - 1;
    NSUInteger count = 0;
    while ((p = strstr(p, needle)) != NULL) {
        count += 1;
        p += nlen;
    }
    return count;
}

@interface FishRuleManager ()
@property(nonatomic, copy) NSString *prefix;
@property(nonatomic, copy) FishRuleCompiler compiler;
@property(nonatomic) BOOL usesDefaultStore;
@property(nonatomic) NSUInteger generation;
@property(nonatomic, copy, nullable) NSString *identifier;
@property(nonatomic, copy, nullable) NSString *diagnostic;
@property(nonatomic, strong, nullable) WKContentRuleList *ruleList;
@property(nonatomic, copy) NSArray<WKContentRuleList *> *ruleLists;
@property(nonatomic, readwrite) NSUInteger ruleCount;
@property(nonatomic) NSUInteger revision;
@property(nonatomic, readwrite) NSUInteger scriptletRevision;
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
    _ruleLists = @[];
    if (compiler) {
        _compiler = [compiler copy];
        _usesDefaultStore = NO;
    } else {
        _usesDefaultStore = YES;
        __weak FishRuleManager *weakSelf = self;
        _compiler = [^(NSString *identifier, NSString *json, void (^done)(WKContentRuleList *, NSError *)) {
            (void)weakSelf;
            WKContentRuleListStore *store = [WKContentRuleListStore defaultStore];
            [store lookUpContentRuleListForIdentifier:identifier
                                    completionHandler:^(WKContentRuleList *cached, NSError *lookupErr) {
                if (cached && !lookupErr) {
                    done(cached, nil);
                    return;
                }
                [store compileContentRuleListForIdentifier:identifier
                                    encodedContentRuleList:json
                                         completionHandler:done];
            }];
        } copy];
    }
    return self;
}

- (void)setScriptletJS:(nullable NSString *)scriptletJS {
    if (_scriptletJS == scriptletJS || [_scriptletJS isEqualToString:scriptletJS]) return;
    _scriptletJS = [scriptletJS copy];
    self.scriptletRevision += 1;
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
        owner.ruleLists = @[list];
        owner.identifier = candidate;
        owner.revision += 1;
        owner.ruleCount = fishCountRulesInJSON(json ?: @"");
        owner.diagnostic = nil;
        if (pending) pending(YES);
    });
}

- (void)compileRuleShards:(NSArray<NSString *> *)jsonShards completion:(nullable void (^)(BOOL installed))completion {
    if (!jsonShards.count) {
        if (completion) completion(NO);
        return;
    }
    if (jsonShards.count == 1) {
        [self compileRulesJSON:jsonShards.firstObject completion:completion];
        return;
    }
    self.generation += 1;
    NSUInteger generation = self.generation;
    NSUInteger total = jsonShards.count;
    NSMutableArray *compiled = [NSMutableArray arrayWithCapacity:total];
    for (NSUInteger i = 0; i < total; i++) [compiled addObject:[NSNull null]];
    __block NSUInteger remaining = total;
    __block NSUInteger totalRules = 0;
    __block NSString *firstError = nil;
    __weak FishRuleManager *weakSelf = self;
    for (NSUInteger i = 0; i < total; i++) {
        NSString *json = jsonShards[i];
        NSString *candidate = [NSString stringWithFormat:@"%@-s%lu-%@", self.prefix, (unsigned long)i, fishContentHash(json ?: @"")];
        NSUInteger shardCount = fishCountRulesInJSON(json ?: @"");
        self.compiler(candidate, json ?: @"", ^(WKContentRuleList *list, NSError *error) {
            FishRuleManager *owner = weakSelf;
            if (!owner || generation != owner.generation) return;
            if (list) {
                compiled[i] = list;
                totalRules += shardCount;
            } else if (!firstError) {
                firstError = error.localizedDescription ?: @"Shard compilation failed";
            }
            remaining -= 1;
            if (remaining > 0) return;
            NSMutableArray<WKContentRuleList *> *good = [NSMutableArray array];
            for (id item in compiled) {
                if (item != [NSNull null]) [good addObject:item];
            }
            if (!good.count) {
                owner.diagnostic = firstError ?: @"Rule compilation failed";
                if (completion) completion(NO);
                return;
            }
            owner.ruleLists = good.copy;
            owner.ruleList = good.firstObject;
            owner.identifier = candidate;
            owner.revision += 1;
            owner.ruleCount = totalRules;
            owner.diagnostic = nil;
            if (completion) completion(YES);
        });
    }
}

- (void)applyToController:(WKUserContentController *)controller protected:(BOOL)protected {
    [controller removeAllContentRuleLists];
    [controller removeAllUserScripts];
    if (!protected) return;
    if (self.ruleLists.count) {
        for (WKContentRuleList *list in self.ruleLists) {
            [controller addContentRuleList:list];
        }
    } else if (self.ruleList) {
        [controller addContentRuleList:self.ruleList];
    }
    if (self.scriptletJS.length) {
        WKUserScript *script = [[WKUserScript alloc] initWithSource:self.scriptletJS
                                                      injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                                   forMainFrameOnly:NO];
        [controller addUserScript:script];
    }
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
