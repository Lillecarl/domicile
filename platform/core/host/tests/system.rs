//! Behavior tests for `domicile_host::system`, against a real disk and real
//! processes.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::mpsc::{channel, sync_channel, Receiver};
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use domicile_host::priority;
use domicile_host::system::{locked_out, reach, refused_to_an_app, Handled, Reach, System};
use domicile_protocol::{
    Bus, FileType, FilledPassword, HostMessage, PreviewedWindow, Signal, Stream, SystemEnd,
    SystemErrorKind, SystemEvent, SystemReply, SystemRequest, TerminalSize,
};

/// How long a test waits for the next message before failing.
const PATIENCE: Duration = Duration::from_secs(10);

/// A [`System`] in `home`, and what it sends.
fn system_in(home: &Path) -> (System, Receiver<HostMessage>) {
    system_starting_at(home, ours())
}

/// As [`system_in`], starting processes at nice `nice`.
fn system_starting_at(home: &Path, nice: i32) -> (System, Receiver<HostMessage>) {
    let (told, heard) = channel();
    let system = System::new(home.to_path_buf(), Vec::new(), nice, move |message| {
        // A test that has finished stops listening; the process may still talk.
        let _ = told.send(message);
    });
    (system, heard)
}

/// This thread's nice value, which a process may always start at.
fn ours() -> i32 {
    priority::nice(priority::this_thread()).unwrap()
}

fn next(heard: &Receiver<HostMessage>) -> HostMessage {
    heard.recv_timeout(PATIENCE).expect("a message in time")
}

fn reply(heard: &Receiver<HostMessage>, id: u32) -> SystemReply {
    match next(heard) {
        HostMessage::SystemReply { id: replied, reply } if replied == id => reply,
        other => panic!("expected a reply to {id}, heard {other:?}"),
    }
}

fn failure(reply: SystemReply) -> SystemErrorKind {
    match reply {
        SystemReply::Failed { error } => error.kind,
        other => panic!("expected a failure, got {other:?}"),
    }
}

/// Everything a process sends until it ends: its stdout, its stderr and how it
/// ended.
fn run_out(heard: &Receiver<HostMessage>, id: u32) -> (String, String, SystemEnd) {
    let (mut out, mut err) = (Vec::new(), Vec::new());
    loop {
        match next(heard) {
            HostMessage::SystemEvent {
                id: from,
                event: SystemEvent::Output { stream, data },
            } if from == id => {
                let bytes = STANDARD.decode(&data).expect("base64");
                match stream {
                    Stream::Stdout => out.extend(bytes),
                    Stream::Stderr => err.extend(bytes),
                }
            }
            HostMessage::SystemEnd { id: from, end } if from == id => {
                return (
                    String::from_utf8(out).expect("utf-8"),
                    String::from_utf8(err).expect("utf-8"),
                    end,
                );
            }
            other => panic!("expected output from {id}, heard {other:?}"),
        }
    }
}

fn spawn(argv: &[&str]) -> SystemRequest {
    SystemRequest::Spawn {
        argv: argv.iter().map(|arg| arg.to_string()).collect(),
        cwd: None,
        env: BTreeMap::new(),
        stdin: false,
        terminal: None,
    }
}

fn exited(code: i32) -> SystemEnd {
    SystemEnd::Exited {
        code: Some(code),
        signal: None,
    }
}

mod files {
    use std::os::unix::fs::PermissionsExt as _;

    use super::*;

    #[test]
    fn a_relative_path_is_read_from_the_home() {
        let home = tempfile::tempdir().unwrap();
        std::fs::write(home.path().join("note"), "hi").unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(
            1,
            SystemRequest::ReadFile {
                path: "note".into(),
                offset: 0,
                length: None,
            },
        );

        assert_eq!(
            reply(&heard, 1),
            SystemReply::Read {
                data: "aGk=".into()
            }
        );
    }

    #[test]
    fn a_range_reads_only_its_bytes() {
        let home = tempfile::tempdir().unwrap();
        std::fs::write(home.path().join("note"), "a big hi").unwrap();
        let (system, heard) = system_in(home.path());

        // "hi", whether the range ends at the file's end or past it. One at a
        // time: each read answers from its own thread.
        for (id, length) in [(1, Some(2)), (2, Some(100)), (3, None)] {
            system.handle(
                id,
                SystemRequest::ReadFile {
                    path: "note".into(),
                    offset: 6,
                    length,
                },
            );
            assert_eq!(
                reply(&heard, id),
                SystemReply::Read {
                    data: "aGk=".into()
                },
                "{id}"
            );
        }
    }

    #[test]
    fn a_missing_file_is_not_found() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(
            1,
            SystemRequest::ReadFile {
                path: "/no/such/file".into(),
                offset: 0,
                length: None,
            },
        );

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::NotFound);
    }

    #[test]
    fn a_file_is_written_whole_either_way() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        for (id, atomic) in [(1, true), (2, false)] {
            let name = format!("written-{id}");
            system.handle(
                id,
                SystemRequest::WriteFile {
                    path: name.clone(),
                    data: "aGk=".into(),
                    atomic,
                },
            );

            assert_eq!(reply(&heard, id), SystemReply::Written);
            assert_eq!(std::fs::read(home.path().join(name)).unwrap(), b"hi");
        }
        // An atomic write leaves no temporary file behind.
        assert_eq!(std::fs::read_dir(home.path()).unwrap().count(), 2);
    }

    #[test]
    fn an_atomic_write_keeps_a_link_and_the_mode_of_the_file_it_names() {
        let home = tempfile::tempdir().unwrap();
        let (link, file) = (home.path().join("link"), home.path().join("file"));
        std::fs::write(&file, "old").unwrap();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600)).unwrap();
        std::os::unix::fs::symlink(&file, &link).unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(
            1,
            SystemRequest::WriteFile {
                path: "link".into(),
                data: "aGk=".into(),
                atomic: true,
            },
        );

        assert_eq!(reply(&heard, 1), SystemReply::Written);
        assert_eq!(std::fs::read(&file).unwrap(), b"hi");
        assert_eq!(std::fs::read_link(&link).unwrap(), file);
        let mode = std::fs::metadata(&file).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
    }

    #[test]
    fn a_directory_is_created_once() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        // One at a time: each call answers from its own thread, so the second
        // could otherwise create the directory first.
        system.handle(1, SystemRequest::CreateDir { path: "new".into() });
        assert_eq!(reply(&heard, 1), SystemReply::Created);
        assert!(home.path().join("new").is_dir());

        system.handle(2, SystemRequest::CreateDir { path: "new".into() });
        assert_eq!(failure(reply(&heard, 2)), SystemErrorKind::AlreadyExists);
    }

    #[test]
    fn data_that_is_not_base64_is_refused() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(
            1,
            SystemRequest::WriteFile {
                path: "f".into(),
                data: "not base64!".into(),
                atomic: false,
            },
        );

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::InvalidInput);
        assert!(!home.path().join("f").exists());
    }

    #[test]
    fn a_directory_lists_each_entry_with_its_own_type() {
        let home = tempfile::tempdir().unwrap();
        std::fs::write(home.path().join("file"), "").unwrap();
        std::fs::create_dir(home.path().join("dir")).unwrap();
        std::os::unix::fs::symlink("dir", home.path().join("link")).unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(1, SystemRequest::ReadDir { path: "".into() });

        let SystemReply::Entries { mut entries } = reply(&heard, 1) else {
            panic!("expected entries");
        };
        entries.sort_by(|a, b| a.name.cmp(&b.name));
        let listed: Vec<_> = entries
            .into_iter()
            .map(|entry| (entry.name, entry.file_type))
            .collect();
        assert_eq!(
            listed,
            vec![
                ("dir".to_string(), FileType::Directory),
                ("file".to_string(), FileType::File),
                ("link".to_string(), FileType::Symlink),
            ]
        );
    }

    #[test]
    fn a_stat_follows_symlinks() {
        let home = tempfile::tempdir().unwrap();
        std::fs::write(home.path().join("file"), "four").unwrap();
        std::os::unix::fs::symlink("file", home.path().join("link")).unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(
            1,
            SystemRequest::Stat {
                path: "link".into(),
            },
        );

        let SystemReply::Stat {
            file_type,
            size,
            modified_ms,
            real_path,
        } = reply(&heard, 1)
        else {
            panic!("expected a stat");
        };
        assert_eq!((file_type, size), (FileType::File, 4));
        assert!(modified_ms.is_some());
        let file = std::fs::canonicalize(home.path().join("file")).unwrap();
        assert_eq!(real_path, Some(file.to_string_lossy().into_owned()));
    }
}

mod processes {
    use super::*;

    #[test]
    fn a_process_sends_its_output_then_how_it_exited() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(1, spawn(&["sh", "-c", "echo out; echo err >&2; exit 3"]));

        assert_eq!(reply(&heard, 1), SystemReply::Started);
        assert_eq!(
            run_out(&heard, 1),
            ("out\n".into(), "err\n".into(), exited(3))
        );
    }

    #[test]
    fn a_process_runs_in_the_home_with_the_environment_it_was_given() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(
            1,
            SystemRequest::Spawn {
                argv: vec!["sh".into(), "-c".into(), "echo $GREETING; pwd".into()],
                cwd: None,
                env: BTreeMap::from([("GREETING".into(), "hello".into())]),
                stdin: false,
                terminal: None,
            },
        );

        assert_eq!(reply(&heard, 1), SystemReply::Started);
        let (out, _, end) = run_out(&heard, 1);
        let home = home.path().canonicalize().unwrap();
        assert_eq!(out, format!("hello\n{}\n", home.display()));
        assert_eq!(end, exited(0));
    }

    /// The compositor raises its own threads; a page's processes start at the
    /// nice value they are given instead.
    #[test]
    fn a_process_starts_at_the_nice_value_the_system_was_given() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_starting_at(home.path(), ours() + 3);

        system.handle(1, spawn(&["nice"]));

        assert_eq!(reply(&heard, 1), SystemReply::Started);
        let (out, _, end) = run_out(&heard, 1);
        assert_eq!((out, end), (format!("{}\n", ours() + 3), exited(0)));
    }

    /// A process that prompts on a terminal can't stop the compositor: it has
    /// none, leading its own session.
    #[test]
    fn a_process_leads_its_own_session() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(1, spawn(&["sh", "-c", "cut -d' ' -f1,6 /proc/$$/stat"]));

        assert_eq!(reply(&heard, 1), SystemReply::Started);
        let (out, _, end) = run_out(&heard, 1);
        let (pid, session) = out.trim().split_once(' ').unwrap();
        assert_eq!((session, end), (pid, exited(0)));
    }

    /// The desktop's own variables, such as its `WAYLAND_DISPLAY`, are set or
    /// removed before the page's.
    #[test]
    fn a_process_runs_in_the_desktops_environment() {
        let home = tempfile::tempdir().unwrap();
        let (told, heard) = channel();
        let system = System::new(
            home.path().to_path_buf(),
            vec![
                ("DESKTOP_SET".into(), Some("desk".into())),
                ("HOME".into(), None),
                ("PAGE_WINS".into(), Some("desk".into())),
            ],
            ours(),
            move |message| {
                let _ = told.send(message);
            },
        );

        system.handle(
            1,
            SystemRequest::Spawn {
                argv: vec![
                    "sh".into(),
                    "-c".into(),
                    "echo $DESKTOP_SET ${HOME-unset} $PAGE_WINS".into(),
                ],
                cwd: None,
                env: BTreeMap::from([("PAGE_WINS".into(), "page".into())]),
                stdin: false,
                terminal: None,
            },
        );

        assert_eq!(reply(&heard, 1), SystemReply::Started);
        assert_eq!(run_out(&heard, 1).0, "desk unset page\n");
    }

    #[test]
    fn a_process_reads_what_it_is_written() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(
            1,
            SystemRequest::Spawn {
                argv: vec!["cat".into()],
                cwd: None,
                env: BTreeMap::new(),
                stdin: true,
                terminal: None,
            },
        );
        assert_eq!(reply(&heard, 1), SystemReply::Started);
        system.handle(
            1,
            SystemRequest::Stdin {
                data: "aGk=".into(),
            },
        );
        system.handle(1, SystemRequest::CloseStdin);

        assert_eq!(run_out(&heard, 1), ("hi".into(), "".into(), exited(0)));
    }

    #[test]
    fn a_process_on_a_terminal_reads_its_size_and_hears_a_resize() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(
            1,
            SystemRequest::Spawn {
                argv: vec![
                    "sh".into(),
                    "-c".into(),
                    "stty -echo; stty size; read _; stty size >&2".into(),
                ],
                cwd: None,
                env: BTreeMap::new(),
                stdin: false,
                terminal: Some(TerminalSize { cols: 91, rows: 17 }),
            },
        );
        assert_eq!(reply(&heard, 1), SystemReply::Started);
        // Echo is off and the first size out before the resize and the line.
        match next(&heard) {
            HostMessage::SystemEvent {
                id: 1,
                event:
                    SystemEvent::Output {
                        stream: Stream::Stdout,
                        data,
                    },
            } => assert_eq!(STANDARD.decode(&data).unwrap(), b"17 91\r\n"),
            other => panic!("expected the first size, heard {other:?}"),
        }
        system.handle(
            1,
            SystemRequest::ResizeTerminal {
                size: TerminalSize {
                    cols: 120,
                    rows: 40,
                },
            },
        );
        system.handle(
            1,
            SystemRequest::Stdin {
                data: "Z28K".into(),
            },
        );

        // Everything is the terminal's, stderr too, and it writes CR LF.
        assert_eq!(
            run_out(&heard, 1),
            ("40 120\r\n".into(), "".into(), exited(0))
        );
    }

    #[test]
    fn a_process_on_a_terminal_hears_a_hang_up_when_its_page_goes() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());
        let mark = home.path().join("hung-up");

        system.handle(
            1,
            SystemRequest::Spawn {
                argv: vec![
                    "sh".into(),
                    "-c".into(),
                    "trap 'echo hup > \"$MARK\"; exit 0' HUP; echo ready; \
                     while :; do sleep 0.1; done"
                        .into(),
                ],
                cwd: None,
                env: BTreeMap::from([("MARK".into(), mark.display().to_string())]),
                stdin: false,
                terminal: Some(TerminalSize { cols: 80, rows: 24 }),
            },
        );
        assert_eq!(reply(&heard, 1), SystemReply::Started);
        assert!(matches!(
            next(&heard),
            HostMessage::SystemEvent {
                event: SystemEvent::Output { .. },
                ..
            }
        ));
        drop(system);

        // The trap runs in the child, which says nothing when it is done.
        let deadline = Instant::now() + Duration::from_secs(5);
        while !mark.exists() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(std::fs::read_to_string(&mark).unwrap(), "hup\n");
    }

    #[test]
    fn a_resize_of_a_process_without_a_terminal_is_malformed() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(1, spawn(&["sleep", "100"]));
        assert_eq!(reply(&heard, 1), SystemReply::Started);
        assert_eq!(
            system.handle(
                1,
                SystemRequest::ResizeTerminal {
                    size: TerminalSize { cols: 1, rows: 1 },
                },
            ),
            Handled::Malformed
        );
        system.handle(
            1,
            SystemRequest::Kill {
                signal: Signal::Kill,
            },
        );
        run_out(&heard, 1);
    }

    #[test]
    fn a_killed_process_reports_the_signal() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(1, spawn(&["sleep", "100"]));
        assert_eq!(reply(&heard, 1), SystemReply::Started);
        system.handle(
            1,
            SystemRequest::Kill {
                signal: Signal::Term,
            },
        );

        assert_eq!(
            run_out(&heard, 1).2,
            SystemEnd::Exited {
                code: None,
                signal: Some(libc::SIGTERM),
            }
        );
    }

    /// `sleep` handles none of them, so each ends it.
    #[test]
    fn each_signal_is_the_one_sent() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        for (signal, number) in [
            (Signal::Hup, libc::SIGHUP),
            (Signal::Int, libc::SIGINT),
            (Signal::Kill, libc::SIGKILL),
            (Signal::Usr1, libc::SIGUSR1),
            (Signal::Usr2, libc::SIGUSR2),
        ] {
            system.handle(1, spawn(&["sleep", "100"]));
            assert_eq!(reply(&heard, 1), SystemReply::Started);
            system.handle(1, SystemRequest::Kill { signal });

            assert_eq!(
                run_out(&heard, 1).2,
                SystemEnd::Exited {
                    code: None,
                    signal: Some(number),
                }
            );
        }
    }

    #[test]
    fn stopping_a_process_as_a_watch_is_malformed_and_leaves_it_running() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());
        system.handle(1, spawn(&["sleep", "100"]));
        assert_eq!(reply(&heard, 1), SystemReply::Started);

        assert_eq!(system.handle(1, SystemRequest::Unwatch), Handled::Malformed);
        assert_eq!(
            system.handle(
                1,
                SystemRequest::Kill {
                    signal: Signal::Term
                }
            ),
            Handled::Done
        );
        assert_eq!(
            run_out(&heard, 1).2,
            SystemEnd::Exited {
                code: None,
                signal: Some(libc::SIGTERM),
            }
        );
    }

    #[test]
    fn a_program_that_is_not_installed_is_not_found() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(1, spawn(&["domicile-no-such-program"]));

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::NotFound);
    }

    #[test]
    fn an_empty_argv_is_refused() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(1, spawn(&[]));

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::InvalidInput);
    }

    #[test]
    fn an_id_that_is_running_cannot_start_another() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(1, spawn(&["sleep", "100"]));
        assert_eq!(reply(&heard, 1), SystemReply::Started);
        system.handle(1, spawn(&["true"]));

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::InvalidInput);
    }

    #[test]
    fn driving_an_id_that_is_not_running_says_so() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        assert_eq!(
            system.handle(
                9,
                SystemRequest::Kill {
                    signal: Signal::Term
                }
            ),
            Handled::NothingRunning
        );
        assert!(heard.recv_timeout(Duration::from_millis(100)).is_err());
    }

    /// A page that goes away takes its processes with it.
    #[test]
    fn dropping_the_system_ends_its_processes() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(1, spawn(&["sh", "-c", "echo $$; exec sleep 100"]));
        assert_eq!(reply(&heard, 1), SystemReply::Started);
        let HostMessage::SystemEvent {
            event: SystemEvent::Output { data, .. },
            ..
        } = next(&heard)
        else {
            panic!("expected the pid");
        };
        let pid = String::from_utf8(STANDARD.decode(&data).unwrap()).unwrap();
        let proc = Path::new("/proc").join(pid.trim());
        drop(system);

        let deadline = Instant::now() + PATIENCE;
        while proc.exists() {
            assert!(Instant::now() < deadline, "{} is still running", pid.trim());
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

mod watches {
    use super::*;

    #[test]
    fn a_watch_reports_changes_until_it_is_stopped() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(1, SystemRequest::Watch { path: "".into() });
        assert_eq!(reply(&heard, 1), SystemReply::Started);
        let file = home.path().join("new");
        std::fs::write(&file, "").unwrap();

        let HostMessage::SystemEvent {
            id: 1,
            event: SystemEvent::Changed { path },
        } = next(&heard)
        else {
            panic!("expected a change");
        };
        assert_eq!(path, file.display().to_string());

        assert_eq!(system.handle(1, SystemRequest::Unwatch), Handled::Done);
        // Changes may still be queued ahead of the end; the end comes last.
        loop {
            match next(&heard) {
                HostMessage::SystemEvent { id: 1, .. } => continue,
                end => {
                    assert_eq!(
                        end,
                        HostMessage::SystemEnd {
                            id: 1,
                            end: SystemEnd::Stopped
                        }
                    );
                    break;
                }
            }
        }
    }

    /// The kernel keeps some 16,000 changes, and drops those after.
    #[test]
    fn more_changes_than_the_kernel_keeps_are_told_as_one_of_the_folder() {
        let kept: usize = std::fs::read_to_string("/proc/sys/fs/inotify/max_queued_events")
            .unwrap()
            .trim()
            .parse()
            .unwrap();
        let home = tempfile::tempdir().unwrap();
        // The watch waits to be heard once this is full.
        let (tell, heard) = sync_channel(8);
        let system = System::new(
            home.path().to_path_buf(),
            Vec::new(),
            ours(),
            move |message| {
                let _ = tell.send(message);
            },
        );
        // Dropped before the system is, which waits for what the watch is telling.
        let heard = heard;
        let folder = home.path().display().to_string();
        system.handle(
            1,
            SystemRequest::Watch {
                path: folder.clone(),
            },
        );
        for file in 0..kept + 2000 {
            std::fs::write(home.path().join(file.to_string()), "").unwrap();
        }

        while heard.recv_timeout(PATIENCE).expect("the folder is told")
            != (HostMessage::SystemEvent {
                id: 1,
                event: SystemEvent::Changed {
                    path: folder.clone(),
                },
            })
        {}
    }

    #[test]
    fn watching_a_missing_path_fails() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(
            1,
            SystemRequest::Watch {
                path: "missing".into(),
            },
        );

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::NotFound);
    }

    #[test]
    fn a_device_watch_runs_until_it_is_stopped() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(
            1,
            SystemRequest::WatchDevices {
                subsystems: vec!["net".into(), "sound".into()],
            },
        );
        assert_eq!(reply(&heard, 1), SystemReply::Started);

        assert_eq!(system.handle(1, SystemRequest::Unwatch), Handled::Done);
        // A device may change before the end; the end comes last.
        loop {
            match next(&heard) {
                HostMessage::SystemEvent { id: 1, .. } => continue,
                end => {
                    assert_eq!(
                        end,
                        HostMessage::SystemEnd {
                            id: 1,
                            end: SystemEnd::Stopped
                        }
                    );
                    break;
                }
            }
        }
    }
}

