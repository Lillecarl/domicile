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
});
