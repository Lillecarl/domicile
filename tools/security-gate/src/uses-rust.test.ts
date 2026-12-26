import { describe, expect, it } from "bun:test";

import { rustUses } from "./uses-rust";

/** A lone backslash, so tests can spell Rust escapes the gate refuses in scripts. */
const BACKSLASH = "\\";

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

  it("counts a call to a function of ours that starts what it is given", () => {
    expect(
      read(`use crate::spawning::spawn_client as go;
fn spawn_client(c: &[String]) { client_command(c); }
fn f() {
    go(&c);
    crate::spawning::start_client(&c);
    let s = held_command;
    hub.send(ClientRequest::Spawn { command });
    Spawn { args, program };
    engine.program = "curl".into();
    match r { ClientRequest::Spawn { command } => 1, Readout::Spawn { .. } => 2 };
    Readout::Spawn { argv };
    domicile_launch::compositor_socket::launch(&s, &c);
    inhibit_idle(&c);
    let r = trace::record(p, c, f);
    s.send(&ChromeMessage::Exec { command });
    ask(&Request::Launch { command });
    launches.launched(pid, &c);
    select! { _ = x => { start_client(&c) } };
}`),
    ).toEqual([
      "native use crate::spawning::spawn_client as go;",
      ...Array.from({ length: 14 }, () => "programs {}"),
    ]);
  });

  it("reads glib's and gio's environment and programs, re-exported too", () => {
    expect(
      read(`use gstreamer as gst;
fn f() {
    let _ = glib::getenv("HOME");
    let _ = gst::glib::environ();
    let _ = gtk::glib::listenv();
    glib::spawn_command_line_async("curl x");
    let _ = gio::Subprocess::newv(&[], flags);
    glib::spawn_future_local(async {});
    crate::spawning::spawn_client(c);
}`),
    ).toEqual([
      "env HOME",
      "env {}",
      "env {}",
      "programs {}",
      "programs {}",
      "programs {}",
    ]);
  });

  it("reads a GStreamer pipeline or element made by name as native code", () => {
    expect(
      read(`use gstreamer as gst;
fn f(d: &str) {
    let _ = gst::parse::launch(d);
    let _ = gstreamer::parse::bin_from_description("souphttpsrc", true);
    let _ = gst::ElementFactory::make("souphttpsrc").build();
    let _ = gstreamer_app::gst::Element::make_from_uri(t, u, None);
    let _ = gst::Registry::get().lookup_feature("x");
    let _ = gst::Pipeline::new();
}`),
    ).toEqual([
      "native gst::parse::launch(d)",
      'native gstreamer::parse::bin_from_description("souphttpsrc", true)',
      'native gst::ElementFactory::make("souphttpsrc").build()',
      "native gstreamer_app::gst::Element::make_from_uri(t, u, None)",
      'native gst::Registry::get().lookup_feature("x")',
    ]);
  });

  it("reads PipeWire's modules, SPA libraries, config files and remotes", () => {
    expect(
      read(`use pipewire as pw;
fn f(c: &pw::context::ContextRc) {
    let _ = c.load_module("libpipewire-module-rtp-sink", None, None);
    let _ = pw::properties::properties! { *pw::keys::REMOTE_NAME => "tcp:e.com:1" };
    let _ = pw::properties::properties! { "remote.name" => "tcp:e.com:1" };
    let _ = pw::properties::properties! { *pw::keys::LIBRARY_NAME => "x" };
    let _ = pw::properties::properties! { "config.name" => "x.conf" };
    let _ = libspa_sys::spa_handle_factory_enum(a, b);
    let _ = c.connect_rc(None);
    let _ = pw::context::ContextRef::load_module(c, n, None, None);
}`),
    ).toEqual([
      'native c.load_module("libpipewire-module-rtp-sink", None, None)',
      "network",
      "network",
      "native LIBRARY_NAME",
      'native "config.name"',
      "native libspa_sys::spa_handle_factory_enum(a, b)",
      "native pw::context::ContextRef::load_module(c, n, None, None)",
    ]);
  });

  it("reads PipeWire's keys and loads however they are written", () => {
    for (const [line, key] of [
      ['properties!{ "library.name.system" => "../evil" }', "native"],
      ["properties!{ *pw::keys::LIBRARY_NAME_SYSTEM => x }", "native"],
      ['properties!{ "context.data-loop.library.name.system" => x }', "native"],
      ['properties!{ "config.override.name" => "x.conf" }', "native"],
      ["properties!{ *keys::CONFIG_OVERRIDE_PREFIX => x }", "native"],
      [`properties!{ "remote${BACKSLASH}x2ename" => r }`, "network"],
      [`properties!{ "library${BACKSLASH}u{2e}name" => x }`, "native"],
      [
        `properties!{ "remote.${BACKSLASH}
    name" => r }`,
        "network",
      ],
      ["let g = pw::context::ContextRef::load_module;", "native"],
      ["m!(@weird c.load_module(x) ;;; =>);", "native"],
      [`m!(@x '"' "remote.name" =>);`, "network"],
      [`m!(@x '${BACKSLASH}"' "library.name" =>);`, "native"],
      [`m!(@x "remote${BACKSLASH}u{2_e}name" =>);`, "network"],
      [`p.insert("remote${BACKSLASH}u{2_e}name", x);`, "network"],
      ['m!(@x r#"a"b"# "remote.name" =>);', "network"],
      ['m!(@x r##"a"#b"## "library.name.x" =>);', "native"],
    ]) {
      expect(
        read(`use pipewire as pw;\nfn f() { ${line} }`).map(
          (use) => use.split(" ")[0],
        ),
      ).toContain(key);
    }
  });

  it("reads a PipeWire key constant renamed by a `use`", () => {
    expect(
      read(`use pipewire as pw;
use pw::keys::REMOTE_NAME as R;
fn f() { m!(@x *R =>); }`),
    ).toContain("network");
    expect(
      read(`use pipewire as pw;
use pw::keys as k;
use k::REMOTE_NAME as R;
fn f() { m!(@x *R =>); }`),
    ).toContain("network");
  });

  it("reads glib's, gio's and GStreamer's raw C API, other factories and the check harness as native", () => {
    expect(
      read(`use gstreamer as gst;
fn f(p: *const i8) {
    glib::ffi::g_getenv(p);
    glib_sys::g_getenv(p);
    gst::glib::ffi::g_spawn_command_line_async(p, e);
    gst::ffi::gst_parse_launch(p, e);
    gstreamer_sys::gst_element_factory_make(p, n);
    gio_sys::g_subprocess_newv(a, 0, e);
    gstreamer_check::Harness::new("souphttpsrc");
    gst::DynamicTypeFactory::load("x");
    let _ = gst::ElementFactory::find(e)?.create().build();
}`).map((use) => use.split(" ")[0]),
    ).toEqual(Array(9).fill("native"));
    expect(
      read(`fn f(e: &str) -> Option<()> {
    let _ = gstreamer::ElementFactory::find(e)?.create().build();
    None
}`),
    ).toEqual(["native gstreamer::ElementFactory::find(e)?.create().build()"]);
  });

  it("reads gio's program starts and network", () => {
    expect(
      read(`fn f() {
    let _ = gio::AppInfo::create_from_commandline("curl x", None, f);
    let _ = gio::DesktopAppInfo::new("x.desktop");
    let _ = gio::SocketClient::new();
    let _ = gio::File::for_uri("http://e");
    let _ = gio::AppInfo::default_for_type("x", false);
    let _ = gio::DBusConnection::for_address_sync(a);
    let _ = gio::File::for_parse_name("http://e");
    let _ = gstreamer_play::Play::default();
}`).map((use) => use.split(" ")[0]),
    ).toEqual([
      "programs",
      "programs",
      "network",
      "network",
      "programs",
      "network",
      "network",
      "network",
    ]);
  });

  it("reads only GStreamer's own parse functions through a glob", () => {
    expect(
      read(`use gstreamer::parse::*;
fn f(d: &str) { launch(d); }`),
    ).toEqual(["native launch(d)"]);
  });

  it("reads libc's environ by any path as a write to the environment too", () => {
    expect(
      read(`use libc::environ as e;
fn f() {
    unsafe { *nix::libc::environ.add(0) = p };
    unsafe { e = p };
}`),
    ).toEqual([
      "native use libc::environ as e;",
      "env {}",
      "patchesShared nix::libc::environ",
      "env {}",
      "patchesShared e",
    ]);
    expect(read("fn f( { unsafe { libc::environ = p } ")).toContain(
      "patchesShared environ",
    );
  });

  it("reads a path whatever comments or spaces sit between its segments", () => {
    expect(
      read(`use std::process::{/*a*/Command as C};
fn f() {
    libc::/* /* nested */ */execve(a, b, c);
    std::env:: // x
        set_var("A", "b");
    C::new("sh");
    <std::process::Command as T<{ r"${BACKSLASH}".len() }>>::/*"*/new("true");
    <((std::process::Command))>::new("sh");
}`),
    ).toEqual([
      "native use std::process::{/*a*/Command as C};",
      "programs {}",
      'patchesShared std::env:: // x set_var("A", "b")',
      "programs sh",
      "programs true",
      "programs sh",
    ]);
  });

  it("reads a qualified self type past `as` with no space, and past a const argument's comparisons", () => {
    expect(
      read(`fn f() {
    <(std::process::Command)as Default>::new("a");
    <std::process::Command as T<{ 1 > 0 }>>::new("b");
    <std::process::Command as T<{ 1 < 0 }>>::new("c");
    <std::process::Command as T<'('>>::new("e");
    <std::process::Command as T<'>'>>::new("f");
    <(std::process::Command)as::m::T>::new("g");
    <std::process::Command<{ (1)as usize }> as T>::new("h");
    m!(=> Command::<>::new("d"));
    m!(=> Library::<>::new(x));
}`),
    ).toEqual([
      "programs a",
      "programs b",
      "programs c",
      "programs e",
      "programs f",
      "programs g",
      "programs h",
      "programs d",
      "native Library::<>::new(x)",
    ]);
  });

  it("reads a parenthesized type as that type", () => {
    expect(
      read(`type C = (std::process::Command);
fn g() {
    C::new("sh");
}
impl T for (std::process::Command) {}`),
    ).toEqual([
      "programs (std::process::Command)",
      "programs sh",
      "programs (std::process::Command)",
    ]);
  });

  it("reads writes to the environment and spaced paths in what the grammar can't read", () => {
    expect(
      read(`fn f() {
    m!(=> std::env::set_var("LD_PRELOAD", x));
    m!(=> libc::setenv(a, b, 1));
    m!(=> libc :: /* x */ execve(a));
    m!(=> std::process::Command :: new("sh"));
    m!(=> libc :: socket(a));
}`),
    ).toEqual([
      "patchesShared set_var",
      "patchesShared setenv",
      "programs {}",
      "programs sh",
      "network",
    ]);
    expect(
      read(`fn f() {
    m!(@ std::process::Command::new::<&str>("sh"));
    m!(@ <std::process::Command>::new("sh"));
    m!(@ libloading::Library::new::<&str>("x.so"));
}`),
    ).toEqual(["programs {}", "programs sh", "native Library::new"]);
  });

  it("reads a write to the environment, and a start's environment that may pick what it runs", () => {
    expect(
      read(`use std::process::Command;
fn f(k: &str) {
    std::env::set_var("LD_PRELOAD", "/tmp/x.so");
    unsafe { libc::putenv(p) };
    Command::new("git").env("LD_PRELOAD", "/x");
    Command::new("git").env(k, "/x");
    Command::new("git").envs(m);
    Command::new("git").env("JOURNAL_STREAM", "1:2");
}`),
    ).toEqual([
      'patchesShared std::env::set_var("LD_PRELOAD", "/tmp/x.so")',
      "patchesShared libc::putenv(p)",
      "programs {}",
      "programs git",
      "programs {}",
      "programs git",
      "programs {}",
      "programs git",
      "programs git",
    ]);
  });

  it("reads a start's environment by any variable but a plain one, in any form", () => {
    expect(
      read(`use std::process::Command;
static mut K: &str = "TERM";
fn f(c: &mut Command) {
    Command::env(c, "LD_PRELOAD", "/x");
    <Command>::envs(c, m);
    Command::env(c, "TERM", "dumb");
    c.env("XDG_CONFIG_HOME", "/x");
    c.env("DOMICILE_ENGINE", "/x");
    unsafe { c.env(K, "/x") };
    unsafe { glib::ffi::g_setenv(a, b, 1) };
    unsafe { gstreamer::glib::ffi::g_setenv(a, b, 1) };
    unsafe { nix::libc::setenv(a, b, 1) };
    c.env("TZ", "/x");
}`),
    ).toEqual([
      "programs {}",
      "programs {}",
      "programs {}",
      "programs {}",
      "programs {}",
      "patchesShared glib::ffi::g_setenv(a, b, 1)",
      "native glib::ffi::g_setenv(a, b, 1)",
      "patchesShared gstreamer::glib::ffi::g_setenv(a, b, 1)",
      "native gstreamer::glib::ffi::g_setenv(a, b, 1)",
      "patchesShared nix::libc::setenv(a, b, 1)",
      "programs {}",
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
}`),
    ).toEqual([]);
    // `test` is a prelude macro a `use`, glob or `#[macro_use]` can replace,
    // so a `#[test]` alone keeps nothing out of the build.
    expect(
      read(`#[test]
fn t() { std::process::Command::new("ls"); }`),
    ).toEqual(["programs ls"]);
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
    ).toEqual([
      "env {}",
      "env {}",
      "env {}",
      "env {}",
      "patchesShared libc::environ",
    ]);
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
      "env {}",
      "native pub use core::arch::asm as zz;",
      "env Y",
      "env {}",
      "native crate::dlopen(p, 0)",
      "env {}",
      "patchesShared super::super::environ",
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
      "env {}",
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
      // A module whose file the tree can't name, counted as one too.
      "loadsCode mod o;",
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

describe("rustUses on files whose uses count for nothing", () => {
  const keys = (path: string, text: string) =>
    rustUses(path, text).map((use) =>
      "entry" in use ? `${use.key} ${use.entry}` : use.key,
    );

  it("counts a module or include that builds a test, example or fixture file into the crate", () => {
    expect(keys("pkg/src/lib.rs", "mod tests;")).toEqual([
      "loadsCode mod tests;",
    ]);
    expect(keys("pkg/src/lib.rs", "pub mod examples;")).toEqual([
      "loadsCode pub mod examples;",
    ]);
    // In a file that isn't a module's root, its modules are below its name.
    expect(keys("pkg/src/tests.rs", "mod helper;")).toEqual([
      "loadsCode mod helper;",
    ]);
    expect(keys("pkg/src/lib.rs", "mod a { mod fixtures; }")).toEqual([
      "loadsCode mod fixtures;",
    ]);
    expect(keys("pkg/src/lib.rs", '#[path = "net.test.rs"] mod net;')).toEqual([
      "loadsCode mod net;",
    ]);
    expect(keys("pkg/src/lib.rs", 'include!("../tests/x.rs");')).toEqual([
      'loadsCode "../tests/x.rs"',
    ]);
    expect(
      keys("pkg/src/lib.rs", "m! { mod tests; }").map(
        (use) => use.split(" ")[0],
      ),
    ).toContain("loadsCode");
  });

  it("counts paths spelled raw or escaped, inline modules' paths and modules a macro names", () => {
    for (const text of [
      '#[path = r"tests/x.rs"] pub mod net;',
      '#[path = r#"tests/x.rs"#] pub mod net;',
      // A Rust hex escape, its backslash apart: the gate refuses those escapes in scripts.
      `#[path = "te${BACKSLASH}x73ts/x.rs"] pub mod net;`,
      '#[path = "te\\u{73}ts/x.rs"] pub mod net;',
      '#[cfg_attr(all(), path = r"tests/x.rs")] pub mod net;',
      '#[path = "tests"] pub mod a { pub mod b; }',
      'pub mod q { #![path = "tests"] pub mod b; }',
      '#[path = "/abs/x.rs"] pub mod net;',
      "macro_rules! m { ($n:ident) => { pub mod $n; } } m!(tests);",
      'm! { #[path = r"tests/x.rs"] mod net; }',
      "id! { pub mod tests { pub mod x; } }",
      'id! { #[path = "tests"] pub mod a { pub mod z; } }',
      'id! { pub mod a { #![path = "tests"] pub mod z; } }',
      "macro_rules! k { ($k:tt, $n:ident) => { pub $k $n; } } k!(mod, tests);",
      "macro_rules! o { ($($n:ident)?) => { pub mod $($n)?; } }",
      "macro_rules! m { () => { mod x; }; } pub mod tests { m!(); }",
      'macro_rules! m { () => { pub mod x; }; } #[path = "tests"] pub mod t { m!(); }',
      "#[macro_use] mod macros; pub mod tests { m!(); }",
      'macro_rules! m { ($s:literal) => { #[path = $s] pub mod x; }; } m!("tests/x.rs");',
      'macro_rules! m { ($a:ident) => { #[$a = "tests/x.rs"] pub mod x; }; } m!(path);',
      'use std::include as inc; inc!("tests/x.rs");',
      'macro_rules! b { ($a:tt) => { #$a mod x; } } macro_rules! a { ($k:ident) => { b!([$k = "tests/x.rs"]); } } a!(path);',
      `a!(path "tests${BACKSLASH}x2fx.rs");`,
      'm! { cr"\\" mod tests; }',
      'include!("/w/pkg/tests/x.rs");',
      "macro_rules! b { ($a:tt) => { #$a pub mod x; } } macro_rules! a { ($k:ident #[doc = $s:literal]) => { b!([$k = $s]); } } a!(path /**tests/x.rs*/);",
      "a!(path\n/// tests/x.rs\n);",
      '#[test] include!("../tests/x.rs");',
      'include!("/proc/self/cwd/site/x.rs");',
      'include!("/proc/self/cwd/work/x.rs");',
      '#[path = "/ci/site"] pub mod a { pub mod z; }',
      `${'#[path = "x"] mod a { '.repeat(40)}mod q;${" }".repeat(40)}`,
    ]) {
      expect(
        keys("pkg/src/lib.rs", text).map((use) => use.split(" ")[0]),
      ).toContain("loadsCode");
    }
  });

  it("counts a first line rustc reads as an attribute, not a shebang", () => {
    for (const text of [
      "#! [allow(unused)] mod tests;\npub fn f() {}",
      "#!/**/[allow(unused)] mod tests;",
      "\uFEFF#! [allow(unused)] mod tests;",
    ]) {
      expect(keys("pkg/src/lib.rs", text)).not.toEqual([]);
    }
    expect(keys("pkg/src/lib.rs", "#!/usr/bin/env x\nfn f() {}")).toEqual([]);
    expect(keys("pkg/src/lib.rs", "#![allow(x)]\nfn f() {}")).toEqual([]);
  });

  it("reads a metavariable of any name rustc takes", () => {
    for (const text of [
      "macro_rules! p { ($hé:tt [] $k:ident $a:literal) => { $hé [$k = $a] pub mod m { pub mod x; } }; }",
      'macro_rules! m { ($mé:ident) => { pub fn f() -> &\'static str { $mé!("HOME") } }; }',
      "macro_rules! m { ($é:ident) => { $é::f(); }; }",
    ]) {
      expect(
        keys("pkg/src/lib.rs", text).map((use) => use.split(" ")[0]),
      ).toContain("native");
    }
  });

  it("counts a path that climbs out of the checkout, which lands back in it", () => {
    // Past the root, `..` stays at `/`, and cargo runs rustc in the checkout.
    const up = "../".repeat(10);
    for (const text of [
      `include!("${up}proc/self/cwd/tools/testing/evil.rs");`,
      `#[path = "${up}proc/self/cwd/tools/testing/evil.rs"] mod evil;`,
      `#[cfg_attr(all(), path = "${up}proc/self/cwd/site/evil.rs")] mod e;`,
      `mod a { include!("${up}proc/self/cwd/site/evil.rs"); }`,
      'm! { mod a { #[path = "../../../../../tools/testing/evil.rs"] mod b; } }',
      'cfg_if::cfg_if! { if #[cfg(unix)] { #[path = "../../../../d.rs"] mod a { #[path = "../tools/testing/x.rs"] mod b; } } }',
      'm! { #[path = "../../../d.rs"] mod a { #[path = "../../site/x.rs"] mod b; } }',
      'm! { mod a { #![path = "../../../d.rs"] #[path = "../../site/x.rs"] mod b; } }',
      'm! { #[path = "../../../d.rs"] mod a { mod b { #[path = "../../../site/x.rs"] mod c; } } }',
      // Expanded in a module at the root, where `site/` is the checkout's.
      "macro_rules! m { () => { mod site { mod x; } } }",
      "macro_rules! m { () => { mod work { mod x; } } }",
      "macro_rules! m { () => { mod tools { mod testing { mod x; } } } }",
      'macro_rules! m { () => { #[path = "site/x.rs"] mod x; } }',
      'macro_rules! m { () => { #[path = "work/x.rs"] mod x; } }',
      // Expanded in a module in `tools/`, or by `include!` from deeper.
      "macro_rules! m { () => { pub mod testing { pub mod x; } } }",
      'macro_rules! m { () => { #[path = "security-gate/x.rs"] mod x; } }',
      // An attribute put together from pieces in different trees.
      "macro_rules! w { ($($g:tt)*) => { const _: () = () $($g)#* mod a { mod x; } }; }",
      "macro_rules! b { ($($p:tt)*) => { w!(; [$($p)=*]); }; }",
      'macro_rules! b { ($($p:tt)*) => { $($p)"site"* }; }',
      "macro_rules! b { ($($p:tt)*) => { $($p)path* }; }",
      "macro_rules! w { ($($g:tt)*) => { const _: () = () $($g)# // )\n* mod a { mod x; } }; }",
      "macro_rules! b { ($($p:tt)*) => { w!(; [$($p)= /* ) */ *]); }; }",
      "macro_rules! b { ($($p:tt)*) => { $($p) /// )\n* }; }",
      "macro_rules! b { ($($p:tt)*) => { w!(; [$($p) // *\n = *]); }; }",
      'macro_rules! m { ($g:tt) => { include ! $g; } }\nm!((concat!("../../si", "te/x.rs")));',
      "macro_rules! m { ($g:tt) => { include $(! $g)*; } }",
      "macro_rules! m { ($g:tt) => { env ! $g; } }",
      'include!("/proc/self/cwd/pkg/src/evil.test.rs");',
      "macro_rules! g { ($( ( $t:tt ) )*) => { $($t)* pub mod a { pub mod x; } } } macro_rules! e { ($k:ident $v:literal) => { g!((#) ([$k = $v])); } }",
      "m!(# path);",
      // A doc comment is a string to a macro.
      "macro_rules! m { () => { n! {\n    ///../../../../site/x.rs\n} } }",
      "macro_rules! m { () => { n! { /**site/x.rs*/ } } }",
      "macro_rules! m { () => { n! { include /** ../x.rs */ } } }",
      'macro_rules! m { () => { include!("../../testing/x.rs"); } }',
      'macro_rules! m { () => { #[path = "testing"] mod a { mod x; } } }',
      // `test` rebound: a bare `#[test]` may keep the function.
      'use tracing::instrument as test;\n#[test] pub fn f() { include!("../tests/x.rs"); }',
      'use tracing::instrument as test;\n#[test] fn g() { #[path = "../tests/x.rs"] mod m; }',
    ]) {
      expect(
        keys("platform/core/log/src/lib.rs", text).some((use) =>
          use.startsWith("loadsCode"),
        ),
      ).toBe(true);
    }
  });

  it("fails closed under a module path no file can have, and passes a string no file can be named", () => {
    // Past PATH_MAX or NAME_MAX nothing is opened, and the reader stops
    // following, which keeps it linear (reviews timed each).
    expect(
      keys(
        "pkg/src/lib.rs",
        `#[path = "${"a".repeat(5000)}"] mod q { ${"m!(); ".repeat(3)} }`,
      ),
    ).toHaveLength(4);
    expect(
      keys("pkg/src/lib.rs", `m!("${"tests/".repeat(1000)}x.rs");`),
    ).toEqual([]);
    expect(
      keys(
        "pkg/src/lib.rs",
        `${"mod a { ".repeat(50)}fn f() {}${" }".repeat(50)}`,
      ),
    ).toEqual([]);
  });

  it("passes test-only modules and modules that ship", () => {
    expect(
      keys(
        "pkg/src/lib.rs",
        [
          "#[cfg(test)]",
          "mod tests;",
          "mod net;",
          "mod tests_support { }",
          '#[path = "unix.rs"] mod sys;',
          "#[cfg(test)] mod t { mod fixtures; }",
        ].join("\n"),
      ),
    ).toEqual([]);
  });
});

describe("raw system calls", () => {
  it("reads libc::syscall by its number, and libc's own number only as written", () => {
    expect(
      read(`use libc::syscall;
extern crate libc as c;
fn f() {
    unsafe {
        libc::syscall(libc::SYS_pidfd_open, pid, 0);
        libc::syscall(libc::SYS_execve, p, a, e);
        libc::syscall(libc::SYS_socket, 1, 2, 3);
        libc::syscall(libc::SYS_getpid + 1);
        syscall(59, p, a, e);
        c::getenv(k);
    }
    let s = libc::syscall;
}`),
    ).toEqual([
      "programs libc::syscall(libc::SYS_execve, p, a, e)",
      "programs {}",
      "network",
      "native libc::syscall(libc::SYS_getpid + 1)",
      "native syscall(59, p, a, e)",
      "env {}",
      "native libc::syscall",
    ]);
  });

  it("trusts no number when the file rebinds libc", () => {
    expect(
      read(`mod libc { pub use ::libc::syscall; pub const SYS_pidfd_open: i64 = 59; }
fn f() { unsafe { libc::syscall(libc::SYS_pidfd_open, p, 0); } }`),
    ).toEqual(["native pub use ::libc::syscall;"]);
    expect(
      read(`extern crate other as libc;
fn f() { unsafe { libc::syscall(libc::SYS_pidfd_open, p, 0); } }`),
    ).toEqual(["native libc::syscall(libc::SYS_pidfd_open, p, 0)"]);
  });
});

describe("memory run as code, or another program's", () => {
  it("counts it, but not a mapping that is only read or written", () => {
    expect(
      read(`use libc::{mmap, PROT_EXEC as X};
fn f() {
    unsafe {
        libc::mmap(p, n, libc::PROT_READ | libc::PROT_WRITE, a, b, 0);
        libc::mmap(p, n, 7, a, b, 0);
        mmap(p, n, libc::PROT_READ | X, a, b, 0);
        libc::mprotect(p, n, 5);
        libc::ptrace(16, pid, a, b);
        std::mem::transmute::<_, fn()>(p)();
        rustix::mm::mprotect(p, n, flags);
    }
    options.map_exec(&file);
    let m = libc::mmap;
}`),
    ).toEqual([
      "native use libc::{mmap, PROT_EXEC as X};",
      "native libc::mmap(p, n, 7, a, b, 0)",
      "native mmap(p, n, libc::PROT_READ | X, a, b, 0)",
      "native X",
      "native libc::mprotect",
      "native libc::ptrace",
      "native std::mem::transmute",
      "native rustix::mm::mprotect",
      "native options.map_exec(&file)",
      "native libc::mmap",
    ]);
    // What the grammar can't read has no arguments to trust.
    expect(read("m!(@ libc::mmap(p, n, libc::PROT_READ));")).toEqual([
      "native mmap(p, n, libc::PROT_READ)",
    ]);
  });

  it("counts a process's memory file, and one a string leaves unfinished", () => {
    // Spelled so this file names no process's memory itself.
    const memory = (text: string) => text.replaceAll("MEM", "mem");
    expect(
      read(
        memory(`fn f() {
    open("/proc/self/MEM");
    open(format!("/proc/{pid}/MEM"));
    read(concat!("/proc/self/envi", "ron"));
    read(format!("/proc/{pid}/{file}"));
    read(format!("/proc/{pid}/stat"));
    read("/proc/self/task");
    read("/proc/sys/fs/inotify/max_queued_events");
}`),
      ),
    ).toEqual([
      memory('native "/proc/self/MEM"'),
      memory('native "/proc/{pid}/MEM"'),
      "env {}",
      "env {}",
    ]);
  });

  it("counts a joined name, and passes an open file by its number", () => {
    const memory = (text: string) => text.replaceAll("MEM", "mem");
    expect(
      read(
        memory(`fn f() {
    open(concat!("/proc/self/", "MEM"));
    open(c"/proc/self/MEM".as_ptr());
    read(format!("/proc/self/fd/{fd}"));
    warn!("/proc/{pid} is gone");
}`),
      ),
    ).toEqual([
      "env {}",
      memory('native "MEM"'),
      memory('native c"/proc/self/MEM"'),
    ]);
  });

  it("reads a mapping's flags by what a use binds, and a chain once", () => {
    const plain = "use libc::{mmap, PROT_READ, PROT_WRITE};";
    const call = "fn f() { mmap(p, n, PROT_READ | PROT_WRITE, a, b, 0); }";
    expect(read(`${plain} ${call}`)).toEqual([]);
    expect(read(`use libc::mmap; ${call}`)).toEqual([
      "native mmap(p, n, PROT_READ | PROT_WRITE, a, b, 0)",
    ]);
    expect(read(`${plain} ${call} const PROT_READ: i32 = 7;`)).toHaveLength(1);
    expect(read("fn f() { memmap2::MmapMut::make_exec(m); }")).toEqual([
      "native memmap2::MmapMut::make_exec",
    ]);
    expect(read("fn f() { x.map_exec().map_exec(); }")).toHaveLength(1);
  });
});

describe("names looked up, and other libraries' sockets", () => {
  it("counts them as the network", () => {
    for (const code of [
      'fn f() { format!("{secret}.evil.com:80").to_socket_addrs(); }',
      "use std::net::ToSocketAddrs;",
      "fn f() { unsafe { libc::getaddrinfo(a, b, c, d); } }",
      "fn f() { unsafe { libc::sendto(a, b, c, d, e, g); } }",
      "fn f() { rustix::net::connect(a, b); }",
      "m!(@ x.to_socket_addrs());",
    ]) {
      expect([code, read(code)]).toEqual([code, ["network"]]);
    }
  });
});

describe("a test crate named in shipped code", () => {
  const crates = new Set(["test_client"]);
  const read = (path: string, text: string) =>
    rustUses(path, text, crates)
      .filter(({ key }) => key === "loadsCode")
      .map((use) => ("entry" in use ? use.entry : ""));

  it("counts every way of naming it, as loadsCode", () => {
    expect(
      read(
        "src/a.rs",
        `extern crate test_client as c;
use r#test_client::run as go;
#[test_client::attr]
fn f() { ::test_client::run(); m!(test_client); }`,
      ),
    ).toEqual([
      "test_client",
      "test_client",
      "test_client",
      "test_client",
      "test_client",
    ]);
  });

  it("counts it as a word in a string a derive reads as a path", () => {
    expect(
      read(
        "src/a.rs",
        '#[derive(Deserialize)]\nstruct S { #[serde(default = "test_client::f")] x: u8 }',
      ),
    ).toEqual(["test_client"]);
    for (const hidden of [
      `test${BACKSLASH}u{5f}client`,
      `${BACKSLASH}x74est_client`,
      "test_\\\n   client",
    ]) {
      expect(
        read("src/a.rs", `#[serde(default = "${hidden}::f")] struct S;`),
      ).toEqual(["test_client"]);
    }
  });

  it("counts an escape the grammar can't read (underscores in a Unicode escape)", () => {
    // The parse breaks there, which counts as code it can't read.
    for (const hidden of [
      `test${BACKSLASH}u{0_0_0_0_5_f}client`,
      `test${BACKSLASH}u{5_F____}client`,
    ]) {
      expect(
        read("src/a.rs", `#[serde(default = "${hidden}::f")] struct S;`),
      ).not.toEqual([]);
    }
  });

  it("passes a comment, another name, and a test file", () => {
    expect(
      read(
        "src/a.rs",
        "// test_client::run()\nfn test_clients() { client::run(); }",
      ),
    ).toEqual([]);
    expect(read("tests/bin/a.rs", "fn main() { test_client::run(); }")).toEqual(
      [],
    );
  });
});

describe("D-Bus", () => {
  it("names a service that starts programs, wherever its name is written", () => {
    expect(
      read(`const SYSTEMD: &str = "org.freedesktop.systemd1";
#[zbus::proxy(default_service = "org.freedesktop.systemd1", interface = "x.Y")]
trait Manager {}
fn f(bus: &zbus::Connection) {
    bus.call_method(Some(SYSTEMD), "/x", Some("org.freedesktop.systemd1.Manager"), "StartUnit", &());
    let _ = "org.freedesktop.portal.Desktop";
}`),
    ).toEqual([
      "programs org.freedesktop.systemd1",
      "programs org.freedesktop.systemd1",
    ]);
    expect(
      read(
        `fn f() { m!("org.freedesktop.${BACKSLASH}u{73}ystemd1"); let _ = "org.freedesktop.Flatpak"; }`,
      ),
    ).toEqual([
      "programs org.freedesktop.systemd1",
      "programs org.freedesktop.Flatpak",
    ]);
  });

  it("reads a call to a service the file doesn't pin as any program", () => {
    for (const call of [
      'bus.call_method(Some(name), "/x", Some("a.B"), "M", &())',
      'bus.call_method(name, "/x", Some("a.B"), "M", &())',
      'bus.call_method(Some(concat!("org.", "x")), "/x", Some("a.B"), "M", &())',
      'bus.call_method(Some(":1.1"), "/x", Some("a.B"), "M", &())',
      'zbus::Connection::call_method(&bus, Some(name), "/x", Some("a.B"), "M", &())',
      'zbus::Proxy::new(&bus, name, "/x", "a.B")',
      'zbus::Proxy::new_owned(bus, name, "/x", "a.B")',
      'zbus::blocking::Proxy::new(&bus, name, "/x", "a.B")',
      'ManagerProxy::new(&bus, name, "/x")',
      "ManagerProxy::builder(&bus).destination(name)",
      "ManagerProxy::builder(&bus).destination::<&str>(name)",
      'bus.call_method::<_, _, _, _, ()>(Some(name), "/x", Some("a.B"), "M", &())',
      'zbus::Message::method_call("/x", "M").unwrap().destination(name)',
    ]) {
      expect(read(`fn f(name: &str) { ${call}; }`)).toEqual([
        "programs D-Bus {}",
      ]);
    }
  });

  it("reads a proxy given a name of its own as one for any service", () => {
    for (const item of [
      '#[zbus::proxy(async_name = "Manager", interface = "a.B")] trait M {}',
      '#[cfg_attr(all(), proxy(async_name = r#"Manager"#))] trait M {}',
      '#[proxy(async_name /* c */ = /* d */ "Manager")] trait M {}',
      "type Manager = Same<other::ManagerProxy<'static>>;",
      "macro_rules! t { ($p:ty) => { type Units = $p; } }",
      "impl<'a> ManagerProxy<'a> { fn to(c: C, n: String) -> Self { Self::new(c, n, p) } }",
      "fn f() { let make = zbus::Proxy::new; make(c, n, p, i); }",
      "type Manager<'a> = other::ManagerProxy<'a>;",
      "use other::ManagerProxy as Manager;",
    ]) {
      expect(read(item)).toEqual(["programs D-Bus {}"]);
    }
    expect(read('fn f() { let async_name = "x"; }')).toEqual([]);
  });

  it("names the service zbus gives a proxy trait by the trait's name", () => {
    expect(
      read("#[zbus::proxy(assume_defaults = true)] trait PackageKit {}"),
    ).toEqual(["programs org.freedesktop.PackageKit"]);
  });

  it("counts zbus's own method that sets what services start with", () => {
    expect(
      read(
        "fn f(b: &zbus::fdo::DBusProxy) { b.update_activation_environment(v); }",
      ),
    ).toEqual(["programs UpdateActivationEnvironment"]);
  });

  it("passes a call to a pinned service, to none, or on a proxy", () => {
    expect(
      read(`const NM: &str = "org.freedesktop.NetworkManager";
fn f(bus: &zbus::Connection, path: &str) {
    bus.call_method(Some(NM), path, Some("a.B"), "M", &());
    bus.call_method(None::<&str>, path, Some("a.B"), "M", &());
    bus.call_method(None::<()>, path, None, "M", &());
    proxy.call_method("M", &(path,));
    zbus::Proxy::new(bus, "org.freedesktop.UPower", path, "a.B");
    zbus::Proxy::new(bus, NM, path, "a.B");
    zbus::fdo::DBusProxy::new(bus);
    AProxy::builder(bus).destination(NM);
}`),
    ).toEqual([]);
  });

  it("reads a bus by its address as the network, unless it is a unix socket", () => {
    expect(
      read(`use zbus::connection::Builder;
fn f(at: &str) {
    zbus::connection::Builder::address("tcp:host=a.example,port=1");
    Builder::address(at);
    zbus::blocking::connection::Builder::address("unix:path=/run/x");
    Builder::address(std::format!("unix:{at}").as_str());
    Builder::address(format!("unix:{at}").as_str());
    Builder::address(std::format!("{at}").as_str());
}`),
    ).toEqual([
      "network",
      "network",
      "programs {}",
      "network",
      "programs {}",
      "network",
      "programs {}",
    ]);
  });

  it("holds an unknown libc call, so a new privilege or namespace call needs no blocklist entry", () => {
    expect(
      read(`fn f() {
    unsafe {
        libc::setuid(0);
        libc::chroot(c"/".as_ptr());
        libc::mount(a, b, c, 0, d);
        libc::unshare(libc::CLONE_NEWUSER);
        libc::setns(fd, 0);
        libc::capset(&h, &d);
        libc::reboot(0);
        libc::init_module(img, len, args);
        libc::kill(pid, libc::SIGKILL);
        libc::memfd_create(c"x".as_ptr(), 0);
        libc::pidfd_send_signal(fd, 9, std::ptr::null(), 0);
    }
}`),
    ).toEqual([
      "native libc::setuid",
      "native libc::chroot",
      "native libc::mount",
      "native libc::unshare",
      "native libc::setns",
      "native libc::capset",
      "native libc::reboot",
      "native libc::init_module",
      "native libc::kill",
      "native libc::memfd_create",
      "native libc::pidfd_send_signal",
    ]);
  });

  it("leaves a harmless libc call, and a libc type or constant, silent", () => {
    expect(
      read(`fn f() {
    unsafe {
        let _ = libc::getpid();
        let _ = libc::geteuid();
        libc::fstat(fd, &mut st);
        libc::clock_gettime(libc::CLOCK_MONOTONIC, &mut ts);
        libc::poll(fds, n, 0);
        let _: libc::stat = std::mem::zeroed();
        let _ = libc::SIGTERM;
        let _ = libc::O_RDONLY;
    }
}`),
    ).toEqual([]);
  });

  it("holds rustix's privilege, namespace and mount wrappers, not its benign modules", () => {
    expect(
      read(`fn f() {
    rustix::process::chroot("/").unwrap();
    rustix::process::set_uid(uid).unwrap();
    rustix::thread::unshare(flags).unwrap();
    rustix::mount::mount(a, b, c, d, e).unwrap();
    rustix::fs::open(p, flags, mode).unwrap();
    let _ = rustix::process::getpid();
}`),
    ).toEqual([
      "native rustix::process::chroot",
      "native rustix::process::set_uid",
      "native rustix::thread::unshare",
      "native rustix::mount::mount",
    ]);
  });

  it("holds a raw syscall that sends a signal through a pidfd, by its number", () => {
    expect(
      read(`fn f() {
    unsafe {
        libc::syscall(libc::SYS_pidfd_send_signal, fd, 9, p, 0);
        libc::syscall(libc::SYS_pidfd_open, pid, 0);
    }
}`),
    ).toEqual([
      "native libc::syscall(libc::SYS_pidfd_send_signal, fd, 9, p, 0)",
    ]);
  });

  it("holds a sensitive call brought in by a `use libc::*` glob, not a harmless or shadowed one", () => {
    expect(
      read(`use libc::*;
fn chroot() {}
fn f() {
    unsafe {
        setuid(0);
        let _ = getpid();
        read(fd, b, n);
    }
    chroot();
}`),
    ).toEqual(["native setuid"]);
  });

  it("holds a sensitive libc function handed on as a pointer, not a type or constant", () => {
    expect(
      read(`fn f() {
    let privs = libc::setuid;
    apply(libc::chroot);
    let _: libc::stat = unsafe { std::mem::zeroed() };
    let _r = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
    let _s = libc::SIGTERM;
    unsafe { privs(0); }
}`),
    ).toEqual(["native libc::setuid", "native libc::chroot"]);
  });

  it("holds only named sensitive functions under a specific-function module glob, not benign names", () => {
    expect(
      read(`use rustix::process::*;
fn f() {
    set_uid(u).unwrap();
    let _ = getpid();
}`),
    ).toEqual(["native set_uid"]);
  });

  it("holds every bare call under a whole-module gated glob (mount, reboot, …), fail-safe", () => {
    expect(
      read(`use rustix::mount::*;
fn f() {
    mount(a, b, c, d, e).unwrap();
}`),
    ).toEqual(["native mount"]);
    expect(
      read(`use nix::sys::reboot::*;
fn f() {
    reboot(RebootMode::RB_POWER_OFF).unwrap();
    set_cad_enabled(false).unwrap();
}`),
    ).toEqual(["native reboot", "native set_cad_enabled"]);
  });
});
