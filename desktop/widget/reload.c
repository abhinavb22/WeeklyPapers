// A Node module with one function, reload(kind). Node-API's binary interface never changes, so the few parts needed are declared here.
#include <stdbool.h>
#include <stddef.h>

typedef struct napi_env__ *napi_env;
typedef struct napi_value__ *napi_value;
typedef struct napi_callback_info__ *napi_callback_info;
typedef napi_value (*napi_callback)(napi_env, napi_callback_info);
int napi_get_cb_info(napi_env, napi_callback_info, size_t *, napi_value *, napi_value *, void **);
int napi_get_value_string_utf8(napi_env, napi_value, char *, size_t, size_t *);
int napi_create_function(napi_env, const char *, size_t, napi_callback, void *, napi_value *);
int napi_set_named_property(napi_env, napi_value, const char *, napi_value);

void reload_widget(const char *kind);

static napi_value reload(napi_env env, napi_callback_info info) {
    size_t count = 1;
    napi_value kind;
    char text[128];
    if (napi_get_cb_info(env, info, &count, &kind, NULL, NULL) == 0 && count == 1 && napi_get_value_string_utf8(env, kind, text, sizeof text, NULL) == 0) reload_widget(text);
    return NULL;
}

__attribute__((visibility("default"))) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
    napi_value function;
    if (napi_create_function(env, "reload", 6, reload, NULL, &function) == 0) napi_set_named_property(env, exports, "reload", function);
    return exports;
}
