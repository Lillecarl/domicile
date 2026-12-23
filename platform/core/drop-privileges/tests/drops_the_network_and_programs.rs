//! The filter covers its whole process and can't be taken off, so each file in
//! `tests` holds one test: cargo runs each file as a process of its own.

use std::io::ErrorKind;
use std::net::{TcpListener, UdpSocket};
use std::os::unix::net::UnixStream;
use std::process::Command;
use std::sync::mpsc;
use std::thread;

use domicile_drop_privileges::{drop_privileges, Privilege};

fn refused<T: std::fmt::Debug>(result: std::io::Result<T>) -> bool {
    matches!(result, Err(why) if why.kind() == ErrorKind::PermissionDenied)
}

/// Whether the filter refuses `call`, made with arguments that do nothing:
/// any other answer is another error.
fn call_refused(call: libc::c_long) -> bool {
    // SAFETY: no process has the id -1, and every pointer is null.
    let answer = unsafe { libc::syscall(call, -1, -1, 0, 0, 0, 0) };
    answer == -1 && refused(Err::<(), _>(std::io::Error::last_os_error()))
}

/// Whether the network, starting a program and each way around them are all
/// refused in the calling thread.
fn everything_is_refused() -> bool {
    refused(TcpListener::bind("127.0.0.1:0"))
        && refused(TcpListener::bind("[::1]:0"))
        && refused(UdpSocket::bind("127.0.0.1:0"))
        && refused(Command::new("true").status())
        && [
            libc::SYS_execveat,
            libc::SYS_ptrace,
            libc::SYS_process_vm_readv,
            libc::SYS_process_vm_writev,
            libc::SYS_pidfd_getfd,
            libc::SYS_io_uring_setup,
        ]
        .into_iter()
        .all(call_refused)
}

/// What the kernel answers to an internet socket asked for by i386's number.
#[cfg(target_arch = "x86_64")]
fn i386_socket() -> i32 {
    const I386_SOCKET: i32 = 359;
    let answer: i32;
    // SAFETY: the call reads no memory. `rbx` holds its first argument, which
    // Rust can't name, so it is swapped in and out.
    unsafe {
        std::arch::asm!(
            "xchg rbx, {family}",
            "int 0x80",
            "xchg rbx, {family}",
            family = inout(reg) i64::from(libc::AF_INET) => _,
            inlateout("eax") I386_SOCKET => answer,
            in("ecx") libc::SOCK_STREAM,
            in("edx") 0,
            out("r8") _, out("r9") _, out("r10") _, out("r11") _,
        );
    }
    answer
}

#[test]
fn every_thread_loses_the_network_and_programs() {
    let (now, told) = mpsc::channel::<()>();
    let running = thread::spawn(move || {
        told.recv().expect("the test says when");
        everything_is_refused()
    });
    assert!(TcpListener::bind("127.0.0.1:0").is_ok());
    assert!(Command::new("true").status().is_ok());

    drop_privileges(&[Privilege::Network, Privilege::Programs]).expect("the kernel has seccomp");

    now.send(()).expect("the thread waits");
    assert!(running.join().expect("the thread ends"));
    assert!(everything_is_refused());
    assert!(thread::spawn(everything_is_refused)
        .join()
        .expect("a thread still starts"));
    assert!(UnixStream::pair().is_ok());
    #[cfg(target_arch = "x86_64")]
    assert_eq!(i386_socket(), -libc::EPERM);
    // SAFETY: opens a file descriptor, which the process's end closes.
    let netlink = unsafe { libc::socket(libc::AF_NETLINK, libc::SOCK_RAW, 0) };
    assert!(netlink >= 0);
}