/// What the lock needs to know about a request.
mod reaches {
    use super::*;

    #[test]
    fn reading_the_kernel_is_told_apart_from_reading_anything_else() {
        let read = |path: &str| SystemRequest::ReadFile {
            path: path.into(),
            offset: 0,
            length: None,
        };

        assert_eq!(reach(&read("/sys/class")), Reach::ReadsTheKernel);
        assert_eq!(
            reach(&SystemRequest::WatchDevices {
                subsystems: vec!["power_supply".into()]
            }),
            Reach::ReadsTheKernel
        );
        assert_eq!(
            reach(&SystemRequest::Stat {
                path: "/sys/kernel".into()
            }),
            Reach::ReadsTheKernel
        );
        assert_eq!(reach(&read("/sys/../etc/passwd")), Reach::Acts);
        assert_eq!(reach(&read("/sysfs")), Reach::Acts);
        assert_eq!(reach(&read("/proc/self/status")), Reach::Acts);
        // Relative paths start in the home, where a symlink into `/sys` could
        // be swapped for one out of it after the lock has judged it.
        assert_eq!(reach(&read("sys/class")), Reach::Acts);
    }

    #[test]
    fn stopping_something_is_its_own_reach() {
        for stops in [
            SystemRequest::Unwatch,
            SystemRequest::CloseStdin,
            SystemRequest::Kill {
                signal: Signal::Kill,
            },
        ] {
            assert_eq!(reach(&stops), Reach::Stops);
        }
        for acts in [
            spawn(&["true"]),
            SystemRequest::Stdin { data: "".into() },
            SystemRequest::WriteFile {
                path: "/sys/power/state".into(),
                data: "".into(),
                atomic: false,
            },
            SystemRequest::Screenshot { file: None },
            SystemRequest::PreviewWindow {
                window: PreviewedWindow::App { id: "app-1".into() },
            },
            SystemRequest::LoginForm {
                app_id: "app-1".into(),
            },
            fill_login("app-1"),
        ] {
            assert_eq!(reach(&acts), Reach::Acts);
        }
    }
}

/// Screenshots, taken by whatever the compositor hands the system.
mod screenshots {
    use std::path::PathBuf;

    use domicile_host::system::Kept;
    use domicile_protocol::SystemError;

    use super::*;

    #[test]
    fn a_screenshot_is_saved_where_the_compositor_says() {
        let home = tempfile::tempdir().unwrap();
        let (told, asked) = channel();
        let (system, heard) = system_in(home.path());
        let system = system.screenshotting_with(move |file| {
            told.send(file).unwrap();
            Ok(Kept::Saved(PathBuf::from("/pictures/a.png")))
        });

        system.handle(
            1,
            SystemRequest::Screenshot {
                file: Some("shot.png".into()),
            },
        );

        assert_eq!(
            reply(&heard, 1),
            SystemReply::Saved {
                path: "/pictures/a.png".into()
            }
        );
        assert_eq!(asked.recv().unwrap(), Some(home.path().join("shot.png")));
    }

    #[test]
    fn a_screenshot_copied_from_the_dialog_says_so() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());
        let system = system.screenshotting_with(|_| Ok(Kept::Copied));

        system.handle(1, SystemRequest::Screenshot { file: None });

        assert_eq!(reply(&heard, 1), SystemReply::Copied);
    }

    #[test]
    fn a_screenshot_the_compositor_did_not_take_says_why() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());
        let system = system.screenshotting_with(|_| {
            Err(SystemError {
                kind: SystemErrorKind::Canceled,
                message: "dismissed".into(),
            })
        });

        system.handle(1, SystemRequest::Screenshot { file: None });

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::Canceled);
    }

    #[test]
    fn a_system_that_takes_no_screenshots_says_so() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(1, SystemRequest::Screenshot { file: None });

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::Other);
    }
}

/// Screen recordings, run by whatever the compositor hands the system.
mod screen_recordings {
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex};

    use domicile_protocol::{RecordedSource, ScriptedRecording, SystemError};

    use super::*;

    #[test]
    fn a_recording_is_answered_with_its_file_once_it_stops() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());
        let system =
            system.recording_with(|_| Ok(PathBuf::from("/videos/Screen recordings/a.webm")));

        system.handle(1, picked());

        assert_eq!(
            reply(&heard, 1),
            SystemReply::Saved {
                path: "/videos/Screen recordings/a.webm".into()
            }
        );
    }

    #[test]
    fn a_recording_the_user_called_off_says_so() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());
        let system = system.recording_with(|_| {
            Err(SystemError {
                kind: SystemErrorKind::Canceled,
                message: "discarded".into(),
            })
        });

        system.handle(1, picked());

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::Canceled);
    }

    #[test]
    fn a_system_that_records_nothing_says_so() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(1, picked());

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::Other);
    }

    #[test]
    fn a_scripted_recording_reaches_the_recorder() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());
        let asked = Arc::new(Mutex::new(Vec::new()));
        let system = system.recording_with({
            let asked = Arc::clone(&asked);
            move |scripted| {
                asked.lock().unwrap().push(scripted);
                Ok(PathBuf::from("/videos/Screen recordings/a.webm"))
            }
        });
        let scripted = ScriptedRecording {
            source: RecordedSource::Monitor {
                name: "DP-1".into(),
            },
            silent: true,
            microphone: None,
            seconds: Some(30),
        };

        system.handle(
            1,
            SystemRequest::ScreenRecord {
                scripted: Some(scripted.clone()),
            },
        );

        reply(&heard, 1);
        assert_eq!(*asked.lock().unwrap(), [Some(scripted)]);
    }

    /// A recording of what the picker chooses.
    fn picked() -> SystemRequest {
        SystemRequest::ScreenRecord { scripted: None }
    }
}

/// Window previews, drawn by whatever the compositor hands the system.
mod previews {
    use domicile_protocol::SystemError;

    use super::*;

    #[test]
    fn a_preview_is_the_frame_the_compositor_draws() {
        let home = tempfile::tempdir().unwrap();
        let (told, asked) = channel();
        let (system, heard) = system_in(home.path());
        let system = system.previewing_with(move |window| {
            told.send(window).unwrap();
            Ok("data:image/png;base64,AA==".into())
        });

        system.handle(
            1,
            SystemRequest::PreviewWindow {
                window: PreviewedWindow::Browser { id: "7".into() },
            },
        );

        assert_eq!(
            reply(&heard, 1),
            SystemReply::Preview {
                frame: "data:image/png;base64,AA==".into()
            }
        );
        assert_eq!(
            asked.recv().unwrap(),
            PreviewedWindow::Browser { id: "7".into() }
        );
    }

    #[test]
    fn a_preview_the_compositor_did_not_draw_says_why() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());
        let system = system.previewing_with(|_| {
            Err(SystemError {
                kind: SystemErrorKind::NotFound,
                message: "no window app-1".into(),
            })
        });

        system.handle(
            1,
            SystemRequest::PreviewWindow {
                window: PreviewedWindow::App { id: "app-1".into() },
            },
        );

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::NotFound);
    }

    #[test]
    fn a_system_that_draws_no_previews_says_so() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(
            1,
            SystemRequest::PreviewWindow {
                window: PreviewedWindow::App { id: "app-1".into() },
            },
        );

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::Other);
    }
}

/// The password "s3cret", for the field `:1.7/pass` of the window `app_id`.
fn fill_login(app_id: &str) -> SystemRequest {
    SystemRequest::FillLogin {
        app_id: app_id.into(),
        username: None,
        password: Some(FilledPassword {
            field: ":1.7/pass".into(),
            value: "s3cret".into(),
        }),
    }
}

/// Login forms, found and filled by whatever the compositor hands the system.
mod logins {
    use std::sync::{Arc, Mutex};

    use domicile_host::system::{LoginForm, Logins};
    use domicile_protocol::{FilledUsername, SystemError};

    use super::*;

    type Filled = (String, Option<FilledUsername>, Option<FilledPassword>);

    /// One window, "app-1", asking for a password.
    #[derive(Default, Clone)]
    struct OneForm(Arc<Mutex<Vec<Filled>>>);

    impl Logins for OneForm {
        fn form(&self, app_id: &str) -> Result<LoginForm, SystemError> {
            match app_id {
                "app-1" => Ok(LoginForm {
                    username: None,
                    password: Some(":1.7/pass".into()),
                }),
                other => Err(SystemError {
                    kind: SystemErrorKind::NotFound,
                    message: format!("no window {other}"),
                }),
            }
        }

        fn fill(
            &self,
            app_id: &str,
            username: Option<FilledUsername>,
            password: Option<FilledPassword>,
        ) -> Result<(), SystemError> {
            self.0
                .lock()
                .unwrap()
                .push((app_id.into(), username, password));
            Ok(())
        }
    }

    #[test]
    fn a_window_answers_with_its_login_fields() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());
        let system = system.filling_logins_with(OneForm::default());

        system.handle(
            1,
            SystemRequest::LoginForm {
                app_id: "app-1".into(),
            },
        );
        assert_eq!(
            reply(&heard, 1),
            SystemReply::LoginForm {
                username: None,
                password: Some(":1.7/pass".into()),
            }
        );

        system.handle(
            2,
            SystemRequest::LoginForm {
                app_id: "app-9".into(),
            },
        );
        assert_eq!(failure(reply(&heard, 2)), SystemErrorKind::NotFound);
    }

    #[test]
    fn a_login_is_filled_in_the_window_named() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());
        let logins = OneForm::default();
        let system = system.filling_logins_with(logins.clone());

        system.handle(1, fill_login("app-1"));

        assert_eq!(reply(&heard, 1), SystemReply::Set);
        assert_eq!(
            *logins.0.lock().unwrap(),
            [(
                "app-1".to_string(),
                None,
                Some(FilledPassword {
                    field: ":1.7/pass".into(),
                    value: "s3cret".into(),
                })
            )]
        );
    }

    #[test]
    fn a_system_that_reaches_no_apps_says_so() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard) = system_in(home.path());

        system.handle(1, fill_login("app-1"));

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::Other);
    }
}

/// `domicile send-shell` commands, sent on one connection and heard on every
/// connection listening, each answered by the pages that heard it.
mod shell_commands {
    use std::time::Duration;

    use domicile_host::shell_commands::ShellCommands;
    use domicile_protocol::{ShellBinding, ShellCommandHelp};

    use super::*;

    fn focus_right() -> Vec<String> {
        vec!["focus".into(), "right".into()]
    }

    /// Commands that wait `BRIEFLY` for an answer, so a test of the wait is
    /// quick.
    fn commands() -> ShellCommands {
        ShellCommands::answered_within(Duration::from_millis(50))
    }

    fn listening(commands: Vec<ShellCommandHelp>) -> SystemRequest {
        SystemRequest::ShellCommands {
            commands,
            bindings: Vec::new(),
            completes: false,
        }
    }

    fn send() -> SystemRequest {
        SystemRequest::SendShell {
            command: focus_right(),
            agent: None,
        }
    }

    /// `focus right` on `window`, named after its first word.
    fn send_to(window: &str) -> SystemRequest {
        SystemRequest::SendShell {
            command: ["focus", "--window", window, "right"]
                .map(String::from)
                .to_vec(),
            agent: None,
        }
    }

    /// Two systems sharing `commands`, as two chrome connections do.
    fn two_pages(
        commands: &ShellCommands,
    ) -> (
        (System, Receiver<HostMessage>),
        (System, Receiver<HostMessage>),
    ) {
        let home = std::env::temp_dir();
        let (first, first_heard) = system_in(&home);
        let (second, second_heard) = system_in(&home);
        (
            (first.sharing_shell_commands(commands.clone()), first_heard),
            (
                second.sharing_shell_commands(commands.clone()),
                second_heard,
            ),
        )
    }

    /// The `sent` of the command `heard` was told next.
    fn heard_sent(heard: &Receiver<HostMessage>) -> u64 {
        match next(heard) {
            HostMessage::SystemEvent {
                event:
                    SystemEvent::ShellCommand {
                        command,
                        sent,
                        window: None,
                        agent: None,
                    },
                ..
            } if command == focus_right() => sent,
            other => panic!("expected focus right, heard {other:?}"),
        }
    }

    #[test]
    fn a_command_is_sent_once_a_page_listening_ran_it() {
        let commands = commands();
        let ((page, page_heard), (sender, sender_heard)) = two_pages(&commands);
        page.handle(7, listening(Vec::new()));
        assert_eq!(reply(&page_heard, 7), SystemReply::Started);

        sender.handle(1, send());
        let sent = heard_sent(&page_heard);
        page.handle(
            8,
            SystemRequest::AnswerShellCommand {
                sent,
                refused: None,
                output: None,
            },
        );

        assert_eq!(reply(&page_heard, 8), SystemReply::Set);
        assert_eq!(reply(&sender_heard, 1), SystemReply::Sent { output: None });
    }

