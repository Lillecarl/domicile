//! The process's own environment, as `domicile` and the helpers it calls ask
//! it: [`process_env`].

/// A variable's value, `None` when it is unset or not UTF-8.
///
/// Only the variables named here, and the XDG ones
/// [`domicile_xdg::base_dirs::process_env`] reads, can be read through it,
/// each by name, so the security gate sees every variable it hands out
/// (docs/PACKAGE-POLICY.md). A helper that asks for another is a bug, and
/// panics.
pub fn process_env(name: &str) -> Option<String> {
    let value = match name {
        // Where a development build's parts are (components.rs).
        "DOMICILE_APP_MODULES" => std::env::var("DOMICILE_APP_MODULES"),
        "DOMICILE_BUILDER" => std::env::var("DOMICILE_BUILDER"),
        "DOMICILE_COMPOSITOR" => std::env::var("DOMICILE_COMPOSITOR"),
        "DOMICILE_ELECTRON_HOST" => std::env::var("DOMICILE_ELECTRON_HOST"),
        "DOMICILE_ENGINE" => std::env::var("DOMICILE_ENGINE"),
        "DOMICILE_PERFETTO" => std::env::var("DOMICILE_PERFETTO"),
        "DOMICILE_SHELLS" => std::env::var("DOMICILE_SHELLS"),
        // How the desktop starts.
        "DOMICILE_ENGINE_ARGS" => std::env::var("DOMICILE_ENGINE_ARGS"),
        "DOMICILE_PAGE" => std::env::var("DOMICILE_PAGE"),
        // software_compositing::VARIABLE, which a test below holds to this name.
        "DOMICILE_SOFTWARE_COMPOSITING" => std::env::var("DOMICILE_SOFTWARE_COMPOSITING"),
        // Which display the desktop runs on.
        "DISPLAY" => std::env::var("DISPLAY"),
        "OZONE" => std::env::var("OZONE"),
        "WAYLAND_DISPLAY" => std::env::var("WAYLAND_DISPLAY"),
        "XDG_RUNTIME_DIR" => std::env::var("XDG_RUNTIME_DIR"),
        "XDG_VTNR" => std::env::var("XDG_VTNR"),
        // Whether to color output (paint.rs).
        "NO_COLOR" => std::env::var("NO_COLOR"),
        "TERM" => std::env::var("TERM"),
        // What a service inherits (spawn.rs).
        "LD_LIBRARY_PATH" => std::env::var("LD_LIBRARY_PATH"),
        "PATH" => std::env::var("PATH"),
        "RUST_LOG" => std::env::var("RUST_LOG"),
        // egl_vendor::VARIABLE and DIRS_VARIABLE, which a test below holds to
        // these names.
        "__EGL_VENDOR_LIBRARY_DIRS" => std::env::var("__EGL_VENDOR_LIBRARY_DIRS"),
        "__EGL_VENDOR_LIBRARY_FILENAMES" => std::env::var("__EGL_VENDOR_LIBRARY_FILENAMES"),
        // vulkan_drivers::VARIABLE, which a test below holds to this name.
        "VK_LOADER_DRIVERS_DISABLE" => std::env::var("VK_LOADER_DRIVERS_DISABLE"),
        other => return domicile_xdg::base_dirs::process_env(other),
    };
    value.ok()
}

#[cfg(test)]
mod tests {
    use super::process_env;

    #[test]
    fn reads_the_software_compositing_switch_by_its_name() {
        assert_eq!(
            crate::software_compositing::VARIABLE,
            "DOMICILE_SOFTWARE_COMPOSITING"
        );
        let _ = process_env(crate::software_compositing::VARIABLE);
    }

    #[test]
    fn reads_the_egl_vendor_variables_by_their_names() {
        assert_eq!(
            crate::egl_vendor::VARIABLE,
            "__EGL_VENDOR_LIBRARY_FILENAMES"
        );
        assert_eq!(
            crate::egl_vendor::DIRS_VARIABLE,
            "__EGL_VENDOR_LIBRARY_DIRS"
        );
        let _ = process_env(crate::egl_vendor::VARIABLE);
        let _ = process_env(crate::egl_vendor::DIRS_VARIABLE);
    }

    #[test]
    fn reads_the_vulkan_drivers_variable_by_its_name() {
        assert_eq!(crate::vulkan_drivers::VARIABLE, "VK_LOADER_DRIVERS_DISABLE");
        let _ = process_env(crate::vulkan_drivers::VARIABLE);
    }

    #[test]
    fn hands_the_xdg_variables_on() {
        let _ = process_env("XDG_STATE_HOME");
    }

    #[test]
    #[should_panic(expected = "process_env doesn't read AWS_SECRET_ACCESS_KEY")]
    fn refuses_a_variable_it_does_not_name() {
        let _ = process_env("AWS_SECRET_ACCESS_KEY");
    }
}
