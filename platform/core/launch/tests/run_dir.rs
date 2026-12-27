//! Tests for a desktop run's directory.

use domicile_launch::run_dir::RunDir;

#[test]
fn a_run_takes_its_directory_with_it() {
    // A kiosk's login outlives every desk, so a run that left its directory
    // behind would pile them up until reboot.
    let base = tempfile::tempdir().expect("a temp dir");
    let run = RunDir::create_in(base.path(), 4242).expect("the run's directory");
    let path = run.to_path_buf();
    assert_eq!(path, base.path().join("domicile-4242"));
    std::fs::write(run.join("session.json"), "{}").expect("a session document");

    drop(run);

    assert!(!path.exists());
}

#[test]
fn a_directory_already_gone_is_no_error() {
    let base = tempfile::tempdir().expect("a temp dir");
    let run = RunDir::create_in(base.path(), 4243).expect("the run's directory");
    std::fs::remove_dir(&*run).expect("removed early");

    drop(run);
}
