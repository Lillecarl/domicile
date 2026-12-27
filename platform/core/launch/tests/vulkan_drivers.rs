//! Picking the Vulkan drivers the engine skips on a tty, from a fake
//! `/sys/class/drm`. How the cards are read is `egl_vendor.rs`'s to test.

use std::os::unix::fs::symlink;
use std::path::Path;

use domicile_launch::vulkan_drivers::skipped;

/// Adds a card driven by `driver` to `drm`, with one connector.
fn card(drm: &Path, name: &str, driver: &str, status: &str) {
    let device = drm.join(name).join("device");
    std::fs::create_dir_all(&device).expect("a card");
    symlink(
        format!("/sys/bus/pci/drivers/{driver}"),
        device.join("driver"),
    )
    .expect("a driver link");
    let connector = drm.join(format!("{name}-DP-1"));
    std::fs::create_dir(&connector).expect("a connector");
    std::fs::write(connector.join("status"), format!("{status}\n")).expect("its status");
}

/// A laptop whose monitor is on its Intel card, or on its NVIDIA one.
fn laptop(monitor_on_nvidia: bool) -> tempfile::TempDir {
    let drm = tempfile::tempdir().expect("a directory of cards");
    let [intels, nvidias] = match monitor_on_nvidia {
        true => ["disconnected", "connected"],
        false => ["connected", "disconnected"],
    };
    card(drm.path(), "card0", "nvidia", nvidias);
    card(drm.path(), "card1", "i915", intels);
    drm
}

#[test]
fn a_laptop_whose_monitor_is_off_its_nvidia_card_skips_nvidias_driver() {
    let laptop = laptop(false);

    let skips = skipped(None, laptop.path()).expect("the cards are listed");
    assert_eq!(skips, Some("*nvidia*"));
}

#[test]
fn a_monitor_on_the_nvidia_card_keeps_its_driver() {
    let laptop = laptop(true);

    let skips = skipped(None, laptop.path()).expect("the cards are listed");
    assert_eq!(skips, None);
}

#[test]
fn the_users_own_drivers_decide() {
    let laptop = laptop(false);
    let skips = |named| skipped(Some(named), laptop.path()).expect("the cards are listed");

    assert_eq!(skips("*intel*"), None);
    assert_eq!(skips(""), Some("*nvidia*"), "empty counts as unset");
}
