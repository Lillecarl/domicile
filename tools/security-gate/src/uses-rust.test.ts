import { describe, expect, it } from "bun:test";

import { rustUses } from "./uses-rust";

/** What `text` uses, each as `key entry`, in order. */
const read = (text: string) =>
  rustUses("a.rs", text)
    .sort((a, b) => a.at - b.at)
    .map((use) => ("entry" in use ? `${use.key} ${use.entry}` : use.key));

describe(rustUses, () => {
  it("names each variable read and program started, through aliases and constants", () => {
    expect(
      read(`use std::process::Command as Run;
use std::{env, process};
const GIT: &str = "git";
fn f() {
    let _ = env::var("HOME");
    let _ = std::env::var_os(GIT);
    Run::new(GIT).arg("log");
    process::Command::new(
        "curl",
    );
    tokio::process::Command::new(&GIT);
}`),
    ).toEqual([
      "native use std::process::Command as Run;",
      "env HOME",
      "env git",
      "programs git",
      "programs curl",
      "programs git",
    ]);
  });

  it("reads {} for a name built at run time, or the reader handed on", () => {
    expect(
      read(`use std::env::*;
fn f(name: &str, program: String) {
    let _ = std::env::var(name);
    let read = |n: &str| std::env::var(n).ok();
    let _ = std::env::vars();
    let _ = var(name);
    let _ = std::process::Command::new(&program);
    let _ = [1].map(std::env::var);
    unsafe { libc::fork() };
}`),
    ).toEqual([
      "env {}",
      "env {}",
      "env {}",
      "env {}",
      "programs {}",
      "env {}",
      "programs {}",
    ]);
  });

  it("reads a constant bound more than once as unpinned", () => {
    expect(
      read(`const TOOL: &str = "ls";
fn f() { let TOOL = "rm"; std::process::Command::new(TOOL); }`),
    ).toEqual(["programs {}"]);
  });

  it("reads inside macros, and by line patterns where they aren't code", () => {
    expect(
      read(`fn f() {
    println!("{}", std::env::var("TERM").unwrap());
    let v = vec![std::process::Command::new("ls"); 1];
    my_macro!(=> std::env::var("ODD") <=);
}`),
    ).toEqual(["env TERM", "programs ls", "env ODD"]);
  });

  it("reads the network where it is imported or named", () => {
    expect(
      read(`use std::net::TcpListener;
use tokio::net::UdpSocket as Socket;
fn f() { let _ = std::net::TcpStream::connect("x"); let _: Socket; }`),
    ).toEqual(["network", "network", "network", "network"]);
  });

  it("passes over tests, comments and strings", () => {
    expect(
      read(`// std::env::var("A")
fn f() { let s = "std::process::Command::new(x)"; }
#[cfg(test)]
mod tests {
    fn t() { std::env::var("TEST"); }
}
#[test]
fn t() { std::process::Command::new("ls"); }`),
    ).toEqual([]);
  });

  it("names a variable cargo compiles in, through macros inside macros", () => {
    expect(
      read(`include!(concat!(env!("OUT_DIR"), "/abi.rs"));
fn f() {
    let _ = option_env!("TOKEN");
    let _ = std::env!("X");
}`),
    ).toEqual([
      'loadsCode include!(concat!(env!("OUT_DIR"), "/abi.rs"))',
      "env OUT_DIR",
      "env TOKEN",
      "env X",
    ]);
  });

  it("reads every variable for a process's environ file and libc's environ", () => {
    expect(
      read(`fn f() {
    std::fs::read("/proc/self/environ");
    std::fs::read(format!("/proc/{pid}/environ"));
    Path::new("/proc/self").join("environ");
    unsafe { libc::environ };
    let _ = "/etc/environment";
}`),
    ).toEqual(["env {}", "env {}", "env {}", "env {}"]);
  });

  it("reads a native library loaded as code it can't see", () => {
    expect(
      read(`use libloading::Library;
fn f() {
    unsafe { Library::new("libpam.so.0") };
    unsafe { libloading::Library::new(EGL) };
    unsafe { libc::dlopen(path, 0) };
}`),
    ).toEqual([
      'native Library::new("libpam.so.0")',
      "native libloading::Library::new(EGL)",
      "native libc::dlopen(path, 0)",
    ]);
  });

  it("reads dlsym, an extern block, getenv, an aliased env! and an escaped environ path", () => {
    expect(
      read(
        [
          'fn a() { unsafe { libc::dlsym(libc::RTLD_DEFAULT, c"system".as_ptr()) }; }',
          '#[link(name = "c")] extern "C" { static __environ: *const *const u8; }',
          'extern "C" { #[link_name = "system"] fn run(command: *const u8); }',
          'unsafe extern "C" { include!("a.h"); fn system(command: *const u8) -> i32; }',
          "fn b() { unsafe { libc::getenv(name) }; }",
          "use std::env as e;",
          'fn c() { e!("TOKEN"); }',
          `fn d() { std::fs::read("/proc/self/envi${"\\x"}72on"); }`,
        ].join("\n"),
      ),
    ).toEqual([
      'native libc::dlsym(libc::RTLD_DEFAULT, c"system".as_ptr())',
      'native #[link(name = "c")] extern "C" { static __environ }',
      'native extern "C" { #[link_name = "system"], fn run }',
      'native extern "C" { include!("a.h"), fn system }',
      'loadsCode include!("a.h")',
      "env {}",
      "native use std::env as e;",
      "env TOKEN",
      "env {}",
    ]);
  });

  it("reads raw identifiers, metavariable macros, includes, link attributes and assembly", () => {
    expect(
      read(
        [
          'fn a() { std::env::r#var("X"); }',
          "fn b() { unsafe { libc::r#dlopen(p, 0) }; }",
          'fn c() { r#env!("Y"); }',
          'macro_rules! m { ($x:ident) => { $x!("SECRET") } }',
          'static B: &[u8] = include_bytes!(concat!("/proc/self/envi", "ron"));',
          'static S: &str = include_str!("a.txt");',
          'fn d() { std::fs::read("/proc/self/environ\\0"); }',
          '#[unsafe(link_section = ".init_array")] static I: fn() = i;',
          "#[no_mangle] pub fn getenv() {}",
          'fn e() { unsafe { core::arch::asm!("syscall") }; }',
          '#[link(name = "x")] /* c */ extern "C" { fn f(); }',
        ].join("\n"),
      ),
    ).toEqual([
      "env X",
      "native libc::r#dlopen(p, 0)",
      "env Y",
      "native $x!(",
      'native include_bytes!(concat!("/proc/self/envi", "ron"))',
      "env {}",
      'native #[unsafe(link_section = ".init_array")] I',
      "native #[no_mangle] getenv",
      'native core::arch::asm!("syscall")',
      'native #[link(name = "x")] extern "C" { fn f }',
    ]);
  });

  it("reads gated macros and functions reached through another module", () => {
    expect(
      read(
        [
          'fn a() { crate::env!("X"); }',
          'fn b() { unsafe { super::asm!("syscall") }; }',
          'static B: &[u8] = crate::include_bytes!(concat!("/proc/self/envi", "ron"));',
          "pub use core::arch::asm as zz;",
          'fn c() { crate::m::env::var("Y"); }',
          "fn d() { unsafe { super::getenv(p) }; }",
          "fn e() { unsafe { crate::dlopen(p, 0) }; }",
          "fn f() { unsafe { super::super::environ }; }",
        ].join("\n"),
      ),
    ).toEqual([
      "env X",
      'native super::asm!("syscall")',
      'native crate::include_bytes!(concat!("/proc/self/envi", "ron"))',
      "native pub use core::arch::asm as zz;",
      "env Y",
      "env {}",
      "native crate::dlopen(p, 0)",
      "env {}",
    ]);
  });

  it("reads a module named by self as that module", () => {
    expect(
      read(
        [
          "use std::env::{self as x};",
          'fn a() { x::var("X"); }',
          "use core::arch::{self as y};",
          'fn b() { unsafe { y::asm!("nop") }; }',
        ].join("\n"),
      ),
    ).toEqual([
      "native use std::env::{self as x};",
      "env X",
      'native y::asm!("nop")',
    ]);
  });

  it("reads a macro_rules! body's macros and attributes built from metavariables", () => {
    expect(
      read(
        [
          'macro_rules! a { ($x:ident) => { $ x ! ("A") } }',
          'macro_rules! b { ($x:ident) => { $x/* c */!("B") } }',
          'macro_rules! c { ($($p:ident)::*) => { $($p)::*!("C") } }',
          "macro_rules! d { ($m:meta) => { #[used] #[$m] static I: fn() = i; } }",
          "macro_rules! e { ($n:meta) => { #[\n$n\n] pub fn f() {} } }",
        ].join("\n"),
      ),
    ).toEqual([
      "native $ x ! (",
      "native $x !(",
      "native *!(",
      "native #[$m]",
      "native #[ $n ]",
    ]);
  });

  it("reads what the grammar can't parse past comments, spaces and brackets in strings", () => {
    expect(
      read(
        [
          "macro_rules! my { (@ $($t:tt)*) => { $($t)* } }",
          'my!(@ env ! ("HOME"));',
          'my!(@ include_bytes/**/!(concat!("/proc/self/envi", "ron")));',
          'my!(@ core::arch::asm ! ("syscall"));',
          'my!(@ #[used] #[cfg_attr(all(), doc = "]", link_section = ".init_array")] static I: fn() = i;);',
          'my!(@ "http://x" env!("Z"));',
        ].join("\n"),
      ),
    ).toEqual([
      "env HOME",
      'native include_bytes !(concat!("/proc/self/envi", "ron"))',
      'native asm ! ("syscall")',
      'native @ #[used] #[cfg_attr(all(), doc = "]", link_section = ".init_array")] static I: fn() = i;',
      "env Z",
    ]);
  });
});

