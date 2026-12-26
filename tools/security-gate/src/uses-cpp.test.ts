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

  it("reads the system's network sockets and name lookups as network", () => {
    const file = "platform/core/engine/src/components/domicile/x.cc";
    const uses = (source: string) => shown(cppUses(file, source));
    expect(
      uses(
        [
          "#include <netinet/in.h>",
          "#include <arpa/inet.h>",
          "#include <netdb.h>",
          "#include <linux/netlink.h>",
          "#include <sys/socket.h>",
          "#include <sys/un.h>",
        ].join("\n"),
      ),
    ).toEqual(Array(4).fill("network"));
    expect(
      uses(
        [
          "void f(int family) {",
          "  int s = socket(AF_INET, 1, 0);",
          "  ::socket(family, 1, 0);",
          "  __socket(1, 2, 0);",
          "  getaddrinfo(h, p, 0, &r);",
          "  HANDLE_EINTR(gethostbyname_r(h, a, b, n, &r, &e));",
          "}",
        ].join("\n"),
      ),
    ).toEqual(Array(5).fill("network"));
    // A Unix socket, by its family's own name, stays on this machine; so do
    // connections and sends, which need a socket first. A method or a field
    // named `socket` is no function of libc's.
    expect(
      uses(
        [
          "#include <sys/socket.h>",
          "void f() {",
          "  int s = socket(AF_UNIX, SOCK_STREAM, 0);",
          "  ::socket(PF_LOCAL, SOCK_DGRAM, 0);",
          "  connect(s, a, n); sendto(s, b, n, 0, a, l);",
          "  signal.connect(g); host->socket(); a.socket = 1;",
          "}",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("reads libc's socket handed on, but not a local of its name", () => {
    const file = "platform/core/engine/src/components/domicile/x.cc";
    const uses = (source: string) => shown(cppUses(file, source));
    for (const source of [
      "auto open = &socket;",
      "auto open = ::socket;",
      "using ::socket;",
      "void f() { run(socket); }",
      "void f() { auto p = getaddrinfo; }",
      // A local declared after the use, or in a block that has ended, or in
      // another `if`'s condition, or a prototype's parameter, isn't the
      // name used.
      "void f() { auto p = socket; int socket; }",
      "void f() { { int socket; } auto p = socket; }",
      "void f() { if (int socket = 0) {} auto p = socket; }",
      "void g(int socket); void f() { auto p = socket; }",
      "void f(int socket) {} auto p = socket;",
      // A redeclaration of a function is libc's own, once `sys/socket.h`
      // gives it C linkage.
      "int socket(int, int, int) noexcept; auto p = &socket;",
      "void f() { int socket(int, int, int); auto p = socket; }",
      "struct A { friend int socket(int, int, int); }; auto p = socket;",
      "typedef int F(int, int, int); F socket; auto p = &socket;",
      "void f() { decltype(g) socket; auto p = &socket; }",
      "struct A { F socket; void f() { use(&socket); } };",
      "struct A { int (socket)(int, int, int); void f() { use(socket); } };",
      // A returned function type's parameters aren't the function's.
      "int (*f(int a))(int socket, int, int) { return &socket; }",
      "int (&f(int a))(int socket, int, int) { return socket; }",
      "int (*K::f(int a))(int socket, int, int) { return &socket; }",
      // A declaration the compiler may drop.
      "void f() {\n#if 0\n  int socket;\n#endif\n  auto p = &socket;\n}",
      "#ifdef A\nint socket;\n#else\n#endif\nauto p = &socket;",
      "#define A_H_\n#ifndef A_H_\n#define A_H_\nint socket;\n#endif\nauto p = &socket;",
      "#ifndef linux\n#define linux\nint socket;\n#endif\nauto p = &socket;",
      "template <int (*F)(int, int, int)> int o(); int x = o<socket>();",
      "int x = o<getaddrinfo>();",
      // A family named by a local.
      "#include <sys/socket.h>\nvoid f(int AF_UNIX) { socket(AF_UNIX, 1, 0); }",
      "#include <sys/socket.h>\nconstexpr int PF_LOCAL = 2; void f() { socket(AF_UNIX, 1, 0); }",
      "#include <sys/socket.h>\nenum { AF_UNIX = 2 }; void f() { socket(AF_UNIX, 1, 0); }",
      // Before libc's header, `AF_UNIX` may be another file's name.
      "template <class T> int f(T t) { return socket(AF_UNIX, t, 0); }\n#include <sys/socket.h>",
      "#if X\n#include <sys/socket.h>\n#endif\nint s = socket(AF_UNIX, 1, 0);",
      "namespace n {\n#include <sys/socket.h>\n}\nint s = socket(AF_UNIX, 1, 0);",
      "#include <sys/socket.h>\nvoid f() { auto [PF_LOCAL] = t; socket(AF_UNIX, 1, 0); }",
      "#include <sys/socket.h>\nint fd = [AF_UNIX = 2] { return socket(AF_UNIX, 1, 0); }();",
      // A member isn't seen before it outside a member's body.
      "struct S { static constexpr auto p = &socket; int socket = 0; };",
      "void f() { int port = 1023; rresvport(&port); }",
      "void f() { rcmd_af(&h, 514, a, b, c, 0, AF_INET); }",
      // A name isn't seen in what comes before it is declared: a range
      // `for`'s range, an earlier parameter's default, a lambda's capture,
      // a template parameter's own default.
      "void f() { for (auto socket : {&socket}) {} }",
      "int f(int (*p)(int, int, int) = &socket, int socket = 0) {}",
      "auto l = [p = &socket](int socket) { return p; };",
      "template <int (*socket)(int, int, int) = &socket> int g() {}",
      // A function's redeclaration hiding a local of its name.
      "void f() { int socket = 0; { int socket(int, int, int); auto p = &socket; } }",
      "void f(int socket) { { F socket; use(&socket); } }",
      // A member defined out of its class, or a header included in a block.
      "struct S { static int socket; }; int S::socket = 0; auto p = socket;",
      'void f() { int socket = 0; {\n#include "decl.h"\n auto p = socket; } }',
      // A statement the compiler may read as an expression.
      "void f() { opener * socket; }",
      "void f() { opener && socket; }",
      "void f() { a < b > socket; }",
      "void f() { opener * socket = 0; }",
      "void f() { for (opener * socket = 0;;) {} }",
      "int v(opener & socket);",
      "void f() { opener * a, * socket; }",
      "void f() { opener * a, socket; }",
      "void f() { a < b > x, * socket; }",
      "void f() { opener * socket(f, k, p); }",
      "void f() { opener * socket[1]; auto p = &socket; }",
      "int f() { extern char socket[]; return g(socket); }",
      "int f() { int socket = 0; GL socket(2, 1, 0); return socket; }",
      "int f() { int socket = 0; auto p = &GL socket; return p(2, 1, 0); }",
      "int f() { int socket = 0; { int socket(int, int, int), (*p)(int, int, int) = socket; return p(2, 1, 0); } }",
      "extern char socket[];\nint f() { return g(socket); }",
      'namespace n { extern "C" char getaddrinfo[]; int g() { return getaddrinfo[0]; } }',
      "char socket[1];\nint f() { return g(socket); }",
      "void f() { opener & socket[1] = {}; auto p = socket; }",
      "void f() { n::a < 1 > socket = 0; }",
      "void f() { for (::a < 1 > socket = 0;;) {} }",
      "void f() { if (n::a < 1 > socket = 0) {} }",
      "void f() { int v(opener * socket = 0); }",
      "void f() { int v(a < 1 > socket = 0); }",
      "void f() { __extension__ opener * socket = 0; }",
      "void f() { int v(__extension__ opener & socket); }",
      "#define T opener *\nvoid f() { T socket = 0; }",
      "#define int8_t opener *\nvoid f() { int8_t socket; }",
      "void f() { charptr_t * socket; }",
      "void f() { auto size_t = O{}; size_t * socket; }",
      "int v(opener & socket(f, k, p));",
      "void f() { a<b> getaddrinfo(h, s, x, r); }",
      // A namespace opened again, or a class's base, may bring the name in.
      "namespace m { int socket = 0; namespace n { auto p = &socket; } }",
      "int socket = 0; struct A : B { void f() { use(socket); } };",
      // A definition by a qualified name, looked up in its own scopes.
      "namespace o { int socket = 0; int n::A::f() { auto p = &socket; } }",
      "namespace o { int socket = 0; int (*n::A::p)(int, int, int) = &socket; }",
      "namespace o { int socket = 0; struct n::B { static constexpr auto p = &socket; }; }",
      // libc's header included inside a namespace.
      "auto p = &n::socket;",
      // A comment in the global name.
      "auto p = & :: /**/ socket;",
      "int f() { return :: /**/ socket(2, 1, 0); }",
      // A local after a statement that doesn't parse, which a macro could
      // take into a scope of its own.
      "void f() { ONLY(0) int socket = 0; int (*o)(int, int, int) = socket; }",
      "void f() { M() else int socket = 0; int (*o)(int, int, int) = socket; }",
      "void f() { if (1)\n#undef X\n/**/ int socket = 0; auto p = &socket; }",
      "void f() { ID(if)(1)\n#pragma x\nint socket = 0; auto p = &socket; }",
      "#define S A {}; int (*o)(int, int, int) =\nstruct S socket;",
      "#define F struct A {}; int (*o)(int, int, int) =\nvoid f() { const F socket; }",
      // A macro's body, and redefining a Unix socket's family.
      "#define OPEN(f) socket(f, 1, 0)",
      "#define AF_UNIX 2",
      " # undef PF_LOCAL",
    ]) {
      // Each counts as network, once or more (a redeclaration counts too).
      expect([source, uses(source).includes("network")]).toEqual([
        source,
        true,
      ]);
    }
    expect(
      uses(
        [
          "Server::Server(std::string socket) : path_(socket) {}",
          "void f(int socket) { Connect(socket); }",
          "void f() { auto l = [](int socket) { return socket; }; }",
          "void f() { try {} catch (int socket) { use(socket); } }",
          "bool C(const Name& socket) { return p.Connect(socket); }",
          "bool A::C(N socket) { if (x) { LOG(E) << socket; } }",
          "void f() { int socket = 1; use(socket); }",
          "void f() { for (auto socket : all) use(socket); }",
          "void f() { if (int socket = 0) { use(socket); } }",
          "void f() { static base::NoDestructor<S> socket; socket->Listen(); }",
          "void f() { const std::string socket = s; if (x) { g(socket.c_str()); } }",
          "void f(int (*socket)(int)) { use(socket); }",
          "void f(int socket = 0) { use(socket); }",
          "struct A { int socket; void f() { use(socket); } };",
          "void f(const N& socket) { if (!c.Connect(F(socket))) { LOG(E) << socket; } }",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("reads a header included inside a namespace, class or function", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          "namespace n {\n#include <sys/socket.h>\n}\nint s = n::socket(2, 1, 0);",
        ),
      ),
    ).toEqual(["native #include <sys/socket.h>", "network"]);
  });

  it("reads a macro that leaves a scope open as native", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          [
            "#define S(x) if (x) {",
            "#define E }",
            "#define ONLY(x) if (x)",
            "#define T if (1) struct {}",
            "#define L(x) do { g(x); } while (0)",
            '#define W(v, w) \\\n  if (n == w) { \\\n    return "{"; \\\n  }',
            "#define C(v, w) case v: return w;",
            "#define WH while (0)",
            "#define DW do {} while (0); while (0)",
            "#define H int u; int (*o)(int, int, int) = &",
            "#define K int u = 0 ? 0 : throw",
            "#define L2 int u, *o = (F)",
            "#define MAX(a, b) ((a) > (b) ? (a) : (b))",
            "#define EQ(a, b) a == b",
            "#define SET(a) do { x = a; } while (0)",
            "#define NAME(a, b) #a,",
            "#define OPEN_CALL f(0,",
            "#define T extern char",
            "#define Q(x) ::x(2, 1, 0)",
            "#define CALL(...) :: __VA_ARGS__",
            "#define D(x) [] { int x(int, int, int); return x(2, 1, 0); }()",
            "#define W2(v, w) if (n == w) { return E::v; }",
            "#define G(o, x) o.x + o->x + n::x",
          ].join("\n"),
        ),
      ),
    ).toEqual([
      "native unbalanced brackets",
      "native #define S(x) if (x) {",
      "native #define E }",
      "native #define ONLY(x) if (x)",
      "native #define T if (1) struct {}",
      "native #define WH while (0)",
      "native #define DW do {} while (0); while (0)",
      "native #define H int u; int (*o)(int, int, int) = &",
      "native #define K int u = 0 ? 0 : throw",
      "native #define L2 int u, *o = (F)",
      "native #define OPEN_CALL f(0,",
      "native #define T extern char",
      "native #define Q(x) ::x(2, 1, 0)",
      "native #define CALL(...) :: __VA_ARGS__",
      "native #define D(x) [] { int x(int, int, int); return x(2, 1, 0); }()",
    ]);
  });

  it("reads a file that leaves a bracket open or closes one as native", () => {
    for (const source of ["namespace m {\n", "}\n", "int f(int a,\n", "x]"]) {
      expect([source, shown(cppUses("a.h", source))]).toEqual([
        source,
        ["native unbalanced brackets around plain code"],
      ]);
    }
    // A word a rule reads could be one the grammar gives up on here.
    expect(
      shown(cppUses("a.h", "namespace m {\nextern int a;\n// main\n")),
    ).toEqual(["native unbalanced brackets"]);
    expect(shown(cppUses("a.h", "}\n// main\n"))).toEqual([
      "native unbalanced brackets around plain code",
    ]);
    expect(shown(cppUses("a.h", "char c = '{'; auto s = \"}(\";"))).toEqual([]);
  });

  it("reads a macro pushed or popped as native", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          '#pragma push_macro("PF_LOCAL")\n # pragma pop_macro("PF_LOCAL")\n',
        ),
      ),
    ).toEqual([
      'native #pragma push_macro("PF_LOCAL")',
      'native # pragma pop_macro("PF_LOCAL")',
    ]);
  });

  it("reads a pragma or a reserved name's definition however spelled", () => {
    const BACKSLASH = "\\";
    for (const source of [
      '#pragma /**/ push_macro("PF_LOCAL")',
      `#pragma ${BACKSLASH}\npop_macro("PF_LOCAL")`,
      '/**/ #pragma pop_macro("PF_LOCAL")',
      "#define __BITS_SOCKET_H",
      "#define int opener *",
      "# undef _SYS_SOCKET_H",
    ]) {
      expect([source, shown(cppUses("a.cc", source)).length > 0]).toEqual([
        source,
        true,
      ]);
    }
  });

  it("reads a local of an outer scope, which a block's macro could hide", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          "void f() { int socket = 0; { DECL(socket); auto p = socket; } }",
        ),
      ),
    ).toEqual(["network"]);
  });

  it("trusts a declaration under a header's include guard", () => {
    expect(
      shown(
        cppUses(
          "platform/core/engine/src/components/domicile/x.h",
          "// x.h\n#ifndef X_H_\n#define X_H_\nvoid f(int socket) { use(socket); }\n#endif\n",
        ),
      ),
    ).toEqual([]);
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
      '#include "x.inc"',
      '#include "x.S"',
    ]) {
      expect(shown(cppUses("a.cc", `${directive}\n`))).toContain(
        `native ${directive}`,
      );
    }
  });

  it("counts an include of code whose uses don't count, but not in such code", () => {
    const directives = [
      '#include "components/domicile/browser/tests/x.h"',
      '#include "tests/x.h"',
      '#include "x_unittest.cc"',
      "#include <a/test/x.h>",
      '#include_next "a/fixtures/x.h"',
      '#import "x_browsertest.cc"',
    ];
    for (const directive of directives) {
      expect(shown(cppUses("a/b.cc", `${directive}\n`))).toEqual([
        `native ${directive}`,
      ]);
      // Where the grammar can't read around it.
      expect(shown(cppUses("a/b.cc", `int x = {\n${directive}\n`))).toContain(
        `native ${directive}`,
      );
      expect(shown(cppUses("a/b_unittest.cc", `${directive}\n`))).toEqual([]);
    }
    expect(shown(cppUses("a/b.cc", '#include "testing/latest.h"\n'))).toEqual(
      [],
    );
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
            '#include "a/b.c"',
            '#include "a/b.HPP"',
            '#include_next "y.h"',
            '#import "z.mm"',
          ].join("\n"),
        ),
      ),
    ).toEqual([]);
  });

  it("counts an embed, whatever it names and wherever it is", () => {
    for (const text of [
      'const char kX[] = {\n#embed "x.h"\n};\n',
      "  #  embed <x.bin> limit(4)\n",
      "#define X M(\\\n#embed H)\n",
      'int f(int x) {\n  f(\n#embed "x.h"\n  );\n}\n',
    ]) {
      expect(shown(cppUses("a.cc", text)).join()).toMatch(
        /native [^\n]*#\s*embed/u,
      );
    }
  });

  it("counts what C reads otherwise than C++ in a file C may compile", () => {
    const guarded = (body: string) =>
      `#ifndef X_H_\n#define X_H_\n${body}\n#endif\n`;
    for (const [name, text] of [
      // C reads `'000` as a character literal, which hides or shows a comment.
      ["a.c", "#define IGN(x)\nint f(void) { IGN(1'0 /*') return 1; //*/)\n}"],
      ["a.h", "int n = 1'000;"],
      ["a.h", "int n = IGN(x.1'0);"],
      // C reads `R` and then a plain string.
      ["a.c", 'int f(void) { const char* s = R"(x)"; }'],
      ["a.m", 'const char* s = [a b:R"(x)"];'],
      ["a.h", '#define R\nconst char* s = "x";'],
      ["a.h", "#define u8R"],
      ["a.h", '#define S R"(x)"'],
      ["a.h", 'int g(void) {\n  IGN(R"(") return 1; IGN(")")\n}'],
      ["a.h", 'const char* s = f(R"(x)");'],
      ["a.h", '#if X\nconst char* s = R"(x)";\n#endif'],
      ["a.h", guarded('const char* s = R"(\n#endif\nint x;)";')],
      ["a.h", guarded('const char* s = R"(\n/**/ %:endif\nint x;)";')],
      ["a.h", 'IGN(\nconst char* s = R"(x)";'],
      ["a.inl", 'void f() { auto s = R"(x)"; }'],
      // A file only C++ compiles, which may hold any of these.
      ["a.c", '#include "x.hpp"'],
      ["a.h", "#include <x/y.HH>"],
      ["a.h", '#import "x.mm"'],
      ["a.h", 'int x = {\n#include "x.cc"\n};'],
    ] as const) {
      expect([text, shown(cppUses(name, text)).join()]).toEqual([
        text,
        expect.stringContaining("native"),
      ]);
    }
  });

  it("passes what C and C++ read alike, and what only C++ compiles", () => {
    for (const [name, text] of [
      ["a.cc", "int n = 1'000;"],
      ["a.hpp", '#define R\nauto s = f(R"(x)");\n#include "x.hh"'],
      ["a.h", '// See 0183\'s note, or R"(x)".\nint x;'],
      ["a.h", "const char* s = \"5's R\";\nchar c = '5';"],
      // `R"(` in an initializer is a syntax error to C, so C can't compile it.
      [
        "a.h",
        '#ifndef X_H_\n#define X_H_\nnamespace a {\nconstexpr char16_t kS[] = uR"JS(a # b\n)JS";\n}\n#endif\n',
      ],
    ] as const) {
      expect([text, shown(cppUses(name, text))]).toEqual([text, []]);
    }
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

  it("passes a function that opts out of tagging its allocations, and no other check", () => {
    expect(
      shown(
        cppUses(
          "a.c",
          [
            '#define P __attribute__((used, no_sanitize("alloc-token")))',
            "P void* a(void);",
            '__attribute__((no_sanitize("alloc-token"))) void* b(void) { return 0; }',
            '#define Q __attribute__((no_sanitize("cfi")))',
            '#define T __attribute__((no_sanitize("alloc-token", "cfi")))',
            '#define S __attribute__((no_sanitize("alloc-token"), constructor))',
          ].join("\n"),
        ),
      ),
    ).toEqual([
      'native __attribute__((no_sanitize("cfi")))',
      'native __attribute__((no_sanitize("alloc-token", "cfi")))',
      'native __attribute__((no_sanitize("alloc-token"), constructor))',
    ]);
  });

  it.each([
    "#define unused constructor",
    "  # define __used__ constructor",
    "#define no_sanitize(x) constructor",
    "#define lifetimebound constructor",
    "__attribute__((unused /* )) */, constructor)) void f() {}",
    "__attribute__((/* a */ constructor)) void f() {}",
    "__attribute__((unused // )),\n, constructor)) void f() {}",
    '__attribute__((deprecated("))"), constructor)) void f() {}',
    "__attribute__((unused COMMA constructor)) void f() {}",
    "__attribute__((visibility(X))) void f() {}",
    '#define P __attribute__((deprecated("]"), constructor))',
    '[[deprecated("]]"), gnu::constructor]] void f() {}',
    "__attribute__((unused // x\r, constructor\n)) void f() {}",
    "// x\r#define unused constructor",
    "__attribute__((unused // \\\n )) \n, constructor)) void f() {}",
    "#define A(unused) __attribute__((unused))",
    "#define A(x, used) __attribute__((used))",
    "#define A(x, __visibility__...) x",
    "#define \\\nunused constructor",
    "#define /*\n*/ unused constructor",
    "// 😀😀😀😀😀😀😀😀😀\n#define unused constructor",
    "void* __attribute__((constructor)) f() { return 0; }",
    "int& __attribute__((constructor)) f();",
    "void (__attribute__((constructor)) f)() {}",
    "__attribute((constructor)) void f() {}",
    "#define P __attribute((constructor))",
    "[ [gnu::constructor]] void f() {}",
    "[/**/[gnu::constructor]] void f() {}",
    "[ \\\n[gnu::constructor]] void f() {}",
    "#define P [ [gnu::constructor]]",
    '#define M S("[[deprecated(", __attribute__((constructor)), ")]]")',
  ])("counts an attribute hidden from the reader: %s", (code) => {
    expect(
      shown(cppUses("a.cc", code)).filter((use) => use.startsWith("native")),
    ).not.toEqual([]);
  });

  it.each([
    "__attribute__((aligned(')' - 33), constructor)) void f() {}",
    "[[gnu::aligned(']' - 77), gnu::constructor]] void f() {}",
    '__attribute__((deprecated(R"(a"))b)"), constructor)) void f() {}',
    '#define M S("[[") __attribute__((deprecated("]]"), constructor)) void f() {}',
    "#if 0\n[[\n#endif\n__attribute__((deprecated,\n#if 0\n)))]]\n#endif\nconstructor)) void f() {}",
    "__attribute__((aligned(sizeof')'), constructor)) void f() {}",
    "__attribute__/**/((constructor)) void f() {}",
    "__attribute__(/**/(constructor)) void f() {}",
    "__attribute__ \\\n((constructor)) void f() {}",
    "__attribute__\n#if 1\n((constructor))\n#endif\nvoid f() {}",
    "__attribute__((unused,\n/**/#if 0\n)))\n/**/#endif\nconstructor)) void f() {}",
    "__attribute__((unused,\n%:if 0\n)))\n%:endif\nconstructor)) void f() {}",
  ])("shows the hidden attribute in its entry: %s", (code) => {
    expect(shown(cppUses("a.cc", code)).join("\n")).toMatch(/construct/u);
  });

  it.each([
    "/**/ #define G system",
    "/* a\n */ #define G system",
    "/*\n# */ #if 0\n#endif",
    "/**/ \\\n#define G harmless",
    '/**/ /**/#include "x.h"',
  ])("counts a directive behind a comment: %s", (code) => {
    expect(
      shown(cppUses("a.cc", code)).filter((use) => use.startsWith("native")),
    ).not.toEqual([]);
  });

  it.each([
    '__attribute__((visibility("default"), unused)) void f() {}',
    "__attribute__((__unused__ /* why */, )) void f() {}",
    '[[deprecated("use g(), not f]")]] void f();',
    "#define UNUSED __attribute__((unused))",
    "#define unused_count 1",
    "#define S(x) \\\n  /* c */ #x",
    "/* a */\n#define COUNT 1 /* b */\n  # define OTHER 2",
    "#define MAX(a, b) ((a) > (b) ? (a) : (b)) // unused",
    '[[deprecated("use g() "\n  "instead")]] void f();',
    '[[deprecated("é 😀")]] void f();',
    "__declspec(noinline) void f();",
    'const char* a = "[[gnu::constructor]]"; // __attribute__((constructor))',
  ])("passes a plain attribute: %s", (code) => {
    expect(shown(cppUses("a.cc", code))).toEqual([]);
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

describe("gnUses on a flag held in a variable", () => {
  it("counts it, once, whatever variable holds it", () => {
    const uses = (...lines: readonly string[]) =>
      gnUses("a/BUILD.gn", lines.join("\n")).map((use) =>
        "entry" in use ? `${use.key} ${use.entry}` : use.key,
      );
    expect(uses('_x = "G=getenv"')).toEqual(['native _x = "G=getenv"']);
    expect(uses('common += [ "f(x)=system(x)" ]')).toEqual([
      'native common += [ "f(x)=system(x)"',
    ]);
    expect(uses("_x = [", '  "a.cc",', '  "-include",', "]")).toEqual([
      'native "-include"',
    ]);
    expect(uses('defines = [ "G=getenv" ]')).toHaveLength(1);
    expect(uses('description = "a = b, derive(C)"')).toEqual([]);
  });
});

describe("gnUses on code whose uses don't count", () => {
  const file = "platform/core/engine/src/components/domicile/BUILD.gn";
  const uses = (...lines: string[]) => shown(gnUses(file, lines.join("\n")));
  const target = (kind: string, ...lines: string[]) =>
    uses(`${kind}("x") {`, ...lines, "}");

  it("counts it in a target that can ship, by path, label or escape", () => {
    for (const name of [
      "browser/x_unittest.cc",
      "browser/tests/x.cc",
      "//a/tests:x",
      "//a/tests",
      "../fixtures/x.cc",
      "browser/$0x74ests/x.cc",
    ]) {
      expect(target("source_set", `  sources = [ "${name}" ]`)).toContain(
        `native "${name}"`,
      );
    }
    expect(uses('_names = [ "x_unittest.cc" ]')).toEqual([
      'native "x_unittest.cc"',
    ]);
    expect(
      uses(
        'source_set("x_unittest") {',
        '  sources = [ "$target_name.cc" ]',
        "}",
      ),
    ).toEqual(['native source_set("x_unittest") {']);
    expect(uses('_n = "x_unittest"', "source_set(_n) {", "}")).toEqual([
      'native "x_unittest"',
    ]);
    expect(
      uses('target_name = "x_unittest"', "source_set(target_name) {", "}"),
    ).toEqual(['native "x_unittest"']);
    // The name reaches `$target_name.cc` in a template of any file.
    for (const kind of ["component", "my_template"]) {
      expect(
        uses("if (is_linux) {", `  ${kind}("x_unittest") {`, "  }", "}"),
      ).toEqual([`native ${kind}("x_unittest") {`]);
    }
    expect(
      target("my_template", '  sources = [ "x_unit$target_name.cc" ]'),
    ).toContain('native "x_unit$target_name.cc"');
  });

  it("passes it in a target nothing shipped can depend on", () => {
    const sources = '  sources = [ "x_unittest.cc" ]';
    expect(target("source_set", "  testonly = true", sources)).toEqual([]);
    expect(
      target(
        "source_set",
        "  testonly = true",
        "  if (is_linux) {",
        '    sources += [ "y_unittest.cc" ]',
        "  } else {",
        '    sources += [ "z_unittest.cc" ]',
        "  }",
      ),
    ).toEqual([]);
    expect(
      uses(
        'import("//testing/test.gni")',
        'test("x") {',
        '  deps = [ "//a/test:y" ]',
        "}",
      ),
    ).toEqual([]);
    expect(
      uses(
        "if (!is_android) {",
        '  source_set("x_unittests") {',
        "    testonly = true",
        "    if (a &&",
        "        b) {",
        "    " + sources,
        "    }",
        "    foreach(f, fs) {",
        "    }",
        "  }",
        "}",
      ),
    ).toEqual([]);
    expect(target("source_set", '  visibility = [ "//a/test:*" ]')).toEqual([]);
  });

  it("reads a file of many targets in one pass", () => {
    const start = performance.now();
    uses('group("a") {'.repeat(4000));
    expect(performance.now() - start).toBeLessThan(5000);
  });

  it("counts it where testonly may not hold", () => {
    const sources = '  sources = [ "x_unittest.cc" ]';
    const counted = 'native "x_unittest.cc"';
    for (const [kind, ...lines] of [
      ["source_set", "  # testonly = true", sources],
      ["source_set", "  testonly = true", "  testonly = false", sources],
      ["source_set", "  if (a) {", "    testonly = true", "  }", sources],
      ["source_set", "  testonly = true", '  group("y") {', sources, "  }"],
      ["source_set", "  testonly = true", "    && false", sources],
      ["source_set", "  testonly = true == false", sources],
      ["source_set", "  testonly = true", "  # x", "    != true", sources],
      ["my_template", "  testonly = true", sources],
      ["template", "  testonly = true", sources],
      // Not Chromium's `test`, which nothing here imports.
      ["test", sources],
    ] as const) {
      expect(target(kind, ...lines)).toContain(counted);
    }
    expect(
      uses(
        'template("source_set") {',
        "}",
        'source_set("x") {',
        "  testonly = true",
        sources,
        "}",
      ),
    ).toEqual(["native template(", counted]);
    expect(
      uses(
        '_t = "group"',
        "template(_t) {",
        "}",
        'group("x") {',
        "  testonly = true",
        sources,
        "}",
      ),
    ).toEqual(["native template(", counted]);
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

  it("holds a GN target that writes or copies a file the build may compile", () => {
    const file = "platform/core/engine/src/components/domicile/BUILD.gn";
    for (const [text, unread] of [
      [
        'generated_file("payload") {\n  outputs = [ "$target_gen_dir/x.cc" ]\n  contents = [ "int f();" ]\n}',
        "int f();",
      ],
      ['copy("c") {\n  sources = [ "x.js" ]\n}', "x.js"],
      ['copy\n("c") {\n  sources = [ "x.js" ]\n}', "x.js"],
      ['copy("c")\n{\n  sources = [ "x.js" ]\n}', "x.js"],
      ['copy_ex("c") {\n  sources = [ "x.js" ]\n}', "x.js"],
      ['target("copy", "c") {\n  sources = [ "x.js" ]\n}', "x.js"],
      ['process_version("v") {\n  sources = [ "x.js" ]\n}', "x.js"],
      ['mine("v") {\n  template_file = "x.js"\n}', "x.js"],
      ['mine("v") {\n  renaming_sources = [ "x.js" ]\n}', "x.js"],
    ] as const) {
      expect(shown(gnUses(file, text)).join()).toMatch(
        new RegExp(`native [^\\n]*${unread.replace(/[()]/gu, ".")}`, "u"),
      );
    }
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

describe("raw system calls", () => {
  it("reads syscall by its number, and never passes one: a macro can rename it", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          [
            "void f() {",
            "  syscall(SYS_getpid);",
            "  syscall(SYS_execve, p, a, e);",
            "  ::syscall(__NR_socket, 1, 2, 3);",
            "  __libc_syscall(n);",
            "}",
            "auto s = &syscall;",
            "#define C syscall(SYS_pidfd_open, p)",
          ].join("\n"),
        ),
      ),
    ).toEqual([
      "native syscall(SYS_getpid)",
      "programs {}",
      "network",
      "native __libc_syscall(n)",
      "native &syscall",
      "native syscall(SYS_pidfd_open, p)",
    ]);
  });

  it("holds a sensitive libc call added to the engine, but not a method of the same name", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          [
            "void f(Message* m) {",
            "  setuid(0);",
            '  ::chroot("/");',
            "  mount(a, b, c, 0, d);",
            "  unshare(CLONE_NEWUSER);",
            "  prctl(PR_SET_NAME, x);",
            "  kill(pid, 9);",
            '  memfd_create("x", 0);',
            "  mprotect(p, n, PROT_EXEC);",
            "  m->clone();",
            "  obj.kill();",
            "  int r = read(fd, buf, n);",
            "}",
          ].join("\n"),
        ),
      ),
    ).toEqual([
      "native setuid(0)",
      'native ::chroot("/")',
      "native mount(a, b, c, 0, d)",
      "native unshare(CLONE_NEWUSER)",
      "native prctl(PR_SET_NAME, x)",
      "native kill(pid, 9)",
      'native memfd_create("x", 0)',
      "native mprotect(p, n, PROT_EXEC)",
    ]);
  });
});
