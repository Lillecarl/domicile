//! The module `domicile open --app` is given, as the engine serves it: the
//! directory it is in and its name there. See
//! `docs/architecture/APP-MODULES.md`.

use std::os::unix::fs::symlink;
use std::path::Path;

pub use domicile_host::app_origins::{app_entry, AppEntry};
use domicile_host::app_origins::kept_root;

/// `entry`, of Domicile's own app `name`, at a root that stays the same when an
/// update installs the app elsewhere, as every one does with Nix: a link in
/// `state`, Domicile's state directory.
///
/// The engine names the app's origin after its root, so without it an update
/// loses what the app stored, such as the Scanner's unsaved pages.
pub fn at_a_kept_address(entry: AppEntry, name: &str, state: &Path) -> Result<AppEntry, String> {
    let link = kept_root(state, name);
    let links = link.parent().expect("a kept root is in a directory");
    if !std::fs::read_link(&link).is_ok_and(|to| to == entry.root) {
        // Made beside it and renamed over it, so an open window's files are
        // always there.
        let beside = links.join(format!(".{name}.{}", std::process::id()));
        std::fs::create_dir_all(links)
            .and_then(|()| symlink(&entry.root, &beside))
            .and_then(|()| std::fs::rename(&beside, &link))
            .map_err(|why| format!("cannot link {}: {why}", link.display()))?;
    }
    Ok(AppEntry {
        root: link,
        ..entry
    })
}