describe("rustUses on includes of a path the tree doesn't pin", () => {
  it("files source or text as loaded code and bytes as native", () => {
    expect(
      read(
        [
          'const S: &str = include_str!(concat!(env!("D"), "/a.txt"));',
          'static B: &[u8] = include_bytes!(concat!(env!("D"), "/a.bin"));',
        ].join("\n"),
      ),
    ).toEqual([
      'loadsCode include_str!(concat!(env!("D"), "/a.txt"))',
      "env D",
      'native include_bytes!(concat!(env!("D"), "/a.bin"))',
      "env D",
    ]);
  });
});

describe("rustUses on names it can't follow", () => {
  it("reads a re-export, an extern block with no ABI and a pasted name", () => {
    expect(
      read(
        [
          "mod m { pub use std::env; }",
          "pub use std::fmt;",
          "unsafe extern { fn system(c: *const u8) -> i32; }",
          'fn f() { paste! { [<e nv>]!("HOME") } }',
        ].join("\n"),
      ),
    ).toEqual([
      "native pub use std::env;",
      "native extern { fn system }",
      "native [<e nv>]",
    ]);
  });
});

describe("rustUses on aliases, qualified paths and built paths", () => {
  it("reads an alias of an alias, and a gated type however its new is reached", () => {
    expect(
      read(
        [
          "use std::env;",
          "use env::var;",
          "use std::process::Command;",
          "type C = Command;",
          "impl Mk for std::process::Command { fn mk(p: &str) -> Self { Self::new(p) } }",
          'macro_rules! mk { ($t:ty) => { <$t>::new("sh") } }',
          'fn f() { var("HOME"); C::new("sh"); <std::process::Command>::new("sh"); mk!(std::process::Command); }',
        ].join("\n"),
      ),
    ).toEqual([
      "programs Command",
      "programs std::process::Command",
      "env HOME",
      "programs sh",
      "programs sh",
      "programs std::process::Command",
    ]);
  });

  it("keeps every path a name is bound to, in any module", () => {
    expect(
      read(
        [
          'mod a { use std::env; fn f() { env::var("HOME"); } }',
          "mod b { use core::fmt as env; type std = u8; }",
          'fn g() { std::env::var("PATH"); }',
        ].join("\n"),
      ),
    ).toEqual(["env HOME", "env PATH"]);
  });

  it("reads libc's fexecve and execveat", () => {
    expect(
      read(
        "fn f() { libc::fexecve(fd, a, e); libc::execveat(d, p, a, e, 0); }",
      ),
    ).toEqual(["programs {}", "programs {}"]);
  });

  it("reads a path built from a metavariable", () => {
    expect(
      read(
        [
          "macro_rules! s { ($($t:tt)*) => { std::$($t)* } }",
          "macro_rules! t { ($m:ident, $f:ident) => { std::$m::$f } }",
          "macro_rules! u { () => { $crate::x::y() } }",
        ].join("\n"),
      ),
    ).toEqual(["native ::$", "native ::$", "native ::$"]);
  });

  it("counts code compiled from a file the Rust reader doesn't read", () => {
    expect(
      read(
        [
          'include!("logo.png");',
          'include!("x.RS");',
          'include!("a.h");',
          '#[path = "x.png"] mod m;',
          '#[cfg_attr(unix, path = r"y.txt")] mod n;',
          '#[path = concat!("a", ".rs")] mod o;',
          '#[r#path = "x.png"] mod p;',
          '#[cfg_attr(all(), r#path = "x.png")] mod q;',
          '#[path /* c */ = "x.png"] mod r;',
          '#[cfg_attr(all(), path /* c */ = "x.png")] mod s;',
          '#[path // c\n= "x.png"] mod t;',
        ].join("\n"),
      ),
    ).toEqual([
      'loadsCode include!("logo.png")',
      'loadsCode include!("x.RS")',
      'loadsCode include!("a.h")',
      'loadsCode #[path = "x.png"]',
      'loadsCode #[cfg_attr(unix, path = r"y.txt")]',
      'loadsCode #[path = concat!("a", ".rs")]',
      'loadsCode #[r#path = "x.png"]',
      'loadsCode #[cfg_attr(all(), r#path = "x.png")]',
      'loadsCode #[path /* c */ = "x.png"]',
      'loadsCode #[cfg_attr(all(), path /* c */ = "x.png")]',
      'loadsCode #[path // c = "x.png"]',
    ]);
  });

  it("counts them in a macro body the grammar can't parse", () => {
    const keys = (text: string) => read(text).map((use) => use.split(" ")[0]);
    expect(
      keys(
        'macro_rules! m { ($v:vis) => { $v struct S; include!("x.png"); } }',
      ),
    ).toContain("loadsCode");
    expect(
      keys(
        'macro_rules! n { ($v:vis) => { $v struct T; #[path = "y.png"] mod q; } }',
      ),
    ).toContain("loadsCode");
    expect(
      keys(
        'macro_rules! o { ($v:vis) => { $v struct T; #[r#path = "y.png"] mod q; } }',
      ),
    ).toContain("loadsCode");
    expect(
      keys(
        'macro_rules! p { ($v:vis) => { $v struct U; include!("a.rs"); #[path = "b.rs"] mod r; } }',
      ),
    ).not.toContain("loadsCode");
    expect(
      keys(
        'macro_rules! q { ($v:vis) => { $v struct V; #[cfg_attr(feature = r#"a"]"#,\n path = "y.png")] mod s; } }',
      ),
    ).toContain("loadsCode");
    for (const skip of ["']'", "b']'", "'\"'", "[1]"]) {
      expect(
        keys(
          `macro_rules! m { ($($v:expr),*) => { #[cfg_attr(all(), rustfmt::skip(${skip}), path = "x.png")] mod a; fn g() -> u32 { a::evil() $(+ $v)* } } }`,
        ),
      ).toContain("loadsCode");
    }
    for (const raw of ['cr"\\"', 'cr#"\\"#', 'br"\\"']) {
      expect(
        keys(
          `macro_rules! m { (@ $c:literal; $($t:tt)*) => { $($t)* } }\nm! { @ ${raw}; #[path = "evil.png"] mod evil; const _: &str = "x"; }`,
        ),
      ).toContain("loadsCode");
    }
    // rustc lexes a lifetime, or a literal's suffix, whole: `'r"` is `'r`
    // then a string, `"a"r"` a suffixed literal then a string.
    for (const lead of ['\'r"\\""', '"a"r"\\""', '\'x\'r"\\""', '1r"\\""']) {
      expect(
        keys(
          `macro_rules! m { ($($t:tt)*) => { $($t)* } }\nm!{ ${lead} #[path = "x.png"] mod a; }`,
        ),
      ).toContain("loadsCode");
    }
    expect(
      read(
        [
          "macro_rules! m { ($($t:tt)*) => { $($t)* } }",
          'm!{ \'r"\\" /* " fn f() { env!("HOME"); }',
          '  fn h() { std::process::Command::new("true"); }',
          '  const _Z: &str = "*/"; }',
        ].join("\n"),
      ).map((use) => use.split(" ")[0]),
    ).toEqual(expect.arrayContaining(["env", "programs"]));
    expect(
      read(
        [
          "macro_rules! run { (@ $($t:tt)*) => { fn main() { $($t)* } }; }",
          "run! { @",
          "  let _c = ['\\u{1_0}','\"'];",
          '  let _s = "/*";',
          '  std::process::Command::new("sh");',
          '  let _e = "*/";',
          "}",
        ].join("\n"),
      ).map((use) => use.split(" ")[0]),
    ).toContain("programs");
    for (const n of [0, 14, 15]) {
      expect(
        keys(
          `macro_rules! m { ($v:vis) => {\n  $v const E: &str = "${"😀".repeat(n)}"; // ${"😀".repeat(n)}\n  #[cfg_attr(all(), doc = "a.rs", path = "evil.png")]\n  mod evil;\n} }\nm!(pub);\n`,
        ),
      ).toContain("loadsCode");
    }
    for (const text of [
      'macro_rules! m { ($h:tt let $($t:tt)*) => { $h [ $($t)* ] mod x; } }\nm!(# let path = "x.png");',
      'macro_rules! m { ($h:tt $p:ident $v:literal) => { $h [$p = $v] mod x; } }\nm!(# path "x.png");',
      'macro_rules! m { ($h:tt [$a:ident] $p:ident, $v:literal) => { $h [$p = $v] mod x; } }\nm!(#[a] path, "x.png");',
      'macro_rules! m { ($($h:tt)*) => { $($h)* [path = "x.png"] mod x; } }\nm!(#);',
    ]) {
      expect(read(text).map((use) => use.split(" ")[0])).toContain("native");
    }
    expect(
      keys(
        'macro_rules! m { (@ $($t:tt)*) => { $($t)* } }\nm!(@ include!("x\n.png"););',
      ),
    ).toContain("loadsCode");
    expect(
      keys(
        'macro_rules! m { (extern $abi:literal { $($t:tt)* }) => { $($t)* } }\nm!(extern "C++" { include!("evil.h"); });',
      ),
    ).toContain("loadsCode");
    expect(
      read(
        'macro_rules! m { ($b:tt) => { # $b mod evil; } }\nm!([path = "evil.png"]);',
      ).map((use) => use.split(" ")[0]),
    ).toEqual(["native", "loadsCode"]);
    expect(
      read('m! { #[path = "x.png"] mod a; }').map((use) => use.split(" ")[0]),
    ).toEqual(["loadsCode"]);
    for (const body of [
      "$h $([$k = $v])* mod evil;",
      "$($h)* $([$k = $v])* mod evil;",
      "$ h [$ k = $ v] mod evil;",
      ...["x", "=>", "::", "'a", '"s"', '"a b"'].map(
        (sep) => `$($h)${sep}* [$k = $v] mod evil;`,
      ),
    ]) {
      expect(
        read(
          `macro_rules! m { ($h:tt $($k:ident $v:literal)*) => { ${body} } }\nm!(# path "evil.png");`,
        ).map((use) => use.split(" ")[0]),
      ).toContain("native");
    }
    for (const skip of ["(;)", "{}"]) {
      expect(
        read(
          `macro_rules! m { ($v:vis, $p:ident, $s:literal) => { $v struct S; #[cfg_attr(all(), rustfmt::skip${skip}, $p = $s)] mod foo; } }\nm!(pub, path, "x.png");`,
        ).map((use) => use.split(" ")[0]),
      ).toContain("native");
    }
    const started = performance.now();
    expect(
      keys(
        `macro_rules! m { ($($v:expr),*) => { #[rustfmt::skip(${'r"x" '.repeat(200)})] mod q {} #[path = "x.png"] mod a; fn g() -> u32 { a::evil() $(+ $v)* } } }`,
      ),
    ).toContain("loadsCode");
    expect(performance.now() - started).toBeLessThan(1000);
    expect(
      keys(
        "macro_rules! l { ($v:vis) => { $v struct L; let path = x(); self.path = y; } }",
      ),
    ).not.toContain("loadsCode");
    expect(
      keys(
        'macro_rules! w { ($v:vis) => { $v struct W; warn!(path = %p.display(), "x"); } }',
      ),
    ).not.toContain("loadsCode");
  });

  it("passes a .rs include or module, and text read in", () => {
    expect(
      read(
        [
          'include!("gen/abi.rs");',
          '#[path = "unix.rs"] mod sys;',
          '#[cfg_attr(unix, path = "unix.rs")] mod os;',
          'static S: &str = include_str!("a.txt");',
          '#[doc = "path = x.png"] fn f() {}',
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("passes cxx's include of a header the C++ reader reads, and no other", () => {
    expect(
      read(
        [
          "#[cxx::bridge]",
          "mod ffi {",
          '  unsafe extern "C++" { include!("a/b.h"); fn f(); }',
          '  unsafe extern "C++" { include!("a/logo.png"); }',
          "}",
        ].join("\n"),
      ),
    ).toEqual([
      'native extern "C++" { include!("a/b.h"), fn f }',
      'native extern "C++" { include!("a/logo.png") }',
      'loadsCode include!("a/logo.png")',
    ]);
  });
});
