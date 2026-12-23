#include "FishJS.h"
#include "vendor/quickjs.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// QuickJS calls the interrupt handler every JS_INTERRUPT_COUNTER_INIT (10000)
// poll points, and loop back edges and every JS_Call poll. A bounded job must
// therefore exhaust a small handler budget, not a huge poll count: 32 handler
// calls ≈ 320k polls, which stops long jobs while real interactions (a few
// hundred polls) never come close.
#define FISH_JS_INTERRUPT_BUDGET 32
#define FISH_JS_MEMORY_LIMIT (16u * 1024u * 1024u)
#define FISH_JS_STACK_LIMIT (1024u * 1024u)

struct FishJSRuntime {
    JSRuntime *runtime;
    JSContext *context;
    FishJSEmit emit;
    void *contextPointer;
    int budget;
};

static uint64_t fishContentHash(const char *text) {
    uint64_t hash = UINT64_C(1469598103934665603);
    for (const unsigned char *p = (const unsigned char *)text; *p; p++) {
        hash ^= *p;
        hash *= UINT64_C(1099511628211);
    }
    return hash;
}

const char *fish_js_version(void) {
    static char version[64];
    // Pinned by kit/js/vendor/VENDOR.json and revalidated by the audit.
    snprintf(version, sizeof(version), "quickjs-2025-04-26-%016llx",
             (unsigned long long)fishContentHash("quickjs-2025-04-26"));
    return version;
}

static void fishSetError(char **error, const char *message) {
    if (!error) return;
    const char *text = message ? message : "unknown error";
    size_t length = strlen(text);
    char *copy = malloc(length + 1);
    if (copy) memcpy(copy, text, length + 1);
    *error = copy;
}

// JS_ToCString returns NULL for an exception value, so pop the exception into
// its object form before converting. Records the message in *error.
static void fishErrorText(JSContext *context, char **error) {
    JSValue exception = JS_GetException(context);
    if (JS_IsException(exception)) {
        fishSetError(error, "unknown error");
        JS_FreeValue(context, exception);
        return;
    }
    const char *text = JS_ToCString(context, exception);
    fishSetError(error, text);
    JS_FreeCString(context, text);
    JS_FreeValue(context, exception);
}

static int fishInterrupt(JSRuntime *runtime, void *opaque) {
    (void)runtime;
    FishJSRuntime *owner = opaque;
    if (!owner || !owner->budget) return 0;
    owner->budget--;
    if (owner->budget) return 0;
    return 1;
}

static JSValue fishJSONStringify(JSContext *context, JSValue value) {
    JSValue global = JS_GetGlobalObject(context);
    JSValue json = JS_GetPropertyStr(context, global, "JSON");
    JS_FreeValue(context, global);
    if (JS_IsException(json)) return json;
    JSValue stringify = JS_GetPropertyStr(context, json, "stringify");
    JS_FreeValue(context, json);
    if (JS_IsException(stringify)) return stringify;
    JSValue result = JS_Call(context, stringify, JS_UNDEFINED, 1, &value);
    JS_FreeValue(context, stringify);
    return result;
}

// Resolve a dotted global path such as "FishCounter.snapshot". The caller
// owns the returned value.
static JSValue fishGetPropertyPath(JSContext *context, JSValue global, const char *name) {
    JSValue current = JS_DupValue(context, global);
    const char *cursor = name;
    for (;;) {
        const char *dot = strchr(cursor, '.');
        size_t length = dot ? (size_t)(dot - cursor) : strlen(cursor);
        if (!length || length >= 128) {
            JS_FreeValue(context, current);
            return JS_UNDEFINED;
        }
        char segment[128];
        memcpy(segment, cursor, length);
        segment[length] = '\0';
        JSValue next = JS_GetPropertyStr(context, current, segment);
        JS_FreeValue(context, current);
        current = next;
        if (JS_IsException(current) || JS_IsUndefined(current) || JS_IsNull(current)) return current;
        if (!dot) break;
        cursor = dot + 1;
    }
    return current;
}

static JSValue fishNativeEmit(JSContext *context, JSValueConst thisValue, int argc, JSValueConst *argv) {
    (void)thisValue;
    FishJSRuntime *owner = JS_GetContextOpaque(context);
    if (owner && owner->emit && argc >= 1) {
        JSValue value = JS_ToString(context, argv[0]);
        const char *text = JS_ToCString(context, value);
        if (text) owner->emit(text, owner->contextPointer);
        JS_FreeCString(context, text);
        JS_FreeValue(context, value);
    }
    return JS_UNDEFINED;
}

