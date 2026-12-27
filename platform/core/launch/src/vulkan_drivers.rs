//! Which Vulkan drivers the engine may load on a laptop with two graphics
//! cards.
//!
//! Chromium's GPU process asks every Vulkan driver for its cards two minutes
//! after it starts. When the monitors are off the NVIDIA card, NVIDIA's driver
//! fails that and drops the thread's current EGL context, which crashes the GPU
//! process. The launcher then has the Vulkan loader skip that driver, for the
//! engine alone: [`crate::spawn::skip_the_vulkan_drivers`].
//!
//! It skips by name rather than list the others in `VK_DRIVER_FILES`: that
//! overrides the `VK_ICD_FILENAMES` ANGLE sets to draw with SwiftShader, and
//! would have to find every directory the loader looks in.

use std::io;
use std::path::Path;

use crate::egl_vendor::monitors_are_beside_nvidia;

/// The Vulkan loader's variable that names the drivers it skips, by their
/// manifests' file names. The user's own value decides.
pub const VARIABLE: &str = "VK_LOADER_DRIVERS_DISABLE";

/// NVIDIA's own driver, `nvidia_icd.json` or `nvidia_icd.x86_64.json`. Mesa's
/// for the same cards is `nouveau_icd`.
const NVIDIA: &str = "*nvidia*";

/// The drivers for the engine to skip: NVIDIA's, when the monitors are on a
/// card beside its own.
///
/// `named` is [`VARIABLE`]'s value, where empty counts as unset.
/// `sys_class_drm` is `/sys/class/drm`.
pub fn skipped(named: Option<&str>, sys_class_drm: &Path) -> io::Result<Option<&'static str>> {
    if named.is_some_and(|value| !value.is_empty()) {
        return Ok(None);
    }
    Ok(monitors_are_beside_nvidia(sys_class_drm)?.then_some(NVIDIA))
}
