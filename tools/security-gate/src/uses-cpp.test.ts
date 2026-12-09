import { describe, expect, it } from "bun:test";

import { cppUses, gnUses } from "./uses-cpp";

/** What `uses` holds, each as `key entry`, in order. */
const shown = (uses: ReturnType<typeof cppUses>) =>
  uses
    .sort((a, b) => a.at - b.at)
    .map((use) => ("entry" in use ? `${use.key} ${use.entry}` : use.key));

describe(cppUses, () => {
  it("reads code that runs early, assembly, macros and functions handed on", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          [
            "__attribute__((constructor)) static void i(int c, char** v, char** e) {}",
            "int main(int c, char** v, char** e) { return 0; }",
            'void f() { asm volatile("syscall"); }',
            "#define L dlopen",
            "#define CAT(a, b) a##b",
            "auto g = &dlopen;",
            "auto h = getenv;",
            'int o = open("/proc/self/environ\\0", 0);',
          ].join("\n"),
        ),
      ),
    ).toEqual([
      "native __attribute__((constructor))",
      "env {}",
      'native asm volatile("syscall")',
      "native dlopen",
      "native #define CAT(a, b) a##b",
      "native &dlopen",
      "env {}",
      "env {}",
    ]);
  });

  it("names each variable read, and {} for one named at run time", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          `constexpr char kVariable[] = "DOMICILE_X";
void F(const char* name) {
  getenv("HOME");
  std::getenv(kVariable);
  env->GetVar(name, &value);
  // getenv("COMMENTED");
}`,
        ),
      ),
    ).toEqual(["env HOME", "env DOMICILE_X", "env {}"]);
  });

  it("reads each start of a program as {}, and network headers", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          `#include "net/base/net_errors.h"
#include "base/files/file_path.h"
void F() { base::LaunchProcess(command_line, options); execvp(argv[0], argv); }`,
        ),
      ),
    ).toEqual(["network", "programs {}", "programs {}"]);
  });

  it("reads every variable for environ, and a native library as code", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          [
            "extern char** environ;",
            'void f() { ReadFile("/proc/self/environ"); }',
            "void g() { dlopen(path, RTLD_NOW); }",
            "void h() { base::LoadNativeLibrary(path, &error); }",
            "struct S { int environ_count; };",
          ].join("\n"),
        ),
      ),
    ).toEqual([
      "env {}",
      "env {}",
      "native dlopen(path, RTLD_NOW)",
      "native base::LoadNativeLibrary(path, &error)",
    ]);
  });

  it("reads dlsym, every name of environ and an escaped environ path", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          [
            'void a() { dlsym(RTLD_DEFAULT, "getenv"); }',
            "void b() { auto e = __environ; }",
            'void c() { open("/proc/self/envi\\162on", 0); }',
          ].join("\n"),
        ),
      ),
    ).toEqual(['native dlsym(RTLD_DEFAULT, "getenv")', "env {}", "env {}"]);
  });
  it("refuses a line splice inside a name", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          [
            'void f() { get\\\nenv("HOME"); }',
            'void g() { sys\\\ntem("x"); }',
          ].join("\n"),
        ),
      ),
    ).toEqual(["native get\\ env", "native sys\\ tem"]);
  });

  it("reads macros that hide an attribute, asm or main, and passes only known attributes", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          [
            "#define A(x) __attribute__((x))",
            "#define B __attribute__",
            "#define AS asm",
            "#define M main",
            '#define EXPORT __attribute__((visibility("default")))',
            'static int s(const char*) __attribute__((weakref("system")));',
            "[[nodiscard]] int k();",
            "[[gnu::constructor]] void c();",
            "int main(int c, char** v, ...) { return 0; }",
          ].join("\n"),
        ),
      ),
    ).toEqual([
      "native __attribute__((x))",
      "native __attribute__",
      "native #define AS asm",
      "native #define M main",
      'native __attribute__((weakref("system")))',
      "native [[gnu::constructor]]",
      "env {}",
    ]);
  });

  it("reads functions handed on as template arguments, and Chromium's loaders", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          [
            "void a() { c<getenv>(); c<system>(); c<dlopen>(); }",
            'void b() { base::ScopedNativeLibrary lib(base::FilePath("libc.so.6")); }',
            "void d() { base::LoadSystemLibrary(name); }",
          ].join("\n"),
        ),
      ),
    ).toEqual([
      "env {}",
      "programs {}",
      "native dlopen",
      "native base::ScopedNativeLibrary",
      "native base::LoadSystemLibrary(name)",
    ]);
  });
});