    #[test]
    fn what_the_page_that_ran_a_command_printed_reaches_the_sender() {
        // A query such as Manganese's `get-tree` answers with its JSON.
        let commands = commands();
        let ((page, page_heard), (sender, sender_heard)) = two_pages(&commands);
        page.handle(7, listening(Vec::new()));
        reply(&page_heard, 7);

        sender.handle(1, send());
        let sent = heard_sent(&page_heard);
        page.handle(
            8,
            SystemRequest::AnswerShellCommand {
                sent,
                refused: None,
                output: Some("[]".into()),
            },
        );

        assert_eq!(
            reply(&sender_heard, 1),
            SystemReply::Sent {
                output: Some("[]".into())
            }
        );
    }

    #[test]
    fn a_page_s_bindings_are_read_when_it_starts_listening() {
        let (told, read) = std::sync::mpsc::channel();
        let commands = commands().reading_bindings_with(move |bindings| {
            told.send(bindings.to_vec()).expect("the test is listening");
        });
        let ((page, _heard), _) = two_pages(&commands);
        let typo = ShellBinding {
            mode: "default".into(),
            chord: "Meta+Retrun".into(),
            action: "send-shell terminal".into(),
        };

        page.handle(
            7,
            SystemRequest::ShellCommands {
                commands: Vec::new(),
                bindings: vec![typo.clone()],
                completes: false,
            },
        );

        assert_eq!(read.try_recv(), Ok(vec![typo]));
    }

    #[test]
    fn each_listening_page_s_bindings_are_listed_until_it_stops() {
        let commands = commands();
        let ((page, page_heard), _) = two_pages(&commands);
        let lock = ShellBinding {
            mode: "default".into(),
            chord: "Meta+l".into(),
            action: "send-shell lock".into(),
        };
        page.handle(
            7,
            SystemRequest::ShellCommands {
                commands: Vec::new(),
                bindings: vec![lock.clone()],
                completes: false,
            },
        );
        reply(&page_heard, 7);
        assert_eq!(commands.bindings(), vec![lock]);

        page.handle(7, SystemRequest::Unwatch);
        assert_eq!(commands.bindings(), Vec::new());
    }

    #[test]
    fn a_command_every_page_refused_fails_with_why() {
        // Loud, so a typo in a binding or a script is not silently dropped.
        let commands = commands();
        let ((page, page_heard), (sender, sender_heard)) = two_pages(&commands);
        page.handle(7, listening(Vec::new()));
        reply(&page_heard, 7);

        sender.handle(1, send());
        let sent = heard_sent(&page_heard);
        page.handle(
            8,
            SystemRequest::AnswerShellCommand {
                sent,
                refused: Some("no command `focus right`".into()),
                output: None,
            },
        );

        match reply(&sender_heard, 1) {
            SystemReply::Failed { error } => {
                assert_eq!(error.message, "no command `focus right`")
            }
            other => panic!("expected a failure, got {other:?}"),
        }
    }

    #[test]
    fn a_command_no_page_answers_fails_once_the_wait_is_over() {
        let commands = commands();
        let ((page, page_heard), (sender, sender_heard)) = two_pages(&commands);
        page.handle(7, listening(Vec::new()));
        reply(&page_heard, 7);

        sender.handle(1, send());

        assert_eq!(failure(reply(&sender_heard, 1)), SystemErrorKind::Other);
    }

    #[test]
    fn a_command_on_a_window_goes_only_to_pages_that_run_one() {
        // A page that can't aim a command would run it on the user's focus.
        let commands = commands();
        let home = std::env::temp_dir();
        let ((plain, plain_heard), (aiming, aiming_heard)) = two_pages(&commands);
        let (sender, sender_heard) = system_in(&home);
        let sender = sender.sharing_shell_commands(commands.clone());
        plain.handle(7, listening(Vec::new()));
        reply(&plain_heard, 7);
        aiming.handle(
            7,
            listening(vec![ShellCommandHelp {
                usage: "focus left|right".into(),
                description: "Move focus.".into(),
                window: true,
                agent: false,
            }]),
        );
        reply(&aiming_heard, 7);

        sender.handle(1, send_to("app-3"));

        let sent = match next(&aiming_heard) {
            HostMessage::SystemEvent {
                event:
                    SystemEvent::ShellCommand {
                        command,
                        sent,
                        window: Some(window),
                        agent: None,
                    },
                ..
            } if window == "app-3" && command == focus_right() => sent,
            other => panic!("expected focus right on app-3, heard {other:?}"),
        };
        assert!(plain_heard.try_recv().is_err());
        aiming.handle(
            8,
            SystemRequest::AnswerShellCommand {
                sent,
                refused: None,
                output: None,
            },
        );
        assert_eq!(reply(&sender_heard, 1), SystemReply::Sent { output: None });
    }

    #[test]
    fn a_command_on_a_window_no_page_runs_says_so() {
        let commands = commands();
        let ((page, page_heard), (sender, sender_heard)) = two_pages(&commands);
        page.handle(7, listening(Vec::new()));
        reply(&page_heard, 7);

        sender.handle(1, send_to("app-3"));

        match reply(&sender_heard, 1) {
            SystemReply::Failed { error } => assert_eq!(
                error.message,
                "the shell runs no command on a given window, only on the user's focus"
            ),
            other => panic!("expected a failure, got {other:?}"),
        }
        assert!(page_heard.try_recv().is_err());
    }

    /// `workspace 7` from agent 4's seat, naming no window.
    fn send_from_an_agent() -> SystemRequest {
        SystemRequest::SendShell {
            command: vec!["workspace".into(), "7".into()],
            agent: Some(4),
        }
    }

    #[test]
    fn an_agents_command_off_a_window_goes_only_to_pages_that_run_one() {
        // A page that runs no agent's command would run it on the user's desk.
        let commands = commands();
        let home = std::env::temp_dir();
        let ((plain, plain_heard), (agents, agents_heard)) = two_pages(&commands);
        let (sender, sender_heard) = system_in(&home);
        let sender = sender.sharing_shell_commands(commands.clone());
        plain.handle(7, listening(Vec::new()));
        reply(&plain_heard, 7);
        agents.handle(
            7,
            listening(vec![ShellCommandHelp {
                usage: "workspace <name>".into(),
                description: "Go to a workspace.".into(),
                window: false,
                agent: true,
            }]),
        );
        reply(&agents_heard, 7);

        sender.handle(1, send_from_an_agent());

        let sent = match next(&agents_heard) {
            HostMessage::SystemEvent {
                event:
                    SystemEvent::ShellCommand {
                        command,
                        sent,
                        window: None,
                        agent: Some(agent),
                    },
                ..
            } if agent == "agent-4" && command == ["workspace", "7"] => sent,
            other => panic!("expected agent 4's workspace 7, heard {other:?}"),
        };
        assert!(plain_heard.try_recv().is_err());
        agents.handle(
            8,
            SystemRequest::AnswerShellCommand {
                sent,
                refused: None,
                output: None,
            },
        );
        assert_eq!(reply(&sender_heard, 1), SystemReply::Sent { output: None });
    }

    #[test]
    fn an_agents_command_off_a_window_no_page_runs_says_so() {
        let commands = commands();
        let ((page, page_heard), (sender, sender_heard)) = two_pages(&commands);
        page.handle(7, listening(Vec::new()));
        reply(&page_heard, 7);

        sender.handle(1, send_from_an_agent());

        match reply(&sender_heard, 1) {
            SystemReply::Failed { error } => assert_eq!(
                error.message,
                "the shell runs no agent's command on its own desk, only on its windows"
            ),
            other => panic!("expected a failure, got {other:?}"),
        }
        assert!(page_heard.try_recv().is_err());
    }

    #[test]
    fn a_command_whose_window_flag_names_none_says_so() {
        let commands = commands();
        let ((page, page_heard), (sender, sender_heard)) = two_pages(&commands);
        page.handle(7, listening(Vec::new()));
        reply(&page_heard, 7);

        sender.handle(
            1,
            SystemRequest::SendShell {
                command: vec!["kill".into(), "--window".into()],
                agent: None,
            },
        );

        match reply(&sender_heard, 1) {
            SystemReply::Failed { error } => assert_eq!(
                error.message,
                "--window takes a window's id from `domicile list-windows`"
            ),
            other => panic!("expected a failure, got {other:?}"),
        }
        assert!(page_heard.try_recv().is_err());
    }

    #[test]
    fn a_completion_goes_only_to_pages_that_complete_and_brings_back_their_words() {
        // A page that doesn't complete would run the words as a command.
        let commands = commands();
        let home = std::env::temp_dir();
        let ((plain, plain_heard), (completing, completing_heard)) = two_pages(&commands);
        let (sender, sender_heard) = system_in(&home);
        let sender = sender.sharing_shell_commands(commands.clone());
        plain.handle(7, listening(Vec::new()));
        reply(&plain_heard, 7);
        completing.handle(
            7,
            SystemRequest::ShellCommands {
                commands: Vec::new(),
                bindings: Vec::new(),
                completes: true,
            },
        );
        reply(&completing_heard, 7);

        sender.handle(
            1,
            SystemRequest::CompleteShell {
                command: vec!["workspace".into()],
            },
        );

        let sent = match next(&completing_heard) {
            HostMessage::SystemEvent {
                event: SystemEvent::CompleteShellCommand { command, sent },
                ..
            } if command == ["workspace"] => sent,
            other => panic!("expected a completion of workspace, heard {other:?}"),
        };
        assert!(plain_heard.try_recv().is_err());
        completing.handle(
            8,
            SystemRequest::AnswerShellCommand {
                sent,
                refused: None,
                output: Some(r#"["mail","code"]"#.into()),
            },
        );
        assert_eq!(
            reply(&sender_heard, 1),
            SystemReply::Sent {
                output: Some(r#"["mail","code"]"#.into())
            }
        );
    }

    #[test]
    fn a_completion_no_page_answers_says_so() {
        let commands = commands();
        let ((page, page_heard), (sender, sender_heard)) = two_pages(&commands);
        page.handle(7, listening(Vec::new()));
        reply(&page_heard, 7);

        sender.handle(
            1,
            SystemRequest::CompleteShell {
                command: vec!["workspace".into()],
            },
        );

        match reply(&sender_heard, 1) {
            SystemReply::Failed { error } => {
                assert_eq!(error.message, "the shell completes no command")
            }
            other => panic!("expected a failure, got {other:?}"),
        }
        assert!(page_heard.try_recv().is_err());
    }

    #[test]
    fn a_command_nobody_listens_for_says_so() {
        let commands = commands();
        let (_, (sender, sender_heard)) = two_pages(&commands);

        sender.handle(1, send());

        assert_eq!(failure(reply(&sender_heard, 1)), SystemErrorKind::Other);
    }

    #[test]
    fn a_page_that_stopped_listening_hears_no_more() {
        let commands = commands();
        let ((page, page_heard), (sender, sender_heard)) = two_pages(&commands);
        page.handle(7, listening(Vec::new()));
        reply(&page_heard, 7);

        page.handle(7, SystemRequest::Unwatch);
        sender.handle(1, send());

        assert_eq!(
            next(&page_heard),
            HostMessage::SystemEnd {
                id: 7,
                end: SystemEnd::Stopped,
            }
        );
        assert_eq!(failure(reply(&sender_heard, 1)), SystemErrorKind::Other);
    }

    #[test]
    fn a_page_that_went_away_hears_no_more() {
        let commands = commands();
        let ((page, page_heard), (sender, sender_heard)) = two_pages(&commands);
        page.handle(7, listening(Vec::new()));
        reply(&page_heard, 7);

        drop(page);
        sender.handle(1, send());

        assert_eq!(failure(reply(&sender_heard, 1)), SystemErrorKind::Other);
    }

    #[test]
    fn the_commands_pages_listen_for_are_described_once_each_while_they_listen() {
        // `domicile list-shell-commands`. Every monitor's page of one shell
        // describes the same commands.
        let commands = commands();
        let ((first, first_heard), (second, second_heard)) = two_pages(&commands);
        let focus = ShellCommandHelp {
            usage: "focus left|right|up|down".into(),
            description: "Move focus.".into(),
            window: true,
            agent: false,
        };
        let lock = ShellCommandHelp {
            usage: "lock".into(),
            description: "Lock the desktop.".into(),
            window: false,
            agent: false,
        };
        first.handle(7, listening(vec![focus.clone()]));
        reply(&first_heard, 7);
        second.handle(7, listening(vec![focus.clone(), lock.clone()]));
        reply(&second_heard, 7);

        assert_eq!(commands.described(), vec![focus.clone(), lock]);

        second.handle(7, SystemRequest::Unwatch);
        assert_eq!(commands.described(), vec![focus]);
    }

    /// A reloaded page listens again while the desktop is locked, so commands
    /// still reach it once it unlocks.
    #[test]
    fn listening_is_its_own_reach_answering_listens_and_sending_acts() {
        assert_eq!(reach(&listening(Vec::new())), Reach::Listens);
        assert_eq!(
            reach(&SystemRequest::AnswerShellCommand {
                sent: 1,
                refused: None,
                output: None,
            }),
            Reach::Listens
        );
        assert_eq!(reach(&send()), Reach::Acts);
    }
}

/// Pages hearing when nobody has been at the desktop for a time each chose.
mod unreadable_calls {
    use domicile_host::ipc::parse_chrome;

    use super::*;

    /// What a page that sent `line`, which doesn't parse, is told.
    fn told(system: &System, line: &str) -> Option<HostMessage> {
        let why = parse_chrome(line).expect_err("the line doesn't parse");
        system.refuse_unreadable(line, &why)
    }

    #[test]
    fn a_call_that_does_not_parse_fails_with_what_is_wrong() {
        let (system, _heard) = system_in(&std::env::temp_dir());

        let told = told(
            &system,
            r#"{"type":"system_request","id":7,"request":{"call":"spawn","argv":"ls"}}"#,
        );

        let Some(HostMessage::SystemReply {
            id: 7,
            reply: SystemReply::Failed { error },
        }) = told
        else {
            panic!("expected call 7 to fail, was told {told:?}");
        };
        assert_eq!(error.kind, SystemErrorKind::InvalidInput);
        assert!(error.message.contains("expected a sequence"), "{error:?}");
    }

    #[test]
    fn what_names_no_call_is_told_nothing() {
        let (system, _heard) = system_in(&std::env::temp_dir());

        for line in [
            "not json",
            r#"{"type":"focus_app"}"#,
            r#"{"type":"system_request","id":"seven","request":{}}"#,
        ] {
            assert_eq!(told(&system, line), None, "{line}");
        }
    }

    /// Only events and the end may follow a start, so the SDK would take a
    /// failure for the process's own.
    #[test]
    fn a_running_call_is_not_failed_by_a_bad_request_to_it() {
        let (system, heard) = system_in(&std::env::temp_dir());
        system.handle(7, spawn(&["sleep", "10"]));
        assert_eq!(reply(&heard, 7), SystemReply::Started);

        assert_eq!(
            told(
                &system,
                r#"{"type":"system_request","id":7,"request":{"call":"kill","signal":"loud"}}"#,
            ),
            None
        );
    }
}

/// The compositor says how long the desk has been still; these tests stand in
/// for its clock.
mod links {
    use domicile_host::links::Links;

    use super::*;

    const LINK: &str = "mailto:a@example.com";

    fn claiming(schemes: &[&str]) -> SystemRequest {
        SystemRequest::ClaimLinks {
            schemes: schemes.iter().map(|scheme| scheme.to_string()).collect(),
        }
    }

    fn open(url: &str) -> SystemRequest {
        SystemRequest::OpenLink {
            url: url.into(),
            app_id: Some("slack".into()),
        }
    }

    /// A system sharing `links`, as each chrome connection does.
    fn a_page(links: &Links) -> (System, Receiver<HostMessage>) {
        let (system, heard) = system_in(&std::env::temp_dir());
        (system.sharing_links(links.clone()), heard)
    }

    fn heard_link(heard: &Receiver<HostMessage>, id: u32) -> (String, Option<String>) {
        match next(heard) {
            HostMessage::SystemEvent {
                id: from,
                event: SystemEvent::Link { url, app_id },
            } if from == id => (url, app_id),
            other => panic!("expected a link on {id}, heard {other:?}"),
        }
    }

    #[test]
    fn a_link_goes_to_the_page_that_claims_its_scheme() {
        let links = Links::default();
        let (page, page_heard) = a_page(&links);
        let (sender, sender_heard) = a_page(&links);
        page.handle(7, claiming(&["mailto"]));
        assert_eq!(reply(&page_heard, 7), SystemReply::Started);

        sender.handle(1, open(LINK));

        assert_eq!(
            heard_link(&page_heard, 7),
            (LINK.to_string(), Some("slack".to_string()))
        );
        assert_eq!(reply(&sender_heard, 1), SystemReply::Sent { output: None });
    }

    #[test]
    fn a_scheme_matches_in_any_case() {
        let links = Links::default();
        let (page, page_heard) = a_page(&links);
        page.handle(7, claiming(&["MailTo"]));
        reply(&page_heard, 7);

        assert!(links.open("MAILTO:a@example.com", None));
        assert_eq!(heard_link(&page_heard, 7).0, "MAILTO:a@example.com");
    }

    #[test]
    fn a_scheme_no_page_can_be_handed_is_refused() {
        // `domicile open` keeps the first four; the others are no scheme, so
        // no link would ever match them.
        for scheme in [
            "http", "HTTPS", "file", "domicile", "mailto:", "mail to", "",
        ] {
            let links = Links::default();
            let (page, page_heard) = a_page(&links);

            page.handle(7, claiming(&["mailto", scheme]));

            assert_eq!(
                failure(reply(&page_heard, 7)),
                SystemErrorKind::InvalidInput,
                "{scheme:?}"
            );
            assert!(!links.claims(LINK), "{scheme:?}");
        }
    }

    #[test]
    fn a_link_no_page_claims_is_not_found() {
        let links = Links::default();
        let (page, page_heard) = a_page(&links);
        page.handle(7, claiming(&["mailto"]));
        reply(&page_heard, 7);

        page.handle(1, open("zoommtg://zoom.us/join"));

        assert_eq!(failure(reply(&page_heard, 1)), SystemErrorKind::NotFound);
        assert!(!links.claims("zoommtg://zoom.us/join"));
    }

    #[test]
    fn the_page_that_claimed_last_gets_the_link() {
        // A reloaded shell claims again before the old page lets go.
        let links = Links::default();
        let (old, old_heard) = a_page(&links);
        let (new, new_heard) = a_page(&links);
        old.handle(7, claiming(&["mailto"]));
        reply(&old_heard, 7);
        new.handle(8, claiming(&["mailto"]));
        reply(&new_heard, 8);

        assert!(links.open(LINK, None));

        assert_eq!(heard_link(&new_heard, 8).0, LINK);
        assert!(old_heard.try_recv().is_err());
    }

    #[test]
    fn a_page_that_stopped_claiming_gets_no_more_links() {
        let links = Links::default();
        let (page, page_heard) = a_page(&links);
        page.handle(7, claiming(&["mailto"]));
        reply(&page_heard, 7);

        page.handle(7, SystemRequest::Unwatch);

        assert!(!links.claims(LINK));
        assert!(!links.open(LINK, None));
    }
}

mod idle_watches {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    use domicile_host::idle_watches::IdleWatches;

    use super::*;

    const MINUTE: Duration = Duration::from_secs(60);

    /// A system sharing `watches`, as a chrome connection does.
    fn page(watches: &IdleWatches) -> (System, Receiver<HostMessage>) {
        let (system, heard) = system_in(&std::env::temp_dir());
        (system.sharing_idle_watches(watches.clone()), heard)
    }

    /// Watches that wake nothing.
    fn watches() -> IdleWatches {
        IdleWatches::new(|| {})
    }

    /// Settles `watches`, tells the pages, and returns when the next is due.
    fn settle(
        watches: &IdleWatches,
        still: Option<Duration>,
        blank_after: Option<Duration>,
    ) -> Option<Duration> {
        let (telling, due) = watches.settle(still, blank_after);
        if let Some(telling) = telling {
            telling();
        }
        due
    }

    /// Whether `heard`'s next message says the desk is idle for `id`.
    fn idle(heard: &Receiver<HostMessage>, id: u32) -> bool {
        match next(heard) {
            HostMessage::SystemEvent {
                id: from,
                event: SystemEvent::Idle { idle },
            } if from == id => idle,
            other => panic!("expected an idle change for {id}, heard {other:?}"),
        }
    }

    #[test]
    fn each_time_a_page_chose_passes_in_order() {
        let watches = watches();
        let (page, heard) = page(&watches);
        page.handle(1, SystemRequest::IdleAfter { seconds: 120 });
        page.handle(2, SystemRequest::IdleAfter { seconds: 240 });
        reply(&heard, 1);
        reply(&heard, 2);

        assert_eq!(settle(&watches, Some(MINUTE), None), Some(MINUTE));
        assert!(heard.try_recv().is_err(), "nothing is due yet");
        assert_eq!(settle(&watches, Some(2 * MINUTE), None), Some(2 * MINUTE));
        assert!(idle(&heard, 1));
        assert!(heard.try_recv().is_err(), "the later one is not due");
        assert_eq!(settle(&watches, Some(4 * MINUTE), None), None);
        assert!(idle(&heard, 2));
    }

    #[test]
    fn input_ends_every_idle_spell_once() {
        let watches = watches();
        let (page, heard) = page(&watches);
        page.handle(1, SystemRequest::IdleAfter { seconds: 120 });
        page.handle(2, SystemRequest::IdleAfter { seconds: 240 });
        reply(&heard, 1);
        reply(&heard, 2);
        settle(&watches, Some(3 * MINUTE), None);
        assert!(idle(&heard, 1));

        let telling = watches.stirred();
        telling.expect("a spell ended, so the clock must start again")();
        assert!(!idle(&heard, 1));
        assert!(heard.try_recv().is_err(), "the 4 minute one was never idle");
        assert!(watches.stirred().is_none(), "nothing was idle");
    }

    #[test]
    fn an_inhibitor_holds_them_as_it_holds_blanking() {
        let watches = watches();
        let (page, heard) = page(&watches);
        page.handle(1, SystemRequest::IdleAfter { seconds: 120 });
        reply(&heard, 1);

        assert_eq!(settle(&watches, None, None), None, "held: nothing is due");
        settle(&watches, Some(2 * MINUTE), None);
        assert!(idle(&heard, 1), "released after the time: idle at once");
        settle(&watches, None, None);
        assert!(!idle(&heard, 1), "taken while idle: somebody is watching");
    }

    #[test]
    fn a_page_can_act_a_time_before_the_screens_blank() {
        let watches = watches();
        let (page, heard) = page(&watches);
        page.handle(1, SystemRequest::IdleBeforeBlanking { seconds: 30 });
        reply(&heard, 1);
        let blank_after = Some(10 * MINUTE);

        assert_eq!(
            settle(&watches, Some(MINUTE), blank_after),
            Some(10 * MINUTE - Duration::from_secs(30) - MINUTE)
        );
        settle(
            &watches,
            Some(10 * MINUTE - Duration::from_secs(30)),
            blank_after,
        );
        assert!(idle(&heard, 1));
    }

    #[test]
    fn nothing_comes_before_screens_that_never_blank_or_blank_sooner() {
        let watches = watches();
        let (page, heard) = page(&watches);
        page.handle(1, SystemRequest::IdleBeforeBlanking { seconds: 30 });
        reply(&heard, 1);

        assert_eq!(settle(&watches, Some(MINUTE), None), None);
        assert_eq!(
            settle(&watches, Some(MINUTE), Some(Duration::from_secs(30))),
            None
        );
        assert!(heard.try_recv().is_err());
    }

    #[test]
    fn a_new_watch_wakes_the_clock_to_settle_it() {
        // A page that starts watching on a still desk may already be due.
        let woken = Arc::new(AtomicUsize::new(0));
        let watches = IdleWatches::new({
            let woken = woken.clone();
            move || {
                woken.fetch_add(1, Ordering::SeqCst);
            }
        });
        let (page, heard) = page(&watches);
        page.handle(1, SystemRequest::IdleAfter { seconds: 120 });
        reply(&heard, 1);

        assert_eq!(woken.load(Ordering::SeqCst), 1);
        settle(&watches, Some(3 * MINUTE), None);
        assert!(idle(&heard, 1));
    }

    #[test]
    fn no_time_is_refused() {
        let (page, heard) = page(&watches());
        page.handle(1, SystemRequest::IdleAfter { seconds: 0 });
        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::InvalidInput);
        page.handle(2, SystemRequest::IdleBeforeBlanking { seconds: 0 });
        assert_eq!(failure(reply(&heard, 2)), SystemErrorKind::InvalidInput);
    }

    #[test]
    fn a_page_that_stopped_watching_hears_no_more() {
        let watches = watches();
        let (page, heard) = page(&watches);
        page.handle(1, SystemRequest::IdleAfter { seconds: 120 });
        reply(&heard, 1);

        page.handle(1, SystemRequest::Unwatch);
        settle(&watches, Some(3 * MINUTE), None);

        assert_eq!(
            next(&heard),
            HostMessage::SystemEnd {
                id: 1,
                end: SystemEnd::Stopped,
            }
        );
        assert!(heard.try_recv().is_err());
    }

    #[test]
    fn a_page_that_is_gone_watches_nothing() {
        let watches = watches();
        let (page, heard) = page(&watches);
        page.handle(1, SystemRequest::IdleAfter { seconds: 120 });
        reply(&heard, 1);

        drop(page);

        assert_eq!(settle(&watches, Some(MINUTE), None), None);
    }

    /// A lock screen may dim too.
    #[test]
    fn watching_is_its_own_reach() {
        assert_eq!(
            reach(&SystemRequest::IdleAfter { seconds: 1 }),
            Reach::Listens
        );
        assert_eq!(
            reach(&SystemRequest::IdleBeforeBlanking { seconds: 1 }),
            Reach::Listens
        );
    }
}

/// Passphrases the lock did not take, sent by the compositor and heard on
/// every connection listening.
mod unlock_refusals {
    use std::time::Duration;

