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

  it("reads the headers of Chromium's code built on the network", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          [
            '#include "chrome/browser/net/system_network_context_manager.h"',
            '#include "components/sync/service/sync_service.h"',
            '#include "components/metrics/metrics_service.h"',
            '#include "content/public/browser/storage_partition.h"',
            '#include "components/sync_preferences/pref_service_syncable.h"',
            '#include "chrome/browser/network_time/x.h"',
            '#include "quiche/quic/core/quic_connection.h"',
            '#include "quiche_platform_impl/quiche_logging_impl.h"',
          ].join("\n"),
        ),
      ),
    ).toEqual([
      "network",
      "network",
      "network",
      "network",
      "network",
      "network",
    ]);
  });

  it("reads a network header however the include spells its path", () => {
    expect(
      shown(
        cppUses(
          "platform/core/engine/src/chrome/browser/domicile/x.cc",
          [
            '#include "../net/system_network_context_manager.h"',
            "#include <net/base/net_errors.h>",
            '#include ".//net/base/x.h"',
            '#include "chrome/browser/../../net/base/x.h"',
            '#include "../../../../../outside.h"',
            '#include "content/public/browser/network_service_instance.h"',
            '#include "../../net/base/net_errors.h"',
            '#include "../ui/browser.h"',
            '#include "base/files/file_path.h"',
            '#include "domicile/x.h"',
          ].join("\n"),
        ),
      ),
    ).toEqual(Array(8).fill("network"));
    // `<…>` is looked up from the include directories, never beside the file.
    expect(shown(cppUses("net/base/x.cc", "#include <string_view>\n"))).toEqual(
      [],
    );
  });

  it("reads an include spaced by a form feed, or inside an initializer", () => {
    expect(
      shown(cppUses("a.cc", '#\finclude "net/x.h"\n#include\v"base/y.h"\n')),
    ).toEqual(["network"]);
    expect(
      shown(
        cppUses(
          "a.cc",
          [
            "#define NET_ERROR(label, value) #label,",
            "const char* const kNames[] = {",
            '#include "net/base/net_error_list.h"',
            "};",
            "const char* const kOthers[] = {",
            '#include "base/list.h"',
            "};",
          ].join("\n"),
        ),
      ),
    ).toEqual(["network"]);
  });

  it("counts an include whose path a macro gives", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          ['#define H "net/x.h"', "#include H", '#include "base/x.h"'].join(
            "\n",
          ),
        ),
      ),
    ).toEqual(["network", "native #include H"]);
  });

  it("counts an include of a file no reader reads as C++", () => {
    for (const directive of [
      '#include "logo.png"',
      '#include "notes.txt"',
      "#include <data/x.txt>",
      '#include "vector"',
      "#include <components/domicile/vector>",
      '#include_next "x.js"',
      '#import "x.idl"',
      '#include "x.H"',
    ]) {
      expect(shown(cppUses("a.cc", `${directive}\n`))).toContain(
        `native ${directive}`,
      );
    }
  });

  it("passes an include of C++ or of a standard library header", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          [
            '#include "base/x.h"',
            "#include <sys/types.h>",
            "#include <vector>",
            "#include <string_view>",
            '#include "a/b.cc"',
            '#include_next "y.h"',
            '#import "z.mm"',
          ].join("\n"),
        ),
      ),
    ).toEqual([]);
  });

  it("counts an unread include the grammar can't parse, by line", () => {
    expect(
      shown(cppUses("a.cc", 'int x = {\n#include "x.txt"\n};\n')),
    ).toContain('native #include "x.txt"');
  });

  it("refuses a splice with blanks after its backslash", () => {
    expect(
      shown(
        cppUses("a.cc", 'const char* f() { return get\\ \nenv("X"); }'),
      ).join(),
    ).toContain("native");
    expect(shown(cppUses("a.cc", "#define A(x) \\\n  (x)"))).toEqual([]);
  });

  it("reads a network header in C++ the grammar can't read", () => {
    expect(
      shown(
        cppUses(
          "chrome/browser/domicile/x.cc",
          [
            "#define M(x) x }",
            '#  include "net/base/x.h"',
            "#include_next <components/sync/y.h>",
            '#import "../net/z.h"',
          ].join("\n"),
        ),
      ).filter((use) => use === "network"),
    ).toEqual(["network", "network", "network"]);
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

  it("reads a dependency on Chromium's code built on the network", () => {
    expect(
      shown(
        gnUses(
          "BUILD.gn",
          'deps = [\n  "//components/sync/service",\n  "//chrome/browser/net:net",\n  "//components/sync_preferences",\n]',
        ),
      ),
    ).toEqual(["network", "network"]);
  });

  it("reads a template's relative labels as from any invoker", () => {
    expect(
      shown(
        gnUses(
          "build/config/domicile.gni",
          [
            'template("fetcher") {',
            "  source_set(target_name) {",
            '    deps = [ "../sync", "sync:x", "browser/net", "sy$x" ]',
            '    sources = [ "$target_name.cc", "fetch.cc", "util/x.h" ]',
            "  }",
            "}",
          ].join("\n"),
        ),
      ),
    ).toEqual(["network", "network", "network", "network"]);
  });

  it("reads any imported file's relative labels as from any importer", () => {
    // A `.gni`'s are counted; any other imported file is held whole.
    expect(
      shown(
        gnUses(
          "platform/core/engine/src/chrome/browser/domicile/extra.gni",
          'extra_deps = [ "../../sync/service", "x.cc" ]',
        ),
      ),
    ).toEqual(["network"]);
    for (const file of [
      "platform/core/engine/src/chrome/browser/domicile/extra.gn",
      "platform/core/engine/src/build/args/extra",
    ]) {
      expect(
        shown(gnUses(file, 'extra_deps = [ "../../sync/service", "x.cc" ]')),
      ).toEqual(['native extra_deps = [ "../../sync/service", "x.cc" ]']);
    }
  });

  it("reads a label built from pieces, or a host path", () => {
    const file = "platform/core/engine/src/chrome/browser/domicile/BUILD.gn";
    for (const line of [
      'deps = [ "//n" + "et" ]',
      'deps = [ x + "et" ]',
      'deps = [ "//components/sy" +\n  # a comment\n  "nc/service" ]',
      'deps = [ string_replace("//nXt", "X", "e") ]',
      'deps = string_split("//net", ",")',
      'deps = [ rebase_path("sync/service", ".", "//components") ]',
      'deps = [ rebase_path("//chrome/net", "//chrome/browser/domicile/sub") ]',
      'sources = [ rebase_path("//chrome/net/x.cc", "sub") ]',
      'deps = [ rebase_path("//sync/service", root_build_dir) ]',
      'deps = [ get_label_info(":x(//net:net)", "toolchain") ]',
      'deps = [ get_label_info("//base:y(//services/network:n)", "toolchain") ]',
      'sources = [ "/build/src/net/base/x.cc" ]',
    ]) {
      expect(shown(gnUses(file, line))).toContain("network");
    }
    expect(
      shown(
        gnUses(
          file,
          [
            'sources += [ "x.cc" ]',
            'args = [ rebase_path("x.py", root_build_dir) ] + [ "--y" ]',
            'inputs = [ rebase_path("x.py") ]',
            'outputs = [ "$target_gen_dir/x.h" ]',
          ].join("\n"),
        ),
      ).filter((use) => use === "network"),
    ).toEqual([]);
  });

  it("reads a label that starts with a variable, which can be the root", () => {
    const file = "platform/core/engine/src/chrome/browser/domicile/BUILD.gn";
    for (const line of [
      'deps = [ "${slash}net" ]',
      'deps = [ "$a$b" ]',
      'deps = [ "${d}components/sync/service" ]',
      'deps = [ "${invoker.root}net" ]',
      'deps = [ "${p[0]}net" ]',
      'deps = [ "${target_name}t" ]',
      'deps = [ "//third_party/$target_name/../../net" ]',
      'deps = [ "//base/$up/net" ]',
      'sources = [ "//chrome(/../net/base/net_errors.cc" ]',
      'sources = [ "x:/../../../../services/network/x.cc" ]',
      'deps = [ get_path_info("//base(/../net", "abspath") ]',
      'sources = [ "//base:x/$y" ]',
      'sources = [ "a:/$up_toolchain/$up_toolchain/net/base/x.cc" ]',
      'sources = [ "a:/$target_name/$target_name/net/base/x.cc" ]',
      'sources = [ "x.cc($evil_toolchain)" ]',
      'sources = [ "//chrome$0x5C..$0x5Cnet/base/x.cc" ]',
      'foreach(target_name, [ "b" ]) {\n  sources += [ "../../a:$target_name" ]\n}',
      'source_set("b/../net/base/x.cc") {\n  sources = [ "../../a:$target_name" ]\n}',
      'source_set("..") {\n}',
      'source_set("$x") {\n}',
      'n = "y"\nsource_set(n) {\n  sources = [ "//chrome/browser:$target_name.cc" ]\n}',
      'deps = [ ":${target_name}_x" ]',
      'host_toolchain = "/../../net"\nsources = [ "x.cc($host_toolchain)" ]',
      'deps = [ "//chrome\\\\..\\\\net" ]',

      'sources = [ "//base/${s.up}/net/base/x.cc" ]',
    ]) {
      expect(shown(gnUses(file, line))).toContain("network");
    }
    expect(
      shown(
        gnUses(file, 'sources = [ "$target_name.cc", "${target_name}.h" ]'),
      ),
    ).toEqual([]);
  });

  it("reads a variable set once to another toolchain's output directory as one", () => {
    const file = "platform/core/engine/src/electron/BUILD.gn";
    const dir =
      'js2c_dir = get_label_info(":x($host_toolchain)", "root_out_dir")\n';
    expect(
      shown(
        gnUses(file, `${dir}args = [ rebase_path("$js2c_dir/node_js2c") ]`),
      ).filter((use) => use === "network"),
    ).toEqual([]);
    for (const then of [
      'js2c_dir = "//"\n',
      'foreach(js2c_dir, [ "//" ]) {\n}\n',
      'forward_variables_from(invoker, "*")\n',
    ]) {
      expect(
        shown(gnUses(file, `${dir}${then}deps = [ "$js2c_dir/net" ]`)),
      ).toContain("network");
    }
  });

  it("reads a name that get_label_info or get_path_info makes", () => {
    const file = "platform/core/engine/src/components/BUILD.gn";
    for (const line of [
      'deps = [ get_label_info(":sync", "name") ]',
      'deps = [ get_path_info("sync.x", "name") ]',
      'deps = [ get_path_info("x/sync", "file") ]',
      'deps = [ get_label_info(":sync", mode) ]',
      'x = get_label_info(":sync", "name")',
    ]) {
      expect(shown(gnUses(file, line))).toContain("network");
    }
    expect(
      shown(
        gnUses(
          file,
          'deps = [ get_label_info(":x", "label_no_toolchain") ]\nd = get_path_info("x/y", "dir")',
        ),
      ),
    ).toEqual([]);
  });

  it("lets GN's toolchains through in a label's tail, and a target's own file", () => {
    expect(
      shown(
        gnUses(
          "platform/core/engine/src/components/domicile/BUILD.gn",
          'deps = [ "//base:x($host_toolchain)", ":y(${default_toolchain})", "//ui:z(//build/toolchain/linux:clang_x64)", "$target_name.cc" ]',
        ),
      ),
    ).toEqual([]);
  });

  it("reads a secondary source build file from the directory it stands for", () => {
    expect(
      shown(
        gnUses(
          "platform/core/engine/src/build/secondary/chrome/browser/domicile_x/BUILD.gn",
          'source_set("domicile_x") {\n  deps = [ "../net" ]\n}',
        ),
      ),
    ).toEqual(["network"]);
  });

  it("holds a line it reads whole on through what an operator carries on", () => {
    expect(
      shown(
        gnUses(
          "platform/core/engine/src/components/BUILD.gn",
          'x = read_file("e.txt", "trim string") +\n  "//net"',
        ),
      ),
    ).toEqual(['native x = read_file("e.txt", "trim string") + "//net"']);
  });

  it("holds include directories and an import of a file not named as GN", () => {
    const file = "platform/core/engine/src/chrome/browser/domicile/BUILD.gn";
    for (const line of [
      'config("c") {\n  include_dirs = [ "//components" ]\n}',
      'import("deps.txt")',
      "import(deps_file)",
      'import("//chrome/x.json")',
    ]) {
      expect(shown(gnUses(file, line)).length).toBeGreaterThan(0);
    }
    expect(
      shown(gnUses(file, 'import("//build/config/features.gni")')),
    ).toEqual([]);
  });

  it("reads a relative, toolchain or climbing label into network code", () => {
    expect(
      shown(
        gnUses(
          "platform/core/engine/src/chrome/browser/domicile/BUILD.gn",
          [
            "deps = [",
            '  "../net",',
            '  "//net(//build/toolchain/linux:clang_x64)",',
            '  "//./net:x",',
            '  "../../../../outside",',
            '  ":local",',
            '  "../ui",',
            '  "$root_gen_dir/net",',
            '  "//net:x($host_toolchain)",',
            '  "//net/$x",',
            '  "//n$x",',
            '  "//$0x6Eet",',
            '  "//ui/$x",',
            '  "${target_gen_dir}/net",',
            '  "$target_out_dir",',
            '  "$root_build_dir/../../net",',
            '  "${root_gen_dir}/../../../net",',
            '  "$root_gen_dir/$x",',
            '  "$x/../net",',
            "]",
          ].join("\n"),
        ),
      ),
    ).toEqual(Array(13).fill("network"));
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
