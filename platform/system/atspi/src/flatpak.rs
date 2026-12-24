//! Which Flatpak sandbox a process is in.
//!
//! A Flatpak app reaches the accessibility bus through a proxy, so the bus
//! names the proxy's process, not the app's. Flatpak moves itself to a systemd
//! scope of its own before it starts either, so both are in that cgroup, and
//! the app, which can't write to the host's cgroups, can't leave it.

/// The cgroup of the running Flatpak sandbox process `pid` is in, which no
/// other running sandbox has. `None` for a process in none, or that can't be
/// read, and for every process without a systemd user manager.
pub fn instance_of(pid: u32) -> Option<String> {
    let cgroups = std::fs::read_to_string(format!("/proc/{pid}/cgroup")).ok()?;
    scope_in(&cgroups).map(str::to_string)
}

/// The Flatpak scope `cgroups`, a process's `/proc/<pid>/cgroup`, puts it in:
/// the whole path, as anything may name a cgroup of its own like Flatpak's.
fn scope_in(cgroups: &str) -> Option<&str> {
    cgroups
        .lines()
        .find_map(|line| line.strip_prefix("0::"))
        .filter(|path| {
            path.rsplit('/')
                .next()
                .is_some_and(|name| name.starts_with("app-flatpak-") && name.ends_with(".scope"))
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sandbox_is_the_whole_path_of_its_scope() {
        let scope = "/user.slice/user-1000.slice/user@1000.service/app.slice/\
                     app-flatpak-org.gnome.Geary-4242.scope";
        assert_eq!(scope_in(&format!("0::{scope}\n")), Some(scope));
        let hybrid = format!("1:name=systemd:/elsewhere\n0::{scope}\n");
        assert_eq!(scope_in(&hybrid), Some(scope));
    }

    #[test]
    fn a_process_outside_a_flatpak_scope_is_in_no_sandbox() {
        for cgroups in [
            "",
            "0::/\n",
            "0::/user.slice/user-1000.slice/session-2.scope\n",
            "0::/app.slice/app-domicile-foot-1.scope\n",
            "0::/app.slice/app-flatpak-org.gnome.Geary-4242.scope/below\n",
            "0::/app.slice/app-flatpak-org.gnome.Geary-4242.scope (deleted)\n",
            "0::/app.slice/flatpak-portal.service\n",
            "4:memory:/app.slice/app-flatpak-org.gnome.Geary-4242.scope\n",
        ] {
            assert_eq!(scope_in(cgroups), None, "{cgroups:?}");
        }
    }
}