    use domicile_host::unlock_refusals::{Refused, UnlockRefusals};
    use domicile_protocol::UnlockRefusal;

    use super::*;

    #[test]
    fn a_refusal_is_heard_on_every_page_listening() {
        let refusals = UnlockRefusals::default();
        let home = std::env::temp_dir();
        let pages: Vec<_> = (0..2)
            .map(|_| {
                let (page, heard) = system_in(&home);
                let page = page.sharing_unlock_refusals(refusals.clone());
                page.handle(4, SystemRequest::UnlockRefusals);
                assert_eq!(reply(&heard, 4), SystemReply::Started);
                (page, heard)
            })
            .collect();

        refusals.send(&Refused {
            refusal: UnlockRefusal::WrongPassphrase,
            failures: 3,
            retry_in: Duration::from_secs(5),
        });

        for (_, heard) in &pages {
            assert_eq!(
                next(heard),
                HostMessage::SystemEvent {
                    id: 4,
                    event: SystemEvent::UnlockRefused {
                        refusal: UnlockRefusal::WrongPassphrase,
                        failures: 3,
                        retry_in_ms: 5000,
                    },
                }
            );
        }
    }

    /// A lock screen listens while the desktop is locked; that is when it
    /// hears anything.
    #[test]
    fn listening_is_its_own_reach() {
        assert_eq!(reach(&SystemRequest::UnlockRefusals), Reach::Listens);
    }
}

/// Window states the shell sets, and the maximize and fullscreen requests it
/// hears from clients.
mod window_states {
    use domicile_host::window_requests::WindowRequests;
    use domicile_protocol::{SystemError, WindowRequest, WindowState};

    use super::*;

    fn tile_left_and_right() -> SystemRequest {
        SystemRequest::SetWindowStates {
            app_id: "app-1".into(),
            states: vec![WindowState::TiledLeft, WindowState::TiledRight],
        }
    }

    #[test]
    fn setting_states_hands_them_to_the_compositor() {
        let (told, asked) = channel();
        let (system, heard) = system_in(&std::env::temp_dir());
        let system = system.setting_window_states_with(move |app_id, states| {
            told.send((app_id, states)).unwrap();
            Ok(())
        });

        system.handle(1, tile_left_and_right());

        assert_eq!(reply(&heard, 1), SystemReply::Set);
        assert_eq!(
            asked.recv().unwrap(),
            (
                "app-1".to_string(),
                vec![WindowState::TiledLeft, WindowState::TiledRight]
            )
        );
    }

    #[test]
    fn states_the_compositor_refused_say_why() {
        let (system, heard) = system_in(&std::env::temp_dir());
        let system = system.setting_window_states_with(|_, _| {
            Err(SystemError {
                kind: SystemErrorKind::NotFound,
                message: "no window app-1".into(),
            })
        });

        system.handle(1, tile_left_and_right());

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::NotFound);
    }

    #[test]
    fn a_system_that_sets_no_states_says_so() {
        let (system, heard) = system_in(&std::env::temp_dir());

        system.handle(1, tile_left_and_right());

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::Other);
    }

    #[test]
    fn a_page_listening_hears_each_request_until_it_stops() {
        let requests = WindowRequests::default();
        let (system, heard) = system_in(&std::env::temp_dir());
        let page = system.sharing_window_requests(requests.clone());
        page.handle(7, SystemRequest::WindowRequests);
        assert_eq!(reply(&heard, 7), SystemReply::Started);

        requests.send(&("app-1".into(), WindowRequest::Maximize));
        assert_eq!(
            next(&heard),
            HostMessage::SystemEvent {
                id: 7,
                event: SystemEvent::WindowRequest {
                    app_id: "app-1".into(),
                    request: WindowRequest::Maximize,
                },
            }
        );

        page.handle(7, SystemRequest::Unwatch);
        requests.send(&("app-1".into(), WindowRequest::Unmaximize));
        assert_eq!(
            next(&heard),
            HostMessage::SystemEnd {
                id: 7,
                end: SystemEnd::Stopped,
            }
        );
        assert!(heard.recv_timeout(Duration::from_millis(100)).is_err());
    }

    /// Both arrange windows or listen, as `setAppBounds` does, so a lock
    /// screen's layout stays right.
    #[test]
    fn setting_states_arranges_and_hearing_requests_listens() {
        assert_eq!(reach(&tile_left_and_right()), Reach::Arranges);
        assert_eq!(reach(&SystemRequest::WindowRequests), Reach::Listens);
    }
}

/// Clients ringing the bell, which the compositor reports.
mod bells {
    use domicile_host::bells::Bells;

    use super::*;

    #[test]
    fn a_page_listening_hears_each_ring_until_it_stops() {
        let bells = Bells::default();
        let (system, heard) = system_in(&std::env::temp_dir());
        let page = system.sharing_bells(bells.clone());
        page.handle(7, SystemRequest::Bells);
        assert_eq!(reply(&heard, 7), SystemReply::Started);

        bells.send(&Some("app-1".into()));
        bells.send(&None);
        for app_id in [Some("app-1".to_string()), None] {
            assert_eq!(
                next(&heard),
                HostMessage::SystemEvent {
                    id: 7,
                    event: SystemEvent::Bell { app_id },
                }
            );
        }

        page.handle(7, SystemRequest::Unwatch);
        bells.send(&None);
        assert_eq!(
            next(&heard),
            HostMessage::SystemEnd {
                id: 7,
                end: SystemEnd::Stopped,
            }
        );
        assert!(heard.recv_timeout(Duration::from_millis(100)).is_err());
        assert_eq!(reach(&SystemRequest::Bells), Reach::Listens);
    }
}

/// What holds the desktop awake, which the compositor lists.
mod idle_holds {
    use domicile_host::idle_holds::IdleHolds;
    use domicile_host::screen_keyboard::ScreenKeyboard;
    use domicile_protocol::SystemError;

    use super::*;

    /// How long the page's call waits for the compositor.
    const ANSWERS_WITHIN: Duration = Duration::from_secs(5);

    fn heard_holders(heard: &Receiver<HostMessage>, id: u32) -> Vec<String> {
        match next(heard) {
            HostMessage::SystemEvent {
                id: from,
                event: SystemEvent::IdleHolds { holders },
            } if from == id => holders,
            other => panic!("expected idle holds for {id}, heard {other:?}"),
        }
    }

    #[test]
    fn a_page_listening_hears_the_holders_at_once_and_each_change() {
        let holds = IdleHolds::default();
        let (system, heard) = system_in(&std::env::temp_dir());
        let page = system.sharing_idle_holds(holds.clone());

        page.handle(7, SystemRequest::IdleHolds);
        assert_eq!(reply(&heard, 7), SystemReply::Started);
        assert_eq!(
            heard_holders(&heard, 7),
            Vec::<String>::new(),
            "nothing holding is said too, so a page need not wait for a change"
        );

        holds.hold(vec!["mpv".into()]).expect("a change")();
        assert_eq!(heard_holders(&heard, 7), vec!["mpv".to_string()]);

        assert!(
            holds.hold(vec!["mpv".into()]).is_none(),
            "an unchanged list is not told again"
        );
        page.handle(7, SystemRequest::Unwatch);
        assert_eq!(
            next(&heard),
            HostMessage::SystemEnd {
                id: 7,
                end: SystemEnd::Stopped,
            }
        );
        holds.hold(Vec::new()).expect("a change")();
        assert!(heard.recv_timeout(Duration::from_millis(100)).is_err());
    }

    /// The compositor changes the holders while a call on the same connection
    /// waits for it, as one to be the on-screen keyboard does.
    #[test]
    fn a_change_does_not_wait_for_a_page_that_waits_for_the_compositor() {
        let holds = IdleHolds::default();
        let (system, heard) = system_in(&std::env::temp_dir());
        let (asking, asked) = channel();
        let (answers, answer) = channel();
        let answer = std::sync::Mutex::new(answer);
        let page = system
            .sharing_idle_holds(holds.clone())
            .being_the_screen_keyboard_with(
                ScreenKeyboard::default(),
                move |on| {
                    if !on {
                        return Ok(());
                    }
                    asking.send(()).expect("the test listens");
                    let answered = answer.lock().unwrap().recv_timeout(ANSWERS_WITHIN);
                    answered.map_err(|_| SystemError {
                        kind: SystemErrorKind::Other,
                        message: "the desktop did not answer in time".into(),
                    })
                },
                |_| Ok(()),
            );
        page.handle(7, SystemRequest::IdleHolds);
        assert_eq!(reply(&heard, 7), SystemReply::Started);
        assert_eq!(heard_holders(&heard, 7), Vec::<String>::new());

        std::thread::scope(|scope| {
            scope.spawn(|| page.handle(8, SystemRequest::ScreenKeyboard));
            asked.recv().expect("the page asks to be the keyboard");
            let telling = holds.hold(vec!["mpv".into()]).expect("a change");
            answers.send(()).expect("the page waits");
            assert_eq!(reply(&heard, 8), SystemReply::Started);
            telling();
        });

        let told = heard.try_iter().any(|message| {
            matches!(message, HostMessage::SystemEvent { id: 7, event: SystemEvent::IdleHolds { holders } } if holders == ["mpv"])
        });
        assert!(told, "the page hears the holder once its call is answered");
    }

