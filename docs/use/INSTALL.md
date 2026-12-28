# Install

Manganese comes with Domicile, the desktop it runs on. Install it from your
distribution's package manager, or with Nix, then log in to the **Domicile**
session.

Domicile runs on `x86_64` Linux and runs Wayland apps. X11 apps run through
[xwayland-satellite](COMPATIBILITY.md#x11-apps). GPUs, distributions and what is checked:
[What it runs on](COMPATIBILITY.md).

<!-- tab: Debian and Ubuntu -->

Debian 13+ and Ubuntu 24.04+. On Debian 12 and Ubuntu 22.04, write `legacy`
in place of `current`.

```sh
sudo curl -fsSL -o /etc/apt/keyrings/domicile.asc https://packages.domicile-desktop.com/domicile.asc
echo "deb [signed-by=/etc/apt/keyrings/domicile.asc] https://packages.domicile-desktop.com/apt current main" |
  sudo tee /etc/apt/sources.list.d/domicile.list
sudo apt update && sudo apt install domicile
```

<!-- tab: Fedora -->

Fedora and RHEL 10+.

```sh
sudo tee /etc/yum.repos.d/domicile.repo <<'REPO'
[domicile]
name=Domicile
baseurl=https://packages.domicile-desktop.com/rpm/fedora
gpgcheck=1
repo_gpgcheck=1
gpgkey=https://packages.domicile-desktop.com/domicile.asc
REPO
sudo dnf install domicile
```

<!-- tab: openSUSE -->

openSUSE Tumbleweed.

```sh
sudo rpm --import https://packages.domicile-desktop.com/domicile.asc
sudo zypper addrepo --refresh --gpgcheck https://packages.domicile-desktop.com/rpm/opensuse domicile
sudo zypper install domicile
```

<!-- tab: Arch -->

Install `domicile-bin` from the AUR, or add the repository:

```sh
curl -fsSL -o domicile.asc https://packages.domicile-desktop.com/domicile.asc
sudo pacman-key --add domicile.asc
sudo pacman-key --lsign-key "$(gpg --show-keys --with-colons domicile.asc | awk -F: '/^fpr/ {print $10; exit}')"
printf '[domicile]\nSigLevel = Required\nServer = https://packages.domicile-desktop.com/arch/$arch\n' |
  sudo tee -a /etc/pacman.conf
sudo pacman -Syu domicile
```

<!-- tab: NixOS -->

Add the flake to your system and home configurations. A complete flake that
does it, passing `domicile` to both files:
[`examples/nixos`](/examples/nixos).

```nix
# configuration.nix
{ domicile, ... }:
{
  imports = [domicile.nixosModules.default];
  programs.domicile.enable = true;
  services.displayManager.defaultSession = "domicile";

  nix.settings = {
    substituters = [ "https://packages.domicile-desktop.com/nix" ];
    trusted-public-keys = [ "packages.domicile-desktop.com-2:+TorPPTN/N/cgo1D2/+67rXvOw9VcJXx0Uw3kWaIAqo=" ];
  };
}
```

```nix
# home.nix
{ domicile, pkgs, ... }:
{
  imports = [domicile.homeManagerModules.default];
  programs.domicile = {
    enable = true;
    shell = "${domicile.packages.${pkgs.stdenv.hostPlatform.system}.manganese}/shell.js";
  };
}
```

The system module adds the login session, the password check for the lock
screen, battery and casting support. The home module writes your
[config file](CONFIGURE.md#home-manager).

`nix.settings` adds Domicile's binary cache, so a rebuild downloads Domicile
instead of compiling it. The cache holds every `release` and `stable` commit.
If your configuration has the key ending `-1`, as Domicile 1.3's guide gave,
replace it with this one before you update. Domicile no longer signs with the
old key, so nothing should trust it.

<!-- /tabs -->

Your package manager keeps Domicile up to date. The repositories hold the
three newest releases.

## After installing

Log out, and pick **Domicile** in your login screen. It starts manganese.

Then read [First steps](FIRST-STEPS.md).

## Try it first

With [Nix](https://nixos.org/download), run manganese in a window on your
current desktop, with nothing installed:

```sh
nix run github:cprussin/domicile/release#manganese
```

From a console login, the same command takes the whole screen.

On Ubuntu 24.04+, first add the AppArmor profile the browser engine needs to
start ([Nix on another distribution](../RUNNING-A-DESKTOP.md#nix-on-another-distribution)).

`nix run` installs nothing on the system, so the password check the lock
screen uses (`/etc/pam.d/domicile`) is missing. Without it the screen doesn't
lock, not even when the computer sleeps, and a notification says so. To lock,
install a package or add two files
([LOCK.md](../LOCK.md#verifiers)).

Installed already? From a terminal on your current Wayland desktop:

```sh
domicile @domicile-desktop/manganese
```

## Going back to an older version

An older version empties the databases websites saved in a newer one, for
good. Element keeps its encryption keys in one. It also doesn't start with
settings only the newer one has.

### Before you update

Log out of Domicile and keep a copy of both, from a console. Name it after the
version you have, which `domicile --version` prints:

```sh
mkdir ~/.domicile-1.3.1 &&
  cp -a ~/.local/state/domicile/profile ~/.config/domicile ~/.domicile-1.3.1/
```

Copy a shell of your own too, if you keep it outside `~/.config/domicile`.

### Go back

1. Log out, and from a console install the older version. If you stopped
   updates, [get them again](#stop-updates) first.

   | Distribution | Install 1.3.1 |
   |---|---|
   | Debian, Ubuntu | `sudo apt install domicile=1.3.1-1` |
   | Fedora, RHEL | `sudo dnf install domicile-1.3.1` |
   | openSUSE | `sudo zypper install --oldpackage domicile=1.3.1` |
   | Arch | `sudo rm -f /var/cache/pacman/pkg/domicile-1.3.1-* && sudo pacman -U https://packages.domicile-desktop.com/arch/x86_64/domicile-1.3.1-1-x86_64.pkg.tar.zst` |
   | NixOS | `sudo nixos-rebuild switch --rollback`, if the update was your last rebuild. If not, set the flake input as in [Stop updates](#stop-updates) and rebuild |

2. [Stop updates](#stop-updates), or the next one installs the newer version
   again.
3. Set the newer version's files aside, and put the copy back:

   ```sh
   mkdir ~/.domicile-newer &&
     mv ~/.local/state/domicile/profile ~/.config/domicile ~/.domicile-newer/ &&
     cp -a ~/.domicile-1.3.1/profile ~/.local/state/domicile/ &&
     cp -a ~/.domicile-1.3.1/domicile ~/.config/
   ```
4. Delete the list of Electron apps' own addresses, or some of those apps don't
   open: `rm -f ~/.local/state/domicile/electron-schemes.json`. The desktop
   makes a new one as you open them.

Domicile 1.3 and older start only with a shell named in
`~/.config/domicile/domicile.json`. If you have no copy of yours, write:

```json
{ "shell": "@domicile-desktop/manganese" }
```

### Stop updates

| Distribution | Stop updates | Get them again |
|---|---|---|
| Debian, Ubuntu | `sudo apt-mark hold domicile` | `sudo apt-mark unhold domicile` |
| Fedora, RHEL | `sudo sed -i '$a enabled=0' /etc/yum.repos.d/domicile.repo` | `sudo sed -i '/^enabled=0$/d' /etc/yum.repos.d/domicile.repo` |
| openSUSE | `sudo zypper modifyrepo --disable domicile` | `sudo zypper modifyrepo --enable domicile` |
| Arch | `sudo sed -i '/^\[options\]/a IgnorePkg = domicile' /etc/pacman.conf` | `sudo sed -i '/^IgnorePkg = domicile$/d' /etc/pacman.conf` |

On NixOS, Domicile updates only when you update the flake input. After you go
back, set it to `github:cprussin/domicile/domicile@1.3.1`, or your next rebuild
installs the newer version again. That rebuild compiles 1.3.1.

## The newest build

To run the newest `stable` build before it is released, first
[copy your profile and settings](#before-you-update). Then download its package
from [`packages-latest`](https://github.com/cprussin/domicile-builds/releases/tag/packages-latest)
and check it:

```sh
base=https://github.com/cprussin/domicile-builds/releases/download/packages-latest
pkg=domicile_amd64.deb   # your package from the table below
curl -fL -O "$base/$pkg" -O "$base/SHA256SUMS"
sha256sum --check --ignore-missing SHA256SUMS
```

| Distribution | Install |
|---|---|
| Debian 13+, Ubuntu 24.04+ | `sudo apt install ./domicile_amd64.deb` |
| Debian 12, Ubuntu 22.04 | `sudo apt install ./domicile_amd64.noapparmor.deb` |
| Fedora, RHEL 10+ | `sudo dnf install ./domicile-fedora.x86_64.rpm` |
| openSUSE Tumbleweed | `sudo zypper install --allow-unsigned-rpm ./domicile-opensuse.x86_64.rpm` |
| Arch | `sudo pacman -U ./domicile-x86_64.pkg.tar.zst` |

Download and install it again to upgrade. With the package repository added
too, your package manager keeps this build until a newer release.

More detail, including Nix on another distribution:
[RUNNING-A-DESKTOP.md](../RUNNING-A-DESKTOP.md).
