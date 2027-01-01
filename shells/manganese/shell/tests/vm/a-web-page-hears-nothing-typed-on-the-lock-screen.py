import datetime as dt
import json

WAIT = dt.timedelta(seconds=300)
SITE = "http://127.0.0.1:8000/"
WRONG = "zxq7vk"
# alice's, from the `.nix`.
PASSWORD = "vmpass"


def in_the_desk(command):
    """`command`, as alice, in the environment the desk's apps get."""
    return (
        "su alice -c 'env $(tr \"\\0\" \"\\n\" "
        "</proc/$(pgrep -u alice -o -f bin/domicile-compositor)/environ "
        "| grep -E \"^(DOMICILE_|XDG_|DBUS_|PATH=|WAYLAND_)\") "
        f"{command}'"
    )


def desk(command):
    return machine.succeed(in_the_desk(command))


def types(text, then=""):
    """Taps `text`'s keys, and the key named `then`, on the VM's keyboard."""
    machine.succeed(f"echo {' '.join(text.upper())} {then} >/run/input")


def asks(address, expression):
    """What `expression` gives in the page at `address`."""
    return json.loads(machine.succeed(f"page-eval {address} '{expression}'"))


def the_page_heard():
    return "".join(asks(SITE, "heard"))


def the_page_has_the_keyboard():
    """Its window is focused and the page has focus. No window has the page's
    address until it loads."""
    windows = json.loads(desk("domicile list-windows --json"))
    return any(w["focused"] and w["url"] == SITE for w in windows) and asks(
        SITE, "document.hasFocus()"
    )


def locked():
    return json.loads(desk("domicile status --json"))["status"]["locked"]


def the_lock_screen_takes_keys():
    """Its field has the focus, is empty and isn't waiting for an answer."""
    return asks(
        "domicile://shell/",
        "(({ type, readOnly, value }) => type === \"password\" && !readOnly && value === \"\")"
        "(document.activeElement)",
    )


def refused():
    """The compositor checked a passphrase and did not take it."""
    return machine.execute("grep -q 'this desktop did not take' /tmp/domicile.log")[0] == 0


def the_page_hears_nothing_until(done):
    """Waits for `done`, which follows the keys typed on the lock screen."""

    def check(_):
        finished = done()
        heard = the_page_heard()
        assert heard == "ab", f"the page heard {heard!r}, and only 'ab' was typed to it"
        return finished

    retry(check, timeout=WAIT)


machine.wait_for_unit("multi-user.target")
try:
    machine.wait_until_succeeds("pgrep -u alice -f bin/domicile-compositor", timeout=WAIT)
    machine.wait_for_open_port(8000)
    # The engine answers once it has started, a while after the desk.
    machine.wait_until_succeeds(in_the_desk("domicile list-windows"), timeout=WAIT)
    desk(f"domicile open {SITE}")
    retry(lambda _: the_page_has_the_keyboard(), timeout=WAIT)

    # Unlocked, the page hears the keyboard.
    types("ab")
    retry(lambda _: the_page_heard() == "ab", timeout=WAIT)

    desk("domicile send-shell lock")
    retry(lambda _: locked(), timeout=WAIT)
    retry(lambda _: the_lock_screen_takes_keys(), timeout=WAIT)
    types(WRONG, then="ENTER")
    the_page_hears_nothing_until(refused)
    assert locked(), "a wrong passphrase unlocked the desktop"

    # Unlocks, so the keys reach the lock screen.
    retry(lambda _: the_lock_screen_takes_keys(), timeout=WAIT)
    types(PASSWORD, then="ENTER")
    the_page_hears_nothing_until(lambda: not locked())
except Exception:
    print(machine.execute("grep -aE 'FATAL|Check failed|passphrase|lock' /tmp/domicile.log"
                          " | tail -30 | cut -c1-240")[1])
    raise