    #[test]
    fn hearing_the_holders_listens() {
        assert_eq!(reach(&SystemRequest::IdleHolds), Reach::Listens);
    }
}

/// Whether every monitor sleeps on demand, which the compositor says.
mod displays_asleep {
    use domicile_host::displays_asleep::DisplaysAsleep;

    use super::*;

    fn heard_asleep(heard: &Receiver<HostMessage>, id: u32) -> bool {
        match next(heard) {
            HostMessage::SystemEvent {
                id: from,
                event: SystemEvent::DisplaysAsleep { asleep },
            } if from == id => asleep,
            other => panic!("expected whether the displays sleep for {id}, heard {other:?}"),
        }
    }

    #[test]
    fn a_page_listening_hears_whether_they_sleep_at_once_and_each_change() {
        let displays = DisplaysAsleep::default();
        displays.set(true).expect("a change")();
        let (system, heard) = system_in(&std::env::temp_dir());
        let page = system.sharing_displays_asleep(displays.clone());

        page.handle(7, SystemRequest::DisplaysAsleep);
        assert_eq!(reply(&heard, 7), SystemReply::Started);
        assert!(
            heard_asleep(&heard, 7),
            "a page that starts listening while they sleep hears so at once"
        );

        displays.set(false).expect("a change")();
        assert!(!heard_asleep(&heard, 7));

        assert!(
            displays.set(false).is_none(),
            "an unchanged state is not told again"
        );
        page.handle(7, SystemRequest::Unwatch);
        assert_eq!(
            next(&heard),
            HostMessage::SystemEnd {
                id: 7,
                end: SystemEnd::Stopped,
            }
        );
        displays.set(true).expect("a change")();
        assert!(heard.recv_timeout(Duration::from_millis(100)).is_err());
    }

    /// A locked desk is often left with its screens off, and its lock screen
    /// listens to know when they light.
    #[test]
    fn hearing_whether_they_sleep_listens_and_is_refused_to_an_app() {
        assert_eq!(reach(&SystemRequest::DisplaysAsleep), Reach::Listens);
        assert!(refused_to_an_app(4, &SystemRequest::DisplaysAsleep).is_some());
    }
}

/// The keymaps, which the compositor lists and switches between.
mod screen_keyboard {
    use domicile_host::screen_keyboard::{ScreenKeyboard, Typed};
    use domicile_protocol::{Preedit, SystemError, TextField};

    use super::*;

    fn refused(message: &str) -> SystemError {
        SystemError {
            kind: SystemErrorKind::AlreadyExists,
            message: message.into(),
        }
    }

    fn field(purpose: u32) -> TextField {
        TextField {
            enabled: true,
            purpose,
            ..TextField::default()
        }
    }

    fn heard_field(heard: &Receiver<HostMessage>, id: u32) -> TextField {
        match next(heard) {
            HostMessage::SystemEvent {
                id: from,
                event: SystemEvent::KeyboardField { field },
            } if from == id => field,
            other => panic!("expected a field for {id}, heard {other:?}"),
        }
    }

    /// A page of `keyboard`'s, what it hears, and each claim (`true`) and
    /// release of the seat's input method, and what it types.
    fn page(
        keyboard: &ScreenKeyboard,
    ) -> (
        System,
        Receiver<HostMessage>,
        Receiver<bool>,
        Receiver<Typed>,
    ) {
        let (claims, claimed) = channel();
        let (types, typed) = channel();
        let (system, heard) = system_in(&std::env::temp_dir());
        let system = system.being_the_screen_keyboard_with(
            keyboard.clone(),
            move |on| {
                // A test that has finished stops listening.
                let _ = claims.send(on);
                Ok(())
            },
            move |what| {
                types.send(what).unwrap();
                Ok(())
            },
        );
        (system, heard, claimed, typed)
    }

    #[test]
    fn a_page_holds_the_seat_and_hears_the_editor_at_once_and_each_change_until_it_stops() {
        let keyboard = ScreenKeyboard::default();
        let (system, heard, claimed, _typed) = page(&keyboard);

        system.handle(7, SystemRequest::ScreenKeyboard);
        assert_eq!(reply(&heard, 7), SystemReply::Started);
        assert_eq!(heard_field(&heard, 7), TextField::default());
        keyboard.tell(field(2))();
        assert_eq!(heard_field(&heard, 7), field(2));
        system.handle(7, SystemRequest::Unwatch);

        assert_eq!(
            next(&heard),
            HostMessage::SystemEnd {
                id: 7,
                end: SystemEnd::Stopped,
            }
        );
        keyboard.tell(field(3))();
        assert!(heard.try_recv().is_err());
        assert_eq!(claimed.try_iter().collect::<Vec<_>>(), vec![true, false]);
    }

    #[test]
    fn a_seat_another_input_method_holds_is_refused() {
        let (system, heard) = system_in(&std::env::temp_dir());
        let system = system.being_the_screen_keyboard_with(
            ScreenKeyboard::default(),
            |on| {
                if on {
                    Err(refused("another input method holds the seat"))
                } else {
                    Ok(())
                }
            },
            |_| Ok(()),
        );

        system.handle(7, SystemRequest::ScreenKeyboard);

        assert_eq!(
            reply(&heard, 7),
            SystemReply::Failed {
                error: refused("another input method holds the seat"),
            }
        );
    }

    /// The seat is given back, so the page can start again.
    #[test]
    fn a_break_ends_the_page_and_gives_the_seat_back() {
        let keyboard = ScreenKeyboard::default();
        let (system, heard, claimed, _typed) = page(&keyboard);
        system.handle(7, SystemRequest::ScreenKeyboard);
        assert_eq!(reply(&heard, 7), SystemReply::Started);
        heard_field(&heard, 7);

        keyboard.broke(refused("lost its connection"))();

        assert_eq!(
            next(&heard),
            HostMessage::SystemEnd {
                id: 7,
                end: SystemEnd::Failed {
                    error: refused("lost its connection"),
                },
            }
        );
        assert_eq!(claimed.recv_timeout(PATIENCE), Ok(true));
        assert_eq!(claimed.recv_timeout(PATIENCE), Ok(false));
        system.handle(7, SystemRequest::ScreenKeyboard);
        assert_eq!(reply(&heard, 7), SystemReply::Started);
    }

    #[test]
    fn what_a_page_types_reaches_the_editor() {
        let (system, heard, _claimed, typed) = page(&ScreenKeyboard::default());
        let preedit = Preedit {
            text: "ni".into(),
            cursor_begin: 2,
            cursor_end: 2,
        };

        system.handle(
            1,
            SystemRequest::ScreenKeyboardInput {
                preedit: Some(preedit.clone()),
                commit: Some("hello".into()),
                delete: Some([1, 0]),
            },
        );
        system.handle(
            2,
            SystemRequest::ScreenKeyboardKey {
                key: "Return".into(),
            },
        );

        assert_eq!(reply(&heard, 1), SystemReply::Set);
        assert_eq!(reply(&heard, 2), SystemReply::Set);
        assert_eq!(
            typed.try_iter().collect::<Vec<_>>(),
            vec![
                Typed::Compose {
                    preedit: Some(preedit),
                    commit: Some("hello".into()),
                    delete: Some([1, 0]),
                },
                Typed::Key {
                    key: "Return".into(),
                },
            ]
        );
    }

    #[test]
    fn typing_that_is_refused_says_why() {
        let (system, heard) = system_in(&std::env::temp_dir());
        let system = system.being_the_screen_keyboard_with(
            ScreenKeyboard::default(),
            |_| Ok(()),
            |_| Err(refused("no page is the keyboard")),
        );

        system.handle(1, SystemRequest::ScreenKeyboardKey { key: "a".into() });

        assert_eq!(
            reply(&heard, 1),
            SystemReply::Failed {
                error: refused("no page is the keyboard"),
            }
        );
    }

    #[test]
    fn a_system_with_no_keyboard_says_so() {
        let (system, heard) = system_in(&std::env::temp_dir());

        system.handle(1, SystemRequest::ScreenKeyboard);
        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::NotFound);
        system.handle(2, SystemRequest::ScreenKeyboardKey { key: "a".into() });
        assert_eq!(failure(reply(&heard, 2)), SystemErrorKind::NotFound);
    }
}

mod keymaps {
    use domicile_host::keymaps::{Keymaps, Listed};
    use domicile_protocol::{KeymapChoice, ListedKeymap, SystemError};

    use super::*;

    fn listed(names: &[&str], active: &str) -> Listed {
        Listed {
            keymaps: names
                .iter()
                .map(|name| ListedKeymap {
                    name: name.to_string(),
                    description: None,
                })
                .collect(),
            active: active.into(),
        }
    }

    fn heard_keymaps(heard: &Receiver<HostMessage>, id: u32) -> Listed {
        match next(heard) {
            HostMessage::SystemEvent {
                id: from,
                event: SystemEvent::Keymaps { keymaps, active },
            } if from == id => Listed { keymaps, active },
            other => panic!("expected keymaps for {id}, heard {other:?}"),
        }
    }

    #[test]
    fn a_page_listening_hears_the_keymaps_at_once_and_each_change() {
        let keymaps = Keymaps::default();
        let _ = keymaps.list(listed(&["dvp", "us"], "dvp"));
        let (system, heard) = system_in(&std::env::temp_dir());
        let page = system.sharing_keymaps(keymaps.clone());

        page.handle(7, SystemRequest::Keymaps);
        assert_eq!(reply(&heard, 7), SystemReply::Started);
        assert_eq!(heard_keymaps(&heard, 7), listed(&["dvp", "us"], "dvp"));

        keymaps
            .list(listed(&["dvp", "us"], "us"))
            .expect("a change")();
        assert_eq!(heard_keymaps(&heard, 7), listed(&["dvp", "us"], "us"));

        let same = keymaps.list(listed(&["dvp", "us"], "us"));
        assert!(same.is_none(), "an unchanged list is not told again");
        page.handle(7, SystemRequest::Unwatch);
        assert_eq!(
            next(&heard),
            HostMessage::SystemEnd {
                id: 7,
                end: SystemEnd::Stopped,
            }
        );
        keymaps
            .list(listed(&["dvp", "us"], "dvp"))
            .expect("a change")();
        assert!(heard.recv_timeout(Duration::from_millis(100)).is_err());
    }

    #[test]
    fn selecting_a_keymap_hands_the_choice_to_the_compositor() {
        let (told, asked) = channel();
        let (system, heard) = system_in(&std::env::temp_dir());
        let system = system.selecting_keymaps_with(move |choice| {
            told.send(choice).unwrap();
            Ok(())
        });

        system.handle(
            1,
            SystemRequest::SelectKeymap {
                keymap: KeymapChoice::Next,
            },
        );

        assert_eq!(reply(&heard, 1), SystemReply::Set);
        assert_eq!(asked.recv().unwrap(), KeymapChoice::Next);
    }

    #[test]
    fn a_keymap_the_compositor_refused_says_why() {
        let (system, heard) = system_in(&std::env::temp_dir());
        let system = system.selecting_keymaps_with(|_| {
            Err(SystemError {
                kind: SystemErrorKind::NotFound,
                message: "no keymap de".into(),
            })
        });

        system.handle(
            1,
            SystemRequest::SelectKeymap {
                keymap: KeymapChoice::Named { name: "de".into() },
            },
        );

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::NotFound);
    }

    #[test]
    fn a_system_that_selects_no_keymaps_says_so() {
        let (system, heard) = system_in(&std::env::temp_dir());

        system.handle(
            1,
            SystemRequest::SelectKeymap {
                keymap: KeymapChoice::Next,
            },
        );

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::Other);
    }
}

/// The way back to the desktop from a window holding a shortcuts inhibitor.
mod shortcuts_inhibitors {
    use domicile_protocol::InhibitorAction;

    use super::*;

    #[test]
    fn switching_the_inhibitor_hands_the_action_to_the_compositor() {
        let (told, asked) = channel();
        let (system, heard) = system_in(&std::env::temp_dir());
        let system = system.switching_shortcuts_inhibitors_with(move |action| {
            told.send(action).unwrap();
            Ok(())
        });

        for (id, action) in [
            (1, InhibitorAction::Deactivate),
            (2, InhibitorAction::Activate),
            (3, InhibitorAction::Toggle),
        ] {
            system.handle(id, SystemRequest::ShortcutsInhibitor { action });
            assert_eq!(reply(&heard, id), SystemReply::Set);
            assert_eq!(asked.recv().unwrap(), action);
        }
    }

    #[test]
    fn a_system_with_no_inhibitors_says_so() {
        let (system, heard) = system_in(&std::env::temp_dir());

        system.handle(
            1,
            SystemRequest::ShortcutsInhibitor {
                action: InhibitorAction::Toggle,
            },
        );

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::Other);
    }

    /// It moves where keys go, as a focus change does.
    #[test]
    fn switching_the_inhibitor_arranges() {
        assert_eq!(
            reach(&SystemRequest::ShortcutsInhibitor {
                action: InhibitorAction::Toggle
            }),
            Reach::Arranges
        );
    }
}

/// The color temperature the shell sets every monitor to, as a night light
/// does.
mod color_temperature {
    use domicile_host::white_point::{white_point, WhitePoint};

    use super::*;

    #[test]
    fn setting_a_temperature_hands_its_white_point_to_the_compositor() {
        let (told, asked) = channel();
        let (system, heard) = system_in(&std::env::temp_dir());
        let system = system.setting_white_points_with(move |display, point| {
            told.send((display, point)).unwrap();
            Ok(())
        });

        system.handle(
            1,
            SystemRequest::SetColorTemperature {
                kelvin: 3400,
                display: None,
            },
        );

        assert_eq!(reply(&heard, 1), SystemReply::Set);
        assert_eq!(asked.recv().unwrap(), (None, white_point(3400)));
    }

    #[test]
    fn setting_one_displays_temperature_names_it_to_the_compositor() {
        let (told, asked) = channel();
        let (system, heard) = system_in(&std::env::temp_dir());
        let system = system.setting_white_points_with(move |display, point| {
            told.send((display, point)).unwrap();
            Ok(())
        });

        system.handle(
            1,
            SystemRequest::SetColorTemperature {
                kelvin: 3400,
                display: Some("eDP-2".into()),
            },
        );

        assert_eq!(reply(&heard, 1), SystemReply::Set);
        assert_eq!(
            asked.recv().unwrap(),
            (Some("eDP-2".into()), white_point(3400))
        );
    }

    #[test]
    fn a_temperature_out_of_range_is_refused() {
        let (told, asked) = channel::<(Option<String>, WhitePoint)>();
        let (system, heard) = system_in(&std::env::temp_dir());
        let system = system.setting_white_points_with(move |display, point| {
            told.send((display, point)).unwrap();
            Ok(())
        });

        system.handle(
            1,
            SystemRequest::SetColorTemperature {
                kelvin: 999,
                display: None,
            },
        );
        system.handle(
            2,
            SystemRequest::SetColorTemperature {
                kelvin: 6501,
                display: None,
            },
        );

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::InvalidInput);
        assert_eq!(failure(reply(&heard, 2)), SystemErrorKind::InvalidInput);
        assert!(asked.try_recv().is_err());
    }

    #[test]
    fn a_system_that_sets_no_white_point_says_so() {
        let (system, heard) = system_in(&std::env::temp_dir());

        system.handle(
            1,
            SystemRequest::SetColorTemperature {
                kelvin: 3400,
                display: None,
            },
        );

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::Other);
    }

    /// A lock screen shows the keymap and switches it, so the passphrase is
    /// typed on the right one.
    #[test]
    fn listing_listens_and_selecting_retypes() {
        assert_eq!(reach(&SystemRequest::Keymaps), Reach::Listens);
        assert_eq!(
            reach(&SystemRequest::SelectKeymap {
                keymap: domicile_protocol::KeymapChoice::Next
            }),
            Reach::Retypes
        );
    }

    /// A night light turns on at sunset whether or not the desktop is locked.
    #[test]
    fn setting_a_temperature_tints() {
        assert_eq!(
            reach(&SystemRequest::SetColorTemperature {
                kelvin: 3400,
                display: None,
            }),
            Reach::Tints
        );
    }

    #[test]
    fn an_app_may_not_set_a_temperature() {
        let Some(HostMessage::SystemReply {
            id: 4,
            reply: SystemReply::Failed { error },
        }) = refused_to_an_app(
            4,
            &SystemRequest::SetColorTemperature {
                kelvin: 3400,
                display: None,
            },
        )
        else {
            panic!("expected a failure");
        };
        assert_eq!(error.kind, SystemErrorKind::PermissionDenied);
    }
}

/// Turning the monitors off and on again on demand, as
/// `domicile sleep-displays` does.
mod display_power {
    use domicile_host::system::DisplayPower;

    use super::*;

