//! The system call filter, as a classic BPF program over `seccomp_data`.

use libc::{c_long, sock_filter};

/// What a program can drop.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Privilege {
    /// Opening a socket that reaches the network. Unix sockets, and netlink,
    /// which udev uses, still open.
    Network,
    /// Connecting a socket to anything, Unix sockets included. Without this, a
    /// program can point a TCP connection it holds at a new address.
    Connecting,
    /// Running a program.
    Programs,
}

#[cfg(target_arch = "x86_64")]
const ARCHITECTURE: u32 = 0xC000_003E;
#[cfg(target_arch = "aarch64")]
const ARCHITECTURE: u32 = 0xC000_00B7;

/// Set in the number of an x32 system call, a second way to name each x86-64
/// one. No other architecture has numbers this high.
const X32: u32 = 0x4000_0000;

/// Offsets in `seccomp_data`. An argument is 64 bits, low half first on the
/// architectures above.
const NUMBER: u32 = 0;
const ARCH: u32 = 4;
const FIRST_ARGUMENT: u32 = 16;

/// Calls that reach a dropped privilege another way: through another process's
/// memory or file descriptors, or through io_uring, which filters don't see.
const AROUND: [c_long; 5] = [
    libc::SYS_ptrace,
    libc::SYS_process_vm_readv,
    libc::SYS_process_vm_writev,
    libc::SYS_pidfd_getfd,
    libc::SYS_io_uring_setup,
];

const CONNECTS: [c_long; 1] = [libc::SYS_connect];

const STARTS_A_PROGRAM: [c_long; 2] = [libc::SYS_execve, libc::SYS_execveat];

/// The socket families that stay on this machine.
const LOCAL_FAMILIES: [libc::c_int; 2] = [libc::AF_UNIX, libc::AF_NETLINK];

/// The program that refuses `privileges` with `EPERM` and allows the rest.
pub fn filter(privileges: &[Privilege]) -> Vec<sock_filter> {
    let calls = |privilege, calls: &'static [c_long]| {
        privileges
            .contains(&privilege)
            .then_some(calls)
            .into_iter()
            .flatten()
            .copied()
    };
    let sockets = privileges
        .contains(&Privilege::Network)
        .then(only_local_sockets)
        .into_iter()
        .flatten();
    only_the_native_calls()
        .into_iter()
        .chain(
            AROUND
                .into_iter()
                .chain(calls(Privilege::Connecting, &CONNECTS))
                .chain(calls(Privilege::Programs, &STARTS_A_PROGRAM))
                .flat_map(|call| [unless(number(call), 1), refuse()]),
        )
        .chain(sockets)
        .chain([allow()])
        .collect()
}

/// Refuses a call made under another architecture's numbers, such as i386's,
/// which the rest of the program would misread. Leaves the number loaded.
fn only_the_native_calls() -> [sock_filter; 6] {
    [
        load(ARCH),
        when(ARCHITECTURE, 1),
        refuse(),
        load(NUMBER),
        jump(libc::BPF_JGE, X32, 0, 1),
        refuse(),
    ]
}

/// Refuses `socket` for a family outside [`LOCAL_FAMILIES`].
fn only_local_sockets() -> Vec<sock_filter> {
    let families: Vec<_> = [load(FIRST_ARGUMENT)]
        .into_iter()
        .chain(
            LOCAL_FAMILIES
                .into_iter()
                .flat_map(|family| [unless(family.unsigned_abs(), 1), allow()]),
        )
        .chain([refuse()])
        .collect();
    let past = families
        .len()
        .try_into()
        .expect("a jump covers a few families");
    [unless(number(libc::SYS_socket), past)]
        .into_iter()
        .chain(families)
        .collect()
}

fn number(call: c_long) -> u32 {
    call.try_into().expect("a system call's number fits")
}

/// Loads the 32 bits at `offset` of `seccomp_data`.
fn load(offset: u32) -> sock_filter {
    instruction(libc::BPF_LD | libc::BPF_W | libc::BPF_ABS, 0, 0, offset)
}

/// Skips `skipped` instructions when what is loaded is `value`.
fn when(value: u32, skipped: u8) -> sock_filter {
    jump(libc::BPF_JEQ, value, skipped, 0)
}

/// Skips `skipped` instructions unless what is loaded is `value`.
fn unless(value: u32, skipped: u8) -> sock_filter {
    jump(libc::BPF_JEQ, value, 0, skipped)
}

fn jump(test: u32, value: u32, if_so: u8, if_not: u8) -> sock_filter {
    instruction(libc::BPF_JMP | test | libc::BPF_K, if_so, if_not, value)
}

fn allow() -> sock_filter {
    answer(libc::SECCOMP_RET_ALLOW)
}

fn refuse() -> sock_filter {
    answer(libc::SECCOMP_RET_ERRNO | libc::EPERM.unsigned_abs())
}

fn answer(value: u32) -> sock_filter {
    instruction(libc::BPF_RET | libc::BPF_K, 0, 0, value)
}

fn instruction(code: u32, jt: u8, jf: u8, k: u32) -> sock_filter {
    sock_filter {
        code: code.try_into().expect("an instruction's code fits"),
        jt,
        jf,
        k,
    }
}