FishJSRuntime *fish_js_create(FishJSEmit emit, void *context, char **error) {
    FishJSRuntime *owner = calloc(1, sizeof(*owner));
    if (!owner) { fishSetError(error, "out of memory"); return NULL; }
    owner->runtime = JS_NewRuntime();
    owner->context = owner->runtime ? JS_NewContext(owner->runtime) : NULL;
    if (!owner->runtime || !owner->context) {
        fishSetError(error, "out of memory");
        fish_js_destroy(owner);
        return NULL;
    }
    owner->emit = emit;
    owner->contextPointer = context;
    owner->budget = FISH_JS_INTERRUPT_BUDGET;
    JS_SetRuntimeOpaque(owner->runtime, owner);
    JS_SetContextOpaque(owner->context, owner);
    JS_SetMemoryLimit(owner->runtime, FISH_JS_MEMORY_LIMIT);
    JS_SetMaxStackSize(owner->runtime, FISH_JS_STACK_LIMIT);
    JS_SetInterruptHandler(owner->runtime, fishInterrupt, owner);
    JSValue global = JS_GetGlobalObject(owner->context);
    JSValue native = JS_NewObject(owner->context);
    JS_SetPropertyStr(owner->context, native, "emit",
                      JS_NewCFunction(owner->context, fishNativeEmit, "emit", 1));
    JS_SetPropertyStr(owner->context, global, "native", native);
    JS_FreeValue(owner->context, global);
    return owner;
}

int fish_js_run(FishJSRuntime *owner, const char *source, char **error) {
    if (!owner || !source) { fishSetError(error, "missing runtime or source"); return -1; }
    owner->budget = FISH_JS_INTERRUPT_BUDGET;
    JSValue value = JS_Eval(owner->context, source, strlen(source), "fishkit.js", JS_EVAL_FLAG_STRICT);
    if (JS_IsException(value)) {
        JS_FreeValue(owner->context, value);
        fishErrorText(owner->context, error);
        return -1;
    }
    JS_FreeValue(owner->context, value);
    return 0;
}

char *fish_js_call(FishJSRuntime *owner, const char *name, const char *json, char **error) {
    if (!owner || !name) { fishSetError(error, "missing runtime or function"); return NULL; }
    JSValue global = JS_GetGlobalObject(owner->context);
    JSValue target = fishGetPropertyPath(owner->context, global, name);
    JS_FreeValue(owner->context, global);
    if (JS_IsException(target)) {
        JS_FreeValue(owner->context, target);
        fishErrorText(owner->context, error);
        return NULL;
    }
    if (JS_IsUndefined(target) || JS_IsNull(target)) {
        JS_FreeValue(owner->context, target);
        fishSetError(error, "missing global function");
        return NULL;
    }
    JSValue argument = JS_UNDEFINED;
    if (json) {
        argument = JS_ParseJSON(owner->context, json, strlen(json), "argument.json");
        if (JS_IsException(argument)) {
            JS_FreeValue(owner->context, target);
            JS_FreeValue(owner->context, argument);
            fishErrorText(owner->context, error);
            return NULL;
        }
    }
    owner->budget = FISH_JS_INTERRUPT_BUDGET;
    JSValue result = JS_Call(owner->context, target, JS_UNDEFINED, json ? 1 : 0, json ? &argument : NULL);
    JS_FreeValue(owner->context, target);
    if (json) JS_FreeValue(owner->context, argument);
    if (JS_IsException(result)) {
        JS_FreeValue(owner->context, result);
        fishErrorText(owner->context, error);
        return NULL;
    }
    JSValue text = fishJSONStringify(owner->context, result);
    JS_FreeValue(owner->context, result);
    if (JS_IsException(text)) {
        JS_FreeValue(owner->context, text);
        fishErrorText(owner->context, error);
        return NULL;
    }
    const char *copy = JS_ToCString(owner->context, text);
    char *out = copy ? strdup(copy) : NULL;
    JS_FreeCString(owner->context, copy);
    JS_FreeValue(owner->context, text);
    if (!out) fishSetError(error, "out of memory");
    return out;
}

void fish_js_destroy(FishJSRuntime *owner) {
    if (!owner) return;
    if (owner->context) JS_FreeContext(owner->context);
    if (owner->runtime) JS_FreeRuntime(owner->runtime);
    free(owner);
}

void fish_js_free(char *value) { free(value); }