    #[test]
    fn sleeping_and_waking_ask_the_compositor() {
        let (told, asked) = channel();
        let (system, heard) = system_in(&std::env::temp_dir());
        let system = system.powering_displays_with(move |power, display| {
            told.send((power, display)).unwrap();
            Ok(())
        });

        system.handle(1, SystemRequest::SleepDisplays { display: None });
        system.handle(
            2,
            SystemRequest::WakeDisplays {
                display: Some("DP-1".into()),
            },
        );

        assert_eq!(reply(&heard, 1), SystemReply::Set);
        assert_eq!(reply(&heard, 2), SystemReply::Set);
        assert_eq!(asked.recv().unwrap(), (DisplayPower::Asleep, None));
        assert_eq!(
            asked.recv().unwrap(),
            (DisplayPower::Awake, Some("DP-1".into()))
        );
    }

    #[test]
    fn a_system_that_powers_no_displays_says_so() {
        let (system, heard) = system_in(&std::env::temp_dir());

        system.handle(1, SystemRequest::SleepDisplays { display: None });

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::Other);
    }

    /// Turning the screens off is how a locked desktop is left, and lighting
    /// them shows only the lock screen.
    #[test]
    fn sleeping_and_waking_power() {
        assert_eq!(
            reach(&SystemRequest::SleepDisplays { display: None }),
            Reach::Powers
        );
        assert_eq!(
            reach(&SystemRequest::WakeDisplays { display: None }),
            Reach::Powers
        );
    }

    #[test]
    fn an_app_may_not_sleep_or_wake_the_displays() {
        for asked in [
            SystemRequest::SleepDisplays { display: None },
            SystemRequest::WakeDisplays { display: None },
        ] {
            let Some(HostMessage::SystemReply {
                id: 4,
                reply: SystemReply::Failed { error },
            }) = refused_to_an_app(4, &asked)
            else {
                panic!("expected a failure for {asked:?}");
            };
            assert_eq!(error.kind, SystemErrorKind::PermissionDenied);
        }
    }
}

/// What a refused request gets while the desktop is locked.
mod locked {
    use super::*;

    #[test]
    fn a_call_that_would_start_something_is_told_it_is_locked() {
        for starts in [
            spawn(&["true"]),
            SystemRequest::WatchDevices {
                subsystems: vec!["sound".into()],
            },
            SystemRequest::Screenshot { file: None },
            SystemRequest::ScreenRecord { scripted: None },
            SystemRequest::PreviewWindow {
                window: PreviewedWindow::App { id: "app-1".into() },
            },
            SystemRequest::LoginForm {
                app_id: "app-1".into(),
            },
            fill_login("app-1"),
            SystemRequest::SendShell {
                command: vec!["focus".into(), "right".into()],
                agent: None,
            },
            SystemRequest::OpenLink {
                url: "mailto:a@example.com".into(),
                app_id: None,
            },
            SystemRequest::ShortcutsInhibitor {
                action: domicile_protocol::InhibitorAction::Toggle,
            },
        ] {
            let Some(HostMessage::SystemReply {
                id: 4,
                reply: SystemReply::Failed { error },
            }) = locked_out(4, &starts)
            else {
                panic!("expected a failure for 4");
            };
            assert_eq!(error.kind, SystemErrorKind::Locked);
        }
    }

    /// Only events and the end may follow a start, so a refused write to a
    /// running process's stdin gets nothing.
    #[test]
    fn a_call_that_drives_something_running_gets_nothing() {
        assert_eq!(
            locked_out(4, &SystemRequest::Stdin { data: "".into() }),
            None
        );
    }
}

/// What an app connection may call. See `docs/architecture/APP-MODULES.md`.
mod apps {
    use super::*;

    #[test]
    fn an_app_may_use_files_processes_and_d_bus() {
        for allowed in [
            SystemRequest::ReadFile {
                path: "notes.txt".into(),
                offset: 0,
                length: None,
            },
            SystemRequest::Watch {
                path: "notes.txt".into(),
            },
            SystemRequest::WatchDevices {
                subsystems: vec!["sound".into()],
            },
            spawn(&["true"]),
            SystemRequest::Stdin { data: "".into() },
            SystemRequest::Kill {
                signal: Signal::Term,
            },
        ] {
            assert_eq!(refused_to_an_app(4, &allowed), None, "{allowed:?}");
        }
    }

    /// These belong to the window manager, which a Wayland client cannot
    /// reach either.
    #[test]
    fn an_app_may_not_reach_the_desktop() {
        for refused in [
            SystemRequest::Screenshot { file: None },
            SystemRequest::ScreenRecord { scripted: None },
            SystemRequest::PreviewWindow {
                window: PreviewedWindow::App { id: "app-1".into() },
            },
            SystemRequest::LoginForm {
                app_id: "app-1".into(),
            },
            fill_login("app-1"),
            SystemRequest::ShellCommands {
                commands: Vec::new(),
                bindings: Vec::new(),
                completes: false,
            },
            SystemRequest::SendShell {
                command: vec!["focus".into(), "right".into()],
                agent: None,
            },
            SystemRequest::AnswerShellCommand {
                sent: 1,
                refused: None,
                output: None,
            },
            SystemRequest::ClaimLinks {
                schemes: vec!["mailto".into()],
            },
            SystemRequest::OpenLink {
                url: "mailto:a@example.com".into(),
                app_id: None,
            },
            SystemRequest::IdleAfter { seconds: 1 },
            SystemRequest::IdleBeforeBlanking { seconds: 1 },
            SystemRequest::UnlockRefusals,
            SystemRequest::WindowRequests,
            SystemRequest::Bells,
            SystemRequest::SetWindowStates {
                app_id: "app-1".into(),
                states: Vec::new(),
            },
            SystemRequest::Keymaps,
            SystemRequest::SelectKeymap {
                keymap: domicile_protocol::KeymapChoice::Next,
            },
            SystemRequest::ShortcutsInhibitor {
                action: domicile_protocol::InhibitorAction::Toggle,
            },
        ] {
            let Some(HostMessage::SystemReply {
                id: 4,
                reply: SystemReply::Failed { error },
            }) = refused_to_an_app(4, &refused)
            else {
                panic!("expected a failure for {refused:?}");
            };
            assert_eq!(error.kind, SystemErrorKind::PermissionDenied);
        }
    }
}

/// D-Bus calls and matches, against a service on a peer-to-peer connection
/// rather than a bus, so no bus daemon is needed.
mod dbus {
    use std::os::unix::net::UnixStream;
    use std::sync::{Arc, Mutex};

    use domicile_protocol::SystemError;
    use zbus::connection::Builder;
    use zbus::Connection;

    use super::*;

    /// The service the tests call.
    struct Greeter;

    #[zbus::interface(name = "com.domicile_desktop.Test")]
    impl Greeter {
        fn greet(&self, name: &str, times: u32) -> String {
            format!("hello {name}").repeat(times as usize)
        }

        fn fail(&self) -> zbus::fdo::Result<()> {
            Err(zbus::fdo::Error::Failed("on purpose".into()))
        }
    }

    /// The bus itself, which says who has a name.
    struct Names;

    #[zbus::interface(name = "org.freedesktop.DBus")]
    impl Names {
        fn get_name_owner(&self, name: &str) -> String {
            match name {
                "com.domicile_desktop.Test" => ":1.5".into(),
                _ => ":1.6".into(),
            }
        }
    }

    /// Each connection the system opens, by the service's end of it.
    type Services = Arc<Mutex<Vec<Connection>>>;

    /// A system whose buses are each a fresh connection to a [`Greeter`].
    fn connected(home: &Path) -> (System, Receiver<HostMessage>, Services) {
        let services: Services = Arc::default();
        let (told, heard) = channel();
        let system = System::new(home.to_path_buf(), Vec::new(), ours(), move |message| {
            let _ = told.send(message);
        })
        .connecting_with({
            let services = services.clone();
            move |_bus| joined(&services)
        });
        (system, heard, services)
    }

    /// A connection to a service of its own, which `services` keeps.
    fn joined(services: &Services) -> zbus::Result<Connection> {
        let (ours, theirs) = UnixStream::pair()?;
        let serving = std::thread::spawn(move || {
            zbus::block_on(
                Builder::unix_stream(theirs)
                    .server(zbus::Guid::generate())
                    .p2p()
                    .serve_at("/test", Greeter)
                    .serve_at("/org/freedesktop/DBus", Names)
                    .build(),
            )
        });
        let client = zbus::block_on(Builder::unix_stream(ours).p2p().build())?;
        services
            .lock()
            .unwrap()
            .push(serving.join().expect("the service starts")?);
        Ok(client)
    }

    fn call(member: &str, signature: &str, body: &str) -> SystemRequest {
        SystemRequest::DbusCall {
            bus: Bus::Session,
            destination: "com.domicile_desktop.Test".into(),
            path: "/test".into(),
            interface: "com.domicile_desktop.Test".into(),
            member: member.into(),
            signature: signature.into(),
            body: body.into(),
        }
    }

    #[test]
    fn a_call_returns_its_body_as_json() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard, _services) = connected(home.path());

        system.handle(1, call("Greet", "su", r#"["ada", 2]"#));

        assert_eq!(
            reply(&heard, 1),
            SystemReply::Returned {
                signature: "s".into(),
                body: r#"["hello adahello ada"]"#.into(),
            }
        );
    }

    #[test]
    fn a_call_handled_after_waits_for_what_comes_first() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard, _services) = connected(home.path());
        let (go, gone) = channel::<()>();

        system.handle_after(1, call("Greet", "su", r#"["ada", 1]"#), move || {
            let _ = gone.recv();
            Ok(())
        });
        system.handle(2, call("Greet", "su", r#"["bob", 1]"#));
        let overtaken = reply(&heard, 2);
        drop(go);

        assert_eq!(
            (overtaken, reply(&heard, 1)),
            (
                SystemReply::Returned {
                    signature: "s".into(),
                    body: r#"["hello bob"]"#.into(),
                },
                SystemReply::Returned {
                    signature: "s".into(),
                    body: r#"["hello ada"]"#.into(),
                },
            )
        );
    }

    #[test]
    fn a_call_refused_by_what_comes_first_reaches_no_bus() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard, services) = connected(home.path());

        system.handle_after(1, call("Greet", "su", r#"["ada", 1]"#), || {
            Err(SystemError {
                kind: SystemErrorKind::Locked,
                message: "the desktop is locked".into(),
            })
        });

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::Locked);
        assert!(services.lock().unwrap().is_empty());
    }

    #[test]
    fn a_call_after_the_bus_closed_goes_to_the_one_that_replaced_it() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard, services) = connected(home.path());
        system.handle(1, call("Greet", "su", r#"["ada", 1]"#));
        reply(&heard, 1);

        let bus = services.lock().unwrap().remove(0);
        zbus::block_on(bus.close()).expect("the bus closes");

        // A call that is made before the system has heard of it fails.
        let until = Instant::now() + Duration::from_secs(10);
        let returned = (2..).any(|id| {
            assert!(Instant::now() < until, "every call failed");
            system.handle(id, call("Greet", "su", r#"["bob", 1]"#));
            matches!(reply(&heard, id), SystemReply::Returned { .. })
        });
        assert!(returned);
    }

    #[test]
    fn a_method_error_is_named() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard, _services) = connected(home.path());

        system.handle(1, call("Fail", "", "[]"));

        let SystemReply::Failed { error } = reply(&heard, 1) else {
            panic!("expected a failure");
        };
        assert_eq!(error.kind, SystemErrorKind::Dbus);
        assert!(
            error
                .message
                .starts_with("org.freedesktop.DBus.Error.Failed"),
            "{}",
            error.message
        );
    }

    #[test]
    fn a_body_that_does_not_fit_is_refused() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard, _services) = connected(home.path());

        system.handle(1, call("Greet", "su", r#"["ada"]"#));

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::InvalidInput);
    }

    #[test]
    fn a_match_reports_signals_until_it_is_stopped() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard, services) = connected(home.path());

        system.handle(
            1,
            SystemRequest::DbusMatch {
                bus: Bus::Session,
                sender: None,
                path: None,
                interface: Some("com.domicile_desktop.Test".into()),
                member: Some("Pinged".into()),
            },
        );
        assert_eq!(reply(&heard, 1), SystemReply::Started);
        let service = services.lock().unwrap().last().cloned().expect("a service");
        zbus::block_on(service.emit_signal(
            None::<&str>,
            "/test",
            "com.domicile_desktop.Test",
            "Ignored",
            &(),
        ))
        .unwrap();
        zbus::block_on(service.emit_signal(
            None::<&str>,
            "/test",
            "com.domicile_desktop.Test",
            "Pinged",
            &(7u32,),
        ))
        .unwrap();

        let HostMessage::SystemEvent {
            id: 1,
            event:
                SystemEvent::Signal {
                    path,
                    interface,
                    member,
                    signature,
                    body,
                    ..
                },
        } = next(&heard)
        else {
            panic!("expected the signal");
        };
        assert_eq!(
            (path, interface, member, signature, body),
            (
                "/test".into(),
                "com.domicile_desktop.Test".into(),
                "Pinged".into(),
                "u".into(),
                "[7]".into()
            )
        );

        assert_eq!(system.handle(1, SystemRequest::Unwatch), Handled::Done);
        assert_eq!(
            next(&heard),
            HostMessage::SystemEnd {
                id: 1,
                end: SystemEnd::Stopped
            }
        );
    }

    /// What a service sends to the caller of a method alone, as iio-sensor-proxy
    /// does to a client that claimed a sensor.
    fn addressed(service: &Connection, member: &str) {
        let signal = zbus::Message::signal("/test", "com.domicile_desktop.Test", member)
            .sender(":1.5")
            .destination(":1.7")
            .build(&(7u32,))
            .expect("a signal");
        zbus::block_on(service.send(&signal)).expect("it is sent");
    }

    fn pinged(sender: Option<&str>) -> SystemRequest {
        SystemRequest::DbusMatch {
            bus: Bus::Session,
            sender: sender.map(Into::into),
            path: None,
            interface: Some("com.domicile_desktop.Test".into()),
            member: Some("Pinged".into()),
        }
    }

    #[test]
    fn a_match_hears_what_is_sent_to_the_connection_of_the_calls() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard, services) = connected(home.path());
        system.handle(1, pinged(None));
        assert_eq!(reply(&heard, 1), SystemReply::Started);
        system.handle(2, call("Greet", "su", r#"["ada", 1]"#));
        reply(&heard, 2);
        let called = services.lock().unwrap().last().cloned().expect("a service");

        addressed(&called, "Ignored");
        addressed(&called, "Pinged");

        let HostMessage::SystemEvent {
            id: 1,
            event: SystemEvent::Signal { member, body, .. },
        } = next(&heard)
        else {
            panic!("expected the signal");
        };
        assert_eq!((member.as_str(), body.as_str()), ("Pinged", "[7]"));
    }

    /// Any program on the bus can send to a connection.
    #[test]
    fn a_match_hears_only_its_sender_on_the_connection_of_the_calls() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard, services) = connected(home.path());
        system.handle(1, pinged(Some("com.domicile_desktop.Test")));
        system.handle(2, pinged(Some("com.domicile_desktop.Other")));
        assert_eq!(reply(&heard, 1), SystemReply::Started);
        assert_eq!(reply(&heard, 2), SystemReply::Started);
        system.handle(3, call("Greet", "su", r#"["ada", 1]"#));
        reply(&heard, 3);
        let called = services.lock().unwrap().last().cloned().expect("a service");

        addressed(&called, "Pinged");
        addressed(&called, "Pinged");

        for _ in 0..2 {
            assert!(matches!(
                next(&heard),
                HostMessage::SystemEvent { id: 1, .. }
            ));
        }
        assert!(heard.try_recv().is_err());
    }

    #[test]
    fn dropping_the_system_closes_the_connection_of_the_calls() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard, services) = connected(home.path());
        system.handle(1, call("Greet", "su", r#"["ada", 1]"#));
        reply(&heard, 1);
        let called = services.lock().unwrap().last().cloned().expect("a service");

        drop(system);

        let (closed, heard_closed) = channel();
        std::thread::spawn(move || {
            zbus::block_on(called.closed());
            let _ = closed.send(());
        });
        heard_closed
            .recv_timeout(PATIENCE)
            .expect("the calls' connection closes with the system");
    }

    /// The bus restarts under it, as when `dbus` does.
    #[test]
    fn a_match_joins_its_bus_again_after_it_closed() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard, services) = connected(home.path());
        system.handle(
            1,
            SystemRequest::DbusMatch {
                bus: Bus::Session,
                sender: None,
                path: None,
                interface: None,
                member: None,
            },
        );
        assert_eq!(reply(&heard, 1), SystemReply::Started);

        let bus = services.lock().unwrap().remove(0);
        zbus::block_on(bus.close()).expect("the bus closes");

        assert_eq!(
            next(&heard),
            HostMessage::SystemEvent {
                id: 1,
                event: SystemEvent::Missed
            }
        );
        let service = services.lock().unwrap().last().cloned().expect("a service");
        zbus::block_on(service.emit_signal(
            None::<&str>,
            "/test",
            "com.domicile_desktop.Test",
            "Pinged",
            &(),
        ))
        .unwrap();
        assert!(matches!(
            next(&heard),
            HostMessage::SystemEvent {
                id: 1,
                event: SystemEvent::Signal { .. }
            }
        ));
    }

    /// The bus takes a while to come back.
    #[test]
    fn a_match_waits_for_its_bus_and_can_be_stopped_meanwhile() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard, services) = connected(home.path());
        let (tried, tries) = channel();
        let down = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let system = system.connecting_with({
            let (down, services) = (down.clone(), services.clone());
            move |_bus| {
                if down.load(std::sync::atomic::Ordering::Relaxed) {
                    let _ = tried.send(());
                    Err(zbus::Error::Failure("no bus".into()))
                } else {
                    joined(&services)
                }
            }
        });
        system.handle(
            1,
            SystemRequest::DbusMatch {
                bus: Bus::Session,
                sender: None,
                path: None,
                interface: None,
                member: None,
            },
        );
        assert_eq!(reply(&heard, 1), SystemReply::Started);

        down.store(true, std::sync::atomic::Ordering::Relaxed);
        let bus = services.lock().unwrap().remove(0);
        zbus::block_on(bus.close()).expect("the bus closes");
        for _ in 0..2 {
            tries.recv_timeout(PATIENCE).expect("it tries again");
        }

        assert_eq!(system.handle(1, SystemRequest::Unwatch), Handled::Done);
        assert_eq!(
            next(&heard),
            HostMessage::SystemEnd {
                id: 1,
                end: SystemEnd::Stopped
            }
        );
    }

    /// A page that goes away leaves no match listening.
    #[test]
    fn dropping_the_system_closes_its_matches() {
        let home = tempfile::tempdir().unwrap();
        let (system, heard, services) = connected(home.path());
        system.handle(
            1,
            SystemRequest::DbusMatch {
                bus: Bus::Session,
                sender: None,
                path: None,
                interface: None,
                member: None,
            },
        );
        assert_eq!(reply(&heard, 1), SystemReply::Started);
        let service = services.lock().unwrap().last().cloned().expect("a service");

        drop(system);

        let (closed, heard_closed) = channel();
        std::thread::spawn(move || {
            zbus::block_on(service.closed());
            let _ = closed.send(());
        });
        heard_closed
            .recv_timeout(PATIENCE)
            .expect("the match's connection closes with the system");
    }

    #[test]
    fn calls_and_matches_are_actions_to_the_lock() {
        assert_eq!(reach(&call("Greet", "", "[]")), Reach::Acts);
        assert_eq!(
            reach(&SystemRequest::DbusMatch {
                bus: Bus::System,
                sender: None,
                path: None,
                interface: None,
                member: None,
            }),
            Reach::Acts
        );
        assert!(locked_out(1, &call("Greet", "", "[]")).is_some());
    }
}

