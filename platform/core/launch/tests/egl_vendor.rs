//! Picking the EGL vendor a desktop on a tty draws with, from fake
//! `/sys/class/drm` and vendor directories.

use std::os::unix::fs::symlink;
use std::path::PathBuf;

use domicile_launch::egl_vendor::picked;

/// A machine's cards and EGL vendors.
struct Machine(tempfile::TempDir);

impl Machine {
    /// One whose vendors are NVIDIA's and Mesa's, as distributions name them.
    fn new() -> Machine {
        let machine = Machine(tempfile::tempdir().expect("a directory"));
        std::fs::create_dir(machine.drm()).expect("a directory of cards");
        machine.vendor("usr/10_nvidia.json");
        machine.vendor("usr/50_mesa.json");
        machine
    }

    fn drm(&self) -> PathBuf {
        self.0.path().join("drm")
    }

    /// Adds a card driven by `driver`, with one connector.
    fn card(&self, name: &str, driver: &str, status: &str) -> &Machine {
        let device = self.drm().join(name).join("device");
        std::fs::create_dir_all(&device).expect("a card");
        symlink(
            format!("/sys/bus/pci/drivers/{driver}"),
            device.join("driver"),
        )
        .expect("a driver link");
        let connector = self.drm().join(format!("{name}-DP-1"));
        std::fs::create_dir(&connector).expect("a connector");
        std::fs::write(connector.join("status"), format!("{status}\n")).expect("its status");
        self
    }

    /// Makes `name` the card the machine booted on.
    fn booted_on(&self, name: &str) {
        std::fs::write(self.drm().join(name).join("device/boot_vga"), "1\n").expect("written");
    }

    fn vendor(&self, manifest: &str) -> PathBuf {
        let manifest = self.0.path().join(manifest);
        std::fs::create_dir_all(manifest.parent().expect("in a directory")).expect("made");
        std::fs::write(&manifest, "{}").expect("a manifest");
        manifest
    }

    /// The vendor picked with `etc`, then `usr`, to find manifests in.
    fn picks(&self) -> Option<PathBuf> {
        let [etc, usr] = ["etc", "usr"].map(|dir| self.0.path().join(dir).display().to_string());
        picked(None, Some(&format!("{etc}:{usr}")), &self.drm()).expect("the cards are listed")
    }

    fn mesa(&self) -> Option<PathBuf> {
        Some(self.0.path().join("usr/50_mesa.json"))
    }
}

#[test]
fn a_laptop_whose_monitors_are_off_its_nvidia_card_draws_with_mesa() {
    for driver in ["i915", "xe", "amdgpu"] {
        let laptop = Machine::new();
        laptop
            .card("card0", "nvidia", "disconnected")
            .card("card1", driver, "connected");

        assert_eq!(laptop.picks(), laptop.mesa(), "{driver}");
    }
}

#[test]
fn a_monitor_on_the_nvidia_card_leaves_the_pick_to_libglvnd() {
    let laptop = Machine::new();
    laptop
        .card("card0", "nvidia", "connected")
        .card("card1", "i915", "connected");

    assert_eq!(laptop.picks(), None);
}

#[test]
fn one_card_leaves_the_pick_to_libglvnd() {
    for driver in ["nvidia", "i915", "amdgpu"] {
        let machine = Machine::new();
        machine.card("card0", driver, "connected");

        assert_eq!(machine.picks(), None, "{driver}");
    }
}

/// A DisplayLink dock or vkms beside an NVIDIA card: only NVIDIA's can draw.
#[test]
fn monitors_on_a_card_that_cannot_draw_leave_the_pick_to_libglvnd() {
    for driver in ["evdi", "vkms"] {
        let machine = Machine::new();
        machine
            .card("card0", driver, "connected")
            .card("card1", "nvidia", "disconnected");

        assert_eq!(machine.picks(), None, "{driver}");
    }
}

#[test]
fn with_no_monitor_yet_the_card_the_machine_booted_on_decides() {
    let laptop = Machine::new();
    laptop
        .card("card0", "nvidia", "disconnected")
        .card("card1", "i915", "disconnected");
    assert_eq!(laptop.picks(), None);

    laptop.booted_on("card1");
    assert_eq!(laptop.picks(), laptop.mesa());
}

/// libglvnd asks every vendor of one directory before the next's, whatever
/// their names.
#[test]
fn vendors_are_asked_directory_by_directory() {
    let laptop = Machine::new();
    laptop
        .card("card0", "nvidia", "disconnected")
        .card("card1", "i915", "connected");
    let first = laptop.vendor("etc/60_mesa.json");
    assert_eq!(laptop.picks(), None, "Mesa's is asked first already");

    std::fs::remove_file(first).expect("removed");
    laptop.vendor("etc/90_nvidia.json");
    std::fs::remove_file(laptop.0.path().join("usr/10_nvidia.json")).expect("removed");
    assert_eq!(laptop.picks(), laptop.mesa());
}

#[test]
fn the_users_own_vendor_decides() {
    let laptop = Machine::new();
    laptop
        .card("card0", "nvidia", "disconnected")
        .card("card1", "i915", "connected");
    let usr = laptop.0.path().join("usr").display().to_string();
    let picked = |named| picked(Some(named), Some(&usr), &laptop.drm()).expect("listed");

    assert_eq!(picked("/users.json"), None);
    assert_eq!(picked(""), laptop.mesa(), "empty counts as unset");
}

#[test]
fn cards_that_cannot_be_listed_are_an_error_unless_there_are_none() {
    let directory = tempfile::tempdir().expect("a directory");
    let file = directory.path().join("file");
    std::fs::write(&file, "").expect("a file");

    assert!(picked(None, None, &file).is_err());
    let missing = picked(None, None, &directory.path().join("missing"));
    assert_eq!(missing.expect("a kernel with no DRM"), None);
}
