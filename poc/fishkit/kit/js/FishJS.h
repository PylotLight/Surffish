#import <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

// Minimal QuickJS bridge for FishKit F8. The host owns the runtime, budget
// and emitted commands; scripts only see the injected `native` object.
typedef struct FishJSRuntime FishJSRuntime;
typedef void (*FishJSEmit)(const char *json, void *context);

FishJSRuntime *fish_js_create(FishJSEmit emit, void *context, char **error);
int fish_js_run(FishJSRuntime *runtime, const char *source, char **error);
char *fish_js_call(FishJSRuntime *runtime, const char *name, const char *json, char **error);
void fish_js_destroy(FishJSRuntime *runtime);
void fish_js_free(char *value);
const char *fish_js_version(void);

#ifdef __cplusplus
}
#endif