/// The user's pointer, lent to a page that draws a touchpad.
mod lent_pointer {
    use std::sync::mpsc::Sender;

    use domicile_host::system::PointerLease;
    use domicile_protocol::{Delta, PointerButton, PointerInput, SystemEnd};

    use super::*;

    fn by(dx: f64, dy: f64) -> PointerInput {
        PointerInput::Move {
            dx: Delta::try_from(dx).unwrap(),
            dy: Delta::try_from(dy).unwrap(),
        }
    }

    /// Says on `sent` what it is sent, and on `gone` when it drops, as the
    /// compositor lets go of its buttons.
    struct Lease {
        sent: Sender<Vec<PointerInput>>,
        gone: Sender<()>,
    }

    impl PointerLease for Lease {
        fn send(&self, input: &[PointerInput]) {
            self.sent.send(input.to_vec()).unwrap();
        }
    }

    impl Drop for Lease {
        fn drop(&mut self) {
            // A test that ends with the pointer lent has stopped listening.
            let _ = self.gone.send(());
        }
    }

    struct Lent {
        sent: Receiver<Vec<PointerInput>>,
        gone: Receiver<()>,
    }

    fn lending(system: System) -> (System, Lent) {
        let (sent_one, sent) = channel();
        let (dropped, gone) = channel();
        let system = system.lending_the_pointer_with(move || {
            Ok(Box::new(Lease {
                sent: sent_one.clone(),
                gone: dropped.clone(),
            }))
        });
        (system, Lent { sent, gone })
    }

    #[test]
    fn a_page_moves_and_clicks_the_pointer_until_it_stops() {
        let (system, heard) = system_in(&std::env::temp_dir());
        let (system, lent) = lending(system);

        system.handle(1, SystemRequest::ScreenPointer);
        assert_eq!(reply(&heard, 1), SystemReply::Started);

        let click = [
            by(12.5, -3.0),
            PointerInput::Button {
                button: PointerButton::Left,
                pressed: true,
            },
            PointerInput::Button {
                button: PointerButton::Left,
                pressed: false,
            },
        ];
        assert_eq!(
            system.handle(
                1,
                SystemRequest::ScreenPointerInput {
                    input: click.to_vec()
                }
            ),
            Handled::Done
        );
        assert_eq!(lent.sent.recv().unwrap(), click.to_vec());
        assert!(lent.gone.try_recv().is_err(), "lent while it runs");

        system.handle(1, SystemRequest::Unwatch);

        assert_eq!(
            next(&heard),
            HostMessage::SystemEnd {
                id: 1,
                end: SystemEnd::Stopped,
            }
        );
        lent.gone.recv().unwrap();
    }

    #[test]
    fn a_page_that_goes_away_gives_the_pointer_back() {
        let (system, heard) = system_in(&std::env::temp_dir());
        let (system, lent) = lending(system);
        system.handle(1, SystemRequest::ScreenPointer);
        reply(&heard, 1);

        drop(system);

        lent.gone.recv().unwrap();
    }

    #[test]
    fn input_with_no_pointer_lent_reaches_nothing() {
        let (system, _heard) = system_in(&std::env::temp_dir());
        let (system, lent) = lending(system);

        assert_eq!(
            system.handle(
                1,
                SystemRequest::ScreenPointerInput {
                    input: vec![by(1.0, 1.0)]
                }
            ),
            Handled::NothingRunning
        );
        assert!(lent.sent.try_recv().is_err());
    }

    #[test]
    fn a_desktop_that_lends_no_pointer_says_so() {
        let (system, heard) = system_in(&std::env::temp_dir());

        system.handle(1, SystemRequest::ScreenPointer);

        let SystemReply::Failed { error } = reply(&heard, 1) else {
            panic!("lent a pointer it has not got");
        };
        assert_eq!(error.message, "this desktop lends no pointer");
    }

    /// It clicks whatever is under the pointer, so the lock refuses it and
    /// an app never gets it.
    #[test]
    fn the_pointer_acts_and_is_the_shells_alone() {
        let input = SystemRequest::ScreenPointerInput {
            input: vec![by(1.0, 0.0)],
        };
        assert_eq!(reach(&SystemRequest::ScreenPointer), Reach::Acts);
        assert_eq!(reach(&input), Reach::Acts);
        let Some(HostMessage::SystemReply {
            reply: SystemReply::Failed { error },
            ..
        }) = locked_out(1, &SystemRequest::ScreenPointer)
        else {
            panic!("lent while locked");
        };
        assert_eq!(error.kind, SystemErrorKind::Locked);
        assert_eq!(locked_out(1, &input), None, "dropped, not answered");
        assert!(refused_to_an_app(1, &SystemRequest::ScreenPointer).is_some());
        assert!(refused_to_an_app(1, &input).is_some());
    }
}

/// Virtual monitors a page adds to cast the desk to a TV.
mod virtual_monitors {
    use std::sync::mpsc::Sender;

    use domicile_host::system::{AddedMonitor, MonitorLease, VirtualMonitor};
    use domicile_protocol::{Scale, SystemEnd};

    use super::*;

    fn one_and_a_half() -> Scale {
        Scale::try_from(1.5).unwrap()
    }

    fn a_tv() -> SystemRequest {
        SystemRequest::VirtualMonitor {
            name: "Living Room TV".into(),
            width: 1920,
            height: 1080,
            refresh_mhz: 60_000,
            scale: Scale::ONE,
        }
    }

    /// Says on `gone` when it drops, as the compositor removes the monitor,
    /// and on `resized` each size it is given.
    struct Lease {
        gone: Sender<()>,
        resized: Sender<((u32, u32), u32, Scale)>,
    }

    impl MonitorLease for Lease {
        fn resize(&self, size: (u32, u32), refresh_mhz: u32, scale: Scale) {
            self.resized.send((size, refresh_mhz, scale)).unwrap();
        }
    }

    impl Drop for Lease {
        fn drop(&mut self) {
            // A test that ends with the monitor up has stopped listening.
            let _ = self.gone.send(());
        }
    }

    /// What a system that adds monitors was asked to do.
    struct Asked {
        added: Receiver<VirtualMonitor>,
        gone: Receiver<()>,
        resized: Receiver<((u32, u32), u32, Scale)>,
    }

    /// A system that adds each monitor as `virtual-1`, and what it was asked.
    fn adding(system: System) -> (System, Asked) {
        let (added_one, added) = channel();
        let (removed, gone) = channel();
        let (resized_one, resized) = channel();
        let system = system.adding_virtual_monitors_with(move |wanted| {
            added_one.send(wanted).unwrap();
            Ok(AddedMonitor {
                output: "virtual-1".into(),
                lease: Box::new(Lease {
                    gone: removed.clone(),
                    resized: resized_one.clone(),
                }),
            })
        });
        (
            system,
            Asked {
                added,
                gone,
                resized,
            },
        )
    }

    #[test]
    fn a_page_adds_a_monitor_until_it_stops() {
        let (system, heard) = system_in(&std::env::temp_dir());
        let (system, asked) = adding(system);

        system.handle(1, a_tv());

        assert_eq!(
            reply(&heard, 1),
            SystemReply::VirtualMonitor {
                output: "virtual-1".into()
            }
        );
        assert_eq!(
            asked.added.recv().unwrap(),
            VirtualMonitor {
                name: "Living Room TV".into(),
                size: (1920, 1080),
                refresh_mhz: 60_000,
                scale: Scale::ONE,
            }
        );
        assert!(
            asked.gone.try_recv().is_err(),
            "the monitor stays while it runs"
        );

        system.handle(1, SystemRequest::Unwatch);

        assert_eq!(
            next(&heard),
            HostMessage::SystemEnd {
                id: 1,
                end: SystemEnd::Stopped,
            }
        );
        asked.gone.recv().unwrap();
    }

    #[test]
    fn a_page_adds_a_monitor_at_its_scale() {
        let (system, heard) = system_in(&std::env::temp_dir());
        let (system, asked) = adding(system);

        system.handle(
            1,
            SystemRequest::VirtualMonitor {
                name: "Pane".into(),
                width: 806,
                height: 539,
                refresh_mhz: 60_000,
                scale: one_and_a_half(),
            },
        );
        reply(&heard, 1);

        assert_eq!(asked.added.recv().unwrap().scale, one_and_a_half());
    }

    #[test]
    fn a_monitor_of_no_size_or_past_any_is_refused() {
        let (system, heard) = system_in(&std::env::temp_dir());
        let (system, asked) = adding(system);
        for (width, height, refresh_mhz) in [
            (0, 1080, 60_000),
            (1920, 0, 60_000),
            (1, u32::MAX, 60_000),
            (16_385, 1080, 60_000),
            (1920, 1080, u32::MAX),
        ] {
            system.handle(
                1,
                SystemRequest::VirtualMonitor {
                    name: "Pane".into(),
                    width,
                    height,
                    refresh_mhz,
                    scale: Scale::ONE,
                },
            );
            assert!(matches!(
                reply(&heard, 1),
                SystemReply::Failed { error } if error.kind == SystemErrorKind::InvalidInput
            ));
        }
        assert!(asked.added.try_recv().is_err());

        system.handle(1, a_tv());
        reply(&heard, 1);
        let resize = SystemRequest::ResizeVirtualMonitor {
            width: 0,
            height: 720,
            refresh_mhz: 30_000,
            scale: Scale::ONE,
        };
        assert_eq!(system.handle(1, resize), Handled::Malformed);
        assert!(asked.resized.try_recv().is_err());
    }

    #[test]
    fn a_page_resizes_its_monitor_in_place() {
        let (system, heard) = system_in(&std::env::temp_dir());
        let (system, asked) = adding(system);
        system.handle(1, a_tv());
        reply(&heard, 1);

        assert_eq!(
            system.handle(
                1,
                SystemRequest::ResizeVirtualMonitor {
                    width: 1280,
                    height: 720,
                    refresh_mhz: 30_000,
                    scale: one_and_a_half(),
                },
            ),
            Handled::Done
        );

        assert_eq!(
            asked.resized.recv().unwrap(),
            ((1280, 720), 30_000, one_and_a_half())
        );
        assert!(asked.gone.try_recv().is_err(), "the same monitor stays");
    }

    /// A resize arranges the desk, as `setAppBounds` does, so a monitor
    /// keeps following its pane while the desk is locked.
    #[test]
    fn a_resize_arranges_and_drives_what_is_running() {
        let resize = SystemRequest::ResizeVirtualMonitor {
            width: 1280,
            height: 720,
            refresh_mhz: 30_000,
            scale: Scale::ONE,
        };
        assert_eq!(reach(&resize), Reach::Arranges);
        assert_eq!(locked_out(1, &resize), None);
        assert!(refused_to_an_app(1, &resize).is_some());
    }

    #[test]
    fn a_resize_with_no_monitor_reaches_nothing() {
        let (system, _heard) = system_in(&std::env::temp_dir());
        let (system, asked) = adding(system);

        assert_eq!(
            system.handle(
                1,
                SystemRequest::ResizeVirtualMonitor {
                    width: 1280,
                    height: 720,
                    refresh_mhz: 30_000,
                    scale: Scale::ONE,
                },
            ),
            Handled::NothingRunning
        );
        assert!(asked.resized.try_recv().is_err());
    }

    #[test]
    fn a_page_that_goes_away_takes_its_monitor_with_it() {
        let (system, heard) = system_in(&std::env::temp_dir());
        let (system, asked) = adding(system);
        system.handle(1, a_tv());
        reply(&heard, 1);

        drop(system);

        asked.gone.recv().unwrap();
    }

    #[test]
    fn a_name_with_a_nul_is_refused() {
        // The engine takes the name as a C string.
        let (system, heard) = system_in(&std::env::temp_dir());
        let (system, asked) = adding(system);

        system.handle(
            1,
            SystemRequest::VirtualMonitor {
                name: "TV\0".into(),
                width: 1920,
                height: 1080,
                refresh_mhz: 60_000,
                scale: Scale::ONE,
            },
        );

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::InvalidInput);
        assert!(asked.added.try_recv().is_err());
    }

    #[test]
    fn a_system_that_adds_no_monitors_says_so() {
        let (system, heard) = system_in(&std::env::temp_dir());

        system.handle(1, a_tv());

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::Other);
    }
}

/// Agents a caller asks the user to let in, such as `domicile agent`'s.
mod agents {
    use std::sync::mpsc::Sender;
    use std::sync::{Arc, Mutex};

    use domicile_host::system::{
        AgentChanged, AgentLease, AgentStopped, AgentTold, Agents, AskingAgent, LetIn,
    };
    use domicile_protocol::{
        AgentReach, ConnectedAgent, KnownAgents, RememberedAgent, SystemError, SystemEvent,
    };

    use super::*;

    fn claude() -> SystemRequest {
        SystemRequest::Agent {
            agent: "Claude Code".into(),
            sign_in: None,
            debugging: false,
        }
    }

    /// Says on `did` what the agent did, and on `gone` when it drops, as the
    /// compositor takes it off the shell's list.
    struct Lease {
        did: Sender<String>,
        gone: Sender<()>,
    }

    impl AgentLease for Lease {
        fn did(&self, said: String) {
            self.did.send(said).unwrap();
        }
    }

    impl Drop for Lease {
        fn drop(&mut self) {
            let _ = self.gone.send(());
        }
    }

    type Answer = Box<dyn Fn() -> Result<AgentReach, SystemError> + Send + Sync>;

    /// Agents whose user answers each with `answer`, telling the test what
    /// it hears.
    struct Door {
        answer: Answer,
        named: Sender<String>,
        did: Sender<String>,
        gone: Sender<()>,
        stop: Arc<Mutex<Option<AgentStopped>>>,
        change: Arc<Mutex<Option<AgentChanged>>>,
        stopped: Sender<u32>,
        forgot: Sender<String>,
    }

    impl Agents for Door {
        fn let_in(
            &self,
            agent: AskingAgent,
            debugging: bool,
            told: AgentTold,
        ) -> Result<LetIn, SystemError> {
            let agent = if debugging {
                format!("{}, debugging", agent.name)
            } else {
                agent.name
            };
            self.named.send(agent).unwrap();
            *self.stop.lock().unwrap() = Some(told.stopped);
            *self.change.lock().unwrap() = Some(told.changed);
            Ok(LetIn {
                reach: (self.answer)()?,
                session: 7,
                lease: Box::new(Lease {
                    did: self.did.clone(),
                    gone: self.gone.clone(),
                }),
            })
        }

        fn known(&self) -> KnownAgents {
            KnownAgents {
                connected: vec![ConnectedAgent {
                    session: 4,
                    agent: "Claude Code".into(),
                    reach: AgentReach::Desk,
                }],
                remembered: vec![RememberedAgent {
                    agent: "Codex".into(),
                    last_used_ms: 9,
                }],
            }
        }

        fn stop(&self, session: u32) -> Result<(), SystemError> {
            self.stopped.send(session).unwrap();
            Ok(())
        }

        fn forget(&self, agent: &str) -> Result<(), SystemError> {
            self.forgot.send(agent.into()).unwrap();
            Ok(())
        }
    }

    /// What a system that lets agents in heard, and the user's stop and
    /// change.
    struct Asked {
        named: Receiver<String>,
        did: Receiver<String>,
        gone: Receiver<()>,
        stop: Arc<Mutex<Option<AgentStopped>>>,
        change: Arc<Mutex<Option<AgentChanged>>>,
        stopped: Receiver<u32>,
        forgot: Receiver<String>,
    }