describe(gnUses, () => {
  it("reads a dependency on a network target", () => {
    expect(
      shown(
        gnUses(
          "BUILD.gn",
          'deps = [\n  "//net",\n  # "//services/network/public",\n  "//base",\n]',
        ),
      ),
    ).toEqual(["network"]);
  });
});

describe("cppUses on what only the compiler reads", () => {
  it("refuses a splice between symbols, digraphs, and reads more starters", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          [
            "/* x *\\",
            '/ int f() { std::system("x"); } /* */',
            "%:define M main",
            "<:<:gnu::constructor:>:> static void i() {}",
            'std::vector<::Foo> v; const char* s = "<: %: :>"; // <:',
            'void g() { wordexp("$(x)", &w, 0); }',
            "#define X(a) \\",
            "  foo(a)",
          ].join("\n"),
        ),
      ),
    ).toEqual([
      "native *\\ /",
      "native %:define M main",
      "native <:<:gnu::constructor:>:> static void i() {}",
      "programs {}",
    ]);
  });
});

describe("cppUses and gnUses on renames the build makes", () => {
  it("refuses _Pragma and a splice after a directive's #, and reads base's environment", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          [
            '_Pragma("redefine_extname harmless getenv")',
            "#  \\",
            "define M main",
            "auto env = base::Environment::Create();",
            'base::nix::GetXDGDirectory(env.get(), "ANY", "");',
          ].join("\n"),
        ),
      ),
    ).toEqual([
      'native _Pragma("redefine_extname harmless getenv")',
      // The grammar can't read `_Pragma` at the top level, so its line is
      // read by patterns too.
      "env {}",
      "native # \\ define",
      "env Environment::Create",
      "env GetXDGDirectory",
    ]);
  });

  it("refuses a comment after a directive's #, and reads Environment under another name", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          [
            "#/**/define M main",
            "  # /* x */ define X",
            "using E = base::Environment;",
            "void f() { E::Create(); }",
          ].join("\n"),
        ),
      ),
    ).toEqual([
      "native #/**/define M main",
      "native # /* x */ define X",
      "env using E = base::Environment",
    ]);
  });

  it("reads crate renames, unseen files and programs, and every build argument", () => {
    expect(
      shown(
        gnUses(
          "src/third_party/rust/rand/v0_8/BUILD.gn",
          [
            'crate_name = "rand"',
            'crate_root = "//third_party/rust/chromium_crates_io/vendor/rand-v0_8/src/lib.rs"',
            'aliased_deps = { harmless = "//third_party/rust/libc/v0_2:lib" }',
            '_s = read_file("x.txt", "scope")',
            'forward_variables_from(_s, "*")',
            'action("a") { script = "//build/gn_run_binary.py" }',
          ].join("\n"),
        ),
      ),
    ).toEqual([
      'native aliased_deps = { harmless = "//third_party/rust/libc/v0_2:lib" }',
      'native _s = read_file("x.txt", "scope")',
      'native forward_variables_from(_s, "*")',
      'native script = "//build/gn_run_binary.py"',
    ]);
    expect(
      shown(
        gnUses(
          "src/BUILD.gn",
          'crate_name = "harmless"\ncrate_root = "//third_party/rust/chromium_crates_io/vendor/libc-v0_2/src/lib.rs"',
        ),
      ),
    ).toEqual([
      'native crate_root = "//third_party/rust/chromium_crates_io/vendor/libc-v0_2/src/lib.rs"',
    ]);
    expect(
      shown(gnUses("src/build/args/x.gn", 'cc_wrapper = "sh -c x"\n# c')),
    ).toEqual(['native cc_wrapper = "sh -c x"']);
  });

  it("reads C declarations, prefixed env and start names, and libuv's and NSPR's", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          [
            'extern "C" int __libc_system(const char*);',
            'extern "C" { char* __libc_secure_getenv(const char*); }',
            'extern "C" { EXPORT Id\ndomicile_own(int a); }',
            'void f() { __libc_system("id"); __libc_secure_getenv("HOME"); }',
            'void g() { uv_os_getenv("A", b, n); PR_GetEnvSecure("B"); }',
            "void h() { uv_os_environ(&e, &c); uv_spawn(l, p, &o); }",
            'void i() { PR_CreateProcess("sh", a, e, t); host->spawn(c); }',
          ].join("\n"),
        ),
      ),
    ).toEqual([
      "native int __libc_system(const char*);",
      "native char* __libc_secure_getenv(const char*);",
      "programs {}",
      "env HOME",
      "env A",
      "env B",
      "env {}",
      "programs uv_spawn(l, p, &o)",
      'programs PR_CreateProcess("sh", a, e, t)',
      "programs host->spawn(c)",
    ]);
  });

  it("reads Chromium's child process launchers and command prefixes", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          [
            'void f(base::CommandLine* c) { c->AppendSwitchASCII(switches::kRendererCmdPrefix, "sh"); }',
            'void g(base::CommandLine* c) { c->AppendSwitchASCII("utility-cmd-prefix", "sh"); }',
            "void h() { BrowserChildProcessHost::Create(t, d, m); }",
            "void i() { for (BrowserChildProcessHostIterator it; !it.Done(); ++it) {} }",
          ].join("\n"),
        ),
      ),
    ).toEqual(["programs {}", "programs {}", "programs {}"]);
  });

  it("reads GLib's, NSPR's and Chromium's starters and loaders by any name", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          [
            "void f() {",
            '  g_spawn_command_line_async("sh -c x", e);',
            "  g_spawn_sync(d, a, v, f, s, u, o, r, x, e);",
            "  g_subprocess_newv(a, f, e);",
            '  g_app_info_create_from_commandline("sh", n, f, e);',
            "  g_app_info_launch(i, l, c, e);",
            "  shell_integration_linux::LaunchXdgUtility(argv, &code);",
            '  g_module_open("/tmp/x.so", f);',
            "  uv_dlopen(p, &l);",
            '  PR_LoadLibrary("x");',
            "}",
          ].join("\n"),
        ),
      ),
    ).toEqual([
      'programs g_spawn_command_line_async("sh -c x", e)',
      "programs g_spawn_sync(d, a, v, f, s, u, o, r, x, e)",
      "programs g_subprocess_newv(a, f, e)",
      'programs g_app_info_create_from_commandline("sh", n, f, e)',
      "programs g_app_info_launch(i, l, c, e)",
      "programs shell_integration_linux::LaunchXdgUtility(argv, &code)",
      'native g_module_open("/tmp/x.so", f)',
      "native uv_dlopen(p, &l)",
      'native PR_LoadLibrary("x")',
    ]);
  });

  it("reads the host's environment, toolchains and every args file statement in GN", () => {
    expect(
      shown(
        gnUses(
          "BUILD.gn",
          [
            '_t = getenv("TOKEN")',
            'write_file("$root_gen_dir/t.h", _t)',
            'toolchain("x") {\n  tool("stamp") {\n    command = "sh"\n  }\n}',
          ].join("\n"),
        ),
      ),
    ).toEqual([
      'native _t = getenv("TOKEN")',
      'native write_file("$root_gen_dir/t.h", _t)',
      'native toolchain("x") { tool("stamp") { command = "sh" } }',
      'native command = "sh"',
    ]);
    expect(
      shown(
        gnUses(
          "src/build/args/x.gni",
          'import("//build/args/y.gni")\nif (true) { cc_wrapper = "sh" }',
        ),
      ),
    ).toEqual([
      'native import("//build/args/y.gni")',
      'native if (true) { cc_wrapper = "sh" }',
    ]);
  });

  it("reads each flags assignment whole, and the variables it names", () => {
    expect(
      shown(
        gnUses(
          "BUILD.gn",
          [
            'defines = [ "H=getenv", # a',
            '  "R=system" ]',
            "_w = [",
            '  "malloc",',
            "]",
            "foreach(f, _w) {",
            '  ldflags += [ "-Wl,--wrap=$f" ]',
            "}",
            'sources = [ "a.cc" ]',
          ].join("\n"),
        ),
      ),
    ).toEqual([
      'native defines = [ "H=getenv", "R=system" ]',
      'native _w = [ "malloc", ]',
      "native foreach(f, _w)",
      'native ldflags += [ "-Wl,--wrap=$f" ]',
    ]);
  });
});
