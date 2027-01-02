#import "ShieldRules.h"
#if BLOOD
#import "FishCore.h"
#endif

static NSString *fishContentHash(NSString *text) {
#if BLOOD
    const uint8_t *bytes = (const uint8_t *)text.UTF8String;
    uint64_t hash = fish_content_hash(bytes, [text lengthOfBytesUsingEncoding:NSUTF8StringEncoding]);
    return [NSString stringWithFormat:@"%016llx", (unsigned long long)hash];
#else
    const uint8_t *bytes = (const uint8_t *)text.UTF8String;
    NSUInteger length = [text lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
    uint64_t hash = UINT64_C(1469598103934665603);
    for (NSUInteger i = 0; i < length; i++) {
        hash ^= bytes[i];
        hash *= UINT64_C(1099511628211);
    }
    return [NSString stringWithFormat:@"%016llx", (unsigned long long)hash];
#endif
}

NSString *FishDefaultShieldJSON(void) {
#if BLOOD
    // The rules are Blood's fixed-order JSON; the identifier hashes the
    // text, so only stability — not the serializer's byte shape — matters.
    uint8_t buffer[512];
    uint64_t length = fish_shield_default_json(buffer, sizeof(buffer));
    if (!length) return @"[]";
    return [[NSString alloc] initWithBytes:buffer length:length encoding:NSUTF8StringEncoding];
#else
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
#endif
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

// Fast string splice of the 3 default fixture rules ahead of a curated/sharded
// JSON array. Avoids parsing and re-serializing 40k-rule shards (~4 MB) with
// NSJSONSerialization synchronously on the main thread during startup.
static NSString *fishSpliceDefaultAndCuratedJSON(NSString *curatedJSON) {
    NSString *defJSON = FishDefaultShieldJSON();
    NSString *trimmedCurated = [curatedJSON stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (trimmedCurated.length < 2 || ![trimmedCurated hasPrefix:@"["] || ![trimmedCurated hasSuffix:@"]"]) {
        return defJSON;
    }
    NSString *curatedBody = [[trimmedCurated substringWithRange:NSMakeRange(1, trimmedCurated.length - 2)]
        stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (curatedBody.length == 0) return defJSON;
    NSString *trimmedDef = [defJSON stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (trimmedDef.length < 2 || ![trimmedDef hasPrefix:@"["] || ![trimmedDef hasSuffix:@"]"]) {
        return trimmedCurated;
    }
    NSString *defBody = [[trimmedDef substringWithRange:NSMakeRange(1, trimmedDef.length - 2)]
        stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (defBody.length == 0) return trimmedCurated;
    NSMutableString *out = [NSMutableString stringWithCapacity:defBody.length + curatedBody.length + 3];
    [out appendString:@"["];
    [out appendString:defBody];
    [out appendString:@","];
    [out appendString:curatedBody];
    [out appendString:@"]"];
    return out;
}

NSString *FishCombinedShieldJSON(NSString *curatedJSON) {
#if BLOOD
    // Splice the curated array body into the default rules via Blood for small
    // payloads; fall back to the ObjC string splice for multi-MB rule shards.
    const uint8_t *curated = curatedJSON.length
        ? (const uint8_t *)curatedJSON.UTF8String : (const uint8_t *)"";
    uint64_t curatedLength = curatedJSON.length
        ? [curatedJSON lengthOfBytesUsingEncoding:NSUTF8StringEncoding] : 0;
    if (curatedLength > 7000) {
        return fishSpliceDefaultAndCuratedJSON(curatedJSON);
    }
    uint8_t buffer[8192];
    uint64_t length = fish_shield_combined_json(curated, curatedLength, buffer, sizeof(buffer));
    if (!length) return FishDefaultShieldJSON();
    return [[NSString alloc] initWithBytes:buffer length:length encoding:NSUTF8StringEncoding];
#else
    return fishSpliceDefaultAndCuratedJSON(curatedJSON);
#endif
}

uint64_t FishHostID(NSString *host) {
#if BLOOD
    if (!host.length) return 0;
    const uint8_t *bytes = (const uint8_t *)host.UTF8String;
    return fish_host_id(bytes, [host lengthOfBytesUsingEncoding:NSUTF8StringEncoding]);
#else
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
#endif
}

static NSUInteger fishCountRulesInJSON(NSString *json) {
#if BLOOD
    if (!json.length) return 0;
    return (NSUInteger)fish_shield_rule_count((const uint8_t *)json.UTF8String,
        [json lengthOfBytesUsingEncoding:NSUTF8StringEncoding]);
#else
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
#endif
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
@property(nonatomic, readwrite) BOOL compiling;
@property(nonatomic, strong, nullable) WKUserScript *cachedScriptletUserScript;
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
    _cachedScriptletUserScript = _scriptletJS.length
        ? [[WKUserScript alloc] initWithSource:_scriptletJS
                                 injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                              forMainFrameOnly:NO]
        : nil;
    self.scriptletRevision += 1;
}

- (void)compileRulesJSON:(NSString *)json {
    [self compileRulesJSON:json completion:nil];
}

- (void)compileRulesJSON:(NSString *)json completion:(nullable void (^)(BOOL installed))completion {
    self.generation += 1;
    NSUInteger generation = self.generation;
    self.compiling = YES;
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
        owner.compiling = NO;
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
    self.compiling = YES;
    NSUInteger generation = self.generation;
    NSUInteger total = jsonShards.count;
    NSArray<NSString *> *shardsCopy = [jsonShards copy];
    NSString *prefixCopy = [self.prefix copy];
    BOOL asyncPrep = self.usesDefaultStore;
    __weak FishRuleManager *weakSelf = self;
    void (^launchCompiled)(NSArray<NSString *> *, NSArray<NSNumber *> *) = ^(NSArray<NSString *> *candidates, NSArray<NSNumber *> *counts) {
        FishRuleManager *strongSelf = weakSelf;
        if (!strongSelf || generation != strongSelf.generation) return;
        NSMutableArray *compiled = [NSMutableArray arrayWithCapacity:total];
        for (NSUInteger i = 0; i < total; i++) [compiled addObject:[NSNull null]];
        __block NSUInteger remaining = total;
        __block NSUInteger totalRules = 0;
        __block NSString *firstError = nil;
        for (NSUInteger i = 0; i < total; i++) {
            NSString *json = shardsCopy[i];
            NSString *candidate = candidates[i];
            NSUInteger shardCount = counts[i].unsignedIntegerValue;
            strongSelf.compiler(candidate, json ?: @"", ^(WKContentRuleList *list, NSError *error) {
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
                    owner.compiling = NO;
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
                owner.compiling = NO;
                if (completion) completion(YES);
            });
        }
    };
    void (^prepare)(void) = ^{
        NSMutableArray<NSString *> *candidates = [NSMutableArray arrayWithCapacity:total];
        NSMutableArray<NSNumber *> *counts = [NSMutableArray arrayWithCapacity:total];
        for (NSUInteger i = 0; i < total; i++) {
            NSString *json = shardsCopy[i] ?: @"";
            [candidates addObject:[NSString stringWithFormat:@"%@-s%lu-%@", prefixCopy, (unsigned long)i, fishContentHash(json)]];
            [counts addObject:@(fishCountRulesInJSON(json))];
        }
        if (asyncPrep) {
            dispatch_async(dispatch_get_main_queue(), ^{
                launchCompiled(candidates, counts);
            });
        } else {
            launchCompiled(candidates, counts);
        }
    };
    if (asyncPrep) {
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), prepare);
    } else {
        prepare();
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
    if (self.cachedScriptletUserScript) {
        [controller addUserScript:self.cachedScriptletUserScript];
    } else if (self.scriptletJS.length) {
        WKUserScript *script = [[WKUserScript alloc] initWithSource:self.scriptletJS
                                                      injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                                   forMainFrameOnly:NO];
        self.cachedScriptletUserScript = script;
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
    NSMutableArray<NSNumber *> *out = [NSMutableArray arrayWithCapacity:saved.count];
    for (id value in saved) {
        if ([value isKindOfClass:NSNumber.class]) [out addObject:value];
    }
    // F21: variable-length exception list, capped at 64 slots.
    if (out.count > 64) return [out subarrayWithRange:NSMakeRange(0, 64)];
    return out;
}

- (void)setExceptions:(NSArray<NSNumber *> *)exceptions {
    NSMutableArray<NSNumber *> *out = [NSMutableArray arrayWithCapacity:exceptions.count];
    for (id value in exceptions) {
        if ([value isKindOfClass:NSNumber.class] && ((NSNumber *)value).unsignedLongLongValue != 0) {
            [out addObject:value];
        }
    }
    if (out.count > 64) {
        NSArray<NSNumber *> *capped = [out subarrayWithRange:NSMakeRange(0, 64)];
        [self.defaults setObject:capped forKey:@"FishKitShieldExceptions"];
        return;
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

#pragma mark - F21 userscripts

@interface FishUserScript ()
@property(nonatomic, copy, readwrite) NSString *name;
@property(nonatomic, copy, readwrite) NSString *source;
@property(nonatomic, copy, readwrite) NSArray<NSString *> *matchHosts;
@property(nonatomic, copy, readwrite) NSArray<NSString *> *excludeHosts;
@property(nonatomic, assign, readwrite) BOOL matchAll;
@property(nonatomic, assign, readwrite) WKUserScriptInjectionTime runAt;
@property(nonatomic, assign, readwrite) BOOL noFrames;
@end

@implementation FishUserScript

// Extracts the host pattern from a @match/@include pattern
// ("*://*.youtube.com/*" → "*.youtube.com", "https://a.b/*" → "a.b").
static NSString *FishUserScriptHostPattern(NSString *pattern) {
    NSRange scheme = [pattern rangeOfString:@"://"];
    NSString *rest = scheme.location == NSNotFound ? pattern : [pattern substringFromIndex:(scheme.location + scheme.length)];
    NSRange slash = [rest rangeOfString:@"/"];
    NSString *host = slash.location == NSNotFound ? rest : [rest substringToIndex:slash.location];
    host = host.lowercaseString;
    if (host.length == 0 || [host isEqualToString:@"*"]) return nil;
    return host;
}

// Matches one metadata key with a strict boundary: "@key value", "@key=value"
// or bare "@key". "@namespace" must not satisfy the "name" key.
static BOOL FishUserScriptMetaValue(NSString *line, NSString *key, NSString **valueOut) {
    NSString *prefix = [NSString stringWithFormat:@"@%@", key];
    if (![line hasPrefix:prefix]) return NO;
    NSUInteger after = prefix.length;
    if (line.length > after) {
        unichar c = [line characterAtIndex:after];
        if (c != ' ' && c != '\t' && c != '=') return NO;
    }
    NSString *value = line.length > after ? [line substringFromIndex:after] : @"";
    if ([value hasPrefix:@"="]) value = [value substringFromIndex:1];
    *valueOut = [value stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    return YES;
}

// F21: GM_getValue/GM_setValue/GM_deleteValue/GM_listKeys/GM_info backed by
// the page's localStorage under a "surffish-us:" namespace. Prepended to the
// parsed source so userscripts get working storage without a native bridge.
static NSString *FishUserScriptGMShim(NSString *name) {
    NSMutableString *jsonName = [NSMutableString stringWithString:@"\""];
    for (NSUInteger i = 0; i < name.length; i++) {
        unichar c = [name characterAtIndex:i];
        if (c == '"' || c == '\\') [jsonName appendFormat:@"\\%C", c];
        else if (c < 32) [jsonName appendFormat:@"\\u%04X", c];
        else [jsonName appendFormat:@"%C", c];
    }
    [jsonName appendString:@"\""];
    return [NSString stringWithFormat:
        @"(function(){try{if(typeof GM_getValue===\"function\"&&typeof GM_setValue===\"function\")return;"
        @"var P=\"surffish-us:\";function K(n){return P+n;}"
        @"window.GM_getValue=function(n,d){try{var v=localStorage.getItem(K(n));if(v===null)return d===undefined?null:d;return JSON.parse(v);}catch(_){return d===undefined?null:d;}};"
        @"window.GM_setValue=function(n,v){try{localStorage.setItem(K(n),JSON.stringify(v));}catch(_){}};"
        @"window.GM_deleteValue=function(n){try{localStorage.removeItem(K(n));}catch(_){}};"
        @"window.GM_listKeys=function(){var r=[];try{for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);if(k&&k.indexOf(P)===0)r.push(k.slice(P.length));}}catch(_){}return r;};"
        @"window.GM_info={script:{name:%@}};"
        @"}catch(_){}})();\n", jsonName];
}

+ (nullable instancetype)userScriptWithContents:(NSString *)contents {
    if (contents.length == 0) return nil;
    FishUserScript *script = [[FishUserScript alloc] init];
    script.source = contents;
    script.name = @"";
    script.matchHosts = @[];
    script.excludeHosts = @[];
    script.matchAll = NO;
    script.runAt = WKUserScriptInjectionTimeAtDocumentStart;
    script.noFrames = NO;
    NSMutableArray<NSString *> *matches = [NSMutableArray array];
    NSMutableArray<NSString *> *excludes = [NSMutableArray array];
    for (NSString *line in [contents componentsSeparatedByString:@"\n"]) {
        NSString *trimmed = [line stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
        // Metadata lines live inside the leading /* */ or // comment block;
        // stop at the first line that is neither a comment fragment nor @key.
        if (trimmed.length > 0 && ![trimmed hasPrefix:@"@"] && ![trimmed hasPrefix:@"/*"]
            && ![trimmed hasPrefix:@"*"] && ![trimmed hasPrefix:@"//"]) {
            break;
        }
        // Strip comment markers so "// @name x", "/* @name x */" and
        // "* @name x" all reduce to "@name x".
        NSUInteger metaStart = 0;
        while (metaStart < trimmed.length
            && ([@"/* \t" containsString:[trimmed substringWithRange:NSMakeRange(metaStart, 1)]])) {
            metaStart++;
        }
        NSString *meta = metaStart > 0 ? [trimmed substringFromIndex:metaStart] : trimmed;
        NSString *value = nil;
        if (FishUserScriptMetaValue(meta, @"match", &value)
            || FishUserScriptMetaValue(meta, @"include", &value)) {
            if (value.length == 0) continue;
            if ([value isEqualToString:@"*"]) {
                script.matchAll = YES;
            } else {
                NSString *host = FishUserScriptHostPattern(value);
                if (host) [matches addObject:host];
            }
        } else if (FishUserScriptMetaValue(meta, @"exclude", &value)) {
            NSString *host = value.length ? FishUserScriptHostPattern(value) : nil;
            if (host) [excludes addObject:host];
        } else if (FishUserScriptMetaValue(meta, @"name", &value)) {
            if (!script.name.length && value.length) script.name = value;
        } else if (FishUserScriptMetaValue(meta, @"run-at", &value)) {
            if ([value isEqualToString:@"document-end"] || [value isEqualToString:@"document-idle"]) {
                script.runAt = WKUserScriptInjectionTimeAtDocumentEnd;
            } else {
                script.runAt = WKUserScriptInjectionTimeAtDocumentStart;
            }
        } else if ([meta hasPrefix:@"@noframes"]) {
            script.noFrames = YES;
        }
    }
    script.matchHosts = matches.count ? matches : @[];
    script.excludeHosts = excludes.count ? excludes : @[];
    script.source = [FishUserScriptGMShim(script.name) stringByAppendingString:contents];
    return script;
}

+ (BOOL)host:(NSString *)host matchesPattern:(NSString *)pattern {
    if (pattern.length == 0) return NO;
    if ([pattern isEqualToString:@"*"]) return YES;
    if ([pattern hasPrefix:@"*."]) {
        NSString *bare = [pattern substringFromIndex:2];
        NSString *suffix = [NSString stringWithFormat:@".%@", bare];
        return [host isEqualToString:bare] || [host hasSuffix:suffix];
    }
    return [host isEqualToString:pattern];
}

- (BOOL)matchesHost:(NSString *)host {
    if (host.length == 0) return NO;
    NSString *lower = host.lowercaseString;
    for (NSString *pattern in self.excludeHosts) {
        if ([FishUserScript host:lower matchesPattern:pattern]) return NO;
    }
    if (self.matchAll) return YES;
    if (self.matchHosts.count == 0) return YES;
    for (NSString *pattern in self.matchHosts) {
        if ([FishUserScript host:lower matchesPattern:pattern]) return YES;
    }
    return NO;
}
@end

#pragma mark - F21 nav rules

@interface FishNavRule : NSObject
@property(nonatomic, copy) NSString *urlFilter;
@property(nonatomic, strong, nullable) NSRegularExpression *regex;
@property(nonatomic, copy) NSArray<NSString *> *ifDomains;
@property(nonatomic, copy) NSArray<NSString *> *unlessDomains;
@property(nonatomic, copy) NSArray<NSString *> *removeParams;
@end

@implementation FishNavRule

- (BOOL)domainMatches:(NSString *)host patterns:(NSArray<NSString *> *)patterns {
    for (NSString *raw in patterns) {
        NSString *pattern = raw.lowercaseString;
        if ([pattern hasPrefix:@"*"]) pattern = [pattern substringFromIndex:1];
        if (pattern.length == 0) continue;
        if ([host isEqualToString:pattern] || [host hasSuffix:[NSString stringWithFormat:@".%@", pattern]]) {
            return YES;
        }
    }
    return NO;
}

- (BOOL)param:(NSString *)name matches:(NSString *)pattern {
    if (pattern.length == 0) return NO;
    if ([pattern hasSuffix:@"*"]) {
        return [name hasPrefix:[pattern substringToIndex:(pattern.length - 1)]];
    }
    return [name isEqualToString:pattern];
}

- (BOOL)matchesHost:(NSString *)host absoluteURL:(NSString *)absolute {
    if (self.ifDomains.count > 0 && ![self domainMatches:host patterns:self.ifDomains]) return NO;
    if (self.unlessDomains.count > 0 && [self domainMatches:host patterns:self.unlessDomains]) return NO;
    if (!self.regex) return NO;
    NSRange range = NSMakeRange(0, absolute.length);
    return [self.regex firstMatchInString:absolute options:0 range:range] != nil;
}
@end

@interface FishNavRuleEngine ()
@property(nonatomic, strong) NSArray<FishNavRule *> *rules;
@end

@implementation FishNavRuleEngine

+ (instancetype)engineWithJSON:(NSString *)json {
    FishNavRuleEngine *engine = [[FishNavRuleEngine alloc] init];
    engine.rules = @[];
    if (json.length == 0 || [json isEqualToString:@"[]"]) return engine;
    NSData *data = [json dataUsingEncoding:NSUTF8StringEncoding];
    if (!data) return engine;
    NSError *error = nil;
    id parsed = [NSJSONSerialization JSONObjectWithData:data options:0 error:&error];
    if (error || ![parsed isKindOfClass:NSArray.class]) return engine;
    NSMutableArray<FishNavRule *> *rules = [NSMutableArray array];
    for (id item in (NSArray *)parsed) {
        if (![item isKindOfClass:NSDictionary.class]) continue;
        NSDictionary *dict = item;
        FishNavRule *rule = [[FishNavRule alloc] init];
        rule.urlFilter = [dict[@"url-filter"] isKindOfClass:NSString.class] ? dict[@"url-filter"] : @"";
        if (rule.urlFilter.length == 0) continue;
        rule.regex = [NSRegularExpression regularExpressionWithPattern:rule.urlFilter options:0 error:nil];
        if (!rule.regex) continue;
        rule.ifDomains = [dict[@"if-domain"] isKindOfClass:NSArray.class] ? dict[@"if-domain"] : @[];
        rule.unlessDomains = [dict[@"unless-domain"] isKindOfClass:NSArray.class] ? dict[@"unless-domain"] : @[];
        rule.removeParams = [dict[@"remove"] isKindOfClass:NSArray.class] ? dict[@"remove"] : @[];
        if (rule.removeParams.count == 0) continue;
        [rules addObject:rule];
    }
    engine.rules = rules;
    return engine;
}

- (NSUInteger)ruleCount {
    return self.rules.count;
}

- (nullable NSURL *)transformURL:(NSURL *)url {
    if (!url || url.host.length == 0 || self.rules.count == 0) return url;
    NSURLComponents *components = [NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:NO];
    if (!components) return url;
    NSArray<NSURLQueryItem *> *items = components.queryItems;
    if (items.count == 0) return url;
    NSString *host = url.host.lowercaseString;
    NSString *absolute = url.absoluteString;
    NSMutableArray<NSURLQueryItem *> *kept = [NSMutableArray arrayWithCapacity:items.count];
    BOOL changed = NO;
    for (NSURLQueryItem *item in items) {
        NSString *name = item.name ?: @"";
        BOOL dropped = NO;
        for (FishNavRule *rule in self.rules) {
            if (![rule matchesHost:host absoluteURL:absolute]) continue;
            for (NSString *pattern in rule.removeParams) {
                if ([rule param:name matches:pattern]) { dropped = YES; break; }
            }
            if (dropped) break;
        }
        if (dropped) changed = YES;
        else [kept addObject:item];
    }
    if (!changed) return url;
    components.queryItems = kept.count > 0 ? kept : nil;
    return components.URL ?: url;
}
@end