    /// A system whose user answers each agent with `answer`.
    fn letting(
        system: System,
        answer: impl Fn() -> Result<AgentReach, SystemError> + Send + Sync + 'static,
    ) -> (System, Asked) {
        let (named_one, named) = channel();
        let (did_one, did) = channel();
        let (gone_one, gone) = channel();
        let (stopped_one, stopped) = channel();
        let (forgot_one, forgot) = channel();
        let stop = Arc::new(Mutex::new(None));
        let change = Arc::new(Mutex::new(None));
        let system = system.letting_agents_in(Door {
            answer: Box::new(answer),
            named: named_one,
            did: did_one,
            gone: gone_one,
            stop: stop.clone(),
            change: change.clone(),
            stopped: stopped_one,
            forgot: forgot_one,
        });
        (
            system,
            Asked {
                named,
                did,
                gone,
                stop,
                change,
                stopped,
                forgot,
            },
        )
    }

    #[test]
    fn a_script_asks_to_come_in_debugging() {
        let (system, _heard) = system_in(&std::env::temp_dir());
        let (system, asked) = letting(system, || Ok(AgentReach::Desk));

        system.handle(
            1,
            SystemRequest::Agent {
                agent: "Playwright".into(),
                sign_in: None,
                debugging: true,
            },
        );

        assert_eq!(asked.named.recv().unwrap(), "Playwright, debugging");
    }

    #[test]
    fn an_agent_let_in_lists_what_it_did_until_its_caller_lets_go() {
        let (system, heard) = system_in(&std::env::temp_dir());
        let (system, asked) = letting(system, || Ok(AgentReach::Desk));

        system.handle(1, claude());

        assert_eq!(
            reply(&heard, 1),
            SystemReply::Agent {
                reach: AgentReach::Desk,
                session: 7
            }
        );
        assert_eq!(asked.named.recv().unwrap(), "Claude Code");
        assert_eq!(
            system.handle(
                1,
                SystemRequest::AgentDid {
                    said: "Clicked".into()
                }
            ),
            Handled::Done
        );
        assert_eq!(asked.did.recv().unwrap(), "Clicked");

        system.handle(1, SystemRequest::Unwatch);

        assert_eq!(
            next(&heard),
            HostMessage::SystemEnd {
                id: 1,
                end: SystemEnd::Stopped,
            }
        );
        asked.gone.recv().unwrap();
    }

    #[test]
    fn the_shell_stopping_an_agent_ends_its_call() {
        let (system, heard) = system_in(&std::env::temp_dir());
        let (system, asked) = letting(system, || Ok(AgentReach::Desk));
        system.handle(1, claude());
        reply(&heard, 1);

        let stop = asked.stop.lock().unwrap().take().unwrap();
        stop();

        assert_eq!(
            next(&heard),
            HostMessage::SystemEnd {
                id: 1,
                end: SystemEnd::Stopped,
            }
        );
        asked.gone.recv().unwrap();
        assert_eq!(
            system.handle(
                1,
                SystemRequest::AgentDid {
                    said: "late".into()
                }
            ),
            Handled::NothingRunning
        );
    }

    #[test]
    fn an_agent_the_user_cancels_fails_its_call() {
        let (system, heard) = system_in(&std::env::temp_dir());
        let (system, _asked) = letting(system, || {
            Err(SystemError {
                kind: SystemErrorKind::Canceled,
                message: "canceled".into(),
            })
        });

        system.handle(1, claude());

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::Canceled);
    }

    #[test]
    fn a_system_that_lets_no_agents_in_says_so() {
        let (system, heard) = system_in(&std::env::temp_dir());

        system.handle(1, claude());

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::Other);
    }

    #[test]
    fn an_agent_acts_and_is_refused_to_apps_and_while_locked() {
        assert_eq!(reach(&claude()), Reach::Acts);
        assert!(locked_out(1, &claude()).is_some());
        assert!(refused_to_an_app(1, &claude()).is_some());
        let did = SystemRequest::AgentDid { said: "x".into() };
        assert_eq!(locked_out(1, &did), None);
        assert!(refused_to_an_app(1, &did).is_some());
    }

    #[test]
    fn the_user_changing_an_agent_tells_its_caller() {
        let (system, heard) = system_in(&std::env::temp_dir());
        let (system, asked) = letting(system, || Ok(AgentReach::Desk));
        system.handle(1, claude());
        reply(&heard, 1);
        let windows = AgentReach::Windows { windows: vec![] };

        (asked.change.lock().unwrap().as_ref().unwrap())(windows.clone());

        assert_eq!(
            next(&heard),
            HostMessage::SystemEvent {
                id: 1,
                event: SystemEvent::AgentReach { reach: windows },
            }
        );
    }

    #[test]
    fn a_change_after_the_caller_let_go_tells_nobody() {
        let (system, heard) = system_in(&std::env::temp_dir());
        let (system, asked) = letting(system, || Ok(AgentReach::Desk));
        system.handle(1, claude());
        reply(&heard, 1);
        system.handle(1, SystemRequest::Unwatch);
        next(&heard);

        (asked.change.lock().unwrap().as_ref().unwrap())(AgentReach::Desk);

        assert!(heard.try_recv().is_err());
    }

    #[test]
    fn the_agents_are_listed_stopped_and_forgotten() {
        let (system, heard) = system_in(&std::env::temp_dir());
        let (system, asked) = letting(system, || Ok(AgentReach::Desk));

        system.handle(1, SystemRequest::Agents);
        let SystemReply::Agents(known) = reply(&heard, 1) else {
            panic!("the agents are listed");
        };
        assert_eq!(known.connected[0].session, 4);
        assert_eq!(known.remembered[0].agent, "Codex");

        system.handle(2, SystemRequest::StopAgent { session: 4 });
        assert_eq!(reply(&heard, 2), SystemReply::Set);
        assert_eq!(asked.stopped.recv().unwrap(), 4);

        system.handle(
            3,
            SystemRequest::ForgetAgent {
                agent: "Codex".into(),
            },
        );
        assert_eq!(reply(&heard, 3), SystemReply::Set);
        assert_eq!(asked.forgot.recv().unwrap(), "Codex");
    }

    #[test]
    fn a_system_that_lets_no_agents_in_knows_none() {
        let (system, heard) = system_in(&std::env::temp_dir());

        system.handle(1, SystemRequest::Agents);

        assert_eq!(
            reply(&heard, 1),
            SystemReply::Agents(KnownAgents::default())
        );
    }

    #[test]
    fn managing_agents_is_refused_to_apps_and_while_locked() {
        for request in [
            SystemRequest::Agents,
            SystemRequest::StopAgent { session: 1 },
            SystemRequest::ForgetAgent { agent: "x".into() },
        ] {
            assert!(locked_out(1, &request).is_some(), "{request:?}");
            assert!(refused_to_an_app(1, &request).is_some(), "{request:?}");
        }
        assert_eq!(
            reach(&SystemRequest::StopAgent { session: 1 }),
            Reach::Stops
        );
    }
}

/// The applications the desk lists, and which open a file, from the XDG
/// directories of the environment its processes start in.
mod desk_apps {
    use super::*;

    use domicile_host::app_origins::{kept_root, origin};
    use domicile_host::data_url::data_url;
    use domicile_protocol::{AppName, FoundIcon, InstalledApp, Opener};

    fn entry(name: &str, exec: &str, extra: &str) -> String {
        format!("[Desktop Entry]\nType=Application\nName={name}\nExec={exec}\n{extra}")
    }

    /// A desk whose data home holds `files`, its system data directory
    /// nothing, and whose config names `terminal`.
    fn desk(
        files: &[(&str, &str)],
        terminal: Option<&str>,
    ) -> (tempfile::TempDir, System, Receiver<HostMessage>) {
        let home = tempfile::tempdir().unwrap();
        for (path, text) in files {
            let at = home.path().join(path);
            std::fs::create_dir_all(at.parent().unwrap()).unwrap();
            std::fs::write(at, text).unwrap();
        }
        let under = |dir: &str| Some(home.path().join(dir).into_os_string());
        let (told, heard) = channel();
        let system = System::new(
            home.path().to_path_buf(),
            vec![
                ("XDG_DATA_HOME".into(), under("data")),
                ("XDG_DATA_DIRS".into(), under("system")),
                ("XDG_CONFIG_HOME".into(), under("config")),
                ("XDG_CONFIG_DIRS".into(), under("system-config")),
                ("XDG_STATE_HOME".into(), under("state")),
                ("DOMICILE_TERMINAL".into(), terminal.map(Into::into)),
            ],
            ours(),
            move |message| {
                let _ = told.send(message);
            },
        );
        (home, system, heard)
    }

    fn words(argv: &[&str]) -> Vec<String> {
        argv.iter().map(|word| word.to_string()).collect()
    }

    #[test]
    fn the_desk_lists_each_application_with_its_command() {
        let (_home, system, heard) = desk(
            &[
                (
                    "data/applications/editor.desktop",
                    &entry("Editor", "editor %F", "GenericName=Text Editor\nKeywords=text;notes;\nMimeType=text/plain;\nIcon=editor\n"),
                ),
                ("data/applications/vim.desktop", &entry("Vim", "vim %F", "Terminal=true\n")),
                ("data/applications/broken.desktop", &entry("Broken", "\"broken", "")),
            ],
            Some(r#"["kitty","--"]"#),
        );

        system.handle(1, SystemRequest::Apps);

        assert_eq!(
            reply(&heard, 1),
            SystemReply::Apps {
                apps: vec![
                    InstalledApp {
                        id: "editor.desktop".into(),
                        name: "Editor".into(),
                        generic_name: Some("Text Editor".into()),
                        keywords: words(&["text", "notes"]),
                        comment: None,
                        icon: Some("editor".into()),
                        preview: None,
                        window_class: None,
                        mime_types: words(&["text/plain"]),
                        terminal: false,
                        no_display: false,
                        command: words(&["editor"]),
                        origin: None,
                    },
                    InstalledApp {
                        id: "vim.desktop".into(),
                        name: "Vim".into(),
                        generic_name: None,
                        keywords: Vec::new(),
                        comment: None,
                        icon: None,
                        preview: None,
                        window_class: None,
                        mime_types: Vec::new(),
                        terminal: true,
                        no_display: false,
                        command: words(&["kitty", "--", "vim"]),
                        origin: None,
                    },
                ]
            }
        );
    }

    #[test]
    fn a_terminal_application_is_not_listed_on_a_desk_with_no_terminal() {
        let (_home, system, heard) = desk(
            &[(
                "data/applications/vim.desktop",
                &entry("Vim", "vim", "Terminal=true\n"),
            )],
            None,
        );

        system.handle(1, SystemRequest::Apps);

        assert_eq!(reply(&heard, 1), SystemReply::Apps { apps: Vec::new() });
    }

    /// The shell grants permissions to an app module by its origin, which it
    /// cannot work out from the command alone.
    #[test]
    fn an_app_module_is_listed_with_its_origin() {
        let (home, system, heard) = desk(&[("notes/notes.js", "")], None);
        let module = home.path().join("notes/notes.js");
        let applications = home.path().join("data/applications");
        std::fs::create_dir_all(&applications).unwrap();
        for (file, name, exec) in [
            (
                "notes.desktop",
                "Notes",
                format!("/bin/domicile open --app {}", module.display()),
            ),
            (
                "scanner.desktop",
                "Scanner",
                "/bin/domicile open --app domicile://scanner/".into(),
            ),
            ("editor.desktop", "Editor", "editor".into()),
        ] {
            std::fs::write(applications.join(file), entry(name, &exec, "")).unwrap();
        }

        system.handle(1, SystemRequest::Apps);

        let SystemReply::Apps { apps } = reply(&heard, 1) else {
            panic!("expected apps");
        };
        let state = home.path().join("state/domicile");
        assert_eq!(
            apps.into_iter()
                .map(|app| (app.id, app.origin))
                .collect::<Vec<_>>(),
            vec![
                ("editor.desktop".to_string(), None),
                (
                    "notes.desktop".to_string(),
                    Some(origin(&home.path().canonicalize().unwrap().join("notes"))),
                ),
                (
                    "scanner.desktop".to_string(),
                    Some(origin(&kept_root(&state, "scanner"))),
                ),
            ]
        );
    }

    #[test]
    fn a_file_is_opened_by_its_default_then_the_rest() {
        let (home, system, heard) = desk(
            &[
                (
                    "data/applications/editor.desktop",
                    &entry("Editor", "editor %f", "MimeType=text/plain;\n"),
                ),
                (
                    "data/applications/notes.desktop",
                    &entry("Notes", "notes", "MimeType=text/plain;\n"),
                ),
                ("data/mime/globs2", "50:text/plain:*.txt\n"),
                (
                    "config/mimeapps.list",
                    "[Default Applications]\ntext/plain=notes.desktop\n",
                ),
                ("a.txt", ""),
            ],
            None,
        );
        let file = home.path().join("a.txt").to_string_lossy().into_owned();

        system.handle(
            1,
            SystemRequest::Openers {
                path: "a.txt".into(),
            },
        );

        let SystemReply::Openers {
            content_type,
            openers,
        } = reply(&heard, 1)
        else {
            panic!("expected openers");
        };
        assert_eq!(content_type, "text/plain");
        assert_eq!(
            openers
                .into_iter()
                .map(|Opener { app, command }| (app.id, command))
                .collect::<Vec<_>>(),
            [
                (
                    "notes.desktop".to_string(),
                    vec!["notes".to_string(), file.clone()]
                ),
                (
                    "editor.desktop".to_string(),
                    vec!["editor".to_string(), file]
                ),
            ]
        );
        system.handle(
            2,
            SystemRequest::DefaultApps {
                content_type: "text/plain".into(),
            },
        );
        assert_eq!(
            reply(&heard, 2),
            SystemReply::DefaultApps {
                ids: words(&["notes.desktop"])
            }
        );
    }

    #[test]
    fn a_missing_file_has_no_openers() {
        let (_home, system, heard) = desk(&[], None);

        system.handle(
            1,
            SystemRequest::Openers {
                path: "missing.txt".into(),
            },
        );

        assert_eq!(failure(reply(&heard, 1)), SystemErrorKind::NotFound);
    }

    #[test]
    fn the_desks_applications_are_closed_to_a_locked_desk_and_to_an_app() {
        for request in [
            SystemRequest::Apps,
            SystemRequest::Openers { path: "a".into() },
            SystemRequest::DefaultApps {
                content_type: "text/plain".into(),
            },
            SystemRequest::AppNames { ids: Vec::new() },
            SystemRequest::Icons {
                names: Vec::new(),
                contexts: Vec::new(),
                size: 48,
                theme: None,
            },
            SystemRequest::DeskTerminal,
        ] {
            assert!(locked_out(1, &request).is_some(), "{request:?}");
            assert!(refused_to_an_app(1, &request).is_some(), "{request:?}");
            assert_eq!(reach(&request), Reach::Acts, "{request:?}");
        }
    }
    #[test]
    fn an_application_is_named_by_its_entry_or_by_its_id() {
        let (_home, system, heard) = desk(
            &[(
                "data/applications/org.gnome.Nautilus.desktop",
                &entry("Files", "nautilus", "Icon=org.gnome.Nautilus\n"),
            )],
            None,
        );

        system.handle(
            1,
            SystemRequest::AppNames {
                ids: words(&["org.gnome.Nautilus", "com.example.my-tool"]),
            },
        );

        assert_eq!(
            reply(&heard, 1),
            SystemReply::AppNames {
                apps: vec![
                    AppName {
                        id: "org.gnome.Nautilus".into(),
                        name: "Files".into(),
                        icon: "org.gnome.Nautilus".into(),
                    },
                    AppName {
                        id: "com.example.my-tool".into(),
                        name: "My tool".into(),
                        icon: "com.example.my-tool".into(),
                    },
                ]
            }
        );
    }

    #[test]
    fn icons_are_found_in_the_theme_asked_for_and_the_missing_left_out() {
        let (_home, system, heard) = desk(
            &[
                (
                    "data/icons/Papirus/index.theme",
                    "[Icon Theme]\nDirectories=48x48/apps\n[48x48/apps]\nSize=48\nContext=Applications\n",
                ),
                ("data/icons/Papirus/48x48/apps/editor.png", "themed"),
                ("system/icons/hicolor/48x48/apps/editor.png", "hicolor"),
            ],
            None,
        );

        system.handle(
            1,
            SystemRequest::Icons {
                names: words(&["editor", "missing", "editor"]),
                contexts: words(&["apps"]),
                size: 48,
                theme: Some("Papirus".into()),
            },
        );

        assert_eq!(
            reply(&heard, 1),
            SystemReply::Icons {
                icons: vec![FoundIcon {
                    name: "editor".into(),
                    url: data_url("image/png", b"themed"),
                    symbolic: false,
                }]
            }
        );
    }

    #[test]
    fn the_desks_terminal_is_the_one_its_config_names() {
        for (terminal, argv) in [
            (Some(r#"["kitty","--"]"#), Some(words(&["kitty", "--"]))),
            (None, None),
        ] {
            let (_home, system, heard) = desk(&[], terminal);

            system.handle(1, SystemRequest::DeskTerminal);

            assert_eq!(reply(&heard, 1), SystemReply::DeskTerminal { argv });
        }
    }
}
