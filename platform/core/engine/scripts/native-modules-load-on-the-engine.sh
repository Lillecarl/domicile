#!/usr/bin/env bash
# Checks that an Electron app's native module loads and runs in the engine's
# `chrome` run as Node (ELECTRON_RUN_AS_NODE, patch 0339). See "Running an
# app" in docs/architecture/ELECTRON-APPS.md.
#
# - **The engine exports Node's API** (patch 0340): the module, built here,
#   calls N-API, libuv, and Node's and V8's C++ API by name, as an app's
#   native modules do.
# - **Node's calls into the module pass cfi-icall** (node patch
#   domicile_node_s_calls_into_a_native_module_are_exempt_from_cfi): Node calls
#   the module's entry point, a function the module gave it, and its cleanup
#   hook; and libuv calls back work the module queued (node patch
#   domicile_libuv_s_calls_into_a_native_module_are_exempt_from_cfi). Only the
#   official build checks indirect calls, so this check also runs against the
#   packaged release (check-the-packaged-release.sh).
# - **A report names glibc's version**: detect-libc asks
#   process.report.getReport() for it to pick a native module's build, and
#   Node no longer looks the function up to call it through a pointer (node
#   patch domicile_node_s_report_reads_glibc_s_version_without_a_pointer_call).
# - **The control**: a module calling a symbol no build has fails, so the
#   check can see a missing export.
#
# Builds the modules with their own declarations, so they need no headers or
# C library.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
. "$ROOT/platform/core/engine/scripts/lib-engine-guard.sh"
require_engine_out

CHROME="$ENGINE_OUT/chrome"
[ -x "$CHROME" ] || {
  annotate "the build produced no chrome in $ENGINE_OUT"
  exit 1
}
# The tree's clang, or the shell's C compiler where there is no tree beside
# the build (a packaged release).
CC_BIN="$ENGINE_DIR/third_party/llvm-build/Release+Asserts/bin/clang"
CC_LD=(-fuse-ld=lld)
if [ ! -x "$CC_BIN" ]; then
  CC_BIN="$(command -v cc || true)"
  CC_LD=()
fi
[ -n "$CC_BIN" ] || {
  annotate "no C compiler to build the native module with: no clang in $ENGINE_DIR and no cc on PATH"
  exit 1
}

dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT

# build <name> <extra C>: <name>.node. Its exports.call(f) calls f back
# through a function the module gives Node, and answers
# "uv <libuv version> <f's answer>"; a cleanup hook it adds runs as Node
# exits, which must then exit cleanly; work it queues on libuv's thread pool
# says "queued work done" on stderr when libuv calls it back. The C++ names are written mangled:
# v8::Isolate::GetCurrent() and node::GetCurrentEventLoop(v8::Isolate*).
build() {
  cat >"$dir/$1.c" <<C
typedef void *napi_env;
typedef void *napi_value;
typedef void *napi_callback_info;
typedef napi_value (*napi_callback)(napi_env, napi_callback_info);
int napi_create_string_utf8(napi_env, const char *, unsigned long, napi_value *);
int napi_create_function(napi_env, const char *, unsigned long, napi_callback,
                         void *, napi_value *);
int napi_set_named_property(napi_env, napi_value, const char *, napi_value);
int napi_get_cb_info(napi_env, napi_callback_info, unsigned long *,
                     napi_value *, napi_value *, void **);
int napi_call_function(napi_env, napi_value, napi_value, unsigned long,
                       const napi_value *, napi_value *);
int napi_get_value_string_utf8(napi_env, napi_value, char *, unsigned long,
                               unsigned long *);
int napi_add_env_cleanup_hook(napi_env, void (*)(void *), void *);
typedef struct { void *opaque[64]; } uv_work_t;
void *uv_default_loop(void);
int uv_queue_work(void *, uv_work_t *, void (*)(uv_work_t *),
                  void (*)(uv_work_t *, int));
long write(int, const void *, unsigned long);
const char *uv_version_string(void);
void *_ZN2v87Isolate10GetCurrentEv(void);
void *_ZN4node19GetCurrentEventLoopEPN2v87IsolateE(void *);
$2
static napi_value call(napi_env env, napi_callback_info info) {
  unsigned long argc = 1;
  napi_value f, answer, loaded;
  char text[128] = "uv ";
  unsigned long n;
  const char *version = uv_version_string();
  int i = 3;
  if (!_ZN4node19GetCurrentEventLoopEPN2v87IsolateE(
          _ZN2v87Isolate10GetCurrentEv()))
    return 0;
  for (; version[i - 3] && i < 60; i++) text[i] = version[i - 3];
  text[i++] = ' ';
  if (napi_get_cb_info(env, info, &argc, &f, 0, 0) != 0 || argc != 1) return 0;
  if (napi_call_function(env, f, f, 0, 0, &answer) != 0) return 0;
  if (napi_get_value_string_utf8(env, answer, text + i, 60, &n) != 0) return 0;
  if (napi_create_string_utf8(env, text, i + n, &loaded) != 0) return 0;
  return loaded;
}
static void cleanup(void *arg) { (void)arg; }
static uv_work_t work;
static void off_the_loop(uv_work_t *req) { (void)req; }
static void back_on_the_loop(uv_work_t *req, int status) {
  (void)req;
  if (status == 0) write(2, "queued work done\n", 17);
}
int node_api_module_get_api_version_v1(void) { return 8; }
napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  napi_value f;
  if (napi_create_function(env, "call", 4, call, 0, &f) != 0) return 0;
  napi_set_named_property(env, exports, "call", f);
  if (napi_add_env_cleanup_hook(env, cleanup, 0) != 0) return 0;
  if (uv_queue_work(uv_default_loop(), &work, off_the_loop, back_on_the_loop) != 0)
    return 0;
  return exports;
}
C
  "$CC_BIN" -shared -fPIC -nostdlib "${CC_LD[@]}" -O1 \
    -o "$dir/$1.node" "$dir/$1.c"
}
build native "" || {
  annotate "could not build the native module with $CC_BIN"
  exit 1
}
build control "void domicile_no_such_symbol(void);
__attribute__((constructor)) static void missing(void) { domicile_no_such_symbol(); }" || {
  annotate "could not build the control native module with $CC_BIN"
  exit 1
}

# Only stdout is the answer: Chromium or Node may log to stderr.
if ! out="$(env ELECTRON_RUN_AS_NODE=1 "$CHROME" \
  -p 'require(process.argv[1]).call(() => "called")' "$dir/native.node" \
  2>"$dir/stderr")"; then
  annotate "a native module did not load and run in the engine's chrome run as Node: $(tr '\n' ';' <"$dir/stderr" | tail -c 2000)"
  exit 1
fi
grep -q "queued work done" "$dir/stderr" || {
  annotate "libuv never called back the work a native module queued in the engine's chrome run as Node: $(tr '\n' ';' <"$dir/stderr" | tail -c 2000)"
  exit 1
}
[[ "$out" == "uv "[0-9]*" called" ]] || {
  annotate "a native module ran in the engine's chrome run as Node but answered: $out"
  exit 1
}
echo "native module in chrome as Node: $out"

if ! glibc="$(env ELECTRON_RUN_AS_NODE=1 "$CHROME" \
  -p 'process.report.getReport().header.glibcVersionRuntime' 2>"$dir/stderr")"; then
  annotate "process.report.getReport() failed in the engine's chrome run as Node: $(tr '\n' ';' <"$dir/stderr" | tail -c 2000)"
  exit 1
fi
[[ "$glibc" == [0-9]*.[0-9]* ]] || {
  annotate "a report in the engine's chrome run as Node names glibc's version as: $glibc"
  exit 1
}
echo "report's glibc version in chrome as Node: $glibc"

if env ELECTRON_RUN_AS_NODE=1 "$CHROME" \
  -e 'require(process.argv[1])' "$dir/control.node" >/dev/null 2>"$dir/stderr"; then
  annotate "a native module calling a symbol no build has loaded anyway, so the check cannot see a missing export"
  exit 1
fi
grep -q domicile_no_such_symbol "$dir/stderr" || {
  annotate "the control native module failed, but not on the missing symbol: $(tr '\n' ';' <"$dir/stderr" | tail -c 2000)"
  exit 1
}
echo "control native module: fails, as it should"
