---
"@domicile-desktop/dev-shell": patch
"@domicile-desktop/distro": patch
"domicile": patch
---

A release run again after a stopped upload lists the new version in the pacman repository, and a package that could not be copied stops it. `distro/binaries.sh` and `dev-shell` use the programs they just built when Cargo's configuration names another target directory, and `dev-shell` told to stop during its build starts no desktop.
